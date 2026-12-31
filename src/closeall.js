// CloseAll 1.0.0 for jinsb — "Close All apps in the App Switcher", the jailbreak tweak CloseAll by ETHN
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
//     SBReusableSnapshotItemContainer / SBAppSwitcherPageView), each carrying its SBAppLayout. The hooks on
//     -didMoveToWindow and -layoutSubviews only queue a step (after()), as the other ports do; the step puts the
//     lock badge on the card and places the button;
//   * the button is a plain view inside the switcher's own view tree (the topmost view above a card, else
//     SBMainSwitcherViewController's view), so it comes and goes with the switcher. Its taps and the swipe down on
//     a card are read in -[UIWindow sendEvent:] (the touch still goes on), the way ControlCenter18 reads its own:
//     a block cannot be given to SpringBoard from a script, so the button has no target-action;
//   * "that app is locked" is SBAppLayout's continuousExposeIdentifier (what CloseAll remembers) or its bundle
//     id (SBDisplayItem -bundleIdentifier of -allItems / -centerItem).
//
// Not done (a script runs in SpringBoard only, and there is no C function and no block to give it):
//   * the original's clicks (AudioServicesPlaySystemSound) and its animations: the badge is shown or taken away,
//     the button flashes when it closes the apps and shakes when there is nothing to close;
//   * the blur behind the button is _UIBackdropView where the system still has it, else a translucent pill.
//
// Settings (package.json "prefs"): buttonTitle, lockNowPlaying, hideSuggestions, shrinkCards, resetLocks.

