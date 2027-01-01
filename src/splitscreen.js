// ======================================================================
// SplitScreen Duo for jinsb (iOS 27.0 - 27.2.x) - a script tweak from a source.
//
// The jinsb script port of the JinsbSplitScreen package (the zip in the repository): a vertical
// split screen of two independent panes, without MilkyWay. Each pane hosts an app by its bundle
// id; the panes are two rounded UIViews of a full-screen UIWindow of our own (tagged, so a later
// run hides the window an earlier run left), with a dark grabber divider between them.
//
// How an app gets into a pane (the package's PrivateSceneBridge, through the script bridge):
//   SBApplicationController -applicationWithBundleIdentifier: -> the SBApplication
//   FBSceneManager -sceneWithIdentifier: or -scenes        -> the app's FBScene (it exists once
//                                                             the app has been opened at least once)
//   scene -uiPresentationManager -createPresenterWithIdentifier: -activate -> -presentationView
// The presentation view is a plain UIView of SpringBoard's process that draws the app's scene:
// it is put into the pane and given the pane's frame. What a script cannot do: pass a block to
// SpringBoard, so -[FBScene updateSettingsWithBlock:] (the package's per-scene resize) is not
// called - the view is resized instead, and an app that lays itself out by its scene's settings
// may draw at the old size. An app without a scene yet (never opened) gets a fallback pane with
// its name and bundle id.
//
// Touches are read in -[UIWindow sendEvent:] (a block cannot cross the bridge, so there is no
// target-action and no gesture recognizer):
//   divider  drag up/down  - resize between 22% and 78%, released values snap to 30/50/70;
//            double tap    - back to 50/50;
//            hold 0.5 s    - the menu: Swap, Replace top, Replace bottom, Reset 50 / 50,
//                            Collapse top, Collapse bottom;
//   picker   the installed apps (LSApplicationWorkspace -allInstalledApplications), a tap picks
//            the app of the slot, a drag scrolls the list, a tap outside closes it;
//   restore  the pill that appears while one window is collapsed: a tap gives the second window
//            back.
//
// The session (the two bundle ids, the ratio, the collapsed window) is saved in SpringBoard's
// own user defaults (com.jinsb.splitscreen.session.v1) and restored when the tweak is switched
// on again. Settings (package.json "prefs"): topApp, bottomApp, preset, gap, topInset,
// bottomInset, collapse, swap, divider, resetLayout.
//
// Nothing here was run on a device: the private selectors above are called as the package calls
// them, guarded by try/catch (a missing class or selector only logs). The kernel of the screen
// is not changed: the split is a window over SpringBoard (the home screen shows under it).
// ======================================================================

const SD_WINDOW_TAG = 1397780001;
const SD_TOP_TAG = 1397780002;
const SD_BOTTOM_TAG = 1397780003;
const SD_DIVIDER_TAG = 1397780004;
const SD_GRABBER_TAG = 1397780005;
const SD_RESTORE_TAG = 1397780006;
const SD_PICKER_TAG = 1397780007;
const SD_DEFAULTS_KEY = "com.jinsb.splitscreen.session.v1";
const SD_MIN = 0.22;
const SD_MAX = 0.78;
const SD_SNAP_TOL = 0.045;
const SD_DIVIDER_H = 20;
const SD_ROW_H = 44;
const SD_PICKER_MAX = 60;
const SD_DEFAULT_TOP = "com.apple.mobilesafari";
const SD_DEFAULT_BOTTOM = "com.apple.mobilenotes";
const SD_DEFAULT_APPS = [
  ["com.apple.mobilesafari", "Safari"], ["com.apple.mobilenotes", "Notes"],
  ["com.apple.MobileSMS", "Messages"], ["com.apple.mobilecal", "Calendar"],
  ["com.apple.mobilemail", "Mail"], ["com.apple.Maps", "Maps"],
  ["com.apple.DocumentsApp", "Files"], ["com.apple.Preferences", "Settings"]
];
const SD_MENU = [
  ["swap", "Swap"], ["rtop", "Replace top"], ["rbot", "Replace bottom"],
  ["half", "Reset 50 / 50"], ["ctop", "Collapse top"], ["cbot", "Collapse bottom"]
];

