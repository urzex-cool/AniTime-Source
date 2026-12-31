// CloseAll 1.1.6 for jinsb — "Close All apps in the App Switcher", the jailbreak tweak CloseAll by ETHN
// (github.com/nahtedetihw/CloseAll, com.nahtedetihw.closeall, iOS 15-16) ported to jinsb as a script tweak for
// iOS 27.0 - 27.2.x.
//
// What the tweak does, and this port with it (as far as a script can):
//   * a Close button in the top right corner of the app switcher: every app of the switcher that is not locked is
//     closed at once (SBMainSwitcherControllerCoordinator -_deleteAppLayoutsMatchingBundleIdentifier:);
//   * locking: swipe down on an app's card in the switcher (the card gets a lock badge), and the app that is
//     playing now is kept without a lock (SBMediaController). The locked apps are remembered between resprings in
//     SpringBoard's own user defaults (NSUserDefaults, key com.urzex.closeall.locks);
//   * the app switcher's suggestions (SBSwitcherAppSuggestionViewController) are hidden;
//   * the cards of the switcher are made a little smaller (SBAppSwitcherSettings -deckSwitcherPageScale and
//     -spacingBetweenLeadingEdgeAndIcon), as the original does: the lock badge sits above a card.
//
// How it works where the classes of iOS 15-16 are gone:
//   * the cards of the app switcher are SBFluidSwitcherItemContainer views (older systems:
//     SBReusableSnapshotItemContainer / SBAppSwitcherPageView), each carrying its SBAppLayout. Only the rare
//     events of a card are hooked (-didMoveToWindow and its reuse); the hook queues a step (after()) and the step
//     puts the lock badge on the card and places the button;
//   * the button is a plain view inside the switcher's own view tree (the topmost view above a card, else
//     SBMainSwitcherViewController's view), so it comes and goes with the switcher. Its taps and the swipe down on
//     a card are read in -[UIWindow sendEvent:] (the touch still goes on), the way ControlCenter18 reads its own:
//     a block cannot be given to SpringBoard from a script, so the button has no target-action;
//   * "that app is locked" is SBAppLayout's continuousExposeIdentifier (what CloseAll remembers) or its bundle
//     id (SBDisplayItem -bundleIdentifier of -allItems / -centerItem).
//
// What the styles had to be built around (27.2): a script's views() walks every view of every window through the
// bridge - tens of thousands of calls, SpringBoard's main thread busy for seconds: opened in a tick it froze the
// switcher mid-animation (blurred, nothing to touch). So views() is not used at all: the cards are remembered
// from their own hooks in a list of this script, and the hooks on them do no call into SpringBoard (they only
// queue a step, where the work is done, at most every 0.12 s).
//
// Not done (a script runs in SpringBoard only, and there is no C function and no block to give it):
//   * the original's clicks (AudioServicesPlaySystemSound) and its animations: the badge is shown or taken away,
//     the button flashes when it closes the apps and shakes when there is nothing to close;
//   * the blur behind the button: a translucent pill (_UIBackdropView of the original is a private class the
//     newer systems build their glass with - 4005 there is not the small pill it was).
//
// Settings (package.json "prefs"): buttonTitle, lockNowPlaying, hideSuggestions, shrinkCards, resetLocks.

const CA_VERSION = "1.1.6";
const CA_TAGS = { button: 0x43414c42, backdrop: 0x43414c4b, badge: 0x43414c4c };     // 'CALB', 'CALK', 'CALL'
const CA_BTN_W = 55, CA_BTN_H = 25, CA_BTN_TOP = 10, CA_BTN_RIGHT = 13;              // the original's 55 x 25 button
const CA_BADGE_SIZE = 35, CA_BADGE_X = 30, CA_BADGE_Y = -47;                          // above the card's top left
const CA_CARD_CLASSES = ["SBFluidSwitcherItemContainer", "SBReusableSnapshotItemContainer"];
const CA_SWITCHER_CLASSES = ["SBMainSwitcherControllerCoordinator", "SBMainSwitcherViewController"];
const CA_LOCKS_KEY = "com.urzex.closeall.locks";

const st = {
  started: false, active: true,
  locks: {},                 // app identifier (continuousExposeIdentifier, or bundle id) -> true
  button: null, backdrop: null, host: null, hostHash: "", buttonShown: false,
  raw: [], cardObj: {}, cardInfo: {}, stepQueued: false, wantShow: false,
  switcherOpen: false, switcherPresented: false, switcherView: null,
  dumped: false, visible: false, shownTries: 0,
  closing: false, touch: null, appliedReset: "",
  hiddenSuggestions: [],     // the suggestion views this tweak hid (put back when it is switched off)
  hooked: [], warned: {},
};

function calog(...a) { try { log("CloseAll: " + a.join(" ")); } catch (e) {} }
function cawarn(m) {
  const s = String(m);
  if (st.warned[s]) return;
  st.warned[s] = true;
  calog(s);
}

// ------------------------------------------------------------------ settings
function prefBool(key, fallback) {
  const v = pref(key);
  if (v === undefined || v === null) return fallback !== false;
  return !(v === false || v === 0 || v === "false" || v === "0");
}
function prefStr(key) { const v = pref(key); return v == null ? "" : String(v); }
function buttonTitle() { const t = prefStr("buttonTitle").trim(); return t || "Close"; }

// ------------------------------------------------------------------ small UIKit helpers
function classOf(v) { try { return String(v.call("class")); } catch (e) { return ""; } }
function hashOf(v) { try { const h = v.call("hash"); return h == null ? "" : String(h); } catch (e) { return ""; } }
function hasMethod(o, sel) { try { return !!o.respondsToSelector_(sel); } catch (e) { return false; } }
function callAny(obj, sels, args) {
  if (!obj) return null;
  for (const sel of sels) {
    try { if (obj.respondsToSelector_(sel)) return { sel: sel, value: obj.call(sel, ...(args || [])) }; } catch (e) {}
  }
  return null;
}
function uiColorWhite(a) { try { return cls("UIColor").colorWithWhite_alpha_(1, a); } catch (e) { return null; } }
function uiColorBlack(a) { try { return cls("UIColor").colorWithWhite_alpha_(0, a); } catch (e) { return null; } }
function uiColorIndigo() {
  try { const c = cls("UIColor"); if (c.respondsToSelector_("systemIndigoColor")) return c.systemIndigoColor(); } catch (e) {}
  try { return cls("UIColor").colorWithWhite_alpha_(0.35, 1); } catch (e) { return null; }
}
function makeView(frame, bg, radius) {
  let v = null;
  try {
    v = cls("UIView").alloc().initWithFrame_(frame);
    if (!v) return null;
    if (bg) v.setBackgroundColor_(bg);
    if (radius != null) {
      v.setClipsToBounds_(true);
      const layer = v.layer();
      if (layer) { layer.setCornerRadius_(radius); try { layer.setCornerCurve_("continuous"); } catch (e) {} }
    }
    return v;
  } catch (e) { cawarn("view: " + e); return null; }
}
function add(parent, child) {
  if (parent && child) { try { parent.addSubview_(child); return child; } catch (e) { cawarn("add: " + e); } }
  return child;
}

