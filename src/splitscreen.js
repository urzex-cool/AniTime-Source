// ======================================================================
// SplitScreen for jinsb (iOS 27.0 - 27.2.x) - a script tweak from a source.
//
// Two apps opened as jinsb's built-in MilkyWay floating windows (MWWindowView) are snapped into
// a vertical split: the top window in a top pane, the second one in a bottom pane, with a dark
// grabber divider between them. The apps themselves are still MilkyWay's windows and keep
// running; this script only sets their frames and asks MilkyWay to lay the hosted scene out
// again (the same thing the MilkyWay resize does, and the same scale-mode preference file
// SplitSnap uses).
//
// What it does:
//   - picks the two topmost open MWWindowView windows (by frame y; the chosen pair is kept
//     while both stay open, so a third window never reshuffles the split);
//   - sets the top/bottom frames for the 50/50, 30/70 and 20/80 presets, with the status bar /
//     Dynamic Island and Home Indicator insets and a gap of the chosen thickness;
//   - puts a dark divider in the gap (a UIView added over the MilkyWay window host, tagged so
//     a later run finds and removes the one an earlier run left behind). On it:
//       drag up/down   - resize the split (15%..85%); the ratio stays until settings change
//                        or the pair of windows changes;
//       double tap     - swap the two windows;
//       swipe left/right - swap the two windows;
//     touches are read in -[UIWindow sendEvent:] (no blocks can cross the script bridge, so
//     there is no target-action or gesture recognizer); touches on the divider go to the
//     divider view and never reach the home screen icons underneath it;
//   - the "collapse" setting squeezes one window into a 56 pt strip (the other takes the rest);
//   - "swap" and changes of the preset/gap/insets/collapse settings re-snap at once;
//   - with "auto" on, MWWindowView -didMoveToWindow queues a check and a 2 s timer repeats it,
//     so two windows that are opened later are snapped too. Once the chosen pair is valid and
//     still open, the timer makes no views() walk at all.
//
// Limits of a script tweak (jinsb's bridge): no launch of apps (open them as MilkyWay windows
// first), no per-app state of its own (the apps keep their own state inside MilkyWay), no PiP
// snapshots. The whole split lives in SpringBoard and goes away with SplitScreen off.
// ======================================================================

const SS_DIVIDER_TAG = 1397771332;      // our divider view; also finds an earlier run's divider
const SS_GRABBER_TAG = 1397771333;
const SS_STRIP_HEIGHT = 56;             // the compact strip, pt
const SS_MIN_FRACTION = 0.15;
const SS_MAX_FRACTION = 0.85;
const SS_SCALE_PLIST = "/var/mobile/Library/Preferences/com.milkyway.reborn.scalemode.plist";

let enabled = false;
let roles = [];                         // [topHash, bottomHash] as strings; the two chosen windows
let windowsByHash = {};                 // hash -> MWWindowView (the latest proxy jinsb gave us)
let prefSwap = false;                   // the last value of the "swap" setting we acted on
let customRatio = null;                 // divider drag ratio; null = use the preset
let divider = null;                     // { view, grabber, host }
let band = null;                        // { y, h, w, usable } of the divider on screen, for touches
let touch = null;                       // the divider touch in progress
let dragQueued = false;
let pendingRatio = null;
let lastTapAt = 0;
let lastTapY = -1;
let lastLogKey = "";
let scaleKey = "";
let hooksInstalled = false;
let windowsHookOK = false;
let scaleModeWarned = false;

function sslog(s) { log("[SplitScreen] " + s); }
function ssnum(v, fallback) { const n = Number(v); return isFinite(n) ? n : fallback; }
function ssclamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
function sspresetRatio() {
  const p = String(pref("preset") || "50/50");
  return p === "30/70" ? 0.30 : p === "20/80" ? 0.20 : 0.50;
}
function sscollapse() { return String(pref("collapse") || "None"); }
function ssswapPref() { return !!pref("swap"); }
function ssautoPref() { return pref("auto") !== false; }
function ssdividerPref() { return pref("divider") !== false; }
function ssscalePref() { return pref("scaleMode") !== false; }

// jinsb makes a new JS wrapper every time an object crosses the bridge, so two references to
// one view are never ===; -isEqual: is what tells them apart.
function sameObject(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  try { return !!a.isEqual_(b); } catch (e) { return false; }
}

// ------------------------------------------------------------------ MilkyWay windows