// A message to SpringBoard, in one form: obj.setFrame_(f) for "setFrame:" (a struct is a flat array);
// obj.call("setFrame:", f) as well. A name with no ":" is the method's own name (obj.alloc()).
function sdmsg(obj, sel, args) {
  if (!obj) return null;
  const a = args || [];
  const stem = sel.split(":").filter(function (s) { return s.length > 0; }).join("_");
  const order = sel.indexOf(":") < 0 ? [sel, stem + "_"] : [stem + "_", sel];
  for (let i = 0; i < order.length; i++) {
    const m = obj[order[i]];
    if (typeof m === "function") { try { return m.apply(obj, a); } catch (e) {} }
  }
  try {
    const c = obj.call;
    if (typeof c === "function") return c.apply(obj, [sel].concat(a));
  } catch (e) {}
  return null;
}
function sdmsgs(obj, sel, args) {
  const a = args || [];
  const stem = sel.split(":").filter(function (s) { return s.length > 0; }).join("_");
  const order = sel.indexOf(":") < 0 ? [sel, stem + "_"] : [stem + "_", sel];
  for (let i = 0; i < order.length; i++) {
    const m = obj[order[i]];
    if (typeof m === "function") { try { return m.apply(obj, a); } catch (e) { sdlog("sdmsgs " + order[i] + ": " + e); } }
  }
  try { const c = obj.call; if (typeof c === "function") return c.apply(obj, [sel].concat(a)); } catch (e) { sdlog("sdmsgs .call: " + e); }
  return null;
}
// cls("UIView") is an object whose every method (alloc, sharedInstance, ...) is a function that sends the
// message (jinsb's prelude).
function sdcls(name) { try { const c = cls(name); return c || null; } catch (e) { return null; } }
// A view is made the bridge's way: cls("UIView").alloc() then -initWithFrame:(frame).
function sdmk(clsName, frame) {
  const C = sdcls(clsName);
  if (!C) { sdlog(clsName + " is not here"); return null; }
  try {
    const a = C.alloc();
    if (!a) { sdlog(clsName + ".alloc() is null"); return null; }
    const v = a.initWithFrame_(frame);
    if (!v) sdlog(clsName + " initWithFrame_ is null");
    return v || null;
  } catch (e) { sdlog(clsName + ": " + e); return null; }
}
// A message to an object the tweak made: the bridge proxy answers obj.setHidden_(v) and .call(...);
// a class is asked with .call("alloc"), because obj.alloc on a plain object is Function.prototype.call.
function sdsend(obj, sel, args) {
  if (!obj) return null;
  const a = args || [];
  const under = sel.split(":").filter(function (s) { return s.length > 0; }).join("_") + "_";
  if (sel.indexOf(":") >= 0) {
    const f = obj[under];
    if (typeof f === "function") { try { return f.apply(obj, a); } catch (e) {} }
  }
  try {
    const c = obj.call;
    if (typeof c === "function") { const r = c.apply(obj, [sel].concat(a)); if (r !== undefined && r !== null) return r; }
  } catch (e) {}
  const f2 = obj[sel];
  if (typeof f2 === "function" && f2 !== Function.prototype.call) { try { return f2.apply(obj, a); } catch (e) {} }
  return null;
}
function sdalloc(x) { return x ? sdmsg(x, "alloc") : null; }
function sdwhite(w, a) { return sdmsg(sdcls("UIColor"), "colorWithWhite:alpha:", [w, a]); }
function sdfont(size) { return sdmsg(sdcls("UIFont"), "systemFontOfSize:", [size]); }

let enabled = false;
let rootWin = null, container = null, topPane = null, bottomPane = null;
let divider = null, restoreBtn = null, restoreLabel = null;
let menuPanel = null, menuItems = [];
let picker = null;                       // { slot, items, scroll, ... } while the picker is up
let slots = { top: { bid: "", name: "" }, bottom: { bid: "", name: "" } };
let hosts = { top: null, bottom: null }; // { view, presenter, fallback }
let ratio = 0.5;
let collapsed = "";                      // "" | "top" | "bottom"
let box = { W: 0, H: 0, usable: 0, gap: 0, divY: 0 };
let restoreRect = [0, 0, 0, 0];
let touch = null;
let dragQueued = false;
let pendingRatio = null;
let lastTapAt = 0;
let prefSnap = null;
let lastLogKey = "";
let hooksInstalled = false;

function sdlog(s) { log("[SplitScreen] " + s); }
function sdnum(v, d) { const n = Number(v); return isFinite(n) ? n : d; }
function sdclamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
function prefStr(k, d) { const v = pref(k); return (v === null || v === undefined) ? d : String(v); }
// A list from the bridge: an NSArray crosses as a JS array; an NSSet stays an object (allObjects, or
// count/objectAtIndex:). jinsb's proxy answers every name with a function, so a call it does not really
// answer gives a stand-in object, not an array - a result is taken only when it is array-like.
function listOf(x) {
  if (!x) return [];
  if (Array.isArray(x)) return x;
  let a = null;
  try { a = sdmsg(x, "allObjects"); } catch (e) {}
  if (Array.isArray(a)) return a;
  if (a && (typeof a.count === "number" || typeof a.count === "function")) x = a;
  let cn = null;
  try { cn = sdmsg(x, "count"); } catch (e) {}
  if (typeof cn === "number" || (typeof cn === "string" && cn.trim() !== "" && isFinite(Number(cn)))) {
    const n = Number(cn);
    if (isFinite(n) && n > 0) {
      const out = [];
      for (let i = 0; i < n; i++) { const o = sdmsg(x, "objectAtIndex:", [i]); if (o) out.push(o); }
      if (out.length) return out;
    }
  }
  return [];
}
// jinsb gives a new JS wrapper for one object every time it crosses the bridge; -isEqual: is
// what tells two references to one view apart.
function sameObject(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  try { return !!a.isEqual_(b); } catch (e) { return false; }
}
function presetRatio(p) { return p === "30/70" ? 0.30 : p === "70/30" ? 0.70 : 0.50; }
function collapseKey(c) { return c === "Top window" ? "top" : c === "Bottom window" ? "bottom" : ""; }
function snapRatio(v) {
  const pts = [0.30, 0.50, 0.70];
  for (let i = 0; i < pts.length; i++) if (Math.abs(v - pts[i]) <= SD_SNAP_TOL) return pts[i];
  return v;
}
function nameFor(bid) {
  for (let i = 0; i < SD_DEFAULT_APPS.length; i++) if (SD_DEFAULT_APPS[i][0] === bid) return SD_DEFAULT_APPS[i][1];
  return bid || "?";
}

// ------------------------------------------------------------------ settings