// ------------------------------------------------------------------ the locked apps (remembered in SpringBoard's defaults)
function defaults() {
  try {
    const U = cls("NSUserDefaults");
    if (!U) return null;
    return U.standardUserDefaults ? U.standardUserDefaults() : U.call("standardUserDefaults");
  } catch (e) { return null; }
}
function loadLocks() {
  try {
    const d = defaults();
    if (!d) return;
    const arr = d.call("arrayForKey:", CA_LOCKS_KEY);
    if (arr && arr.length) for (let i = 0; i < arr.length; i++) { const s = String(arr[i]); if (s) st.locks[s] = true; }
    calog(Object.keys(st.locks).length + " locked app(s) from the last run");
  } catch (e) { cawarn("locks read: " + e); }
}
function saveLocks() {
  try {
    const d = defaults();
    if (!d) return;
    const arr = [];
    for (const k in st.locks) if (st.locks[k]) arr.push(k);
    d.call("setObject:forKey:", arr, CA_LOCKS_KEY);
    try { d.synchronize(); } catch (e) {}
  } catch (e) { cawarn("locks save: " + e); }
}

// ------------------------------------------------------------------ the app switcher's app layouts
function switcherInfo() {
  for (const name of CA_SWITCHER_CLASSES) {
    try {
      const C = cls(name);
      if (!C || !C.respondsToSelector_("sharedInstance")) continue;
      const o = C.sharedInstance();
      if (o) return { name: name, obj: o };
    } catch (e) {}
  }
  return null;
}
function switcherTargets(first) {
  const out = [];
  if (first) out.push(first);
  for (const name of CA_SWITCHER_CLASSES) {
    try {
      const C = cls(name);
      if (!C || !C.respondsToSelector_("sharedInstance")) continue;
      const o = C.sharedInstance();
      if (o) out.push(o);
    } catch (e) {}
  }
  return out;
}
// Which methods the classes of this SpringBoard have is asked once (each respondsToSelector: is a call into
// SpringBoard; asking it for every card on every step was part of what made the switcher crawl).
const cap = {};
function probeLayout(layout) {
  if (cap.layout) return cap;
  cap.layout = true;
  cap.cont = hasMethod(layout, "continuousExposeIdentifier");
  cap.items = hasMethod(layout, "allItems");
  cap.center = hasMethod(layout, "centerItem");
  cap.map = hasMethod(layout, "rolesToLayoutItemsMap");
  cap.kvc = hasMethod(layout, "valueForKey:");
  return cap;
}
function nowPlayingBundle() {
  try {
    const M = cls("SBMediaController");
    if (!M) return "";
    if (cap.npShared === undefined) cap.npShared = hasMethod(M, "sharedInstance");
    if (!cap.npShared) return "";
    const m = M.sharedInstance();
    if (!m) return "";
    if (cap.npApp === undefined) cap.npApp = hasMethod(m, "nowPlayingApplication");
    if (!cap.npApp) return "";
    const app = m.nowPlayingApplication();
    if (!app) return "";
    const b = app.bundleIdentifier();
    return b ? String(b) : "";
  } catch (e) { return ""; }
}
// the app playing now, kept for three seconds (a lock of that app changes on its own, not by the second)
let npValue = "", npAt = 0;
function nowPlayingCached() {
  const now = Date.now();
  if (now - npAt < 3000) return npValue;
  npAt = now;
  npValue = prefBool("lockNowPlaying", true) ? nowPlayingBundle() : "";
  return npValue;
}
function bundleOfItem(item) {
  if (!item) return "";
  if (cap.itemBundle === undefined) cap.itemBundle = hasMethod(item, "bundleIdentifier");
  if (!cap.itemBundle) return "";
  try { const b = item.bundleIdentifier(); if (b) return String(b); } catch (e) {}
  return "";
}
function bundleOfMap(map) {
  if (!map) return "";
  try {
    for (const k in map) { const b = bundleOfItem(map[k]); if (b) return b; }
    if (map[1] !== undefined) { const b = bundleOfItem(map[1]); if (b) return b; }
  } catch (e) {}
  return "";
}
function bundleOfLayout(layout) {
  if (!layout) return "";
  probeLayout(layout);
  try {
    if (cap.items) {
      const items = layout.allItems() || [];
      for (let i = 0; i < items.length; i++) { const b = bundleOfItem(items[i]); if (b) return b; }
    }
  } catch (e) {}
  try { if (cap.center) { const b = bundleOfItem(layout.centerItem()); if (b) return b; } } catch (e) {}
  try { if (cap.map) { const b = bundleOfMap(layout.rolesToLayoutItemsMap()); if (b) return b; } } catch (e) {}
  try { if (cap.kvc) { const b = bundleOfMap(layout.valueForKey("_rolesToLayoutItemsMap")); if (b) return b; } } catch (e) {}
  return "";
}
function appIdsOf(layout) {
  // every app id an app layout stands for: one card can hold several apps (Split View, Slide Over, a group)
  const out = [];
  if (!layout) return out;
  probeLayout(layout);
  const add = (b) => { if (b && out.indexOf(String(b)) < 0) out.push(String(b)); };
  const addItem = (item) => { add(bundleOfItem(item)); };
  const addMap = (map) => {
    if (!map) return;
    try {
      for (const k in map) addItem(map[k]);
      if (map[1] !== undefined) addItem(map[1]);
    } catch (e) {}
  };
  try {
    if (cap.items) {
      const items = layout.allItems() || [];
      for (let i = 0; i < items.length; i++) addItem(items[i]);
    }
  } catch (e) {}
  try { if (cap.center) addItem(layout.centerItem()); } catch (e) {}
  try { if (cap.map) addMap(layout.rolesToLayoutItemsMap()); } catch (e) {}
  try { if (cap.kvc) addMap(layout.valueForKey("_rolesToLayoutItemsMap")); } catch (e) {}
  add(bundleOfLayout(layout));
  return out;
}
function idsOfLayout(layout) {
  const out = { id: "", bundle: "" };
  if (!layout) return out;
  probeLayout(layout);
  try { if (cap.cont) { const v = layout.continuousExposeIdentifier(); if (v) out.id = String(v); } } catch (e) {}
  out.bundle = bundleOfLayout(layout);
  if (!out.id) out.id = out.bundle;
  return out;
}
function layoutOfView(view) {
  let v = view, n = 0;
  while (v && n++ < 10) {
    try { if (hasMethod(v, "appLayout")) { const l = v.appLayout(); if (l) return l; } } catch (e) {}
    try { v = v.superview(); } catch (e) { v = null; }
  }
  return null;
}
function isLocked(ids, nowPlaying) {
  if (!ids) return false;
  if (ids.id && st.locks[ids.id]) return true;
  if (ids.bundle && st.locks[ids.bundle]) return true;
  if (nowPlaying && ids.bundle && ids.bundle === nowPlaying) return true;
  return false;
}
function switcherLayouts(first) {
  for (const t of switcherTargets(first)) {
    try { if (hasMethod(t, "recentAppLayouts")) { const a = t.recentAppLayouts(); if (a && a.length) return a; } } catch (e) {}
  }
  // no list from the switcher: the cards this script has seen carry the layouts
  const out = [];
  for (const h in st.cardObj) { const l = layoutOfView(st.cardObj[h]); if (l) out.push(l); }
  return out;
}