function hashOf(w) {
  try {
    const h = w.hash();
    if (h === null || h === undefined) return "";
    return String(Number(h));
  } catch (e) { return ""; }
}
function frameOf(w) {
  try {
    const f = w.frame();
    if (f && f.length >= 4) {
      return [ssnum(f[0], 0), ssnum(f[1], 0), ssnum(f[2], 0), ssnum(f[3], 0)];
    }
  } catch (e) {}
  return [0, 0, 0, 0];
}
function isWindowOpen(w) {
  try { return !!w.isOpen(); } catch (e) { return true; }
}
function openWindows() {
  let all = [];
  try { all = views("MWWindowView") || []; } catch (e) { sslog("views(MWWindowView): " + e); return []; }
  const out = [];
  for (let i = 0; i < all.length; i++) {
    const w = all[i];
    if (!isWindowOpen(w)) continue;
    try { if (w.hidden && w.hidden()) continue; } catch (e) {}
    out.push(w);
  }
  return out;
}
function mapWindows(wins) {
  const map = {};
  for (let i = 0; i < wins.length; i++) {
    const h = hashOf(wins[i]);
    if (h) map[h] = wins[i];
  }
  return map;
}
function rolesStillOpen() {
  if (roles.length !== 2) return false;
  const a = windowsByHash[roles[0]], b = windowsByHash[roles[1]];
  if (!a || !b) return false;
  return isWindowOpen(a) && isWindowOpen(b);
}

// Chooses the two windows to split: the pair already chosen stays while both are open; a new
// pair is the two topmost windows by frame y (then x). The swap setting reverses the pair.
function ensureRoles(wins) {
  const map = mapWindows(wins);
  windowsByHash = map;
  if (roles.length === 2 && map[roles[0]] && map[roles[1]]) {
    prefSwap = ssswapPref();
    return [map[roles[0]], map[roles[1]]];
  }
  roles = [];
  customRatio = null;
  if (wins.length < 2) return null;

  const sorted = wins.slice().sort(function (a, b) {
    const fa = frameOf(a), fb = frameOf(b);
    if (Math.abs(fa[1] - fb[1]) > 1) return fa[1] - fb[1];
    if (Math.abs(fa[0] - fb[0]) > 1) return fa[0] - fb[0];
    const ha = hashOf(a), hb = hashOf(b);
    return ha < hb ? -1 : ha > hb ? 1 : 0;
  });
  const ha = hashOf(sorted[0]), hb = hashOf(sorted[1]);
  if (!ha || !hb) return null;
  prefSwap = ssswapPref();
  roles = prefSwap ? [hb, ha] : [ha, hb];
  if (wins.length > 2) sslog("more than two MilkyWay windows are open; the topmost two are used");
  return [map[roles[0]], map[roles[1]]];
}

// ------------------------------------------------------------------ layout

function computeLayout(override) {
  const W = ssnum(device.width, 393), H = ssnum(device.height, 852);
  const gap = ssclamp(ssnum(pref("gap"), 8), 0, 24);
  const topInset = ssclamp(ssnum(pref("topInset"), 54), 0, 140);
  const bottomInset = ssclamp(ssnum(pref("bottomInset"), 34), 0, 120);
  const usable = Math.max(120, H - topInset - bottomInset - gap);
  const hasOverride = override !== null && override !== undefined;
  const ratio = hasOverride ? ssclamp(Number(override), SS_MIN_FRACTION, SS_MAX_FRACTION) : sspresetRatio();
  const collapse = hasOverride ? "None" : sscollapse();
  const strip = Math.min(SS_STRIP_HEIGHT, Math.max(44, usable - 80));

  let topH, bottomH;
  if (collapse === "Top window") {
    topH = strip;
    bottomH = usable - strip;
  } else if (collapse === "Bottom window") {
    bottomH = strip;
    topH = usable - strip;
  } else {
    topH = Math.round(usable * ratio);
    bottomH = usable - topH;
  }

  return {
    W: W, H: H, gap: gap, usable: usable, strip: strip,
    topInset: topInset, bottomInset: bottomInset,
    fTop: [0, topInset, W, topH],
    fBottom: [0, topInset + topH + gap, W, bottomH],
    dividerY: topInset + topH
  };
}

function setWindowFrame(w, frame) {
  try { w.setFrame_(frame); } catch (e) { sslog("setFrame: " + e); return false; }
  try { w.setNeedsLayout(); } catch (e) {}
  try { w.layoutIfNeeded(); } catch (e) {}
  try { w.updateLayers(); } catch (e) {}     // MilkyWay's own rescale of the hosted scene
  return true;
}

// ------------------------------------------------------------------ MilkyWay scale mode