function readPrefs() {
  return {
    topApp: prefStr("topApp", SD_DEFAULT_TOP).trim() || SD_DEFAULT_TOP,
    bottomApp: prefStr("bottomApp", SD_DEFAULT_BOTTOM).trim() || SD_DEFAULT_BOTTOM,
    preset: prefStr("preset", "50/50"),
    collapse: prefStr("collapse", "None"),
    swap: !!pref("swap"),
    gap: sdclamp(sdnum(pref("gap"), SD_DIVIDER_H), 2, 40),
    topInset: sdclamp(sdnum(pref("topInset"), 54), 0, 140),
    bottomInset: sdclamp(sdnum(pref("bottomInset"), 34), 0, 120),
    divider: pref("divider") !== false,
    resetLayout: prefStr("resetLayout", "")
  };
}
function metrics() {
  const p = prefSnap || readPrefs();
  const W = sdnum(device.width, 393), H = sdnum(device.height, 852);
  const gap = p.gap, topInset = p.topInset, bottomInset = p.bottomInset;
  return { W: W, H: H, gap: gap, topInset: topInset, bottomInset: bottomInset,
           usable: Math.max(120, H - topInset - bottomInset - gap) };
}

// ------------------------------------------------------------------ the saved session

function defaults() { return sdmsg(sdcls("NSUserDefaults"), "standardUserDefaults"); }
function saveSession() {
  const d = defaults();
  if (!d) return;
  try {
    d.setObject_forKey_({ top: slots.top.bid || "", bottom: slots.bottom.bid || "",
      ratio: ratio, collapsed: collapsed || "" }, SD_DEFAULTS_KEY);
  } catch (e) {}
}
function loadSession() {
  const d = defaults();
  if (!d) return null;
  try {
    const o = d.objectForKey_(SD_DEFAULTS_KEY);
    if (o && typeof o === "object" && !Array.isArray(o)) return o;
  } catch (e) {}
  return null;
}
function clearSession() {
  const d = defaults();
  if (!d) return;
  try { d.removeObjectForKey_(SD_DEFAULTS_KEY); } catch (e) {}
}
function restoreSession() {
  const s = loadSession();
  if (!s) return;
  if (typeof s.top === "string" && s.top) { slots.top.bid = s.top; slots.top.name = nameFor(s.top); }
  if (typeof s.bottom === "string" && s.bottom) { slots.bottom.bid = s.bottom; slots.bottom.name = nameFor(s.bottom); }
  const r = Number(s.ratio);
  if (isFinite(r)) ratio = sdclamp(r, SD_MIN, SD_MAX);
  collapsed = (s.collapsed === "top" || s.collapsed === "bottom") ? s.collapsed : "";
}

// ------------------------------------------------------------------ the private scene bridge

function sceneManager() {
  const c = sdcls("FBSceneManager");
  return c ? sdmsg(c, "sharedInstance") : null;
}
function sceneFor(sm, bid, sceneID) {
  // the app's own scene: FBSceneManager -sceneWithIdentifier: with the app's bundle id (a scene's
  // identifier on iOS is its bundle id), or our own scene id.
  const s0 = sdmsg(sm, "sceneWithIdentifier:", [sceneID]);
  if (s0) return s0;
  const s1 = sdmsg(sm, "sceneWithIdentifier:", [bid]);
  if (s1) return s1;
  return null;
}
function appScene(app) {
  if (!app) return null;
  const sels = ["_scene", "scene", "mainScene", "_mainScene"];
  for (let i = 0; i < sels.length; i++) {
    const s = sdmsgs(app, sels[i]);
    if (s) { sdlog("app scene by " + sels[i]); return s; }
  }
  return null;
}
// Makes a scene the iOS way when the app has none yet: FBApplicationUpdateScenesTransaction, then the
// scene of the app from -scenes by its identifier (the bundle id) or its bundleIdentifier.
function sceneByIdentifier(sm, bid) {
  try {
    const set = sdmsg(sm, "scenes");
    if (!set) return null;
    const list = listOf(set);
    if (list.length) {
      for (let i = 0; i < list.length; i++) {
        const s = list[i];
        if (!s) continue;
        let id = "", sb = "";
        try { id = String(sdmsg(s, "identifier") || ""); } catch (e) {}
        try { sb = String(sdmsg(s, "bundleIdentifier") || ""); } catch (e) {}
        if (id === bid || sb === bid) return s;
      }
      return null;
    }
    let n = 0;
    try {
      const c = sdmsg(set, "count");
      n = Number(c);
      if (!isFinite(n)) n = 0;
    } catch (e) { n = 0; }
    for (let i = 0; i < n; i++) {
      const s = sdmsg(set, "objectAtIndex:", [i]);
      if (!s) continue;
      let id = "", sb = "";
      try { id = String(sdmsg(s, "identifier") || ""); } catch (e) {}
      try { sb = String(sdmsg(s, "bundleIdentifier") || ""); } catch (e) {}
      if (id === bid || sb === bid) return s;
    }
  } catch (e) { sdlog("sceneByIdentifier: " + e); }
  return null;
}
function makeScene(sm, app, bid) {
  try {
    const C = sdcls("FBApplicationUpdateScenesTransaction");
    if (!C) return null;
    const t = sdmsg(C, "transaction");
    if (!t) return null;
    sdmsg(t, "setApplication:", [app]);
    sdmsg(t, "updateSceneWithIdentifier:", [bid]);
    sdmsg(t, "begin");
    sdmsg(t, "synchronize");
    sdlog("made a scene for " + bid);
  } catch (e) { sdlog("makeScene: " + e); }
  return sceneByIdentifier(sm, bid);
}
// Steps of PrivateSceneBridge.makeSceneHandle: the app, its scene, our presenter
// (requesterIdentifier com.jinsb.splitscreen.host), its presentation view.
function makeHost(slot, bid) {
  if (!bid) return null;
  try {
    const appCtlClass = sdcls("SBApplicationController");
    if (!appCtlClass) { sdlog("SBApplicationController is not here"); return null; }
    const appCtl = sdmsg(appCtlClass, "sharedInstance");
    if (!appCtl) { sdlog("SBApplicationController.sharedInstance is null"); return null; }
    const app = sdmsg(appCtl, "applicationWithBundleIdentifier:", [bid]);
    if (!app) { sdlog(slot + ": no SBApplication for " + bid); return null; }
    const sm = sceneManager();
    if (!sm) { sdlog("FBSceneManager is not here"); return null; }
    const sceneID = "com.jinsb.splitscreen.host." + slot + "." + bid;
    let scene = sceneFor(sm, bid, sceneID);
    if (!scene) scene = appScene(app);
    if (!scene) scene = makeScene(sm, app, bid);
    if (!scene) { sdlog(slot + ": no FBScene for " + bid + " (open the app once)"); return null; }
    const pm = sdmsgs(scene, "uiPresentationManager");
    if (!pm) { sdlog(slot + ": no uiPresentationManager"); return null; }
    const presenter = sdmsgs(pm, "createPresenterWithIdentifier:", [sceneID]);
    if (!presenter) { sdlog(slot + ": no presenter for " + bid); return null; }
    sdmsgs(presenter, "activate");
    const view = sdmsgs(presenter, "presentationView");
    if (!view) {
      sdmsg(presenter, "invalidate");
      sdlog(slot + ": no presentation view for " + bid);
      return null;
    }
    sdmsg(view, "setClipsToBounds:", [true]);
    return { view: view, presenter: presenter, fallback: false };
  } catch (e) { sdlog(slot + ": host " + bid + ": " + e); return null; }
}
function teardownHost(slot) {
  const h = hosts[slot];
  hosts[slot] = null;
  if (!h) return;
  if (h.presenter) {
    sdmsg(h.presenter, "deactivate");
    sdmsg(h.presenter, "invalidate");
  }
  sdmsg(h.view, "removeFromSuperview");
}