// ------------------------------------------------------------------ closing all the apps
function deleteApp(bundle, layout, first) {
  if (!bundle) return false;
  for (const t of switcherTargets(first)) {
    try {
      if (!t.respondsToSelector_("_deleteAppLayoutsMatchingBundleIdentifier:")) continue;
      t.call("_deleteAppLayoutsMatchingBundleIdentifier:", bundle);
      return true;
    } catch (e) { cawarn("delete " + bundle + ": " + e); }
  }
  // the other way the switcher takes an app out (its reason 0): one layout at a time
  if (layout) for (const t of switcherTargets(first)) {
    try {
      if (!t.respondsToSelector_("_deleteAppLayout:forReason:")) continue;
      t.call("_deleteAppLayout:forReason:", layout, 0);
      return true;
    } catch (e) { cawarn("delete layout " + bundle + ": " + e); }
  }
  return false;
}
// Closes the apps of one layout. A card of the switcher is an app layout, and it can stand for more than one
// app (Split View, Slide Over, a group): every bundle id it holds is closed, not only the first one. An app
// that is locked or plays now stays; the others of the same layout still close.
function closeLayout(layout, np, first, closedBundles) {
  const out = { closed: 0, kept: 0, failed: 0 };
  const ids = idsOfLayout(layout);
  const bundles = appIdsOf(layout);
  if (!bundles.length && ids.bundle) bundles.push(ids.bundle);
  if (!bundles.length) return out;
  for (let i = 0; i < bundles.length; i++) {
    const b = bundles[i];
    if (closedBundles && closedBundles[b]) continue;
    // A lock is kept under the app's bundle id, or - for a card of one app - under the layout's own identifier
    // (what CloseAll remembers). In a group the layout identifier belongs to the group, not to each app.
    const lockId = bundles.length === 1 ? ids.id : b;
    if (isLocked({ id: lockId, bundle: b }, np)) { out.kept++; continue; }
    if (deleteApp(b, layout, first)) { out.closed++; if (closedBundles) closedBundles[b] = true; }
    else out.failed++;
  }
  return out;
}
function performClose() {
  const sw = switcherInfo();
  const layouts = switcherLayouts(sw ? sw.obj : null);
  if (!layouts.length) { calog("no app layouts from the switcher"); shakeButton(); return; }
  const np = prefBool("lockNowPlaying", true) ? nowPlayingBundle() : "";
  let closed = 0, kept = 0, failed = 0;
  const closedBundles = {};                  // a bundle is closed once, whatever number of layouts names it
  for (let i = 0; i < layouts.length; i++) {
    const r = closeLayout(layouts[i], np, sw ? sw.obj : null, closedBundles);
    closed += r.closed; kept += r.kept; failed += r.failed;
  }
  // the cards the script knows of, whose apps the switcher's list did not give (a list of layouts that is not
  // the switcher's own): they are closed too, so a tab the list left out is not left behind
  for (const h in st.cardObj) {
    let l = null;
    try { l = layoutOfView(st.cardObj[h]); } catch (e) {}
    if (!l) continue;
    const r = closeLayout(l, np, sw ? sw.obj : null, closedBundles);
    closed += r.closed; kept += r.kept; failed += r.failed;
  }
  calog("closed " + closed + " app(s), kept " + kept + (failed ? ", " + failed + " could not be closed" : ""));
  if (!closed) shakeButton();
}
function flashButton(on) {
  const b = st.button;
  if (!b) return;
  try {
    b.setBackgroundColor_(on ? uiColorWhite(0.92) : uiColorWhite(0.14));
    b.call("setTitleColor:forState:", on ? uiColorBlack(1) : uiColorWhite(1), 0);
  } catch (e) {}
}
function closeAllApps() {
  if (!st.active || st.closing) return;
  st.closing = true;
  calog("Close tapped");
  flashButton(true);
  after(0.3, () => {
    st.closing = false;
    flashButton(false);
    try { performClose(); } catch (e) { cawarn("close: " + e); }
  });
}
// the original's shake when there was nothing to close: a keyframe animation on the button's layer
function shakeButton() {
  try {
    const b = st.button;
    if (!b) return;
    const layer = b.layer();
    const A = cls("CAKeyframeAnimation"), V = cls("NSValue");
    if (!layer || !A || !V) return;
    const anim = A.animationWithKeyPath_("transform");
    if (!anim) return;
    const left = V.call("valueWithCATransform3D:", [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -5, 0, 0, 1]);
    const right = V.call("valueWithCATransform3D:", [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 0, 0, 1]);
    if (!left || !right) return;
    anim.setValues_([left, right]);
    anim.setAutoreverses_(true);
    anim.setRepeatCount_(2);
    anim.setDuration_(0.07);
    layer.addAnimation_forKey_(anim, "shake");
    if (st.backdrop) { const bl = st.backdrop.layer(); if (bl) bl.addAnimation_forKey_(anim, "shakeBlur"); }
  } catch (e) { cawarn("shake: " + e); }
}

