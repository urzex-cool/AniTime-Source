#!/usr/bin/env python3
# ca_check.py - checks the CloseAll port without a device: the manifest, the script's syntax (node, when it is
# there) and a dry run against stand-ins for jinsb's bridge - a SpringBoard with a switcher, its cards and their
# app layouts, the touch stream of -[UIWindow sendEvent:], and SpringBoard's user defaults. The run says whether
# the hooks went in, whether the button is on the switcher where and how big the original's is, whether a swipe
# down on a card locks that app (and the lock badge is put on its card), whether Close closes every other app and
# keeps the locked one and the one playing now, and whether the tweak's switch puts everything back.
import json, os, re, shutil, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
bad = 0
def check(ok, what):
    global bad
    print(("  ok   " if ok else "  FAIL ") + what)
    if not ok: bad += 1

SCRIPT = os.path.join(HERE, "closeall.js")
MANIFEST = os.path.join(HERE, "closeall.json")

PRELUDE = r"""
function __wrap(h) {
  return new Proxy({ __h: h }, { get(t, k) {
    if (k === '__h') return h;
    if (k === 'call') return (s, ...a) => __send(h, s, a);
    if (k === 'toString' || k === Symbol.toPrimitive) return () => String(__send(h, 'description', []));
    if (typeof k !== 'string' || k === 'then' || k === 'toJSON') return undefined;
    return (...a) => __send(h, k, a);
  } });
}
function cls(name) { return __cls(name); }
function hook(c, sel, fn) { return __hook(String(c), String(sel), fn); }
function views(name) { return __views(String(name)); }
function after(seconds, fn) { __after(seconds, fn, false); }
function every(seconds, fn) { return __after(seconds, fn, true); }
function pref(key) { return __pref(String(key)); }
function onPrefs(fn) { __onPrefs(fn); }
function onSwitch(fn) { __onSwitch(fn); }
function whenGone(obj, sel, arg) { __gone(obj, String(sel), arg || 0); }
function log(...a) { __log(a.map(x => typeof x === 'string' ? x : (x && x.__h ? String(x) : JSON.stringify(x))).join(' ')); }
"""