// ------------------------------------------------------------------ views

function makePane(tag) {
  const p = sdmk("UIView", [0, 0, 10, 10]);
  sdmsg(p, "setTag:", [tag]);
  sdmsg(p, "setBackgroundColor:", [sdwhite(0.12, 0.98)]);
  sdmsg(sdmsg(p, "layer"), "setCornerRadius:", [28]);
  sdmsg(p, "setClipsToBounds:", [true]);
  sdmsg(p, "setUserInteractionEnabled:", [true]);
  return p;
}
function makeLabel(frame, text, size, white, alpha, align) {
  const l = sdmk("UILabel", frame);
  sdmsg(l, "setText:", [text]);
  sdmsg(l, "setTextAlignment:", [align || 0]);
  sdmsg(l, "setTextColor:", [sdwhite(white, alpha)]);
  sdmsg(l, "setFont:", [sdfont(size)]);
  return l;
}
function makeFallback(slot, bid) {
  const v = sdmk("UIView", [0, 0, 10, 10]);
  sdmsg(v, "setBackgroundColor:", [sdwhite(0.10, 0.96)]);
  const l = makeLabel([18, 18, 240, 80], nameFor(bid) + "\n" + bid + "\n(no scene yet - open the app once)", 14, 0.62, 0.92, 1);
  sdmsg(l, "setNumberOfLines:", [0]);
  sdmsg(v, "addSubview:", [l]);
  return v;
}

function mountSlot(slot) {
  teardownHost(slot);
  const pane = slot === "top" ? topPane : bottomPane;
  if (!pane) return;
  const s = slots[slot];
  if (!s.bid) return;
  const h = makeHost(slot, s.bid);
  if (h) {
    hosts[slot] = h;
    sdmsg(pane, "addSubview:", [h.view]);
    sdlog(slot + ": hosting " + s.bid + " (private scene)");
    return;
  }
  const fb = makeFallback(slot, s.bid);
  hosts[slot] = { view: fb, presenter: null, fallback: true };
  sdmsg(pane, "addSubview:", [fb]);
  sdlog(slot + ": fallback pane for " + s.bid);
}

function hideEarlierRuns() {
  let wins = [];
  try { wins = views("UIWindow") || []; } catch (e) { return; }
  let n = 0;
  for (let i = 0; i < wins.length; i++) {
    const w = wins[i];
    if (sameObject(w, rootWin)) continue;
    let tag = 0;
    try { tag = Number(w.tag()); } catch (e) {}
    if (tag === SD_WINDOW_TAG) { try { w.setHidden_(true); } catch (e) {} n++; }
  }
  if (n) sdlog("hid " + n + " window(s) of an earlier run");
}