// ------------------------------------------------------------------ the lock badge on a card
function findBadge(card) {
  try {
    const subs = card.subviews() || [];
    for (let i = 0; i < subs.length; i++) {
      try { if (Number(subs[i].tag()) === CA_TAGS.badge) return subs[i]; } catch (e) {}
    }
  } catch (e) {}
  return null;
}
function makeBadge() {
  try {
    const box = makeView([CA_BADGE_X, CA_BADGE_Y, CA_BADGE_SIZE, CA_BADGE_SIZE], uiColorIndigo(), CA_BADGE_SIZE / 2);
    if (!box) return null;
    box.setTag_(CA_TAGS.badge);
    box.setUserInteractionEnabled_(false);
    try {
      const layer = box.layer();
      const black = uiColorBlack(1);
      if (layer) {
        layer.setShadowRadius_(5);
        layer.setShadowOpacity_(0.3);
        if (black) layer.setShadowColor_(black.call("CGColor"));
      }
    } catch (e) {}
    try {
      const img = cls("UIImage").systemImageNamed_("lock.fill");
      if (img) {
        const iv = cls("UIImageView").alloc().initWithFrame_([(CA_BADGE_SIZE - 20) / 2, (CA_BADGE_SIZE - 20) / 2, 20, 20]);
        if (iv) {
          iv.setImage_(img);
          iv.setTintColor_(uiColorWhite(1));
          iv.setContentMode_(1);
          box.addSubview_(iv);
        }
      }
    } catch (e) { cawarn("badge icon: " + e); }
    return box;
  } catch (e) { cawarn("badge: " + e); return null; }
}
// What the script knows about a card (its layout and the lock as it was last put on it) is kept here, by the
// card's hash: a step then costs a call or two per card, and the badge is touched only when its state changes.
function updateCard(h, card, np) {
  if (!card || !h) return;
  let info = st.cardInfo[h];
  if (!info) info = st.cardInfo[h] = { lh: "", id: "", bundle: "", locked: null };
  let layout = null;
  try { layout = layoutOfView(card); } catch (e) {}
  if (!layout) return;
  const lh = hashOf(layout);
  if (info.lh !== lh) {
    info.lh = lh;
    const ids = idsOfLayout(layout);
    info.id = ids.id; info.bundle = ids.bundle;
    info.locked = null;
  }
  const locked = !!((info.id && st.locks[info.id]) || (info.bundle && st.locks[info.bundle]) ||
                    (np && info.bundle && info.bundle === np));
  if (info.locked === locked) return;
  info.locked = locked;
  let badge = findBadge(card);
  if (locked) {
    if (!badge) {
      badge = makeBadge();
      if (!badge) { info.locked = null; return; }
      try {
        card.setClipsToBounds_(false);              // the badge sits above the card, outside its bounds
        card.addSubview_(badge);
      } catch (e) { cawarn("badge add: " + e); info.locked = null; return; }
    }
    try { badge.setFrame_([CA_BADGE_X, CA_BADGE_Y, CA_BADGE_SIZE, CA_BADGE_SIZE]); } catch (e) {}
  } else if (badge) {
    try { badge.removeFromSuperview(); } catch (e) {}
  }
}
function updateAllCards() {
  if (!st.active) return;
  const np = nowPlayingCached();
  for (const h in st.cardObj) { try { updateCard(h, st.cardObj[h], np); } catch (e) {} }
}
function removeAllBadges() {
  for (const h in st.cardObj) {
    try { const b = findBadge(st.cardObj[h]); if (b) b.removeFromSuperview(); } catch (e) {}
    if (st.cardInfo[h]) st.cardInfo[h].locked = null;
  }
}
function toggleLockFor(layout) {
  const ids = idsOfLayout(layout);
  const key = ids.id || ids.bundle;
  if (!key) return;
  const np = prefBool("lockNowPlaying", true) ? nowPlayingBundle() : "";
  const was = isLocked(ids, np);
  if (ids.id) delete st.locks[ids.id];
  if (ids.bundle) delete st.locks[ids.bundle];
  if (!was) st.locks[key] = true;
  saveLocks();
  haptic();
  calog((was ? "unlocked " : "locked ") + (ids.bundle || key));
  updateAllCards();
}
function haptic() {
  try {
    const G = cls("UIImpactFeedbackGenerator");
    if (!G) return;
    const g = G.alloc().initWithStyle_(1);          // UIImpactFeedbackStyleMedium
    if (!g) return;
    g.prepare();
    g.impactOccurred();
  } catch (e) {}
}