const CA_VERSION = "1.0.0";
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
  pending: [], pendingObj: {}, stepQueued: false, wantShow: false,
  closing: false, touch: null, lastCheck: 0, appliedReset: "",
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
function nowPlayingBundle() {
  try {
    const M = cls("SBMediaController");
    if (!M) return "";
    const m = M.respondsToSelector_("sharedInstance") ? M.sharedInstance() : null;
    if (!m || !hasMethod(m, "nowPlayingApplication")) return "";
    const app = m.nowPlayingApplication();
    if (!app) return "";
    const b = app.bundleIdentifier();
    return b ? String(b) : "";
  } catch (e) { return ""; }
}
function bundleOfItem(item) {
  if (!item) return "";
  try { if (hasMethod(item, "bundleIdentifier")) { const b = item.bundleIdentifier(); if (b) return String(b); } } catch (e) {}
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
  try {
    if (hasMethod(layout, "allItems")) {
      const items = layout.allItems() || [];
      for (let i = 0; i < items.length; i++) { const b = bundleOfItem(items[i]); if (b) return b; }
    }
  } catch (e) {}
  try { if (hasMethod(layout, "centerItem")) { const b = bundleOfItem(layout.centerItem()); if (b) return b; } } catch (e) {}
  try { if (hasMethod(layout, "rolesToLayoutItemsMap")) { const b = bundleOfMap(layout.rolesToLayoutItemsMap()); if (b) return b; } } catch (e) {}
  try { if (hasMethod(layout, "valueForKey:")) { const b = bundleOfMap(layout.valueForKey("_rolesToLayoutItemsMap")); if (b) return b; } } catch (e) {}
  return "";
}
function idsOfLayout(layout) {
  const out = { id: "", bundle: "" };
  if (!layout) return out;
  try { if (hasMethod(layout, "continuousExposeIdentifier")) { const v = layout.continuousExposeIdentifier(); if (v) out.id = String(v); } } catch (e) {}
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
function layoutsOfSwitcher(obj) {
  try { if (obj && hasMethod(obj, "recentAppLayouts")) { const a = obj.recentAppLayouts(); if (a && a.length) return a; } } catch (e) {}
  // no list from the switcher: the cards that are on screen carry the layouts
  const out = [];
  for (const name of CA_CARD_CLASSES) {
    if (!cls(name)) continue;
    let list = null;
    try { list = views(name) || []; } catch (e) { continue; }
    for (let i = 0; i < list.length; i++) { const l = layoutOfView(list[i]); if (l) out.push(l); }
  }
  return out;
}

// ------------------------------------------------------------------ closing all the apps
function deleteApp(bundle, first) {
  if (!bundle) return false;
  for (const t of switcherTargets(first)) {
    try {
      if (!t.respondsToSelector_("_deleteAppLayoutsMatchingBundleIdentifier:")) continue;
      t.call("_deleteAppLayoutsMatchingBundleIdentifier:", bundle);
      return true;
    } catch (e) { cawarn("delete " + bundle + ": " + e); }
  }
  return false;
}
function performClose() {
  const sw = switcherInfo();
  if (!sw) { calog("no switcher controller in this SpringBoard"); shakeButton(); return; }
  const layouts = layoutsOfSwitcher(sw.obj);
  const np = prefBool("lockNowPlaying", true) ? nowPlayingBundle() : "";
  let closed = 0, kept = 0;
  for (let i = 0; i < layouts.length; i++) {
    const ids = idsOfLayout(layouts[i]);
    if (!ids.bundle) continue;
    if (isLocked(ids, np)) { kept++; continue; }
    if (deleteApp(ids.bundle, sw.obj)) closed++;
  }
  calog("closed " + closed + " app(s), kept " + kept);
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
function updateCard(card) {
  if (!card) return;
  const layout = layoutOfView(card);
  const ids = idsOfLayout(layout);
  if (!ids.bundle && !ids.id) return;
  const np = prefBool("lockNowPlaying", true) ? nowPlayingBundle() : "";
  const locked = isLocked(ids, np);
  let badge = findBadge(card);
  if (locked) {
    if (!badge) {
      badge = makeBadge();
      if (!badge) return;
      try {
        card.setClipsToBounds_(false);              // the badge sits above the card, outside its bounds
        card.addSubview_(badge);
      } catch (e) { cawarn("badge add: " + e); return; }
    }
    try { badge.setFrame_([CA_BADGE_X, CA_BADGE_Y, CA_BADGE_SIZE, CA_BADGE_SIZE]); } catch (e) {}
  } else if (badge) {
    try { badge.removeFromSuperview(); } catch (e) {}
  }
}
function updateAllCards() {
  for (const name of CA_CARD_CLASSES) {
    if (!cls(name)) continue;
    let list = null;
    try { list = views(name) || []; } catch (e) { continue; }
    for (let i = 0; i < list.length; i++) { try { updateCard(list[i]); } catch (e) {} }
  }
}
function removeAllBadges() {
  for (const name of CA_CARD_CLASSES) {
    if (!cls(name)) continue;
    let list = null;
    try { list = views(name) || []; } catch (e) { continue; }
    for (let i = 0; i < list.length; i++) { try { const b = findBadge(list[i]); if (b) b.removeFromSuperview(); } catch (e) {} }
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
function hostFromCard(card) {
  let v = card, top = null, n = 0;
  while (v && n++ < 32) {
    let sup = null;
    try { sup = v.superview(); } catch (e) {}
    if (!sup) break;
    if (/Window$/.test(classOf(sup))) break;        // the window itself is not the switcher's view
    v = sup; top = v;
  }
  if (top) return top;
  try { return card.window(); } catch (e) { return null; }
}
function switcherRootView() {
  const info = switcherInfo();
  if (!info || !info.obj) return null;
  try { if (hasMethod(info.obj, "view")) { const v = info.obj.view(); if (v) return v; } } catch (e) {}
  return null;
}
function buttonFrameIn(host) {
  let W = 0, H = 0;
  try { const b = host.bounds(); if (b && b.length >= 4) { W = Number(b[2]) || 0; H = Number(b[3]) || 0; } } catch (e) {}
  if (!W || !H) { W = Number(device.width) || 393; H = Number(device.height) || 852; }
  return [W - CA_BTN_RIGHT - CA_BTN_W, topInset(host) + CA_BTN_TOP, CA_BTN_W, CA_BTN_H];
}
function makeBackdrop(frame) {
  try {
    const S = cls("_UIBackdropViewSettings"), B = cls("_UIBackdropView");
    if (S && B && hasMethod(S, "settingsForStyle:") && hasMethod(B, "alloc")) {
      const settings = S.call("settingsForStyle:", 4005);
      if (settings) {
        const v = B.alloc().call("initWithSettings:", settings);
        if (v) {
          v.setFrame_(frame);
          const layer = v.layer();
          if (layer) { layer.setMasksToBounds_(true); layer.setCornerRadius_(frame[3] / 3); }
          return v;
        }
      }
    }
  } catch (e) { cawarn("backdrop: " + e); }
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
  try { if (st.button) st.button.setHidden_(true); } catch (e) {}
  try { if (st.backdrop) st.backdrop.setHidden_(true); } catch (e) {}
}
function showButton() {
  if (!st.active || !st.button || st.buttonShown) return;
  try { st.button.setHidden_(false); } catch (e) {}
  try { if (st.backdrop) st.backdrop.setHidden_(false); } catch (e) {}
  st.buttonShown = true;
  try { if (st.host) { if (st.backdrop) st.host.bringSubviewToFront_(st.backdrop); st.host.bringSubviewToFront_(st.button); } } catch (e) {}
}
function detachButton() {
  try { if (st.button) st.button.removeFromSuperview(); } catch (e) {}
  try { if (st.backdrop) st.backdrop.removeFromSuperview(); } catch (e) {}
  st.button = null; st.backdrop = null; st.host = null; st.hostHash = ""; st.buttonShown = false;
}
// Puts the button on the switcher's view the first time, or when the switcher's view has changed.
function attachButton(card) {
  if (!st.active) return;
  let host = (st.host && hasWindow(st.host)) ? st.host : null;
  if (!host && card) host = hostFromCard(card);
  if (!host) host = switcherRootView();
  if (!host) return;
  const hh = hashOf(host);
  if (!hh) return;
  if (st.button && st.host && st.hostHash === hh) { showButton(); return; }
  detachButton();
  const f = buttonFrameIn(host);
  const bd = makeBackdrop(f);
  if (bd) {
    try { bd.setTag_(CA_TAGS.backdrop); host.addSubview_(bd); st.backdrop = bd; } catch (e) { cawarn("backdrop add: " + e); }
  }
  const b = makeButton(f);
  if (!b) return;
  try { host.addSubview_(b); } catch (e) { cawarn("button add: " + e); return; }
  st.host = host; st.hostHash = hh; st.button = b; st.buttonShown = false;
  showButton();
  calog("Close button on the switcher at " + Math.round(f[0]) + ", " + Math.round(f[1]));
}
function buttonOnScreen() {
  const b = st.button;
  if (!b || st.buttonShown === false) return false;
  try { if (b.isHidden()) return false; } catch (e) {}
  const w = (() => { try { return b.window(); } catch (e) { return null; } })();
  if (!w) return false;
  try { if (w.isHidden()) return false; } catch (e) {}
  return true;
}
function cardsOnScreen() {
  for (const name of CA_CARD_CLASSES) {
    if (!cls(name)) continue;
    let list = null;
    try { list = views(name) || []; } catch (e) {}
    if (!list) continue;
    for (let i = 0; i < list.length; i++) {
      try {
        const c = list[i];
        if (!c.window()) continue;
        if (c.isHidden()) continue;
        if (Number(c.alpha()) <= 0.05) continue;
        return true;
      } catch (e) {}
    }
  }
  return false;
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
function cardAt(win, event, x, y) {
  let v = null;
  try { v = win.call("hitTest:withEvent:", [x, y], event); } catch (e) { cawarn("hitTest: " + e); return null; }
  let n = 0;
  while (v && n++ < 10) {
    try { if (hasMethod(v, "appLayout")) { const l = v.appLayout(); if (l) return l; } } catch (e) {}
    try { v = v.superview(); } catch (e) { v = null; }
  }
  return null;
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
    let phase = -1, p = null;
    try { phase = Number(t.phase()); p = t.locationInWindow(); } catch (e) { continue; }
    if (!p || p.length < 2) continue;
    const x = Number(p[0]), y = Number(p[1]);
    if (phase === 0) {                              // UITouchPhaseBegan
      let card = null;
      try { card = cardAt(win, event, x, y); } catch (e) {}
      st.touch = { x: x, y: y, card: card };
      continue;
    }
    const s = st.touch;
    if (!s) continue;
    if (phase === 2) continue;                      // moved: the end of the touch tells what it was
    if (phase !== 3 && phase !== 4) continue;       // ended / cancelled
    st.touch = null;
    if (phase === 4) continue;
    const dx = x - s.x, dy = y - s.y;
    if (Math.abs(dx) < 14 && Math.abs(dy) < 14) {   // a tap
      if (pointInButton(x, y)) closeAllApps();
      continue;
    }
    if (s.card && dy >= 35 && Math.abs(dx) < 70) {  // a swipe down on a card: lock / unlock that app
      const layout = s.card;                         // (out of the hook: the step runs on the tweak's own queue)
      after(0.02, () => { try { toggleLockFor(layout); } catch (e) { cawarn("lock: " + e); } });
    }
  }
}
function installTouchHook() {
  installHook("UIWindow", "sendEvent:", (self, orig, event) => {
    orig(event);
    if (!st.active) return;
    try { if (buttonOnScreen()) handleTouch(self, event); } catch (e) { cawarn("sendEvent: " + e); }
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
// everything a hook does is queued: SpringBoard's main thread is only touched in the step below
function queueCard(card) {
  const h = hashOf(card);
  if (!h) return;
  if (!st.pendingObj[h]) { st.pendingObj[h] = card; st.pending.push(h); }
  queueStep();
}
function wantShow() { st.wantShow = true; queueStep(); }
function queueStep() {
  if (st.stepQueued) return;
  st.stepQueued = true;
  after(0.02, () => { drain(); });
}
function drain() {
  st.stepQueued = false;
  if (!st.active) { st.pending.length = 0; st.pendingObj = {}; st.wantShow = false; return; }
  const list = st.pending.splice(0, st.pending.length);
  let last = null;
  for (const h of list) {
    const card = st.pendingObj[h]; delete st.pendingObj[h];
    if (!card) continue;
    last = card;
    try { updateCard(card); } catch (e) { cawarn("card: " + e); }
  }
  try {
    if (last) attachButton(last);
    else if (st.wantShow) { st.wantShow = false; attachButton(null); }
  } catch (e) { cawarn("button step: " + e); }
  st.wantShow = false;
}
function installCardHooks() {
  for (const name of CA_CARD_CLASSES) {
    if (!cls(name)) continue;
    installHook(name, "didMoveToWindow", (self, orig) => {
      orig();
      if (!st.active) return;
      try { if (self.window()) queueCard(self); } catch (e) { cawarn("didMoveToWindow: " + e); }
    });
    installHook(name, "layoutSubviews", (self, orig) => {
      orig();
      if (!st.active) return;
      try { queueCard(self); } catch (e) { cawarn("layoutSubviews: " + e); }
    });
  }
}
function installSwitcherHooks() {
  for (const name of CA_SWITCHER_CLASSES) {
    if (!cls(name)) continue;
    // CloseAll's own notice that a layout transition began (the switcher is going) and ended (it is there)
    installHook(name, "layoutStateTransitionCoordinator:transitionDidBeginWithTransitionContext:", (self, orig, coord, ctx) => {
      orig(coord, ctx);
      if (st.active) hideButton();
    });
    installHook(name, "switcherContentController:layoutStateTransitionDidEndWithTransitionContext:", (self, orig, ctrl, ctx) => {
      orig(ctrl, ctx);
      if (st.active) wantShow();
    });
  }
  for (const name of ["SBMainSwitcherViewController", "SBFluidSwitcherViewController"]) {
    if (!cls(name)) continue;
    installHook(name, "viewDidAppear:", (self, orig, animated) => { orig(animated); if (st.active) wantShow(); });
    installHook(name, "viewWillDisappear:", (self, orig, animated) => { orig(animated); if (st.active) hideButton(); });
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
function narrowScreen() {
  try {
    const s = cls("UIScreen").mainScreen();
    const nb = s.nativeBounds();
    return !!(nb && nb.length >= 4 && Number(nb[2]) <= 750);
  } catch (e) { return false; }
}
function installSettingsHooks() {
  const name = "SBAppSwitcherSettings";
  if (!cls(name)) return;
  installHook(name, "deckSwitcherPageScale", (self, orig) => {
    const v = Number(orig());
    if (!st.active || !prefBool("shrinkCards", true) || !Number.isFinite(v)) return v;
    return v * (narrowScreen() ? 0.87 : 0.97);
  });
  installHook(name, "spacingBetweenLeadingEdgeAndIcon", (self, orig) => {
    const v = Number(orig());
    if (!st.active || !prefBool("shrinkCards", true) || !Number.isFinite(v)) return v;
    return v + 30;
  });
}

// ------------------------------------------------------------------ the tick: the button and the switcher's cards over time
function tick() {
  if (!st.active) return;
  // the view the button was put on has left the window: let go of it, the next card event makes a new one
  if (st.button && !hasWindow(st.button)) detachButton();
  if (!st.buttonShown) return;
  // the switcher is on screen while its cards are: a look at most once in a while, and only while the button shows
  const now = Date.now();
  if (now - st.lastCheck < 1200) return;
  st.lastCheck = now;
  let any = false;
  try { any = cardsOnScreen(); } catch (e) { any = true; }
  if (!any) { hideButton(); calog("the switcher is gone, button hidden"); }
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