function build() {
  destroyWindow();
  const L = metrics();
  try {
    rootWin = sdmk("UIWindow", [0, 0, L.W, L.H]);
    if (!rootWin) { sdlog("UIWindow could not be made"); return; }
    sdmsg(rootWin, "setTag:", [SD_WINDOW_TAG]);
    sdmsg(rootWin, "setWindowLevel:", [1000]);
    sdmsg(rootWin, "setBackgroundColor:", [sdwhite(0.03, 0.72)]);
    container = sdmk("UIView", [0, 0, L.W, L.H]);
    sdmsg(rootWin, "addSubview:", [container]);
    hideEarlierRuns();

    topPane = makePane(SD_TOP_TAG);
    bottomPane = makePane(SD_BOTTOM_TAG);
    sdmsg(container, "addSubview:", [topPane]);
    sdmsg(container, "addSubview:", [bottomPane]);

    if ((prefSnap || readPrefs()).divider) {
      divider = sdmk("UIView", [0, 0, L.W, L.gap]);
      sdmsg(divider, "setTag:", [SD_DIVIDER_TAG]);
      sdmsg(divider, "setBackgroundColor:", [sdwhite(0.04, 0.94)]);
      sdmsg(divider, "setUserInteractionEnabled:", [true]);
      const g = sdmk("UIView", [(L.W - 44) / 2, Math.max(0, (L.gap - 5) / 2), 44, Math.min(5, L.gap)]);
      sdmsg(g, "setTag:", [SD_GRABBER_TAG]);
      sdmsg(g, "setBackgroundColor:", [sdwhite(0.62, 0.90)]);
      sdmsg(g, "setUserInteractionEnabled:", [false]);
      sdmsg(sdmsg(g, "layer"), "setCornerRadius:", [2.5]);
      sdmsg(divider, "addSubview:", [g]);
      sdmsg(container, "addSubview:", [divider]);
    }

    restoreBtn = sdmk("UIView", [0, 0, 210, 40]);
    sdmsg(restoreBtn, "setTag:", [SD_RESTORE_TAG]);
    sdmsg(restoreBtn, "setBackgroundColor:", [sdwhite(0.95, 1)]);
    sdmsg(sdmsg(restoreBtn, "layer"), "setCornerRadius:", [20]);
    sdmsg(restoreBtn, "setUserInteractionEnabled:", [true]);
    restoreLabel = makeLabel([0, 0, 210, 40], "Restore second window", 15, 0.08, 1, 1);
    sdmsg(restoreBtn, "addSubview:", [restoreLabel]);
    sdmsg(container, "addSubview:", [restoreBtn]);

    sdmsg(rootWin, "setHidden:", [false]);
    mountSlot("top");
    mountSlot("bottom");
    applyLayout();
    sdlog("split built: top=" + (slots.top.bid || "-") + " bottom=" + (slots.bottom.bid || "-"));
  } catch (e) { sdlog("build: " + e); }
}

function destroyWindow() {
  closePicker();
  closeMenu();
  teardownHost("top");
  teardownHost("bottom");
  if (rootWin) {
    sdmsg(rootWin, "setHidden:", [true]);
    sdmsg(rootWin, "removeFromSuperview");
  }
  rootWin = null; container = null; topPane = null; bottomPane = null; divider = null;
  restoreBtn = null; restoreLabel = null;
}

function applyLayout() {
  if (!container || !topPane || !bottomPane) return;
  const L = metrics();
  const inset = 6, w = Math.max(0, L.W - inset * 2);
  const topCollapsed = collapsed === "top", bottomCollapsed = collapsed === "bottom";
  const anyCollapsed = topCollapsed || bottomCollapsed;
  const th = Math.round(L.usable * ratio);

  let tf, bf, df;
  if (topCollapsed) {
    tf = [inset, L.topInset, w, 0];
    bf = [inset, L.topInset, w, L.usable + L.gap];
    df = [0, 0, 0, 0];
  } else if (bottomCollapsed) {
    tf = [inset, L.topInset, w, L.usable + L.gap];
    bf = [inset, L.topInset + L.usable + L.gap, w, 0];
    df = [0, 0, 0, 0];
  } else {
    tf = [inset, L.topInset, w, th];
    bf = [inset, L.topInset + th + L.gap, w, L.usable - th];
    df = [0, L.topInset + th, L.W, L.gap];
  }
  box = { W: L.W, H: L.H, usable: L.usable, gap: L.gap, divY: df[1] };
  restoreRect = [(L.W - 210) / 2, L.H - L.bottomInset - 54, 210, 40];

  const setf = function (v, f) { sdmsg(v, "setFrame:", [f]); };
  if (topPane) { setf(topPane, tf); sdmsg(topPane, "setHidden:", [topCollapsed]); }
  if (bottomPane) { setf(bottomPane, bf); sdmsg(bottomPane, "setHidden:", [bottomCollapsed]); }
  if (divider) { setf(divider, df); sdmsg(divider, "setHidden:", [anyCollapsed]); }
  if (restoreBtn) { setf(restoreBtn, restoreRect); sdmsg(restoreBtn, "setHidden:", [!anyCollapsed]); }
  const fTop = [0, 0, tf[2], tf[3]], fBot = [0, 0, bf[2], bf[3]];
  for (const slot of ["top", "bottom"]) {
    const h = hosts[slot];
    if (!h) continue;
    sdmsg(h.view, "setFrame:", [slot === "top" ? fTop : fBot]);
  }
  const key = [slots.top.bid, slots.bottom.bid, ratio.toFixed(3), collapsed || "-",
               String(L.gap), String(L.topInset), String(L.bottomInset)].join("|");
  if (key !== lastLogKey) {
    lastLogKey = key;
    sdlog("layout top=" + (slots.top.bid || "-") + " bottom=" + (slots.bottom.bid || "-") +
          " ratio=" + ratio.toFixed(2) + (collapsed ? " collapsed=" + collapsed : ""));
  }
  saveSession();
}