// ------------------------------------------------------------------ the Close button
function hasWindow(v) { try { return !!v.window(); } catch (e) { return false; } }
function safeTopOf(v) {
  try { const ins = v.safeAreaInsets(); if (ins && ins.length >= 4) { const t = Number(ins[0]); if (Number.isFinite(t) && t > 0 && t < 200) return t; } } catch (e) {}
  return 0;
}
function topInset(host) {
  let t = safeTopOf(host);
  if (!t) { try { const w = host.window(); if (w) t = safeTopOf(w); } catch (e) {} }
  return t;
}
function switcherRootView() { return st.switcherView; }
function rememberSwitcherView(owner) {
  if (!owner) return;
  try {
    let v = owner;
    if (hasMethod(owner, "view")) v = owner.view();
    if (v) { st.switcherView = v; calog("switcher view from " + classOf(owner) + " (" + classOf(v) + ")"); }
  } catch (e) { cawarn("switcher view: " + e); }
}
function buttonFrameIn(host) {
  let W = 0, H = 0;
  try { const b = host.bounds(); if (b && b.length >= 4) { W = Number(b[2]) || 0; H = Number(b[3]) || 0; } } catch (e) {}
  if (!W || !H) { W = Number(device.width) || 393; H = Number(device.height) || 852; }
  return [W - CA_BTN_RIGHT - CA_BTN_W, topInset(host) + CA_BTN_TOP, CA_BTN_W, CA_BTN_H];
}
function makeBackdrop(frame) {
  // a translucent pill: the original's _UIBackdropView (style 4005) is a private class the newer systems build
  // their glass with — there it no longer is a small pill behind a button
  return makeView(frame, uiColorWhite(0.14), frame[3] / 3);
}
function makeButton(frame) {
  let b = null;
  try {
    b = cls("UIButton").alloc().initWithFrame_(frame);
    if (!b) return null;
    b.setTag_(CA_TAGS.button);
    b.call("setTitle:forState:", buttonTitle(), 0);
    b.call("setTitleColor:forState:", uiColorWhite(1), 0);
    b.setBackgroundColor_(uiColorWhite(0.14));
    b.setClipsToBounds_(true);
    const layer = b.layer();
    if (layer) { layer.setCornerRadius_(CA_BTN_H / 3); layer.setMasksToBounds_(true); }
    const tl = b.call("titleLabel");
    if (tl) {
      try {
        const F = cls("UIFont");
        tl.setFont_(F.respondsToSelector_("boldSystemFontOfSize:") ? F.call("boldSystemFontOfSize:", 12) : F.call("systemFontOfSize:weight:", 12, 0.4));
      } catch (e) {}
    }
    return b;
  } catch (e) { cawarn("button: " + e); return null; }
}
function hideButton() {
  st.buttonShown = false;
  st.switcherOpen = false;
  if (st.button) { try { st.button.setHidden_(true); } catch (e) {} try { st.button.setAlpha_(0); } catch (e) {} }
  if (st.backdrop) { try { st.backdrop.setHidden_(true); } catch (e) {} try { st.backdrop.setAlpha_(0); } catch (e) {} }
}
// The button is not hidden until it is really on the screen: added to a host that is not in a window yet (or that
// is on screen but behind something), it waits at alpha 0 until the tick finds it visible. A hidden view never
// comes back by itself.
function showButton() {
  if (!st.active || !st.button) return;
  st.switcherOpen = true;
  let w = null;
  try { w = st.button.window(); } catch (e) {}
  if (!w) return;
  try { if (w.isHidden()) return; } catch (e) {}
  try { if (st.host && st.backdrop) st.host.bringSubviewToFront_(st.backdrop); st.host.bringSubviewToFront_(st.button); } catch (e) {}
  try { if (st.backdrop) { st.backdrop.setHidden_(false); st.backdrop.setAlpha_(1); } } catch (e) {}
  try { st.button.setHidden_(false); st.button.setAlpha_(1); } catch (e) {}
  st.buttonShown = true; st.visible = true;
  st.shownTries = 0;
  try {
    const r = st.button.call("convertRect:toView:", st.button.call("bounds"), null);
    calog("button shown at " + Math.round(r[0]) + "," + Math.round(r[1]) + " in " + classOf(st.button.superview()) + " of " + classOf(w));
  } catch (e) { calog("button shown"); }
}
function detachButton() {
  try { if (st.button) st.button.removeFromSuperview(); } catch (e) {}
  try { if (st.backdrop) st.backdrop.removeFromSuperview(); } catch (e) {}
  st.button = null; st.backdrop = null; st.host = null; st.hostHash = "";
  st.buttonShown = false; st.switcherOpen = false; st.visible = false;
}
// A button (or pill) of an earlier run of jinsb: the views stay in SpringBoard after that run is gone (the
// process was closed), and a message to same-named classes of that run may not arrive. They are found by the
// tag of their view, as AniTime finds its old clocks, and hidden.
function hideForeignOn(host) {
  let found = 0;
  try {
    const subs = host.subviews() || [];
    for (let i = 0; i < subs.length; i++) {
      const v = subs[i];
      let t = 0;
      try { t = Number(v.tag()); } catch (e) { continue; }
      if (t !== CA_TAGS.button && t !== CA_TAGS.backdrop) continue;
      if (st.button && v.isEqual_(st.button)) continue;
      if (st.backdrop && v.isEqual_(st.backdrop)) continue;
      try { v.setHidden_(true); v.setAlpha_(0); } catch (e) {}
      found++;
    }
  } catch (e) {}
  if (found) calog("hid " + found + " view(s) of an earlier run");
  return found;
}
// Puts the button on the switcher's view the first time, or when the switcher's view has changed. The host is the
// window the cards themselves are in (the switcher's own window, whatever it is): a view deeper in SpringBoard -
// the window's root view - is on screen all the time, and the button put there stayed on the home screen (1.0.x).
function attachButton(card) {
  if (!st.active) return;
  let host = (st.host && hasWindow(st.host)) ? st.host : null;
  if (!host && card) { try { host = card.window(); } catch (e) { host = null; } }
  if (!host) host = switcherRootView();
  if (!host) return;
  const hh = hashOf(host);
  if (!hh) return;
  if (st.button && st.host && st.hostHash === hh) { return; }
  detachButton();
  try { hideForeignOn(host); } catch (e) {}
  const f = buttonFrameIn(host);
  const bd = makeBackdrop(f);
  if (bd) {
    try { bd.setTag_(CA_TAGS.backdrop); bd.setAlpha_(0); host.addSubview_(bd); st.backdrop = bd; } catch (e) { cawarn("backdrop add: " + e); }
  }
  const b = makeButton(f);
  if (!b) return;
  try { b.setHidden_(false); b.setAlpha_(0); host.addSubview_(b); } catch (e) { cawarn("button add: " + e); return; }
  st.host = host; st.hostHash = hh; st.button = b; st.buttonShown = false; st.switcherOpen = false; st.visible = false;
  calog("Close button on the switcher at " + Math.round(f[0]) + ", " + Math.round(f[1]) + " (" + classOf(host) + ")");
}
// Is that card container really on the screen: in a window, not hidden, not faded, its frame on the display, and
// what -hitTest: finds at its middle is the card itself (nothing above it: home screen, an app). The switcher's
// views stay in SpringBoard after it is closed - that is why the button put on them stayed everywhere.
function cardVisible(card, np) {
  if (!card) return { vis: false, dehydrated: false };
  let w = null;
  try { w = card.window(); } catch (e) { return { vis: false, dehydrated: false }; }
  if (!w) return { vis: false, dehydrated: false };
  try { if (w.isHidden()) return { vis: false, dehydrated: false }; } catch (e) {}
  let v = card, n = 0, cx = 0, cy = 0, have = false;
  while (v && n++ < 8) {
    try { if (v.isHidden()) return { vis: false, dehydrated: false }; } catch (e) {}
    try { if (Number(v.alpha()) < 0.05) return { vis: false, dehydrated: false }; } catch (e) {}
    if (!have) {
      try {
        const r = card.call("convertRect:toView:", card.bounds(), null);
        const wb = w.bounds();
        if (!r || r.length < 4 || !wb || wb.length < 4) return { vis: false, dehydrated: false };
        const cw = Number(r[2]), ch = Number(r[3]);
        if (!(cw > 40 && ch > 40)) return { vis: false, dehydrated: false };
        cx = Number(r[0]) + cw / 2; cy = Number(r[1]) + ch / 2;
        if (!(cx > 0 && cx < Number(wb[2]) && cy > 0 && cy < Number(wb[3]))) return { vis: false, dehydrated: false };
        have = true;
      } catch (e) { return { vis: false, dehydrated: false }; }
    }
    try { v = v.superview(); } catch (e) { v = null; }
  }
  if (!have) return { vis: false, dehydrated: false };
  let hv = null;
  try { hv = w.call("hitTest:withEvent:", [cx, cy], null); } catch (e) { return { vis: true, dehydrated: false }; }
  const ch = hashOf(card);
  let k = 0;
  while (hv && k++ < 12) {
    try { if (hashOf(hv) === ch) return { vis: true, dehydrated: false }; } catch (e) {}
    try { hv = hv.superview(); } catch (e) { hv = null; }
  }
  // the card came back from the background as a "dehydrated" snapshot - a plain image the system takes and never
  // hit-tests to the card. With another card a real one the switcher is there; this card just cannot be trusted
  try {
    const layout = layoutOfView(card);
    const ids = idsOfLayout(layout);
    if (ids.bundle && ids.bundle === np) return { vis: false, dehydrated: false };
    let c = null;
    try { if (hasMethod(card, "contentView")) c = card.call("contentView"); } catch (e) { c = null; }
    let ck = 0;
    while (c && ck++ < 3) {
      const name = classOf(c);
      if (/Dehydrat|Snapshot/i.test(name) && !/Container|Item/i.test(name)) return { vis: false, dehydrated: true };
      try { c = c.superview(); } catch (e) { c = null; }
    }
  } catch (e) {}
  return { vis: false, dehydrated: false };
}
// Show the button while a card is on the screen; hide it otherwise. Called from the tick and after card events.
// Returns true when the button is to be shown. The tick is the only thing that has to be believed: the switcher
// is open (st.switcherPresented) until its view controller disappears, whatever a card row's hitTest says.
function refreshVisibility(optimistic) {
  if (!st.active) return false;
  const np = nowPlayingCached();
  let vis = false, dehydrated = false, sawCard = false, inWin = false;
  for (const h in st.cardObj) {
    sawCard = true;
    let w = null;
    try { w = st.cardObj[h].window(); } catch (e) {}
    if (!w) { delete st.cardObj[h]; delete st.cardInfo[h]; continue; }     // gone from the window: not a card of the switcher now
    inWin = true;
    let res = { vis: false, dehydrated: false };
    try { res = cardVisible(st.cardObj[h], np); } catch (e) {}
    if (res.vis) { vis = true; break; }
    if (res.dehydrated) dehydrated = true;
  }
  // a card that just came into the window is not laid out yet (its frame is still empty): the switcher is there
  if (!vis && optimistic && inWin) vis = true;
  if (!vis && dehydrated) vis = true;
  // Some iOS 27.2 switcher builds do not send the card's didMoveToWindow hook (or the card is a snapshot that is
  // never hit-tested): the switcher view controller's own appearance is then the reliable signal, and it is
  // true for as long as the switcher is on the screen - not for one moment that a card's hitTest could say "no".
  if (!vis && st.switcherPresented) vis = true;
  if (vis) {
    if (!st.button) return true;
    if (!st.buttonShown) { showButton(); if (!st.switcherPresented) calog("switcher on screen"); }
    return true;
  }
  if (st.switcherOpen || st.visible) { hideButton(); calog("switcher gone"); }
  return false;
}
// One look at the view the cards live in, into the app's log: the classes above a card and what -switcherInfo finds.
function dumpChain(card) {
  if (st.dumped) return;
  st.dumped = true;
  try {
    let v = card, out = [], n = 0;
    while (v && n++ < 8) {
      let s = "?";
      try { s = classOf(v); } catch (e) {}
      let f = ""; try { const fr = v.frame(); f = Math.round(fr[0]) + "," + Math.round(fr[1]) + "," + Math.round(fr[2]) + "," + Math.round(fr[3]); } catch (e) {}
      let hd = ""; try { if (v.isHidden()) hd = " hidden"; } catch (e) {}
      let al = ""; try { al = " a" + Math.round(Number(v.alpha()) * 100); } catch (e) {}
      let wn = ""; try { wn = v.window() ? " win" : " nowin"; } catch (e) {}
      out.push(s + "[" + f + hd + al + wn + "]");
      try { v = v.superview(); } catch (e) { v = null; }
    }
    calog("card chain: " + out.join(" <- "));
    const sw = switcherInfo();
    calog("switcher controller: " + (sw ? sw.name : "none"));
  } catch (e) { calog("chain: " + e); }
}
// prunes the cards whose view has left the window; true while any of them is still on screen
function pruneCards() {
  let any = false;
  for (const h in st.cardObj) {
    let w = null;
    try { w = st.cardObj[h].window(); } catch (e) {}
    if (w) any = true; else { delete st.cardObj[h]; delete st.cardInfo[h]; }
  }
  return any;
}