function writeScaleMode(wins) {
  if (!ssscalePref()) return;
  const key = roles.join(",");
  if (scaleKey === key) return;
  let dict = null, yes = null;
  try {
    dict = cls("NSMutableDictionary").dictionaryWithContentsOfFile_(SS_SCALE_PLIST);
    if (!dict) dict = cls("NSMutableDictionary").dictionary();
    yes = cls("NSNumber").numberWithBool_(true);
    if (!dict || !yes) return;
    for (let i = 0; i < wins.length; i++) {
      let bid = null;
      try { bid = wins[i].bundleIdentifier(); } catch (e) {}
      if (bid) dict.setObject_forKey_(yes, bid);
    }
    const ok = dict.writeToFile_atomically_(SS_SCALE_PLIST, true);
    scaleKey = key;
    sslog("scale-mode plist " + (ok ? "written" : "not written") + " for " + key);
  } catch (e) {
    if (!scaleModeWarned) { scaleModeWarned = true; sslog("scale-mode plist: " + e); }
  }
}

// ------------------------------------------------------------------ divider

function removeDivider() {
  if (divider) {
    try { divider.view.removeFromSuperview(); } catch (e) {}
    divider = null;
  }
  band = null;
}

// The divider is a plain dark UIView in the gap, made a sibling of the top window inside the
// full-screen MilkyWay host view. It takes touches (so home screen icons in the gap do not get
// them); -[UIWindow sendEvent:] reads the drag / taps / swipes. If the host is not full-screen
// the divider is skipped: the split itself still works, and the settings still control it.
function updateDivider(topWindow, L) {
  if (L.gap < 2 || !ssdividerPref()) { removeDivider(); return; }
  let host = null;
  try { host = topWindow.superview(); } catch (e) { host = null; }
  if (!host) { removeDivider(); return; }
  let hb = null;
  try { hb = host.bounds(); } catch (e) {}
  if (!hb || hb.length < 4 || Math.abs(ssnum(hb[2], 0) - L.W) > 2 || Math.abs(ssnum(hb[3], 0) - L.H) > 2) {
    removeDivider();
    return;
  }

  let existing = null;
  try { existing = host.viewWithTag_(SS_DIVIDER_TAG); } catch (e) {}
  if (existing && divider && sameObject(existing, divider.view) && sameObject(host, divider.host)) {
    try { divider.view.setFrame_([0, L.dividerY, L.W, L.gap]); } catch (e) {}
    try { divider.grabber.setFrame_([(L.W - 36) / 2, Math.max(0, (L.gap - 4) / 2), 36, Math.min(4, L.gap)]); } catch (e) {}
    try { divider.view.setHidden_(false); } catch (e) {}
    band = { y: L.dividerY, h: L.gap, w: L.W, usable: L.usable };
    return;
  }
  if (existing) { try { existing.removeFromSuperview(); } catch (e) {} }
  removeDivider();

  let v = null, g = null;
  try {
    v = cls("UIView").alloc().initWithFrame_([0, L.dividerY, L.W, L.gap]);
    v.setTag_(SS_DIVIDER_TAG);
    v.setUserInteractionEnabled_(true);
    v.setBackgroundColor_(cls("UIColor").call("colorWithWhite:alpha:", 0.04, 0.94));
    g = cls("UIView").alloc().initWithFrame_([(L.W - 36) / 2, Math.max(0, (L.gap - 4) / 2), 36, Math.min(4, L.gap)]);
    g.setTag_(SS_GRABBER_TAG);
    g.setUserInteractionEnabled_(false);
    g.setBackgroundColor_(cls("UIColor").call("colorWithWhite:alpha:", 0.62, 0.90));
    try { g.layer().setCornerRadius_(2); } catch (e) {}
    v.addSubview_(g);
    host.addSubview_(v);
    divider = { view: v, grabber: g, host: host };
    band = { y: L.dividerY, h: L.gap, w: L.W, usable: L.usable };
  } catch (e) {
    if (v) { try { v.removeFromSuperview(); } catch (e2) {} }
    divider = null;
    band = null;
    sslog("divider: " + e);
  }
}

// ------------------------------------------------------------------ apply