function dividerShown() { return !!divider && !collapsed; }
function inRect(x, y, r) { return !!r && x >= r[0] && x <= r[0] + r[2] && y >= r[1] && y <= r[1] + r[3]; }

// ------------------------------------------------------------------ slot actions

function setSlotBid(slot, bid) {
  slots[slot].bid = bid;
  slots[slot].name = nameFor(bid);
  mountSlot(slot);
  applyLayout();
  sdlog(slot + ": " + bid);
}
function swapSlots() {
  const t = slots.top.bid, tn = slots.top.name;
  slots.top.bid = slots.bottom.bid; slots.top.name = slots.bottom.name;
  slots.bottom.bid = t; slots.bottom.name = tn;
  mountSlot("top");
  mountSlot("bottom");
  applyLayout();
  sdlog("swapped: top=" + slots.top.bid + " bottom=" + slots.bottom.bid);
}

// ------------------------------------------------------------------ the menu (hold on the divider)

function closeMenu() {
  if (menuPanel) { try { menuPanel.removeFromSuperview(); } catch (e) {} }
  menuPanel = null;
  menuItems = [];
}
function menuItemAt(x, y) {
  for (let i = 0; i < menuItems.length; i++) if (inRect(x, y, menuItems[i].frame)) return menuItems[i];
  return null;
}
function openMenu() {
  closeMenu();
  if (!container) return;
  const L = metrics();
  const rowH = 44, pad = 6, w = 240;
  const h = SD_MENU.length * rowH + pad * 2;
  const y = sdclamp(box.divY + box.gap / 2 - h / 2, 40, Math.max(40, L.H - h - 40));
  const x = Math.round((L.W - w) / 2);
  try {
    menuPanel = sdmk("UIView", [x, y, w, h]);
    menuPanel.call("setBackgroundColor:", [sdwhite(0.10, 0.97)]);
    menuPanel.layer().setCornerRadius_(16);
    menuPanel.setClipsToBounds_(true);
    menuPanel.setUserInteractionEnabled_(true);
    container.addSubview_(menuPanel);
    for (let i = 0; i < SD_MENU.length; i++) {
      const ry = pad + i * rowH;
      const lab = makeLabel([16, ry, w - 32, rowH], SD_MENU[i][1], 16, 0.93, 1, 0);
      menuPanel.addSubview_(lab);
      menuItems.push({ id: SD_MENU[i][0], frame: [x, y + ry, w, rowH] });
    }
    sdlog("menu open");
  } catch (e) { sdlog("menu: " + e); }
}
function doMenuAction(id) {
  if (id === "swap") { swapSlots(); return; }
  if (id === "rtop") { openPicker("top"); return; }
  if (id === "rbot") { openPicker("bottom"); return; }
  if (id === "half") { ratio = 0.5; applyLayout(); sdlog("reset 50 / 50"); return; }
  if (id === "ctop") { collapsed = "top"; applyLayout(); sdlog("collapsed top"); return; }
  if (id === "cbot") { collapsed = "bottom"; applyLayout(); sdlog("collapsed bottom"); return; }
}

// ------------------------------------------------------------------ the app picker