// ------------------------------------------------------------------ touches: the button and the swipe down on a card
function pointInButton(x, y) {
  const b = st.button;
  if (!b) return false;
  let r = null;
  try { r = b.call("convertRect:toView:", b.call("bounds"), null); } catch (e) { return false; }
  if (!r || r.length < 4) return false;
  const rx = Number(r[0]), ry = Number(r[1]), rw = Number(r[2]), rh = Number(r[3]);
  return x >= rx && x <= rx + rw && y >= ry && y <= ry + rh;
}
// what is under a touch: our Close button, or a card (walked up to its app layout)
function hitInfo(win, event, x, y) {
  const out = { card: null, button: false };
  let v = null;
  try { v = win.call("hitTest:withEvent:", [x, y], event); } catch (e) { return out; }
  let n = 0;
  while (v && n++ < 24) {
    try { if (st.button && v.isEqual_(st.button)) { out.button = true; return out; } } catch (e) {}
    if (!out.card) { try { if (hasMethod(v, "appLayout")) { const l = v.appLayout(); if (l) out.card = l; } } catch (e) {} }
    try { v = v.superview(); } catch (e) { v = null; }
  }
  return out;
}
function handleTouch(win, event) {
  let set = null;
  try { set = event.allTouches(); } catch (e) { return; }
  if (!set) return;
  // allTouches is an NSSet: allObjects is how a script gets an array out of it (the same trick ControlCenter18 uses)
  let list = null;
  try { list = set.allObjects ? set.allObjects() : set; } catch (e) { return; }
  if (!list || list.length === undefined) return;
  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    let phase = -1;
    try { phase = Number(t.phase()); } catch (e) { continue; }
    // only the beginning and the end of a touch matter; the moves (a hundred a second) cost one call and nothing else
    if (phase !== 0 && phase !== 3 && phase !== 4) continue;
    let p = null;
    try { p = t.locationInWindow(); } catch (e) { continue; }
    if (!p || p.length < 2) continue;
    const x = Number(p[0]), y = Number(p[1]);
    if (phase === 0) {                              // UITouchPhaseBegan
      let onButton = pointInButton(x, y);
      let card = null;
      if (!onButton) {
        try { const hi = hitInfo(win, event, x, y); onButton = hi.button; card = hi.card; } catch (e) {}
      }
      if (onButton && !st.switcherOpen) {
        // the button is on the screen even though its switcher seemed gone: the check was wrong, show it again
        st.switcherOpen = true; st.buttonShown = true;
        try { if (st.button) st.button.setHidden_(false); if (st.backdrop) st.backdrop.setHidden_(false); } catch (e) {}
        calog("Close touched where it was thought hidden - shown again");
      }
      st.touch = { x: x, y: y, card: card, onButton: onButton };
      continue;
    }
    const s = st.touch;
    if (!s) continue;
    st.touch = null;
    if (phase === 4) continue;                      // cancelled
    const dx = x - s.x, dy = y - s.y;
    if (s.onButton) {                               // the touch began on the Close button
      if (Math.abs(dx) < 30 && Math.abs(dy) < 30) closeAllApps();
      continue;
    }
    if (s.card && dy >= 35 && Math.abs(dx) < 70) {  // a swipe down on a card: lock / unlock that app
      const layout = s.card;                         // (out of the hook: the step runs on the tweak's own queue)
      after(0.02, () => { try { toggleLockFor(layout); } catch (e) { cawarn("lock: " + e); } });
    }
  }
}
// the second way a tap can come in: UIKit sends touchesEnded: to the button itself. That only happens when the
// button is really on the screen, so the button is made visible here too (whatever the script thought)
function buttonTouched() {
  if (!st.buttonShown) {
    st.visible = false;
    showButton();
    calog("button touched although it was not shown - shown again");
  }
  closeAllApps();
}
function installTouchHook() {
  installHook("UIWindow", "sendEvent:", (self, orig, event) => {
    orig(event);
    if (!st.active) return;
    try { handleTouch(self, event); } catch (e) { cawarn("sendEvent: " + e); }
  });
  // the button's own tap: UIKit sends touchesEnded: to the control that was touched (a UIControl method, called
  // only when something in SpringBoard is tapped - rare), so the tap does not depend on where the touch landed
  installHook("UIControl", "touchesEnded:withEvent:", (self, orig, touches, event) => {
    orig(touches, event);
    if (!st.active || !st.button) return;
    try { if (self.isEqual_(st.button)) buttonTouched(); } catch (e) {}
  });
}