# A SpringBoard of the stand-in: a window, the switcher's view with cards, the switcher controller, a media
# controller that says what is playing, SpringBoard's user defaults, and the UIKit classes the script asks for.
# Every object of it is a record; a message is one switch over the selectors the script uses - a selector the
# stand-in does not know is written down in UNKNOWN, and the dry run fails on it (a typo in a selector shows up
# there, not on the phone).
STANDIN = r"""
const LINES = [], HOOKS = [], TIMERS = [], SWITCHES = [], PREFS_FNS = [], UNKNOWN = [];
const PREFS = __PREFS__;
const DROPPED = __DROPPED__;
const device = { model: "iPhone18,1", system: "27.2", width: 393, height: 852, scale: 3, duo: false };
let NEXT = 0;
const ALL = [];                 // every record made here (views() looks through it)
const DELETED = [];             // the bundle ids -_deleteAppLayoutsMatchingBundleIdentifier: was called with
const DEFAULTS = {};            // NSUserDefaults of the stand-in
let HAPTIC = 0;                 // impactOccurred calls
const ANIMKEYS = [];            // addAnimation:forKey: keys
const WINDOW_CLASSES = ["UIWindow"];
const REC = "__rec";

function rec(clsName, o) {
  o = o || {};
  const r = { __id: ++NEXT, cls: clsName, isClass: !!o.isClass, subs: [], sup: null, hidden: false, alpha: 1, tag: 0,
              frame: o.frame || [0, 0, 0, 0], bounds: o.bounds || null, safe: o.safe || [0, 0, 0, 0],
              responds: o.responds || null, data: o.data || {}, layer: null, isWindow: !!o.isWindow };
  if (!o.isClass) ALL.push(r);
  return r;
}
function wrap(r) {
  const fn = function () { return wrap(rec("r")); };
  return new Proxy(fn, {
    get(t, k) {
      if (k === REC) return r;
      if (k === "__h") return r;
      if (k === "call") return (s, ...a) => __send(r, s, a);
      if (k === "toString" || k === Symbol.toPrimitive) return () => "host(" + r.cls + "#" + r.__id + ")";
      if (typeof k !== "string" || k === "then" || k === "toJSON") return undefined;
      return (...a) => __send(r, k, a);
    },
    apply() { return wrap(rec("r")); },
  });
}
const W = (r) => (r && r instanceof Object && !Array.isArray(r) && !r[REC]) ? wrap(r) : r;
const un = (v) => (v && (typeof v === "object" || typeof v === "function") && v[REC]) ? v[REC] : v;
const WA = (list) => (list || []).map(W);
function req(v, what) { const r = un(v); if (!r || !r.cls || typeof r.cls !== "string") throw new Error("not an object: " + what); return r; }

// ---- the selector Script.m makes of a script's name: a name with ":" is taken as it is, else the last "_" and
// as many inner ones as there are arguments become colons
function selOf(name, n) {
  if (name.indexOf(":") >= 0 || name.indexOf("_") < 0 || n === 0) return name;
  if (name.slice(-1) !== "_") return name;
  let s = name.slice(0, -1) + ":";
  let need = n - 1;
  if (!need) return s;
  const ch = s.split("");
  for (let i = ch.length - 2; i > 0 && need > 0; i--) if (ch[i] === "_") { ch[i] = ":"; need--; }
  return ch.join("");
}
function sub(parent, child) { child.sup = parent; parent.subs.push(child); }
function detach(child) {
  if (child.sup) { const i = child.sup.subs.indexOf(child); if (i >= 0) child.sup.subs.splice(i, 1); child.sup = null; }
}
function winOf(r) { let v = r; while (v) { if (v.isWindow) return v; v = v.sup; } return null; }
function inWindow(r) { return !!winOf(r); }
function hit(r, x, y) {
  if (r.hidden) return null;
  for (let i = r.subs.length - 1; i >= 0; i--) {
    const c = r.subs[i];
    const f = c.frame;
    if (x >= f[0] && x <= f[0] + f[2] && y >= f[1] && y <= f[1] + f[3]) {
      const deeper = hit(c, x - f[0], y - f[1]);
      return deeper || c;
    }
  }
  return r;
}

// ---- the stand-in's SpringBoard
const SCREEN = rec("UIWindow", { frame: [0, 0, 393, 852], safe: [59, 0, 34, 0], isWindow: true });
const ROOT = rec("SBFluidSwitcherContentView", { frame: [0, 0, 393, 852] });
sub(SCREEN, ROOT);
const SWITCHER = rec("SBMainSwitcherControllerCoordinator", {});
SWITCHER.data.root = SCREEN;
const SWITCHER_VC = rec("SBMainSwitcherViewController");
const MEDIA = rec("SBMediaController", {});
const PLAYING = { app: null };
const SUGGEST = rec("SBSwitcherAppSuggestionViewController");
const SUGGEST_VIEW = rec("UIView", { frame: [0, 0, 393, 200] });
sub(ROOT, SUGGEST_VIEW);
const SCREENOBJ = rec("UIScreen", { responds: { nativeBounds: 1 } });
SCREENOBJ.data.native = [0, 0, 1179, 2556];
const MEDIA_APP = rec("SBApplication", { data: { bundle: "com.apple.Music" } });
MEDIA.data.app = MEDIA_APP;
SWITCHER_VC.data.root = ROOT;

// app layouts of the switcher: one per app, made by the probe with makeApp(). makeGroup() is a layout that
// holds several apps at once (Split View, Slide Over, a group of apps): allItems gives one item per app.
let LAYOUTS = [];
function makeGroup(bundles) {
  const items = bundles.map((b) => rec("SBDisplayItem", { data: { bundle: b } }));
  const l = rec("SBAppLayout", { data: { bundle: bundles[0], items: items } });
  LAYOUTS.push(l);
  return { layout: l, items: items, bundles: bundles };
}
function makeApp(bundle) {
  const item = rec("SBDisplayItem", { data: { bundle: bundle } });
  const l = rec("SBAppLayout", { data: { bundle: bundle, item: item, items: [item] } });
  LAYOUTS.push(l);
  return { layout: l, item: item, bundle: bundle };
}
function makeCard(layout, frame) {
  const c = rec("SBFluidSwitcherItemContainer", { frame: frame });
  c.data.layout = layout;
  c.responds = { appLayout: 1 };
  return c;
}

const CLASSES = ["UIWindow", "UIView", "UIButton", "UILabel", "UIImageView", "UIImage", "UIColor", "UIFont", "UIScreen",
  "UIControl", "UIImpactFeedbackGenerator", "NSUserDefaults", "_UIBackdropView", "_UIBackdropViewSettings", "CAKeyframeAnimation",
  "NSValue", "CALayer", "SBMainSwitcherControllerCoordinator", "SBMainSwitcherViewController", "SBFluidSwitcherViewController",
  "SBMediaController", "SBFluidSwitcherItemContainer", "SBSwitcherAppSuggestionViewController", "SBAppSwitcherSettings",
  "SBApplication", "SBAppLayout", "SBDisplayItem"];
const CLASS_RESP = {
  "SBMainSwitcherControllerCoordinator": { sharedInstance: 1, alloc: 1 },
  "SBMainSwitcherViewController": { sharedInstance: 1, alloc: 1 },
  "SBMediaController": { sharedInstance: 1, alloc: 1 },
  "UIColor": { systemIndigoColor: 1, alloc: 1 },
  "UIFont": { "boldSystemFontOfSize:": 1, "systemFontOfSize:weight:": 1, alloc: 1 },
  "_UIBackdropViewSettings": { "settingsForStyle:": 1, alloc: 1 },
  "_UIBackdropView": { alloc: 1 },
  "SBAppSwitcherSettings": { alloc: 1 },
};
const BASE_RESP = {
  "SBFluidSwitcherItemContainer": { appLayout: 1 },
  "SBAppLayout": { continuousExposeIdentifier: 1, allItems: 1 },
  "SBDisplayItem": { bundleIdentifier: 1 },
  "SBMainSwitcherControllerCoordinator": { recentAppLayouts: 1, "_deleteAppLayoutsMatchingBundleIdentifier:": 1 },
  "SBMainSwitcherViewController": { view: 1, recentAppLayouts: 1, "_deleteAppLayoutsMatchingBundleIdentifier:": 1 },
  "SBMediaController": { nowPlayingApplication: 1 },
  "SBApplication": { bundleIdentifier: 1 },
};
const CLASSES_DROPPED = DROPPED || [];
function __cls(name) {
  if (CLASSES.indexOf(name) < 0 || CLASSES_DROPPED.indexOf(name) >= 0) return null;
  if (!__cls.cache) __cls.cache = {};
  if (!__cls.cache[name]) __cls.cache[name] = rec(name, { isClass: true });
  return wrap(__cls.cache[name]);
}

// ---- the messages
function __send(r, sel, a) {
  const s = selOf(sel, a.length);
  if (s === "description") return "host(" + r.cls + "#" + r.__id + ")";
  if (s === "class") return r.cls;
  if (s === "hash") return r.__id * 2654435761 % 1000003;
  if (s === "respondsToSelector:") {
    const q = String(a[0]);
    if (r.isClass) return !!(CLASS_RESP[r.cls] && CLASS_RESP[r.cls][q]);
    if (r.responds && (q in r.responds)) return !!r.responds[q];
    return !!(BASE_RESP[r.cls] && BASE_RESP[r.cls][q]);
  }
  if (s === "isEqual:") { const o = un(a[0]); return o === r || (o && o.__id === r.__id); }
  // ---- class messages
  if (r.isClass) {
    switch (s) {
      case "alloc": {
        const o = rec(r.cls);
        o.data.alloc = true;
        return wrap(o);
      }
      case "sharedInstance":
        if (r.cls === "SBMainSwitcherControllerCoordinator") return wrap(SWITCHER);
        if (r.cls === "SBMainSwitcherViewController") return wrap(SWITCHER_VC);
        if (r.cls === "SBMediaController") return wrap(MEDIA);
        break;
      case "whiteColor": case "blackColor": case "clearColor": case "systemIndigoColor": {
        const c = rec("UIColor"); c.data.color = s; return wrap(c);
      }
      case "colorWithWhite:alpha:": {
        const c = rec("UIColor"); c.data.white = a[0]; c.data.alpha = a[1]; return wrap(c);
      }
      case "boldSystemFontOfSize:": case "systemFontOfSize:weight:": {
        const f = rec("UIFont"); f.data.size = a[0]; return wrap(f);
      }
      case "systemImageNamed:": { const i = rec("UIImage"); i.data.symbol = a[0]; return wrap(i); }
      case "mainScreen": return wrap(SCREENOBJ);
      case "standardUserDefaults": return wrap(UD);
      case "settingsForStyle:": { const st = rec("_UIBackdropViewSettings"); st.data.style = a[0]; return wrap(st); }
      case "animationWithKeyPath:": { const an = rec("CAKeyframeAnimation"); an.data.path = a[0]; return wrap(an); }
      case "valueWithCATransform3D:": { const v = rec("NSValue"); v.data.t3d = a[0]; return wrap(v); }
    }
    UNKNOWN.push(r.cls + " +" + s);
    return wrap(rec("r"));
  }
  // ---- object messages
  switch (s) {
    case "alloc": { const o = rec(r.cls); return wrap(o); }      // (sent to an object: not expected, but safe)
    case "initWithFrame:": { r.frame = a[0]; return wrap(r); }
    case "initWithStyle:": { r.data.style = a[0]; return wrap(r); }
    case "initWithSettings:": { r.data.settings = a[0]; return wrap(r); }
    case "frame": return r.frame.slice();
    case "bounds": return (r.bounds || [0, 0, r.frame[2], r.frame[3]]).slice();
    case "setFrame:": r.frame = a[0]; return undefined;
    case "setBounds:": r.bounds = a[0]; return undefined;
    case "safeAreaInsets": return r.safe.slice();
    case "setHidden:": r.hidden = !!a[0]; return undefined;
    case "isHidden": return r.hidden;
    case "setAlpha:": r.alpha = a[0]; return undefined;
    case "alpha": return r.alpha;
    case "setTag:": r.tag = a[0]; return undefined;
    case "tag": return r.tag;
    case "addSubview:": sub(r, req(a[0], "addSubview")); return undefined;
    case "insertSubview:atIndex:": r.subs.splice(a[1], 0, req(a[0], "insert")); req(a[0], "insert").sup = r; return undefined;
    case "removeFromSuperview": detach(r); return undefined;
    case "bringSubviewToFront:": { const c = req(a[0], "front"); const i = r.subs.indexOf(c); if (i >= 0) { r.subs.splice(i, 1); r.subs.push(c); } return undefined; }
    case "subviews": return WA(r.subs);
    case "superview": return r.sup ? wrap(r.sup) : null;
    case "window": { const w = winOf(r); return w ? wrap(w) : null; }
    case "setBackgroundColor:": { r.data.bg = un(a[0]); return undefined; }
    case "setClipsToBounds:": { r.data.clips = !!a[0]; return undefined; }
    case "setUserInteractionEnabled:": { r.data.ue = !!a[0]; return undefined; }
    case "layer": { if (!r.layer) r.layer = rec("CALayer"); return wrap(r.layer); }
    case "setCornerRadius:": r.data.radius = a[0]; return undefined;
    case "setCornerCurve:": r.data.curve = a[0]; return undefined;
    case "setMasksToBounds:": r.data.masks = !!a[0]; return undefined;
    case "setShadowRadius:": r.data.shR = a[0]; return undefined;
    case "setShadowOpacity:": r.data.shO = a[0]; return undefined;
    case "setShadowColor:": r.data.shC = a[0]; return undefined;
    case "addAnimation:forKey:": ANIMKEYS.push(String(a[1])); return undefined;
    case "setTitle:forState:": r.data.title = String(a[0]); r.data.titleState = a[1]; return undefined;
    case "setTitleColor:forState:": r.data.titleColor = un(a[0]); return undefined;
    case "titleLabel": { if (!r.label) r.label = rec("UILabel"); return wrap(r.label); }
    case "setFont:": r.data.font = un(a[0]); return undefined;
    case "setImage:": r.data.image = un(a[0]); return undefined;
    case "setTintColor:": r.data.tint = un(a[0]); return undefined;
    case "setContentMode:": r.data.mode = a[0]; return undefined;
    case "phase": return r.data.phase;                                   // UITouch
    case "locationInWindow": return [r.data.x, r.data.y];
    case "CGColor": return 0x1234;
    case "convertRect:toView:": return r.frame.slice();
    case "hitTest:withEvent:": { const p = a[0]; return wrap(hit(r, p[0], p[1])); }
    case "prepare": return undefined;
    case "impactOccurred": HAPTIC++; return undefined;
    case "setValues:": r.data.values = a[0]; return undefined;
    case "setAutoreverses:": r.data.autorev = !!a[0]; return undefined;
    case "setRepeatCount:": r.data.repeat = a[0]; return undefined;
    case "setDuration:": r.data.duration = a[0]; return undefined;
    case "synchronize": return true;
    case "arrayForKey:": { const v = DEFAULTS[String(a[0])]; return v ? v.slice() : null; }
    case "setObject:forKey:": { const v = a[0]; DEFAULTS[String(a[1])] = Array.isArray(v) ? v.slice() : v; return undefined; }
    // the switcher and its app layouts
    case "recentAppLayouts": return WA(LAYOUTS);
    case "_deleteAppLayoutsMatchingBundleIdentifier:": {
      const b = String(a[0]); DELETED.push(b);
      // a layout goes when one of its items is of that app (a group of apps: that app's item is taken out)
      LAYOUTS = LAYOUTS.filter((l) => {
        const items = l.data.items ? l.data.items : [l.data.item];
        for (let i = 0; i < items.length; i++) if (items[i].data.bundle === b || l.data.bundle === b) return false;
        return true;
      });
      return undefined;
    }
    case "view": return r.data.root ? wrap(r.data.root) : wrap(SUGGEST_VIEW);
    case "nowPlayingApplication": return PLAYING.app ? wrap(PLAYING.app) : null;
    case "bundleIdentifier": return r.data.bundle || "";
    case "continuousExposeIdentifier": return r.data.bundle || "";
    case "allItems": return WA(r.data.items ? r.data.items : [r.data.item]);
    case "appLayout": return r.data.layout ? wrap(r.data.layout) : null;
    case "nativeBounds": return SCREENOBJ.data.native.slice();
  }
  UNKNOWN.push(r.cls + " -" + s);
  return wrap(rec("r"));
}

// ---- the bridge itself
const UD = rec("NSUserDefaults");
function __hook(c, s, f) { HOOKS.push([c, s, f]); return true; }
function __views(n) { return WA(ALL.filter((r) => r.cls === n && inWindow(r))); }
function __after(t, f, rep) { TIMERS.push([t, f, rep]); return () => {}; }
function __pref(k) { return Object.prototype.hasOwnProperty.call(PREFS, k) ? PREFS[k] : undefined; }
function __onPrefs(f) { PREFS_FNS.push(f); }
function __onSwitch(f) { SWITCHES.push(f); }
function __gone(o, s, a) {}
function __log(s) { LINES.push(String(s)); }

// ---- helpers the probe uses (they are not the API a script sees; the names do not clash with the script's own)
function runTimers() {
  for (let pass = 0; pass < 32; pass++) {
    const run = TIMERS.splice(0, TIMERS.length);
    if (!run.length) break;
    // a repeating timer (every()) stays registered: the tick runs at the end of the pass, as it does on the phone
    for (const [t, f, rep] of run) { f(); if (rep) TIMERS.push([t, f, rep]); }
  }
}
function hookFn(cls, sel) {
  for (const [c, s, f] of HOOKS) if (c === cls && s === sel) return f;
  return null;
}
function callHook(cls, sel, self, ...args) {
  const f = hookFn(cls, sel);
  if (!f) throw new Error("no hook " + cls + " " + sel);
  let called = false;
  const orig = (...a) => { called = true; return undefined; };
  return f(self, orig, ...args);
}
function makeTouch(phase, x, y) {
  const t = rec("UITouch");
  t.responds = { phase: 1, locationInWindow: 1 };
  t.data.phase = phase; t.data.x = x; t.data.y = y;
  return t;
}
// a touch as SpringBoard's window sees it: began -> moved (optional) -> ended, through -[UIWindow sendEvent:]
function sendTouch(x0, y0, x1, y1) {
  const f = hookFn("UIWindow", "sendEvent:");
  if (!f) throw new Error("no UIWindow -sendEvent: hook");
  const fire = (phase, x, y) => {
    const touches = [makeTouch(phase, x, y)];
    const set = { allObjects: () => touches.map(wrap) };
    const event = { allTouches: () => set };
    let called = false;
    f(wrap(SCREEN), (...a) => { called = true; return undefined; }, event);
  };
  fire(0, x0, y0);
  if (x1 !== x0 || y1 !== y0) fire(2, (x0 + x1) / 2, (y0 + y1) / 2);
  fire(3, x1, y1);
}
function viewWithTag(parent, tag) {
  for (const c of parent.subs) if (Number(c.tag) === tag) return c;
  return null;
}
function prefsChanged() { for (const f of PREFS_FNS) f(); }
function switchTo(on) { for (const f of SWITCHES) f(on); }
// what the script's every(1, ...) registered: running the tick here is what the per-second timer does on the phone
function runTicks() { for (const [t, f] of TIMERS.slice()) if (t === 1) f(); }
"""