function applyLayout() {
  if (roles.length !== 2) return false;
  const top = windowsByHash[roles[0]], bottom = windowsByHash[roles[1]];
  if (!top || !bottom) { roles = []; removeDivider(); return false; }

  const L = computeLayout(customRatio);
  const okTop = setWindowFrame(top, L.fTop);
  const okBottom = setWindowFrame(bottom, L.fBottom);
  updateDivider(top, L);

  const ratio = customRatio !== null ? customRatio : sspresetRatio();
  const key = [roles.join(","), L.fTop.join(","), L.fBottom.join(","), String(customRatio)].join("|");
  if (key !== lastLogKey) {
    lastLogKey = key;
    sslog("layout top=" + JSON.stringify(L.fTop) + " bottom=" + JSON.stringify(L.fBottom) +
      " (" + (customRatio !== null ? "drag " + Math.round(ratio * 100) + "%" : "preset " + String(pref("preset") || "50/50")) +
      ", collapse " + (sscollapse()) + ", gap " + L.gap + ")");
  }
  return !!(okTop && okBottom);
}

function snap(reason) {
  if (!enabled) return;
  const wins = openWindows();
  const pair = ensureRoles(wins);
  if (!pair) {
    removeDivider();
    if (wins.length < 2 && lastLogKey !== "few") {
      lastLogKey = "few";
      sslog("waiting for two open MilkyWay windows (found " + wins.length + ")");
    }
    return;
  }
  if (ssscalePref()) writeScaleMode(pair);
  applyLayout();
}

// Reverses the roles (top <-> bottom) and re-applies; used by double tap / swipe, "swap", and
// by nothing else. customRatio stays: it is the height of the top pane of the same pair.
function swapRoles() {
  if (roles.length !== 2) return;
  roles.reverse();
  applyLayout();
  sslog("swapped: top=" + roles[0] + " bottom=" + roles[1]);
}

// ------------------------------------------------------------------ divider touches

function queueDragApply() {
  if (dragQueued) return;
  dragQueued = true;
  after(0.035, function () {
    dragQueued = false;
    if (!touch || !touch.dragging) return;
    customRatio = pendingRatio;
    if (!applyLayout()) snap("drag");
  });
}

function touchIdOf(t) {
  try {
    const h = t.hash();
    if (h === null || h === undefined) return "";
    return String(Number(h));
  } catch (e) { return ""; }
}

// Called from the UIWindow -sendEvent: hook after the event went on. Only touches that begin
// inside the divider band (a few points above and below the gap) are followed; everything else
// is left to SpringBoard and the apps. While a divider touch is followed, its moves only record
// a number and queue one 35 ms step, so SpringBoard's main thread is not held.
function handleDividerTouch(event) {
  if (!enabled || !band || !divider) return;
  let set = null;
  try { set = event.allTouches(); } catch (e) { return; }
  if (!set) return;
  let list = null;
  try { list = set.allObjects ? set.allObjects() : set; } catch (e) { return; }
  if (!list || list.length === undefined) return;

  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    let phase = -1;
    try { phase = Number(t.phase()); } catch (e) { continue; }
    if (phase !== 0 && phase !== 1 && phase !== 2 && phase !== 3 && phase !== 4) continue;
    let p = null;
    try { p = t.locationInWindow(); } catch (e) { continue; }
    if (!p || p.length < 2) continue;
    const x = ssnum(p[0], 0), y = ssnum(p[1], 0);
    const tid = touchIdOf(t);

    if (phase === 0) {                                  // UITouchPhaseBegan
      if (touch) continue;                              // one divider touch at a time
      if (x < 0 || x > band.w) continue;
      if (y < band.y - 8 || y > band.y + band.h + 8) continue;
      const startRatio = customRatio !== null ? customRatio : sspresetRatio();
      touch = {
        id: tid, x: x, y: y, dragging: false,
        oldCustom: customRatio,
        startRatio: startRatio,
        canResize: sscollapse() === "None"
      };
      continue;
    }

    if (!touch) continue;
    if (tid && touch.id && tid !== touch.id) continue;  // another finger

    if (phase === 4) {                                  // cancelled: undo any drag move
      customRatio = touch.oldCustom;
      touch = null;
      applyLayout();
      continue;
    }

    if (phase === 1 || phase === 2) {                   // moved / stationary
      if (!touch.canResize) continue;
      const dx = x - touch.x, dy = y - touch.y;
      if (Math.abs(dy) >= 4 && Math.abs(dy) >= Math.abs(dx) * 0.8) {
        touch.dragging = true;
        pendingRatio = ssclamp(touch.startRatio + dy / Math.max(1, band.usable), SS_MIN_FRACTION, SS_MAX_FRACTION);
        queueDragApply();
      }
      continue;
    }

    if (phase === 3) {                                  // ended
      const dx = x - touch.x, dy = y - touch.y;
      const t0 = touch;
      touch = null;

      if (Math.abs(dx) > 44 && Math.abs(dy) < 28) {     // horizontal swipe: swap
        pendingRatio = null;
        customRatio = t0.oldCustom;
        swapRoles();
        continue;
      }
      if (t0.dragging) {                                // drag: keep the ratio it ended at
        customRatio = ssclamp(t0.startRatio + dy / Math.max(1, band.usable), SS_MIN_FRACTION, SS_MAX_FRACTION);
        pendingRatio = null;
        applyLayout();
        continue;
      }
      if (Math.abs(dx) < 16 && Math.abs(dy) < 16) {     // tap / double tap
        const now = Date.now();
        if (lastTapAt && now - lastTapAt < 430 && Math.abs(y - lastTapY) < 90) {
          lastTapAt = 0;
          swapRoles();
        } else {
          lastTapAt = now;
          lastTapY = y;
        }
      }
    }
  }
}