// ------------------------------------------------------------------ hooks
function installHook(clsName, sel, fn) {
  try {
    if (!cls(clsName)) return false;                // the class is not in this SpringBoard
    const ok = hook(clsName, sel, fn);
    if (ok) st.hooked.push(clsName + " -" + sel);
    return !!ok;
  } catch (e) { cawarn("hook " + clsName + " " + sel + ": " + e); return false; }
}
// everything a hook does is queued: SpringBoard's main thread is only touched in the step below. The hook itself
// makes no call into SpringBoard at all (a hook is ~1 ms and runs on its main thread; the cards lay out on every
// frame of the switcher's animation).
function cardEvent(card) {
  if (st.raw.length < 64) st.raw.push(card);
  queueStep();
}
function wantShow(owner, presented) {
  if (presented && owner) rememberSwitcherView(owner);
  if (presented) st.switcherPresented = true;
  st.wantShow = true;
  queueStep();
}
function switcherDidDisappear() {
  st.switcherPresented = false;
  hideButton();
}
function queueStep() {
  if (st.stepQueued) return;
  st.stepQueued = true;
  after(0.12, () => { drain(); });
}
function drain() {
  st.stepQueued = false;
  if (!st.active) { st.raw.length = 0; st.wantShow = false; return; }
  const raw = st.raw.splice(0, st.raw.length);
  const seen = {};
  const np = raw.length ? nowPlayingCached() : "";
  let last = null;
  for (let i = 0; i < raw.length; i++) {
    const card = raw[i];
    const h = hashOf(card);
    if (!h || seen[h]) continue;
    seen[h] = true;
    let w = null;
    try { w = card.window(); } catch (e) {}
    if (!w) { delete st.cardObj[h]; delete st.cardInfo[h]; continue; }
    st.cardObj[h] = card;
    last = card;
    try { updateCard(h, card, np); } catch (e) { cawarn("card: " + e); }
  }
  const want = st.wantShow;
  st.wantShow = false;
  // Only the tick shows it again (no optimistic show here): after the last card left the window, showButton would
  // find the button still in its window and put it back on (1.1.1: the button stayed everywhere).
  try {
    if (last) {
      try { dumpChain(last); } catch (e) {}
      attachButton(last);
    } else if (want) {
      let card = null;
      for (const h in st.cardObj) {
        try { if (st.cardObj[h].window()) { card = st.cardObj[h]; break; } } catch (e) {}
      }
      attachButton(card);
    }
    // a card came into the window while the window was still hidden (the first frame of the switcher's opening):
    // the show waits for the next look (the tick, a second, or the next card event), when the window is on screen
    const onScreen = refreshVisibility(!!last || want);
    if (onScreen && st.button && !st.buttonShown) {
      let hidden = true;
      try { const w0 = st.button.window(); hidden = !w0 || w0.isHidden(); } catch (e) {}
      if (!hidden) showButton();
    }
  } catch (e) { cawarn("button step: " + e); }
}
// The card's own event: it came into (or left) the window. Only this one - a hook on -layoutSubviews was called on
// every frame of the switcher's animation, and each hook call is a fault in SpringBoard's main thread that waits
// for this app.
function installCardHooks() {
  const fn = (self, orig) => {
    orig();
    if (st.active) cardEvent(self);
  };
  for (const name of CA_CARD_CLASSES) {
    if (!cls(name)) continue;
    installHook(name, "didMoveToWindow", fn);
  }
}
function installSwitcherHooks() {
  for (const name of CA_SWITCHER_CLASSES) {
    if (!cls(name)) continue;
    // CloseAll's own notice that a layout transition began (the switcher is going) and ended (it is there)
    installHook(name, "layoutStateTransitionCoordinator:transitionDidBeginWithTransitionContext:", (self, orig, coord, ctx) => {
      orig(coord, ctx);
      if (st.active) switcherDidDisappear();
    });
    installHook(name, "switcherContentController:layoutStateTransitionDidEndWithTransitionContext:", (self, orig, ctrl, ctx) => {
      orig(ctrl, ctx);
      if (st.active) wantShow();
    });
  }
  for (const name of ["SBMainSwitcherViewController", "SBFluidSwitcherViewController"]) {
    if (!cls(name)) continue;
    installHook(name, "viewDidAppear:", (self, orig, animated) => { orig(animated); if (st.active) wantShow(self, true); });
    installHook(name, "viewWillDisappear:", (self, orig, animated) => { orig(animated); if (st.active) switcherDidDisappear(); });
  }
}
function rememberSuggestion(v) {
  const h = hashOf(v);
  if (!h) return;
  for (let i = 0; i < st.hiddenSuggestions.length; i++) if (hashOf(st.hiddenSuggestions[i]) === h) return;
  st.hiddenSuggestions.push(v);
}
function restoreSuggestions() {
  const list = st.hiddenSuggestions.splice(0, st.hiddenSuggestions.length);
  for (let i = 0; i < list.length; i++) { try { list[i].setHidden_(false); } catch (e) {} }
}
function installSuggestionHooks() {
  const name = "SBSwitcherAppSuggestionViewController";
  if (!cls(name)) return;
  const hide = (vc) => {
    if (!prefBool("hideSuggestions", true)) return;
    try {
      const v = vc.view();
      if (v) { v.setHidden_(true); rememberSuggestion(v); }
    } catch (e) { cawarn("suggestion: " + e); }
  };
  installHook(name, "viewWillAppear:", (self, orig, animated) => { orig(animated); if (st.active) hide(self); });
  installHook(name, "viewDidLoad", (self, orig) => { orig(); if (st.active) hide(self); });
}
function installSettingsHooks() {
  const name = "SBAppSwitcherSettings";
  if (!cls(name)) return;
  // the switcher's own card size: left alone (the original tweak's small cards were for its own lock badges; on the
  // newer systems a changed deck scale lays the cards out by hand on every frame of the animation)
}

