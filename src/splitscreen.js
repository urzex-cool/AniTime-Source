// ======================================================================
// SplitScreen Duo for jinsb (iOS 27.0 - 27.2.x) - the easy-control version:
// a floating Duo pill shows and hides the split, the split itself is two
// rounded windows with a thin divider between them.
//
// How to use it:
//   - Switch the tweak on: only a small floating "Duo" pill appears (52x34,
//     a window of its own at level 2). Drag it anywhere; it snaps to the
//     left or the right edge and remembers where it was.
//   - Tap the pill: the split screen shows. Tap it again: the split hides.
//   - Tap an empty window or the "+" button in the corner of a window -> pick an app at once.
//   - The "X" button in the top-left corner of the split hides it (the pill stays).
//   - Drag the bar between the windows -> change the size (magnetic snap to 30/50/70).
//   - Double tap the bar -> back to 50 / 50.
//   - Tap "<->" on the right of the bar -> swap the two windows at once.
//   - Hold the bar (0.5 s) -> the menu (swap, replace, collapse).
// ======================================================================

const SD_WINDOW_TAG = 1397780001;
const SD_TOP_TAG = 1397780002;
const SD_BOTTOM_TAG = 1397780003;
const SD_DIVIDER_TAG = 1397780004;
const SD_GRABBER_TAG = 1397780005;
const SD_RESTORE_TAG = 1397780006;
const SD_PICKER_TAG = 1397780007;
const SD_TOGGLE_TAG = 1397780008;
const SD_CLOSE_TAG = 1397780009;
const SD_DEFAULTS_KEY = "com.jinsb.splitscreen.session.v1";
const SD_TOGGLE_KEY = "com.jinsb.splitscreen.toggle.v1";

const SD_MIN = 0.22;
const SD_MAX = 0.78;
const SD_SNAP_TOL = 0.045;
const SD_DIVIDER_H = 22;
const SD_ROW_H = 48;
const SD_PICKER_MAX = 300;
const SD_TOGGLE_W = 52;
const SD_TOGGLE_H = 34;
const SD_CLOSE_SIZE = 36;
const SD_TOUCH_LOG_MAX = 30;

const SD_DEFAULT_TOP = "com.apple.MobileSMS";
const SD_DEFAULT_BOTTOM = "ph.telegra.Telegraph";

const SD_DEFAULT_APPS = [
  ["com.apple.MobileSMS", "Messages"],
  ["ph.telegra.Telegraph", "Telegram"],
  ["com.apple.mobilesafari", "Safari"],
  ["com.apple.mobilenotes", "Notes"],
  ["com.apple.mobilecal", "Calendar"],
  ["com.apple.mobilemail", "Mail"],
  ["com.apple.Maps", "Maps"],
  ["com.apple.DocumentsApp", "Files"],
  ["com.apple.Preferences", "Settings"]
];

const SD_MENU = [
  ["swap", "<->  Swap"],
  ["rtop", "^  Replace top"],
  ["rbot", "v  Replace bottom"],
  ["half", "=  Reset 50 / 50"],
  ["ctop", "Collapse top"],
  ["cbot", "Collapse bottom"]
];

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
    if (typeof m === "function") {
      try { return m.apply(obj, a); } catch (e) { sdlog("sdmsgs " + order[i] + ": " + e); }
    }
  }
  try {
    const c = obj.call;
    if (typeof c === "function") return c.apply(obj, [sel].concat(a));
  } catch (e) { sdlog("sdmsgs .call: " + e); }
  return null;
}

function sdcls(name) { try { const c = cls(name); return c || null; } catch (e) { return null; } }

function sdmk(clsName, frame) {
  const C = sdcls(clsName);
  if (!C) { sdlog(clsName + " is not here"); return null; }
  try {
    const a = C.alloc();
    if (!a) return null;
    return a.initWithFrame_(frame) || null;
  } catch (e) { sdlog(clsName + ": " + e); return null; }
}

function sdwhite(w, a) { return sdmsg(sdcls("UIColor"), "colorWithWhite:alpha:", [w, a]); }
function sdfont(size) { return sdmsg(sdcls("UIFont"), "systemFontOfSize:", [size]); }

// The tag of a view or a window: a jinsb proxy answers obj.tag() and .call("tag"), the stand-in
// of the checks has it as a plain number.
function tagOf(w) {
  if (!w) return 0;
  try {
    const d = w.tag;
    if (typeof d === "number") return d;
    if (typeof d === "function") return Number(d.call(w)) || 0;
  } catch (e) { sdlog("tagOf: " + e); }
  try {
    const m = sdmsg(w, "tag");
    if (typeof m === "number" || (typeof m === "string" && m !== "")) return Number(m) || 0;
  } catch (e) { sdlog("tagOf msg: " + e); }
  return 0;
}

let enabled = false;
let switchSeen = false;
let rootWin = null, container = null, topPane = null, bottomPane = null;
let divider = null, swapBtn = null, topPickBtn = null, bottomPickBtn = null;
let restoreBtn = null, restoreLabel = null, closeBtn = null;
let toggleWin = null, togglePill = null;
let toggleFrame = [0, 0, SD_TOGGLE_W, SD_TOGGLE_H];
let splitShown = false;
let menuPanel = null, menuItems = [];
let picker = null;