PROBE = r"""
let probeProblems = [];
const BUTTON = parseInt("43414c42", 16), BACKDROP = parseInt("43414c4b", 16), BADGE = parseInt("43414c4c", 16);
const P = (ok, what) => { if (!ok) probeProblems.push(what); };
const has = (cls, sel) => !!hookFn(cls, sel);
try {
  // ---- the hooks are all in where the classes of iOS 27 are
  P(has("SBFluidSwitcherItemContainer", "didMoveToWindow"), "no SBFluidSwitcherItemContainer -didMoveToWindow hook");
  P(!has("SBFluidSwitcherItemContainer", "layoutSubviews"), "SBFluidSwitcherItemContainer -layoutSubviews is hooked (called every frame, it made the switcher crawl)");
  P(!has("SBAppSwitcherSettings", "deckSwitcherPageScale"), "deckSwitcherPageScale is hooked again (the cards' own size is left alone)");
  P(has("UIWindow", "sendEvent:"), "no UIWindow -sendEvent: hook");
  P(has("UIControl", "touchesEnded:withEvent:"), "no UIControl -touchesEnded:withEvent: hook");
  P(has("SBMainSwitcherControllerCoordinator", "layoutStateTransitionCoordinator:transitionDidBeginWithTransitionContext:"), "no coordinator transitionDidBegin hook");
  P(has("SBMainSwitcherControllerCoordinator", "switcherContentController:layoutStateTransitionDidEndWithTransitionContext:"), "no coordinator transitionDidEnd hook");
  P(has("SBMainSwitcherViewController", "viewDidAppear:"), "no SBMainSwitcherViewController -viewDidAppear: hook");
  P(has("SBMainSwitcherViewController", "viewWillDisappear:"), "no SBMainSwitcherViewController -viewWillDisappear: hook");
  P(has("SBSwitcherAppSuggestionViewController", "viewWillAppear:"), "no suggestion viewWillAppear hook");
  P(has("SBSwitcherAppSuggestionViewController", "viewDidLoad"), "no suggestion viewDidLoad hook");
  P(!has("SBAppSwitcherSettings", "spacingBetweenLeadingEdgeAndIcon"), "spacingBetweenLeadingEdgeAndIcon is hooked again");
  P(startLineLogged(), "the start line was not logged");

  // ---- the three apps of the switcher
  const safari = makeApp("com.apple.mobilesafari");
  const music = makeApp("com.apple.Music");          // the one playing now
  const weather = makeApp("com.apple.Weather");
  PLAYING.app = MEDIA_APP;
  const cardMusic = makeCard(music.layout, [-300, 150, 280, 440]);   // off screen to the left
  const cardWeather = makeCard(weather.layout, [40, 150, 280, 440]);
  sub(ROOT, cardMusic); sub(ROOT, cardWeather);

  // the switcher appears: the cards move into the window
  callHook("SBFluidSwitcherItemContainer", "didMoveToWindow", wrap(cardMusic));
  callHook("SBFluidSwitcherItemContainer", "didMoveToWindow", wrap(cardWeather));
  runTimers();

  // ---- the button is on the switcher's window, top right: 55 x 25, 13 from the right, 10 under the safe area
  const button = viewWithTag(SCREEN, BUTTON);
  P(!!button, "the Close button was not put on the switcher's view");
  if (button) {
    P(Math.abs(button.frame[0] - (393 - 13 - 55)) < 0.01 && Math.abs(button.frame[2] - 55) < 0.01 && Math.abs(button.frame[3] - 25) < 0.01,
      "the button's frame is not [325, .., 55, 25]: " + JSON.stringify(button.frame));
    P(Math.abs(button.frame[1] - (59 + 10)) < 0.01, "the button is not 10 pt under the safe area: y " + button.frame[1]);
    P(button.data.title === "Close", "the button's title is not Close: " + button.data.title);
    P(!button.hidden, "the button is hidden");
  }
  P(!!viewWithTag(SCREEN, BACKDROP), "the pill/backdrop behind the button is missing");
  P(ANIMKEYS.length === 0, "an animation was made before anything happened");

  // ---- the lock badge: the app playing now has one, the others do not
  P(!!viewWithTag(cardMusic, BADGE), "the app playing now has no lock badge");
  P(!viewWithTag(cardWeather, BADGE), "an app that is not locked has a lock badge");

  // ---- a swipe down on the Weather card locks Weather
  const swipes0 = DELETED.length;
  sendTouch(150, 200, 150, 270);
  runTimers();
  P(DEFAULTS["com.urzex.closeall.locks"] && DEFAULTS["com.urzex.closeall.locks"].indexOf("com.apple.Weather") >= 0,
    "the swipe down did not save Weather as locked: " + JSON.stringify(DEFAULTS["com.urzex.closeall.locks"]));
  P(HAPTIC === 1, "the swipe down gave no haptic (" + HAPTIC + ")");
  P(!!viewWithTag(cardWeather, BADGE), "Weather is locked but has no badge");
  P(DELETED.length === swipes0, "the swipe down closed something");

  // ---- a tap on the Close button closes every app that is not locked and not playing now
  sendTouch(350, 81, 350, 81);
  runTimers();
  P(DELETED.length === 1 && DELETED[0] === "com.apple.mobilesafari", "Close did not close exactly Safari: " + JSON.stringify(DELETED));
  P(!!viewWithTag(SCREEN, BUTTON), "the button went away after the tap");

  // ---- a second tap: only Music (playing now) and Weather (locked) are left: nothing closes, the button shakes
  sendTouch(350, 81, 350, 81);
  runTimers();
  P(DELETED.length === 1, "the second tap closed an app that is kept: " + JSON.stringify(DELETED));
  P(ANIMKEYS.indexOf("shake") >= 0, "there was nothing to close and the button did not shake: " + JSON.stringify(ANIMKEYS));

  // ---- a card that holds several apps at once (Split View / a group): Close closes every app of it, not the
  // first one only. Notes and Mail are in one layout; Music is still playing and Weather is locked, so both
  // of those are kept.
  const group = makeGroup(["com.apple.Notes", "com.apple.mail"]);
  const cardGroup = makeCard(group.layout, [40, 150, 280, 440]);
  sub(ROOT, cardGroup);
  callHook("SBFluidSwitcherItemContainer", "didMoveToWindow", wrap(cardGroup));
  const del0 = DELETED.length;
  sendTouch(350, 81, 350, 81);
  runTimers();
  const closedNow = DELETED.slice(del0);
  P(closedNow.indexOf("com.apple.Notes") >= 0 && closedNow.indexOf("com.apple.mail") >= 0,
    "Close closed only part of an app group (a Split View card): " + JSON.stringify(closedNow));
  P(closedNow.indexOf("com.apple.Music") < 0 && closedNow.indexOf("com.apple.Weather") < 0,
    "Close closed an app that is kept (playing now / locked): " + JSON.stringify(closedNow));
  detach(cardGroup);

  // ---- the suggestions are hidden when they come up
  callHook("SBSwitcherAppSuggestionViewController", "viewWillAppear:", wrap(SUGGEST), false);
  P(SUGGEST_VIEW.hidden === true, "the suggestions were not hidden");

  // ---- a new title in the settings
  PREFS.buttonTitle = "Закрыть";
  prefsChanged();
  P(!!button && button.data.title === "Закрыть", "the pref buttonTitle did not change the button's text: " + (button && button.data.title));
  PREFS.buttonTitle = "Close";
  prefsChanged();

  // ---- the tweak's switch off: button, badges and suggestions are put back
  switchTo(false);
  const closedBeforeOff = DELETED.length;
  P(!viewWithTag(SCREEN, BUTTON) && !viewWithTag(SCREEN, BACKDROP), "the switch off left the button on the switcher");
  P(!viewWithTag(cardWeather, BADGE) && !viewWithTag(cardMusic, BADGE), "the switch off left lock badges on the cards");
  P(SUGGEST_VIEW.hidden === false, "the switch off did not put the suggestions back");
  sendTouch(350, 81, 350, 81); runTimers();
  P(DELETED.length === closedBeforeOff, "a tap closed an app while the tweak was switched off: " + JSON.stringify(DELETED));

  // ---- and on again: the button comes back on a card event
  switchTo(true);
  runTimers();
  P(!!viewWithTag(SCREEN, BUTTON), "the switch on did not put the button back");
  P(!!viewWithTag(cardMusic, BADGE), "the switch on did not put the lock badges back");

  // ---- the locked apps are cleared from the settings
  PREFS.resetLocks = "1";
  prefsChanged();
  P(!DEFAULTS["com.urzex.closeall.locks"] || DEFAULTS["com.urzex.closeall.locks"].length === 0, "resetLocks did not clear the locked apps");
  P(!viewWithTag(cardWeather, BADGE), "the cleared lock left its badge");

  // ---- the switcher is closed: its window goes hidden (that is the last thing SpringBoard does when the
  // switcher closes); the tick, every second on the phone, sees that and hides the button.
  // The switch off and on above took that button off the switcher and put a new one there: look it up again.
  const buttonNow = viewWithTag(SCREEN, BUTTON);
  detach(cardWeather); detach(cardMusic);
  SCREEN.hidden = true;
  runTimers();
  runTicks();
  P(!!buttonNow && buttonNow.hidden === true && buttonNow.alpha === 0, "the switcher closed but the button is still shown: hidden=" + (buttonNow && buttonNow.hidden) + " alpha=" + (buttonNow && buttonNow.alpha));
  // ---- and opens again: the window is back on screen, a card comes into it; the tick shows the button again
  SCREEN.hidden = false;
  sub(ROOT, cardWeather); sub(ROOT, cardMusic);
  callHook("SBFluidSwitcherItemContainer", "didMoveToWindow", wrap(cardWeather));
  runTimers();
  runTicks();
  P(!!buttonNow && buttonNow.hidden === false && buttonNow.alpha === 1, "the switcher opened again but the button did not come back: hidden=" + (buttonNow && buttonNow.hidden) + " alpha=" + (buttonNow && buttonNow.alpha));

  // ---- fallback when iOS does not send a card event: use the switcher's own view controller, not the coordinator
  switchTo(false);
  detach(cardWeather); detach(cardMusic);
  switchTo(true);
  callHook("SBMainSwitcherViewController", "viewDidAppear:", wrap(SWITCHER_VC), false);
  runTimers(); runTicks();
  const fallbackButton = viewWithTag(ROOT, BUTTON);
  P(!!fallbackButton && !fallbackButton.hidden && fallbackButton.alpha === 1,
    "the switcher view controller appeared without card events but Close did not show: " + JSON.stringify(fallbackButton && { hidden: fallbackButton.hidden, alpha: fallbackButton.alpha }));
  callHook("SBMainSwitcherViewController", "viewWillDisappear:", wrap(SWITCHER_VC), false);
  P(!!fallbackButton && fallbackButton.hidden && fallbackButton.alpha === 0, "Close remained shown after the switcher view disappeared");

  // ---- nothing in the stand-in was asked a selector it does not know (a typo would end up here)
  P(UNKNOWN.length === 0, "selectors the stand-in does not know: " + UNKNOWN.join(", "));
} catch (e) { probeProblems.push("threw: " + (e && e.stack ? String(e.stack).split("\n").slice(0, 3).join(" | ") : String(e))); }
function startLineLogged() { for (const l of LINES) if (l.indexOf("CloseAll started") >= 0) return true; return false; }
process.stdout.write(JSON.stringify({ hooks: HOOKS.map(h => h[0] + " -" + h[1]), deleted: DELETED, lines: LINES, problems: probeProblems }) + "\n");
"""