function installedApps() {
  const out = [];
  try {
    const W = sdcls("LSApplicationWorkspace");
    if (W) {
      const ws = W.call("defaultWorkspace");
      if (ws) {
        const list = listOf(ws.allInstalledApplications());
        for (let i = 0; i < list.length && out.length < SD_PICKER_MAX; i++) {
          let bid = "";
          try { bid = String(list[i].applicationIdentifier() || ""); } catch (e) { continue; }
          if (!bid) continue;
          let name = "";
          try { name = String(list[i].localizedName() || ""); } catch (e) {}
          out.push({ bid: bid, name: name || bid });
        }
      }
    }
  } catch (e) { sdlog("picker: installed apps: " + e); }
  if (!out.length) for (let i = 0; i < SD_DEFAULT_APPS.length; i++) out.push({ bid: SD_DEFAULT_APPS[i][0], name: SD_DEFAULT_APPS[i][1] });
  out.sort(function (a, b) { return a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1; });
  return out;
}
function closePicker() {
  if (!picker) return;
  try { if (picker.panel) picker.panel.removeFromSuperview(); } catch (e) {}
  try { if (picker.dim) picker.dim.removeFromSuperview(); } catch (e) {}
  picker = null;
}
function applyPickerScroll() {
  if (!picker) return;
  try { picker.list.setFrame_([0, -picker.scroll, picker.panelW, picker.rowsH]); } catch (e) {}
}
function openPicker(slot) {
  closePicker();
  closeMenu();
  if (!container) return;
  const L = metrics();
  const items = installedApps();
  const panelW = Math.min(L.W - 24, 420);
  const panelX = Math.round((L.W - panelW) / 2);
  const panelY = 64;
  const panelH = Math.max(280, L.H - panelY - L.bottomInset - 24 - 40);
  const other = slot === "top" ? slots.bottom.bid : slots.top.bid;
  const rowsH = items.length * SD_ROW_H;
  const clipTop = 44, clipH = panelH - clipTop - 8;
  try {
    const dim = sdmk("UIView", [0, 0, L.W, L.H]);
    dim.call("setTag:", [SD_PICKER_TAG]);
    dim.setTag_(SD_PICKER_TAG);
    dim.call("setBackgroundColor:", [sdwhite(0.0, 0.55)]);
    dim.setUserInteractionEnabled_(true);
    container.addSubview_(dim);

    const panel = sdmk("UIView", [panelX, panelY, panelW, panelH]);
    panel.call("setBackgroundColor:", [sdwhite(0.10, 0.98)]);
    panel.layer().setCornerRadius_(20);
    panel.setClipsToBounds_(true);
    panel.setUserInteractionEnabled_(true);
    const title = makeLabel([16, 8, panelW - 96, 34], slot === "top" ? "Top window" : "Bottom window", 17, 0.95, 1, 0);
    panel.addSubview_(title);
    const closeLab = makeLabel([panelW - 84, 8, 68, 34], "Close", 16, 0.60, 1, 2);
    panel.addSubview_(closeLab);

    const clip = sdmk("UIView", [0, clipTop, panelW, clipH]);
    clip.setClipsToBounds_(true);
    clip.setUserInteractionEnabled_(false);
    panel.addSubview_(clip);
    const list = sdmk("UIView", [0, 0, panelW, rowsH]);
    clip.addSubview_(list);
    for (let i = 0; i < items.length; i++) {
      let t = items[i].name;
      if (items[i].bid === other) t += " (other window)";
      const lab = makeLabel([16, i * SD_ROW_H, panelW - 32, SD_ROW_H], t, 16,
        items[i].bid === slots[slot].bid ? 0.55 : 0.92, 1, 0);
      list.addSubview_(lab);
    }
    container.addSubview_(panel);
    picker = { slot: slot, items: items, scroll: 0, maxScroll: Math.max(0, rowsH - clipH),
      panel: panel, dim: dim, list: list, panelX: panelX, panelY: panelY, panelW: panelW, panelH: panelH,
      clipTop: panelY + clipTop, clipH: clipH, rowsH: rowsH,
      closeRect: [panelX + panelW - 84, panelY + 8, 68, 34] };
    applyPickerScroll();
    sdlog("picker: " + slot + ", " + items.length + " app(s)");
  } catch (e) { sdlog("picker: " + e); closePicker(); }
}
function onPickerEnd(t, x, y, tap) {
  if (!picker || !tap) return;
  if (inRect(x, y, picker.closeRect)) { closePicker(); return; }
  const insidePanel = x >= picker.panelX && x <= picker.panelX + picker.panelW &&
                      y >= picker.panelY && y <= picker.panelY + picker.panelH;
  if (!insidePanel) { closePicker(); return; }
  if (y < picker.clipTop || y > picker.clipTop + picker.clipH) return;
  const idx = Math.floor((y - picker.clipTop + picker.scroll) / SD_ROW_H);
  if (idx < 0 || idx >= picker.items.length) return;
  const chosen = picker.items[idx];
  const slot = picker.slot;
  closePicker();
  if (chosen.bid) setSlotBid(slot, chosen.bid);
}

// ------------------------------------------------------------------ touches

function touchIdOf(t) {
  try {
    const h = t.hash();
    if (h === null || h === undefined) return "";
    return String(Number(h));
  } catch (e) { return ""; }
}
function queueDrag() {
  if (dragQueued) return;
  dragQueued = true;
  after(0.035, function () {
    dragQueued = false;
    if (!touch || touch.kind !== "divider" || !touch.drag) return;
    if (pendingRatio === null) return;
    ratio = pendingRatio;
    applyLayout();
  });
}
function longPressWatch() {
  const t = touch;
  after(0.5, function () {
    if (!enabled || touch !== t || t.kind !== "divider" || t.drag || t.longFired) return;
    if (menuPanel || picker) return;
    t.longFired = true;
    openMenu();
  });
}
function onTouchBegan(tid, x, y) {
  if (touch) return;
  if (picker) {
    touch = { kind: "picker", id: tid, x: x, y: y, y0: y, scroll0: picker.scroll, moved: false };
    return;
  }
  if (menuPanel) {
    const it = menuItemAt(x, y);
    if (it) { touch = { kind: "menu", id: tid, x: x, y: y, item: it.id }; return; }
    closeMenu();
    touch = { kind: "none", id: tid, x: x, y: y };
    return;
  }
  if (collapsed && inRect(x, y, restoreRect)) {
    touch = { kind: "restore", id: tid, x: x, y: y };
    return;
  }
  if (dividerShown() && x >= 0 && x <= box.W && y >= box.divY - 10 && y <= box.divY + box.gap + 10) {
    touch = { kind: "divider", id: tid, x: x, y: y, startRatio: ratio, drag: false, longFired: false };
    longPressWatch();
    return;
  }
  touch = { kind: "none", id: tid, x: x, y: y };
}
function onTouchMoved(x, y) {
  if (!touch) return;
  if (touch.kind === "picker" && picker) {
    const dy = y - touch.y0;
    if (Math.abs(dy) > 6) touch.moved = true;
    picker.scroll = sdclamp(touch.scroll0 - dy, 0, picker.maxScroll);
    applyPickerScroll();
    return;
  }
  if (touch.kind === "divider" && !menuPanel) {
    const dx = x - touch.x, dy = y - touch.y;
    if (!touch.drag && Math.abs(dy) >= 4 && Math.abs(dy) >= Math.abs(dx) * 0.8) touch.drag = true;
    if (touch.drag) {
      pendingRatio = sdclamp(touch.startRatio + dy / Math.max(1, box.usable), SD_MIN, SD_MAX);
      queueDrag();
    }
  }
}
function onTouchEnded(x, y) {
  const t = touch;
  touch = null;
  if (!t) return;
  const dx = x - t.x, dy = y - t.y;
  const tap = Math.abs(dx) < 16 && Math.abs(dy) < 16;

  if (t.kind === "picker") { onPickerEnd(t, x, y, tap && !t.moved); return; }
  if (t.kind === "menu") {
    if (!tap) return;
    const it = menuItemAt(x, y);
    if (it && it.id === t.item) { closeMenu(); doMenuAction(it.id); }
    return;
  }
  if (t.kind === "restore") {
    if (tap) { collapsed = ""; applyLayout(); sdlog("restored both windows"); }
    return;
  }
  if (t.kind === "divider") {
    if (menuPanel) return;
    if (t.drag) {
      pendingRatio = null;
      ratio = snapRatio(sdclamp(t.startRatio + dy / Math.max(1, box.usable), SD_MIN, SD_MAX));
      applyLayout();
      return;
    }
    if (t.longFired || !tap) return;
    const now = Date.now();
    if (lastTapAt && now - lastTapAt < 430) {
      lastTapAt = 0;
      ratio = 0.5;
      applyLayout();
      sdlog("double tap: 50 / 50");
    } else {
      lastTapAt = now;
    }
  }
}
// The hook: every window's touches pass here after the window handled them; only ours are read.
function handleEvent(self, event) {
  if (!enabled || !rootWin) return;
  if (self && self.isEqual_ && !sameObject(self, rootWin)) return;
  let set = null;
  try { set = event.allTouches(); } catch (e) { return; }
  const list = listOf(set);
  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    let phase = -1;
    try { phase = Number(t.phase()); } catch (e) { continue; }
    let p = null;
    try { p = t.locationInWindow(); } catch (e) { continue; }
    if (!p || p.length < 2) continue;
    const x = sdnum(p[0], 0), y = sdnum(p[1], 0);
    const tid = touchIdOf(t);
    if (phase === 0) { onTouchBegan(tid, x, y); continue; }
    if (!touch) continue;
    if (tid && touch.id && tid !== touch.id) continue;
    if (phase === 1 || phase === 2) { onTouchMoved(x, y); continue; }
    if (phase === 4) { touch = null; continue; }
    if (phase === 3) onTouchEnded(x, y);
  }
}
function installHooks() {
  if (hooksInstalled) return;
  hooksInstalled = true;
  try {
    hook("UIWindow", "sendEvent:", function (self, orig, event) {
      orig(event);
      if (!enabled || !rootWin) return;
      try { handleEvent(self, event); } catch (e) {}
    });
  } catch (e) { sdlog("sendEvent hook: " + e); }
}