let slots = { top: { bid: "", name: "" }, bottom: { bid: "", name: "" } };
let hosts = { top: null, bottom: null };
let ratio = 0.5;
let collapsed = "";
let box = { W: 0, H: 0, usable: 0, gap: 0, divY: 0 };

let restoreRect = [0, 0, 0, 0];
let swapRect = [0, 0, 0, 0];
let topPickRect = [0, 0, 0, 0];
let bottomPickRect = [0, 0, 0, 0];
let closeRect = [0, 0, 0, 0];

let touch = null;
let dragQueued = false;
let pendingRatio = null;
let lastTapAt = 0;
let prefSnap = null;
let hooksInstalled = false;
let touchLogs = 0;

function sdlog(s) { log("[SplitScreen] " + s); }
function sdnum(v, d) { const n = Number(v); return isFinite(n) ? n : d; }
function sdclamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
function prefStr(k, d) { const v = pref(k); return (v === null || v === undefined) ? d : String(v); }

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
      for (let i = 0; i < n; i++) {
        const o = sdmsg(x, "objectAtIndex:", [i]);
        if (o) out.push(o);
      }
      if (out.length) return out;
    }
  }
  return [];
}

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
  return bid || "Pick an app";
}

function readPrefs() {
  return {
    topApp: prefStr("topApp", SD_DEFAULT_TOP).trim() || SD_DEFAULT_TOP,
    bottomApp: prefStr("bottomApp", SD_DEFAULT_BOTTOM).trim() || SD_DEFAULT_BOTTOM,
    preset: prefStr("preset", "50/50"),
    collapse: prefStr("collapse", "None"),
    swap: !!pref("swap"),
    gap: sdclamp(sdnum(pref("gap"), SD_DIVIDER_H), 14, 40),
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
  return {
    W: W, H: H, gap: gap, topInset: topInset, bottomInset: bottomInset,
    usable: Math.max(120, H - topInset - bottomInset - gap)
  };
}

// ------------------------------------------------------------------ session

function defaults() { return sdmsg(sdcls("NSUserDefaults"), "standardUserDefaults"); }
function saveSession() {
  const d = defaults();
  if (!d) return;
  try {
    d.setObject_forKey_({
      top: slots.top.bid || "", bottom: slots.bottom.bid || "",
      ratio: ratio, collapsed: collapsed || ""
    }, SD_DEFAULTS_KEY);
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

// ------------------------------------------------------------------ the Duo pill

function defaultToggleFrame(L) {
  return [L.W - SD_TOGGLE_W - 6, Math.round(L.H / 2 - SD_TOGGLE_H / 2), SD_TOGGLE_W, SD_TOGGLE_H];
}
function loadToggleFrame(L) {
  const d = defaults();
  if (!d) return null;
  try {
    const o = d.objectForKey_(SD_TOGGLE_KEY);
    if (o && typeof o === "object" && !Array.isArray(o)) {
      const x = Number(o.x), y = Number(o.y);
      if (isFinite(x) && isFinite(y)) {
        return [sdclamp(x, 0, Math.max(0, L.W - SD_TOGGLE_W)), sdclamp(y, 0, Math.max(0, L.H - SD_TOGGLE_H)), SD_TOGGLE_W, SD_TOGGLE_H];
      }
    }
  } catch (e) { sdlog("loadToggleFrame: " + e); }
  return null;
}
function saveToggleFrame() {
  const d = defaults();
  if (!d) return;
  try {
    d.setObject_forKey_({ x: toggleFrame[0], y: toggleFrame[1] }, SD_TOGGLE_KEY);
  } catch (e) { sdlog("saveToggleFrame: " + e); }
}

function makeToggleWindow() {
  const winCls = sdcls("UIWindow");
  const ws = activeWindowScene();
  if (ws && winCls) {
    try {
      const w = winCls.alloc().initWithWindowScene_(ws);
      if (w) { sdmsg(w, "setFrame:", [toggleFrame]); return w; }
    } catch (e) { sdlog("toggle windowScene: " + e); }
  }
  return sdmk("UIWindow", toggleFrame);
}

function createToggle() {
  destroyToggle();
  const L = metrics();
  toggleFrame = loadToggleFrame(L) || defaultToggleFrame(L);
  try {
    toggleWin = makeToggleWindow();
    if (!toggleWin) { sdlog("toggle: no window"); return; }
    sdmsg(toggleWin, "setTag:", [SD_TOGGLE_TAG]);
    sdmsg(toggleWin, "setWindowLevel:", [2]);
    sdmsg(toggleWin, "setBackgroundColor:", [sdwhite(0.0, 0.0)]);
    togglePill = sdmk("UIView", [0, 0, SD_TOGGLE_W, SD_TOGGLE_H]);
    sdmsg(togglePill, "setBackgroundColor:", [sdwhite(0.12, 0.72)]);
    sdmsg(sdmsg(togglePill, "layer"), "setCornerRadius:", [SD_TOGGLE_H / 2]);
    sdmsg(togglePill, "setClipsToBounds:", [true]);
    sdmsg(togglePill, "setUserInteractionEnabled:", [true]);
    sdmsg(togglePill, "addSubview:", [makeLabel([0, 0, SD_TOGGLE_W, SD_TOGGLE_H], "Duo", 13, 0.96, 1, 1)]);
    sdmsg(toggleWin, "addSubview:", [togglePill]);
    sdmsg(toggleWin, "setHidden:", [false]);
    sdlog("toggle pill at " + Math.round(toggleFrame[0]) + "," + Math.round(toggleFrame[1]));
  } catch (e) { sdlog("createToggle: " + e); }
}

function destroyToggle() {
  if (toggleWin) {
    sdmsg(toggleWin, "setHidden:", [true]);
    sdmsg(toggleWin, "removeFromSuperview");
  }
  toggleWin = null; togglePill = null;
}

function moveToggle(x, y) {
  const L = metrics();
  toggleFrame = [
    sdclamp(x, 0, Math.max(0, L.W - SD_TOGGLE_W)),
    sdclamp(y, 0, Math.max(0, L.H - SD_TOGGLE_H)),
    SD_TOGGLE_W, SD_TOGGLE_H
  ];
  if (toggleWin) sdmsg(toggleWin, "setFrame:", [toggleFrame]);
}

function snapToggle() {
  const L = metrics();
  const mid = toggleFrame[0] + SD_TOGGLE_W / 2;
  const x = mid < L.W / 2 ? 6 : Math.max(6, L.W - SD_TOGGLE_W - 6);
  const y = sdclamp(toggleFrame[1], 6, Math.max(6, L.H - SD_TOGGLE_H - 6));
  toggleFrame = [x, y, SD_TOGGLE_W, SD_TOGGLE_H];
  if (toggleWin) sdmsg(toggleWin, "setFrame:", [toggleFrame]);
  saveToggleFrame();
}

function showSplit() {
  if (!enabled) return;
  if (!rootWin) build();
  if (!rootWin) return;
  sdmsg(rootWin, "setHidden:", [false]);
  splitShown = true;
  sdlog("split shown");
}
function hideSplit() {
  closePicker();
  closeMenu();
  if (rootWin) sdmsg(rootWin, "setHidden:", [true]);
  splitShown = false;
  sdlog("split hidden");
}
function toggleSplit() {
  if (splitShown) hideSplit();
  else showSplit();
}

// ------------------------------------------------------------------ windowScene & FBScene

function activeWindowScene() {
  try {
    const appCls = sdcls("UIApplication");
    const app = appCls ? sdmsg(appCls, "sharedApplication") : null;
    if (!app) return null;
    const scenes = listOf(sdmsg(app, "connectedScenes"));
    for (let i = 0; i < scenes.length; i++) {
      if (scenes[i] && Number(sdmsg(scenes[i], "activationState")) === 0) return scenes[i];
    }
    return scenes.length ? scenes[0] : null;
  } catch (e) { return null; }
}

function sceneManager() {
  const c = sdcls("FBSceneManager");
  return c ? sdmsg(c, "sharedInstance") : null;
}

function sceneMatchesBundleID(scene, bid) {
  if (!scene || !bid) return false;
  let id = "", sb = "";
  try { id = String(sdmsg(scene, "identifier") || ""); } catch (e) {}
  try { sb = String(sdmsg(scene, "bundleIdentifier") || ""); } catch (e) {}
  if (id === bid || sb === bid) return true;
  if (id.indexOf("sceneID:" + bid) >= 0) return true;
  if (id.indexOf(bid) >= 0 && id.indexOf("com.jinsb.splitscreen") < 0) return true;
  return false;
}

function sceneByIdentifier(sm, bid) {
  try {
    const list = listOf(sdmsg(sm, "scenes"));
    for (let i = 0; i < list.length; i++) {
      if (sceneMatchesBundleID(list[i], bid)) return list[i];
    }
  } catch (e) {}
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
  } catch (e) {}
  return sceneByIdentifier(sm, bid);
}

function makeHost(slot, bid) {
  if (!bid) return null;
  try {
    const appCtlCls = sdcls("SBApplicationController");
    const appCtl = appCtlCls ? sdmsg(appCtlCls, "sharedInstance") : null;
    const app = appCtl ? sdmsg(appCtl, "applicationWithBundleIdentifier:", [bid]) : null;
    const sm = sceneManager();
    if (!app || !sm) return null;

    const sceneID = "com.jinsb.splitscreen.host." + slot + "." + bid;
    let scene = sdmsg(sm, "sceneWithIdentifier:", [sceneID]) ||
                sdmsg(sm, "sceneWithIdentifier:", [bid]) ||
                sceneByIdentifier(sm, bid) ||
                sdmsgs(app, "_scene") ||
                sdmsgs(app, "mainScene") ||
                makeScene(sm, app, bid);
    if (!scene) { sdlog(slot + ": no FBScene for " + bid); return null; }

    const pm = sdmsgs(scene, "uiPresentationManager");
    const presenter = pm ? sdmsgs(pm, "createPresenterWithIdentifier:", [sceneID]) : null;
    if (!presenter) return null;
    sdmsgs(presenter, "activate");
    const view = sdmsgs(presenter, "presentationView");
    if (!view) { sdmsg(presenter, "invalidate"); return null; }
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
  sdmsg(p, "setBackgroundColor:", [sdwhite(0.09, 0.98)]);
  sdmsg(sdmsg(p, "layer"), "setCornerRadius:", [32]);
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

function makePillButton(text, size) {
  const v = sdmk("UIView", [0, 0, 32, 26]);
  sdmsg(v, "setBackgroundColor:", [sdwhite(0.18, 0.88)]);
  sdmsg(sdmsg(v, "layer"), "setCornerRadius:", [13]);
  sdmsg(v, "setClipsToBounds:", [true]);
  sdmsg(v, "setUserInteractionEnabled:", [true]);
  const l = makeLabel([0, 0, 32, 26], text, size, 0.96, 1, 1);
  sdmsg(v, "addSubview:", [l]);
  return v;
}

function makeFallback(slot, bid) {
  const v = sdmk("UIView", [0, 0, 320, 260]);
  sdmsg(v, "setBackgroundColor:", [sdwhite(0.08, 0.98)]);
  const title = makeLabel([20, 60, 280, 30], nameFor(bid), 20, 0.96, 1, 1);
  const sub = makeLabel([20, 94, 280, 44], "Tap here to pick an app\nor open the app once", 14, 0.65, 0.95, 1);
  sdmsg(sub, "setNumberOfLines:", [2]);
  const btn = sdmk("UIView", [70, 152, 180, 40]);
  sdmsg(btn, "setBackgroundColor:", [sdwhite(0.95, 1)]);
  sdmsg(sdmsg(btn, "layer"), "setCornerRadius:", [20]);
  sdmsg(btn, "addSubview:", [makeLabel([0, 0, 180, 40], "Pick an app", 14, 0.08, 1, 1)]);
  sdmsg(v, "addSubview:", [title]);
  sdmsg(v, "addSubview:", [sub]);
  sdmsg(v, "addSubview:", [btn]);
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
    sdlog(slot + ": hosting " + s.bid + " (live scene)");
  } else {
    const fb = makeFallback(slot, s.bid);
    hosts[slot] = { view: fb, presenter: null, fallback: true };
    sdmsg(pane, "addSubview:", [fb]);
    sdlog(slot + ": fallback for " + s.bid);
  }
  const pickBtn = slot === "top" ? topPickBtn : bottomPickBtn;
  if (pickBtn) sdmsg(container, "bringSubviewToFront:", [pickBtn]);
}

function hideEarlierRuns() {
  let wins = [];
  try { wins = views("UIWindow") || []; } catch (e) { sdlog("views: " + e); return; }
  for (let i = 0; i < wins.length; i++) {
    const w = wins[i];
    if (sameObject(w, rootWin) || sameObject(w, toggleWin)) continue;
    const tg = tagOf(w);
    if (tg === SD_WINDOW_TAG || tg === SD_TOGGLE_TAG) {
      try { sdmsg(w, "setHidden:", [true]); } catch (e) { sdlog("hide earlier: " + e); }
    }
  }
}

function makeRootWindow(L) {
  const winCls = sdcls("UIWindow");
  const ws = activeWindowScene();
  if (ws && winCls) {
    try {
      const w = winCls.alloc().initWithWindowScene_(ws);
      if (w) {
        sdmsg(w, "setFrame:", [[0, 0, L.W, L.H]]);
        return w;
      }
    } catch (e) { sdlog("root windowScene: " + e); }
  }
  return sdmk("UIWindow", [0, 0, L.W, L.H]);
}

function build() {
  destroyWindow();
  const L = metrics();
  try {
    rootWin = makeRootWindow(L);
    if (!rootWin) return;
    sdmsg(rootWin, "setTag:", [SD_WINDOW_TAG]);
    sdmsg(rootWin, "setWindowLevel:", [1]);
    sdmsg(rootWin, "setBackgroundColor:", [sdwhite(0.0, 0.92)]);
    container = sdmk("UIView", [0, 0, L.W, L.H]);
    sdmsg(rootWin, "addSubview:", [container]);
    hideEarlierRuns();

    topPane = makePane(SD_TOP_TAG);
    bottomPane = makePane(SD_BOTTOM_TAG);
    sdmsg(container, "addSubview:", [topPane]);
    sdmsg(container, "addSubview:", [bottomPane]);

    // The divider with the grabber bar and the "<->" button, one tap away.
    divider = sdmk("UIView", [0, 0, L.W, L.gap]);
    sdmsg(divider, "setTag:", [SD_DIVIDER_TAG]);
    sdmsg(divider, "setBackgroundColor:", [sdwhite(0.0, 0.0)]);
    sdmsg(divider, "setUserInteractionEnabled:", [true]);
    const g = sdmk("UIView", [(L.W - 46) / 2, Math.max(0, (L.gap - 5) / 2), 46, Math.min(5, L.gap)]);
    sdmsg(g, "setTag:", [SD_GRABBER_TAG]);
    sdmsg(g, "setBackgroundColor:", [sdwhite(0.75, 0.95)]);
    sdmsg(g, "setUserInteractionEnabled:", [false]);
    sdmsg(sdmsg(g, "layer"), "setCornerRadius:", [2.5]);
    sdmsg(divider, "addSubview:", [g]);
    sdmsg(container, "addSubview:", [divider]);

    swapBtn = makePillButton("<->", 14);
    sdmsg(container, "addSubview:", [swapBtn]);

    // The quick app-pick buttons of the two windows (one tap).
    topPickBtn = makePillButton("+", 17);
    bottomPickBtn = makePillButton("+", 17);
    sdmsg(container, "addSubview:", [topPickBtn]);
    sdmsg(container, "addSubview:", [bottomPickBtn]);

    restoreBtn = sdmk("UIView", [0, 0, 220, 40]);
    sdmsg(restoreBtn, "setTag:", [SD_RESTORE_TAG]);
    sdmsg(restoreBtn, "setBackgroundColor:", [sdwhite(0.95, 1)]);
    sdmsg(sdmsg(restoreBtn, "layer"), "setCornerRadius:", [20]);
    restoreLabel = makeLabel([0, 0, 220, 40], "Restore second window", 15, 0.08, 1, 1);
    sdmsg(restoreBtn, "addSubview:", [restoreLabel]);
    sdmsg(container, "addSubview:", [restoreBtn]);

    // The "X" button in the top-left corner: hides the split, the Duo pill stays.
    closeBtn = sdmk("UIView", [0, 0, SD_CLOSE_SIZE, SD_CLOSE_SIZE]);
    sdmsg(closeBtn, "setTag:", [SD_CLOSE_TAG]);
    sdmsg(closeBtn, "setBackgroundColor:", [sdwhite(0.16, 0.86)]);
    sdmsg(sdmsg(closeBtn, "layer"), "setCornerRadius:", [SD_CLOSE_SIZE / 2]);
    sdmsg(closeBtn, "setClipsToBounds:", [true]);
    sdmsg(closeBtn, "setUserInteractionEnabled:", [true]);
    sdmsg(closeBtn, "addSubview:", [makeLabel([0, 0, SD_CLOSE_SIZE, SD_CLOSE_SIZE], "X", 15, 0.96, 1, 1)]);
    sdmsg(container, "addSubview:", [closeBtn]);

    sdmsg(rootWin, "setHidden:", [false]);
    splitShown = true;
    mountSlot("top");
    mountSlot("bottom");
    applyLayout();
    sdlog("split built: top=" + slots.top.bid + " bottom=" + slots.bottom.bid);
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
  rootWin = null; container = null; topPane = null; bottomPane = null;
  divider = null; swapBtn = null; topPickBtn = null; bottomPickBtn = null;
  restoreBtn = null; restoreLabel = null; closeBtn = null;
  closeRect = [0, 0, 0, 0];
  splitShown = false;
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
  restoreRect = [(L.W - 220) / 2, L.H - L.bottomInset - 54, 220, 40];
  swapRect = [L.W - 50, df[1] + Math.round((L.gap - 26) / 2), 34, 26];
  topPickRect = [L.W - 50, tf[1] + 10, 32, 26];
  bottomPickRect = [L.W - 50, bf[1] + 10, 32, 26];
  closeRect = [12, L.topInset + 8, SD_CLOSE_SIZE, SD_CLOSE_SIZE];

  sdmsg(topPane, "setFrame:", [tf]);
  sdmsg(topPane, "setHidden:", [topCollapsed]);
  sdmsg(bottomPane, "setFrame:", [bf]);
  sdmsg(bottomPane, "setHidden:", [bottomCollapsed]);
  if (divider) { sdmsg(divider, "setFrame:", [df]); sdmsg(divider, "setHidden:", [anyCollapsed]); }
  if (swapBtn) { sdmsg(swapBtn, "setFrame:", [swapRect]); sdmsg(swapBtn, "setHidden:", [anyCollapsed]); }
  if (topPickBtn) { sdmsg(topPickBtn, "setFrame:", [topPickRect]); sdmsg(topPickBtn, "setHidden:", [topCollapsed]); }
  if (bottomPickBtn) { sdmsg(bottomPickBtn, "setFrame:", [bottomPickRect]); sdmsg(bottomPickBtn, "setHidden:", [bottomCollapsed]); }
  if (restoreBtn) { sdmsg(restoreBtn, "setFrame:", [restoreRect]); sdmsg(restoreBtn, "setHidden:", [!anyCollapsed]); }
  if (closeBtn) sdmsg(closeBtn, "setFrame:", [closeRect]);

  if (hosts.top) sdmsg(hosts.top.view, "setFrame:", [[0, 0, tf[2], tf[3]]]);
  if (hosts.bottom) sdmsg(hosts.bottom.view, "setFrame:", [[0, 0, bf[2], bf[3]]]);
  saveSession();
}

function inRect(x, y, r) { return !!r && x >= r[0] && x <= r[0] + r[2] && y >= r[1] && y <= r[1] + r[3]; }

function setSlotBid(slot, bid) {
  slots[slot].bid = bid;
  slots[slot].name = nameFor(bid);
  mountSlot(slot);
  applyLayout();
}

function swapSlots() {
  const t = slots.top.bid, tn = slots.top.name;
  slots.top.bid = slots.bottom.bid; slots.top.name = slots.bottom.name;
  slots.bottom.bid = t; slots.bottom.name = tn;
  mountSlot("top");
  mountSlot("bottom");
  applyLayout();
}

// ------------------------------------------------------------------ menu

function closeMenu() {
  if (menuPanel) { try { menuPanel.removeFromSuperview(); } catch (e) {} }
  menuPanel = null; menuItems = [];
}
function menuItemAt(x, y) {
  for (let i = 0; i < menuItems.length; i++) if (inRect(x, y, menuItems[i].frame)) return menuItems[i];
  return null;
}
function openMenu() {
  closeMenu();
  if (!container) return;
  const L = metrics(), rowH = 44, pad = 6, w = 240;
  const h = SD_MENU.length * rowH + pad * 2;
  const y = sdclamp(box.divY + box.gap / 2 - h / 2, 40, Math.max(40, L.H - h - 40));
  const x = Math.round((L.W - w) / 2);
  menuPanel = sdmk("UIView", [x, y, w, h]);
  sdmsg(menuPanel, "setBackgroundColor:", [sdwhite(0.10, 0.97)]);
  sdmsg(sdmsg(menuPanel, "layer"), "setCornerRadius:", [18]);
  sdmsg(menuPanel, "setClipsToBounds:", [true]);
  sdmsg(container, "addSubview:", [menuPanel]);
  for (let i = 0; i < SD_MENU.length; i++) {
    const ry = pad + i * rowH;
    sdmsg(menuPanel, "addSubview:", [makeLabel([16, ry, w - 32, rowH], SD_MENU[i][1], 16, 0.95, 1, 0)]);
    menuItems.push({ id: SD_MENU[i][0], frame: [x, y + ry, w, rowH] });
  }
}
function doMenuAction(id) {
  if (id === "swap") { swapSlots(); return; }
  if (id === "rtop") { openPicker("top"); return; }
  if (id === "rbot") { openPicker("bottom"); return; }
  if (id === "half") { ratio = 0.5; applyLayout(); return; }
  if (id === "ctop") { collapsed = "top"; applyLayout(); return; }
  if (id === "cbot") { collapsed = "bottom"; applyLayout(); return; }
}

// ------------------------------------------------------------------ app picker

function installedApps() {
  const out = [];
  const seen = {};
  try {
    const W = sdcls("LSApplicationWorkspace");
    const ws = W ? sdmsg(W, "defaultWorkspace") : null;
    const list = ws ? listOf(sdmsg(ws, "allInstalledApplications")) : [];
    for (let i = 0; i < list.length; i++) {
      let bid = "";
      try { bid = String(sdmsg(list[i], "applicationIdentifier") || ""); } catch (e) { continue; }
      if (!bid || seen[bid]) continue;
      seen[bid] = true;
      let name = "";
      try { name = String(sdmsg(list[i], "localizedName") || ""); } catch (e) {}
      out.push({ bid: bid, name: name || bid });
    }
  } catch (e) { sdlog("installedApps: " + e); }
  if (!out.length) {
    for (let i = 0; i < SD_DEFAULT_APPS.length; i++) {
      out.push({ bid: SD_DEFAULT_APPS[i][0], name: SD_DEFAULT_APPS[i][1] });
    }
  }
  out.sort(function (a, b) { return a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1; });
  return out.length > SD_PICKER_MAX ? out.slice(0, SD_PICKER_MAX) : out;
}
function closePicker() {
  if (!picker) return;
  try { if (picker.panel) picker.panel.removeFromSuperview(); } catch (e) {}
  try { if (picker.dim) picker.dim.removeFromSuperview(); } catch (e) {}
  picker = null;
}
function applyPickerScroll() {
  if (picker) sdmsg(picker.list, "setFrame:", [[0, -picker.scroll, picker.panelW, picker.rowsH]]);
}
function openPicker(slot) {
  closePicker(); closeMenu();
  if (!container) return;
  const L = metrics(), items = installedApps();
  const panelW = Math.min(L.W - 24, 420), panelX = Math.round((L.W - panelW) / 2);
  const panelY = 72, panelH = Math.max(300, L.H - panelY - L.bottomInset - 28);
  const other = slot === "top" ? slots.bottom.bid : slots.top.bid;
  const rowsH = items.length * SD_ROW_H, clipTop = 48, clipH = panelH - clipTop - 10;

  const dim = sdmk("UIView", [0, 0, L.W, L.H]);
  sdmsg(dim, "setTag:", [SD_PICKER_TAG]);
  sdmsg(dim, "setBackgroundColor:", [sdwhite(0.0, 0.58)]);
  sdmsg(container, "addSubview:", [dim]);

  const panel = sdmk("UIView", [panelX, panelY, panelW, panelH]);
  sdmsg(panel, "setBackgroundColor:", [sdwhite(0.11, 0.98)]);
  sdmsg(sdmsg(panel, "layer"), "setCornerRadius:", [24]);
  sdmsg(panel, "setClipsToBounds:", [true]);
  sdmsg(panel, "addSubview:", [makeLabel([18, 8, panelW - 100, 36], slot === "top" ? "Top window" : "Bottom window", 18, 0.96, 1, 0)]);
  sdmsg(panel, "addSubview:", [makeLabel([panelW - 88, 8, 70, 36], "Done", 16, 0.72, 1, 2)]);

  const clip = sdmk("UIView", [0, clipTop, panelW, clipH]);
  sdmsg(clip, "setClipsToBounds:", [true]);
  sdmsg(panel, "addSubview:", [clip]);
  const list = sdmk("UIView", [0, 0, panelW, rowsH]);
  sdmsg(clip, "addSubview:", [list]);
  for (let i = 0; i < items.length; i++) {
    let t = items[i].name;
    if (items[i].bid === other) t += "  (other window)";
    sdmsg(list, "addSubview:", [makeLabel([18, i * SD_ROW_H, panelW - 36, SD_ROW_H], t, 16, items[i].bid === slots[slot].bid ? 0.55 : 0.94, 1, 0)]);
  }
  sdmsg(container, "addSubview:", [panel]);
  picker = {
    slot: slot, items: items, scroll: 0, maxScroll: Math.max(0, rowsH - clipH),
    panel: panel, dim: dim, list: list, panelX: panelX, panelY: panelY, panelW: panelW, panelH: panelH,
    clipTop: panelY + clipTop, clipH: clipH, rowsH: rowsH,
    closeRect: [panelX + panelW - 88, panelY + 8, 70, 36]
  };
  applyPickerScroll();
}

// ------------------------------------------------------------------ touches

function touchIdOf(t) {
  try { const h = t.hash(); return h === null || h === undefined ? "" : String(Number(h)); } catch (e) { return ""; }
}
function queueDrag() {
  if (dragQueued) return;
  dragQueued = true;
  after(0.03, function () {
    dragQueued = false;
    if (!touch || touch.kind !== "divider" || !touch.drag || pendingRatio === null) return;
    ratio = pendingRatio;
    applyLayout();
  });
}
function longPressWatch() {
  const t = touch;
  after(0.5, function () {
    if (!enabled || touch !== t || t.kind !== "divider" || t.drag || t.longFired || menuPanel || picker) return;
    t.longFired = true;
    openMenu();
  });
}
function onTouchBegan(tag, tid, x, y) {
  if (touch) return;
  if (tag === SD_TOGGLE_TAG) {
    // Screen coordinates of the finger: the window origin plus the location inside the window.
    touch = {
      kind: "toggle", id: tid, x: x, y: y,
      sx: toggleFrame[0] + x, sy: toggleFrame[1] + y,
      fx: toggleFrame[0], fy: toggleFrame[1], moved: false
    };
    return;
  }
  if (picker) { touch = { kind: "picker", id: tid, x: x, y: y, y0: y, scroll0: picker.scroll, moved: false }; return; }
  if (menuPanel) {
    const it = menuItemAt(x, y);
    if (it) { touch = { kind: "menu", id: tid, x: x, y: y, item: it.id }; return; }
    closeMenu(); touch = { kind: "none", id: tid, x: x, y: y }; return;
  }
  if (inRect(x, y, closeRect)) { touch = { kind: "close", id: tid, x: x, y: y }; return; }
  if (collapsed && inRect(x, y, restoreRect)) { touch = { kind: "restore", id: tid, x: x, y: y }; return; }
  if (!collapsed && inRect(x, y, swapRect)) { touch = { kind: "swap", id: tid, x: x, y: y }; return; }
  if (collapsed !== "top" && inRect(x, y, topPickRect)) { touch = { kind: "pickTop", id: tid, x: x, y: y }; return; }
  if (collapsed !== "bottom" && inRect(x, y, bottomPickRect)) { touch = { kind: "pickBottom", id: tid, x: x, y: y }; return; }
  if (!collapsed && x >= 0 && x <= box.W && y >= box.divY - 12 && y <= box.divY + box.gap + 12) {
    touch = { kind: "divider", id: tid, x: x, y: y, startRatio: ratio, drag: false, longFired: false };
    longPressWatch();
    return;
  }
  // A tap on the fallback card opens the app picker at once.
  if (hosts.top && hosts.top.fallback && collapsed !== "top" && y >= 0 && y < box.divY) {
    touch = { kind: "pickTop", id: tid, x: x, y: y }; return;
  }
  if (hosts.bottom && hosts.bottom.fallback && collapsed !== "bottom" && y > box.divY + box.gap) {
    touch = { kind: "pickBottom", id: tid, x: x, y: y }; return;
  }
  touch = { kind: "none", id: tid, x: x, y: y };
}
function onTouchMoved(tag, x, y) {
  if (!touch) return;
  if (touch.kind === "toggle") {
    const cx = toggleFrame[0] + x, cy = toggleFrame[1] + y;
    const nx = touch.fx + (cx - touch.sx), ny = touch.fy + (cy - touch.sy);
    if (Math.abs(nx - touch.fx) >= 4 || Math.abs(ny - touch.fy) >= 4) touch.moved = true;
    if (touch.moved) moveToggle(nx, ny);
    return;
  }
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
function onTouchEnded(tag, x, y) {
  const t = touch; touch = null;
  if (!t) return;
  if (t.kind === "toggle") {
    if (!t.moved) { toggleSplit(); return; }
    snapToggle();
    return;
  }
  const tap = Math.abs(x - t.x) < 16 && Math.abs(y - t.y) < 16;

  if (t.kind === "picker") {
    if (!picker || !tap || t.moved) return;
    if (inRect(x, y, picker.closeRect)) { closePicker(); return; }
    const inside = x >= picker.panelX && x <= picker.panelX + picker.panelW && y >= picker.panelY && y <= picker.panelY + picker.panelH;
    if (!inside) { closePicker(); return; }
    if (y < picker.clipTop || y > picker.clipTop + picker.clipH) return;
    const idx = Math.floor((y - picker.clipTop + picker.scroll) / SD_ROW_H);
    if (idx >= 0 && idx < picker.items.length) {
      const chosen = picker.items[idx], slot = picker.slot;
      closePicker();
      if (chosen.bid) setSlotBid(slot, chosen.bid);
    }
    return;
  }
  if (t.kind === "menu" && tap) {
    const it = menuItemAt(x, y);
    if (it && it.id === t.item) { closeMenu(); doMenuAction(it.id); }
    return;
  }
  if (t.kind === "close" && tap) { hideSplit(); return; }
  if (t.kind === "restore" && tap) { collapsed = ""; applyLayout(); return; }
  if (t.kind === "swap" && tap) { swapSlots(); return; }
  if (t.kind === "pickTop" && tap) { openPicker("top"); return; }
  if (t.kind === "pickBottom" && tap) { openPicker("bottom"); return; }
  if (t.kind === "divider" && !menuPanel) {
    if (t.drag) {
      pendingRatio = null;
      ratio = snapRatio(sdclamp(t.startRatio + (y - t.y) / Math.max(1, box.usable), SD_MIN, SD_MAX));
      applyLayout();
      return;
    }
    if (t.longFired || !tap) return;
    const now = Date.now();
    if (lastTapAt && now - lastTapAt < 430) { lastTapAt = 0; ratio = 0.5; applyLayout(); }
    else lastTapAt = now;
  }
}

function handleEvent(self, event) {
  if (!enabled) return;
  // Only our two windows: the Duo pill (SD_TOGGLE_TAG) and the split screen (SD_WINDOW_TAG).
  const tag = tagOf(self);
  if (tag !== SD_TOGGLE_TAG && tag !== SD_WINDOW_TAG) return;
  let list = [];
  try { list = listOf(event.allTouches()); } catch (e) { sdlog("allTouches: " + e); return; }
  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    let phase = -1, p = null;
    try { phase = Number(t.phase()); } catch (e) { sdlog("touch phase: " + e); continue; }
    try { p = t.locationInWindow(); } catch (e) { sdlog("touch location: " + e); continue; }
    if (!p || p.length < 2) continue;
    const x = sdnum(p[0], 0), y = sdnum(p[1], 0), tid = touchIdOf(t);
    if (touchLogs < SD_TOUCH_LOG_MAX) {
      touchLogs++;
      sdlog("touch " + Math.round(x) + "," + Math.round(y) + " phase=" + phase + " tag=" + tag);
    }
    if (phase === 0) { onTouchBegan(tag, tid, x, y); continue; }
    if (!touch || (tid && touch.id && tid !== touch.id)) continue;
    if (phase === 1 || phase === 2) onTouchMoved(tag, x, y);
    else if (phase === 4) touch = null;
    else if (phase === 3) onTouchEnded(tag, x, y);
  }
}

function installHooks() {
  if (hooksInstalled) return;
  hooksInstalled = true;
  try {
    hook("UIWindow", "sendEvent:", function (self, orig, event) {
      try { orig(event); } catch (e) { sdlog("orig sendEvent: " + e); }
      if (!enabled) return;
      try { handleEvent(self, event); } catch (e) { sdlog("handleEvent: " + e); }
    });
  } catch (e) { sdlog("sendEvent hook: " + e); }
}

function startSplit() {
  installHooks();
  prefSnap = readPrefs();
  ratio = presetRatio(prefSnap.preset);
  collapsed = collapseKey(prefSnap.collapse);
  slots.top.bid = prefSnap.topApp; slots.top.name = nameFor(prefSnap.topApp);
  slots.bottom.bid = prefSnap.bottomApp; slots.bottom.name = nameFor(prefSnap.bottomApp);
  restoreSession();
  // The switch on shows only the floating Duo pill; the split opens on a tap of the pill.
  createToggle();
}

onSwitch(function (on) {
  switchSeen = true;
  enabled = !!on;
  if (!enabled) { destroyWindow(); destroyToggle(); touch = null; pendingRatio = null; return; }
  startSplit();
});

onPrefs(function () {
  if (!enabled) { prefSnap = readPrefs(); return; }
  const now = readPrefs(), old = prefSnap || now;
  prefSnap = now;
  if (now.topApp !== old.topApp) { slots.top.bid = now.topApp; slots.top.name = nameFor(now.topApp); }
  if (now.bottomApp !== old.bottomApp) { slots.bottom.bid = now.bottomApp; slots.bottom.name = nameFor(now.bottomApp); }
  if (now.preset !== old.preset) ratio = presetRatio(now.preset);
  if (now.collapse !== old.collapse) collapsed = collapseKey(now.collapse);
  if (now.swap !== old.swap) swapSlots();
  after(0.05, function () { if (enabled) { mountSlot("top"); mountSlot("bottom"); applyLayout(); } });
});

sdlog("SplitScreen Duo loaded: FBSceneManager=" + !!cls("FBSceneManager") +
  " SBApplicationController=" + !!cls("SBApplicationController") +
  " LSApplicationWorkspace=" + !!cls("LSApplicationWorkspace"));