// ------------------------------------------------------------------ hooks and automatic snap

// Checks whether the automatic mode has work: with a valid chosen pair that is still open the
// answer is no and no views() walk is made. When a window went away or a new one arrived, the
// pair is re-chosen and snapped.
function autoCheck() {
  if (!enabled || !ssautoPref()) return;
  if (rolesStillOpen()) return;
  if (roles.length) {
    roles = [];
    customRatio = null;
    removeDivider();
  }
  snap("auto");
}

function installHooks() {
  if (hooksInstalled) return;
  hooksInstalled = true;
  try {
    if (cls("MWWindowView")) {
      const ok = hook("MWWindowView", "didMoveToWindow", function (self, orig) {
        orig();
        if (!enabled || !ssautoPref()) return;
        after(0.35, function () {
          if (enabled && ssautoPref()) {
            try { autoCheck(); } catch (e) { sslog("auto: " + e); }
          }
        });
      });
      windowsHookOK = !!ok;
      if (!windowsHookOK) sslog("MWWindowView didMoveToWindow hook was not installed; auto snapping uses the 2 s scan");
    } else {
      sslog("MWWindowView is not here at start; auto snapping uses the 2 s scan");
    }
  } catch (e) { sslog("MWWindowView hook: " + e); }

  // UIWindow -sendEvent: is cheap when SplitScreen is off or has no divider: the hook returns
  // after one check. The touch still goes on to the divider view (orig first).
  try {
    hook("UIWindow", "sendEvent:", function (self, orig, event) {
      orig(event);
      if (!enabled || !band || !divider) return;
      try { handleDividerTouch(event); } catch (e) {}
    });
  } catch (e) { sslog("sendEvent hook: " + e); }
}

// ------------------------------------------------------------------ settings and switch

function onPrefsChanged() {
  if (!enabled) return;
  const sw = ssswapPref();
  if (roles.length === 2 && sw !== prefSwap) {
    roles.reverse();
    prefSwap = sw;
  }
  customRatio = null;             // a settings change returns to the preset / collapse
  scaleKey = "";
  pendingRatio = null;
  touch = null;
  after(0.05, function () {
    if (enabled) {
      try { snap("prefs"); } catch (e) { sslog("prefs: " + e); }
    }
  });
}

onSwitch(function (on) {
  enabled = !!on;
  if (!enabled) {
    removeDivider();
    touch = null;
    pendingRatio = null;
    scaleKey = "";
    sslog("off");
    return;
  }
  installHooks();
  const sw = ssswapPref();
  if (roles.length === 2 && sw !== prefSwap) roles.reverse();
  prefSwap = sw;
  after(0.55, function () {
    if (enabled) {
      try { snap("on"); } catch (e) { sslog("on: " + e); }
    }
  });
  sslog("on (" + (typeof device !== "undefined" ? device.model + " iOS " + device.system + " " + device.width + "x" + device.height : "?") + ")");
});

onPrefs(function () {
  try { onPrefsChanged(); } catch (e) { sslog("prefs: " + e); }
});

// The timer exists for the whole run and costs one pref check when auto is off. With the
// MWWindowView hook installed it only re-checks an existing pair (and picks a new one when a
// window closed); when the hook is unavailable it scans for windows every 2 s.
every(2, function () {
  try {
    if (!enabled || !ssautoPref()) return;
    if (!windowsHookOK || roles.length > 0) autoCheck();
  } catch (e) { sslog("auto: " + e); }
});

sslog("SplitScreen loaded (" + (typeof device !== "undefined" ? device.model + " iOS " + device.system : "?") + ")");