def dry_run(node, script, prefs, dropped=None, probe=PROBE):
    code = (PRELUDE + STANDIN.replace("__PREFS__", json.dumps(prefs)).replace("__DROPPED__", json.dumps(dropped or []))
            + "\n" + script + "\n" + probe)
    tmp = os.path.join(tempfile.mkdtemp(), "dry.js")
    open(tmp, "w", encoding="utf-8").write(code)
    r = subprocess.run([node, tmp], capture_output=True, text=True)
    try: os.remove(tmp); os.rmdir(os.path.dirname(tmp))
    except OSError: pass
    return r

def main():
    script = open(SCRIPT, encoding="utf-8").read()
    pkg = json.load(open(MANIFEST, encoding="utf-8"))
    for k in ("id", "name", "version"):
        check(isinstance(pkg.get(k), str) and bool(pkg[k]), "closeall.json: " + k)
    check(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,99}", pkg["id"]) is not None, "id is a valid jinsb identifier")
    kinds = {"switch", "slider", "text", "choice", "note"}
    keys = set()
    for r in pkg.get("prefs", []):
        check(r.get("kind") in kinds, "pref kind %s" % r.get("kind"))
        if r["kind"] != "note":
            check(bool(r.get("key")), "pref %s has a key" % r.get("key"))
            keys.add(r.get("key"))
        if r["kind"] == "text": check(isinstance(r.get("default"), str), "text %s: default is text" % r.get("key"))
        if r["kind"] == "switch": check(isinstance(r.get("default"), bool), "switch %s: default is a bool" % r.get("key"))
    for key in ("buttonTitle", "lockNowPlaying", "hideSuggestions", "shrinkCards", "resetLocks"):
        check(key in keys, "prefs have the setting %s" % key)
    check(pkg["id"] == "com.nahtedetihw.closeall", "the package id is the original tweak's (com.nahtedetihw.closeall)")

    node = shutil.which("node")
    if not node:
        print("  note  node is not installed: syntax and the dry run were not checked")
        print("check: " + ("FAILED (%d)" % bad if bad else "all fine")); return

    tmp = tempfile.mkdtemp()
    try:
        f = os.path.join(tmp, "closeall.js")
        open(f, "w", encoding="utf-8").write(script)
        r = subprocess.run([node, "--check", f], capture_output=True, text=True)
        check(r.returncode == 0, "node --check: " + (r.stderr.strip().splitlines()[-1] if r.returncode else "syntax is fine"))

        prefs = {"buttonTitle": "Close", "lockNowPlaying": True, "hideSuggestions": True, "shrinkCards": True, "resetLocks": ""}
        r = dry_run(node, script, prefs)
        if r.returncode != 0:
            check(False, "dry run: " + (r.stderr.strip().splitlines()[-1] if r.stderr.strip() else "failed"))
        else:
            res = json.loads(r.stdout.strip().splitlines()[-1])
            check(len(res["hooks"]) >= 10, "dry run: %d hooks installed (%s)" % (len(res["hooks"]), "; ".join(res["hooks"])))
            check(any("CloseAll started" in l for l in res["lines"]), "dry run: the start line was logged")
            errs = [l for l in res["lines"] if ("Error" in l or "exception" in l.lower())]
            check(not errs, "dry run: nothing threw inside the script" + (" (" + " | ".join(errs) + ")" if errs else ""))
            prob = res.get("problems") or []
            check(len(prob) == 0, "dry run: the button, the lock badge, the swipe down, Close and the switch behave"
                  + (" (" + " | ".join(prob) + ")" if prob else ""))

        # the switches of the settings off: CloseAll is quieter but keeps working
        prefs3 = dict(prefs); prefs3["lockNowPlaying"] = False; prefs3["hideSuggestions"] = False; prefs3["shrinkCards"] = False
        r3 = dry_run(node, script, prefs3)
        if r3.returncode != 0:
            check(False, "dry run with the settings off: " + (r3.stderr.strip().splitlines()[-1] if r3.stderr.strip() else "failed"))
        else:
            res3 = json.loads(r3.stdout.strip().splitlines()[-1])
            errs3 = [l for l in res3["lines"] if ("Error" in l or "exception" in l.lower())]
            check(not errs3, "dry run with the settings off: nothing threw" + (" (" + " | ".join(errs3) + ")" if errs3 else ""))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    print("check: " + ("FAILED (%d)" % bad if bad else "all fine"))
    sys.exit(1 if bad else 0)

if __name__ == "__main__": main()