// ------------------------------------------------------------------ the tick: is the switcher still on the screen?
// On the screen at all (the tick's cheap look): a window, the host not hidden, nothing in the button's own alpha
// path at 0. A button the script has not shown yet stays hidden until a switcher is seen (then showButton).
function buttonScreenState() {
  const b = st.button;
  if (!b) return "none";
  let w = null;
  try { w = b.window(); } catch (e) { return "window?"; }
  if (!w) return "nowindow";
  try { if (w.isHidden()) return "winhidden"; } catch (e) {}
  if (st.host) {
    try { if (st.host.isHidden()) return "hosthidden"; } catch (e) {}
    try { if (Number(st.host.alpha()) < 0.05) return "hostalpha"; } catch (e) {}
  }
  try { if (b.isHidden()) return "btnhidden"; } catch (e) {}
  return "ok";
}
function tick() {
  if (!st.active) return;
  if (st.button && !hasWindow(st.button)) { detachButton(); st.switcherOpen = false; }
  if (!st.button) {
    // the button was never placed (no card event came, or it was taken off the switcher): with the switcher
    // presented, its view is the host
    if (st.switcherPresented) { refreshVisibility(false); }
    return;
  }
  try {
    refreshVisibility(false);
    // the switcher is there (its view controller is presented): its button stays on, whatever a card's own
    // hitTest said this second - that is what made Close vanish again a moment after it appeared
    if (st.switcherPresented) {
      if (!st.buttonShown) { showButton(); if (++st.shownTries <= 2) calog("button shown by the presented switcher"); }
      try { if (Number(st.button.alpha()) < 0.5) { st.button.setAlpha_(1); if (st.backdrop) st.backdrop.setAlpha_(1); } } catch (e) {}
      return;
    }
    const state = buttonScreenState();
    // the button's window is on the screen (in a window, the host not hidden) but the button is hidden or at alpha
    // 0: the card check said "not there" (a card container the system snapshots is not hit-tested to at all) -
    // trust the screen. (A hidden window means the switcher is gone: the button stays hidden with it.)
    if (state === "ok" && !st.buttonShown) {
      showButton();
      if (++st.shownTries <= 2) calog("button shown although the cards were not hit-tested (" + st.shownTries + ")");
    }
    // shown, but its alpha is 0 although the screen says it should be there: set it again
    if (st.buttonShown && state === "ok") { try { if (Number(st.button.alpha()) < 0.5) { st.button.setAlpha_(1); if (st.backdrop) st.backdrop.setAlpha_(1); calog("button alpha was 0, set again"); } } catch (e) {} }
  } catch (e) { cawarn("tick: " + e); }
}

// ------------------------------------------------------------------ start, settings, the switch
onPrefs(() => {
  if (!st.active) return;
  if (prefStr("resetLocks") !== st.appliedReset) {
    st.appliedReset = prefStr("resetLocks");
    st.locks = {};
    saveLocks();
    calog("the locked apps are cleared");
    updateAllCards();
  }
  if (st.button) { try { st.button.call("setTitle:forState:", buttonTitle(), 0); } catch (e) {} }
  if (!prefBool("hideSuggestions", true)) restoreSuggestions();
  if (!prefBool("shrinkCards", true)) wantShow();
});
onSwitch((on) => {
  st.active = !!on;
  if (st.active) {
    calog("on");
    wantShow();
    updateAllCards();
    try { if (st.switcherPresented && !st.button) attachButton(null); } catch (e) {}
  } else {
    calog("off");
    detachButton();
    restoreSuggestions();
    removeAllBadges();
  }
});

function start() {
  if (st.started) return;
  st.started = true;
  st.appliedReset = prefStr("resetLocks");
  loadLocks();
  installCardHooks();
  installSwitcherHooks();
  installSuggestionHooks();
  installSettingsHooks();
  installTouchHook();
  every(1, () => { try { tick(); } catch (e) { cawarn("tick: " + e); } });
  log("CloseAll started on " + (typeof device !== "undefined" ? device.model + " iOS " + device.system : "?") +
      " (" + st.hooked.length + " hook(s): " + st.hooked.join(", ") + ")");
}
start();