// ------------------------------------------------------------------ settings, switch

function onPrefsChanged() {
  if (!enabled) { prefSnap = readPrefs(); return; }
  const now = readPrefs();
  const old = prefSnap || now;
  prefSnap = now;
  let needRebuild = now.divider !== old.divider;
  if (now.resetLayout !== old.resetLayout) {
    clearSession();
    ratio = presetRatio(now.preset);
    collapsed = collapseKey(now.collapse);
    slots.top.bid = now.topApp; slots.top.name = nameFor(now.topApp);
    slots.bottom.bid = now.bottomApp; slots.bottom.name = nameFor(now.bottomApp);
    needRebuild = true;
  } else {
    if (now.topApp !== old.topApp) { slots.top.bid = now.topApp; slots.top.name = nameFor(now.topApp); }
    if (now.bottomApp !== old.bottomApp) { slots.bottom.bid = now.bottomApp; slots.bottom.name = nameFor(now.bottomApp); }
    if (now.preset !== old.preset) ratio = presetRatio(now.preset);
    if (now.collapse !== old.collapse) collapsed = collapseKey(now.collapse);
    if (now.swap !== old.swap) {
      const tb = slots.top.bid, tn = slots.top.name;
      slots.top.bid = slots.bottom.bid; slots.top.name = slots.bottom.name;
      slots.bottom.bid = tb; slots.bottom.name = tn;
    }
  }
  after(0.05, function () {
    if (!enabled) return;
    try {
      if (needRebuild) build();
      else {
        mountSlot("top");
        mountSlot("bottom");
        applyLayout();
      }
    } catch (e) { sdlog("prefs: " + e); }
  });
}

onSwitch(function (on) {
  enabled = !!on;
  if (!enabled) {
    destroyWindow();
    touch = null;
    pendingRatio = null;
    sdlog("off");
    return;
  }
  installHooks();
  prefSnap = readPrefs();
  ratio = presetRatio(prefSnap.preset);
  collapsed = collapseKey(prefSnap.collapse);
  slots.top.bid = prefSnap.topApp; slots.top.name = nameFor(prefSnap.topApp);
  slots.bottom.bid = prefSnap.bottomApp; slots.bottom.name = nameFor(prefSnap.bottomApp);
  restoreSession();
  after(0.55, function () {
    if (!enabled) return;
    try { build(); } catch (e) { sdlog("on: " + e); }
  });
  sdlog("on (" + (typeof device !== "undefined" ? device.model + " iOS " + device.system + " " + device.width + "x" + device.height : "?") + ")");
});

onPrefs(function () {
  try { onPrefsChanged(); } catch (e) { sdlog("prefs: " + e); }
});

sdlog("SplitScreen Duo loaded: FBSceneManager=" + !!cls("FBSceneManager") +
  " SBApplicationController=" + !!cls("SBApplicationController") +
  " LSApplicationWorkspace=" + !!cls("LSApplicationWorkspace"));
