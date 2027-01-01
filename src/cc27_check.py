#!/usr/bin/env python3
# cc27_check.py - checks ControlCenter27 (src/controlcenter27.json + src/controlcenter27.js) without a
# device: the manifest jinsb's loader accepts, balanced brackets, the script's syntax (node, when it is
# there), and a dry run against stand-ins for the bridge: the panel is built, a swipe from the top right
# corner opens it, a tap on the Wi-Fi tile flips the system state, a tap on the empty space closes it.
import json, os, re, shutil, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
bad = 0
def check(ok, what):
    global bad
    print(("  ok   " if ok else "  FAIL ") + what)
    if not ok: bad += 1

SCRIPT = os.path.join(HERE, "controlcenter27.js")
MANIFEST = os.path.join(HERE, "controlcenter27.json")

PREFS = ["blur", "tint", "haptics", "gesture"]

# the bridge as a jinsb script sees it (jinsb/Script.m kPrelude)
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
function gone(obj, sel, arg) { __gone(obj, String(sel), arg || 0); }
function log(...a) { __log(a.map(x => typeof x === 'string' ? x : (x && x.__h ? String(x) : JSON.stringify(x))).join(' ')); }
"""

# A stand-in SpringBoard. View stand-ins keep their subviews, frame and tag; the system controllers answer
# from a remembered state; a touch can be fed through the hooked -[UIWindow sendEvent:].
STANDIN = r"""
const LINES = [], HOOKS = [], TIMERS = [], PREFS = __PREFS__;
const device = { model: "iPhone18,1", system: "27.2", width: 393, height: 852, scale: 3, duo: false };
let SWITCH_FN = null, PREFS_FN = null;
const SYSTEM = {
  wifi: true, bluetooth: false, airplane: false, focus: false, rotation: false,
  mirroring: false, flashlight: false, brightness: 0.7, volume: 0.4, playing: false
};
// The system controllers are one object each (sharedInstance): the script calls sharedInstance() again for
// every read and every write, so the stand-in answers with the same state object every time.
const SYSTEM_STATES = {};
function __systemState(clsName) {
  if (!SYSTEM_STATES[clsName]) SYSTEM_STATES[clsName] = { cls: clsName, shared: true };
  return SYSTEM_STATES[clsName];
}
const WINDOWS = [];
let nextHost = 1;
function host(clsName) {
  const st = {
    id: nextHost++, cls: clsName, tag: 0, subs: [], frame: [0, 0, 10, 10], hidden: false,
    text: '', phase: 0, x: 0, y: 0, touches: []
  };
  return __hostFor(st);
}
// one stand-in object per state: a window handed out by -[UIApplication windows] and the same window a view
// answers in -window must be the very same object (the script compares them with ===)
const __hostCache = new Map();
function __hostFor(st) {
  if (__hostCache.has(st)) return __hostCache.get(st);
  const clsName = st.cls;
  const send = (s, a) => __send(st, s, a || []);
  const desc = () => 'host(' + clsName + ')' + (clsName === 'UIWindow' ? '#window(' + st.id + ')' : '');
  const o = { call: (s, ...a) => send(s, a), toString: desc };
  const h = new Proxy(o, {
    get(t, k) {
      if (typeof k !== 'string') return undefined;
      if (k === '__st') return st;
      if (k === 'call') return (s, ...a) => send(s, a);
      if (k === 'toString') return desc;
      if (k === 'frame' || k === 'bounds') return () => st.frame.slice();
      if (k === 'text') return () => st.text;
      if (k === 'tag') return () => st.tag;
      if (k === 'isHidden' || k === 'hidden') return () => st.hidden;
      return (...a) => send(k, a);
    }
  });
  __hostCache.set(st, h);
  return h;
}
function __send(st, s, a) {
  const sel = String(s);
  if (sel === 'frame' || sel === 'bounds') return st.frame.slice();
  if (sel === 'subviews') return st.subs.slice();
  if (sel === 'tag') return st.tag;
  if (sel === 'isHidden' || sel === 'hidden') return st.hidden;
  if (sel === 'setHidden:') { st.hidden = !!a[0]; return undefined; }
  if (sel === 'setTag:') { st.tag = Number(a[0]) || 0; if (st.cls === 'UIWindow') WINDOWS.push(st); return undefined; }
  if (sel === 'setFrame:') { if (Array.isArray(a[0])) st.frame = a[0].slice(); return undefined; }
  if (sel === 'setPhase:') { st.phase = Number(a[0]) || 0; return undefined; }
  if (sel === 'setX:') { st.x = Number(a[0]) || 0; return undefined; }
  if (sel === 'setY:') { st.y = Number(a[0]) || 0; return undefined; }
  if (sel === 'setTouches:') { st.touches = (a[0] || []).map(x => x && x.__st ? x.__st : x); return undefined; }
  if (sel === 'removeFromSuperview') { st.removed = true; return undefined; }
  // STOCK is the stock module grid the stand-in hands out from __views() (its state is stockSt in the dry run)
  if (sel === 'addSubview:') { if (a[0] && a[0].__st) st.subs.push(a[0].__st); return undefined; }
  if (sel === 'bringSubviewToFront:') { return undefined; }
  if (sel === 'setBackgroundColor:') { st.bg = a[0]; return undefined; }
  if (sel === 'setText:') { st.text = String(a[0]); return undefined; }
  if (sel === 'respondsToSelector:') return true;
  if (sel === 'description') return 'host(' + st.cls + ')';
  if (sel === 'sharedInstance' || sel === 'sharedTelephonyManager') return __hostFor(__systemState(st.cls));
  if (sel === 'windows') {
    // the windows of SpringBoard, the same objects every time: the script compares window identity
    return WINDOWS.map(w => __hostFor(w));
  }
  if (sel === 'rootViewController') {
    if (typeof st.rootVC === 'string') return host(st.rootVC);
    return host('CCUIContentModuleContainerViewController');
  }
  if (sel === 'window') {
    if (typeof st.winIndex === 'number' && WINDOWS[st.winIndex]) return __hostFor(WINDOWS[st.winIndex]);
    return null;
  }
  if (sel === 'windowScene') return host('UIWindowScene');
  if (sel === 'mainScreen') return host('UIScreen');
  if (sel === 'brightness') return SYSTEM.brightness;
  if (sel === 'setBrightness:') { SYSTEM.brightness = a[0]; return undefined; }
  if (sel === 'outputVolume') return SYSTEM.volume;
  if (sel === 'setOutputVolume:') { SYSTEM.volume = a[0]; return undefined; }
  if (sel === 'isWiFiEnabled' || sel === 'wifiEnabled') return SYSTEM.wifi;
  if (sel === 'isBluetoothEnabled' || sel === 'isBluetoothPowered') return SYSTEM.bluetooth;
  if (sel === 'isInAirplaneMode') return SYSTEM.airplane;
  if (sel === 'isUsingVPNConnection') return SYSTEM.airplane;
  if (sel === 'isDoNotDisturbEnabled') return SYSTEM.focus;
  if (sel === 'isLocked') return SYSTEM.rotation;
  if (sel === 'isMirroringActive') return SYSTEM.mirroring;
  if (sel === 'isFlashlightOn') return SYSTEM.flashlight;
  if (sel === 'setWiFiEnabled:') { SYSTEM.wifi = a[0]; return undefined; }
  if (sel === 'setBluetoothEnabled:') { SYSTEM.bluetooth = a[0]; return undefined; }
  if (sel === 'setInAirplaneMode:') { SYSTEM.airplane = a[0]; return undefined; }
  if (sel === 'setDoNotDisturbEnabled:') { SYSTEM.focus = a[0]; return undefined; }
  if (sel === 'setMirroringActive:') { SYSTEM.mirroring = a[0]; return undefined; }
  if (sel === 'setFlashlightOn:') { SYSTEM.flashlight = a[0]; return undefined; }
  if (sel === 'lock') { SYSTEM.rotation = true; return undefined; }
  if (sel === 'unlock') { SYSTEM.rotation = false; return undefined; }
  if (sel === 'isPlaying') return SYSTEM.playing;
  if (sel === 'togglePlayPause') { SYSTEM.playing = !SYSTEM.playing; return undefined; }
  if (sel === 'nowPlayingTitle') return 'Track';
  if (sel === 'nowPlayingArtist') return 'Artist';
  if (sel === 'nowPlayingArtwork') return null;
  if (sel === 'allTouches' || sel === 'allObjects') return st.touches;
  if (sel === 'phase') return st.phase;
  if (sel === 'locationInWindow') return [st.x, st.y];
  return undefined;
}
const KNOWN = ["UIWindow", "UIView", "UILabel", "UIImageView", "UIImage", "UIScreen", "UIColor", "UIFont",
  "UIVisualEffectView", "UIBlurEffect", "UIScrollView", "UIApplication", "UIBezierPath", "CAShapeLayer",
  "CABasicAnimation", "CAMediaTimingFunction", "UIImpactFeedbackGenerator", "AVAudioSession",
  "SBWiFiManager", "SBBluetoothController", "SBAirplaneModeController", "SBTelephonyManager",
  "SBMediaController", "SBOrientationLockManager", "SBDoNotDisturbController", "SBDisplayManager",
  "SBReachabilityManager"];
function __cls(name) {
  if (KNOWN.indexOf(name) < 0) return null;
  return new Proxy(function () {}, {
    get(t, k) {
      if (typeof k !== 'string') return undefined;
      if (k === 'alloc') return () => ({
        initWithFrame_: (f) => host(name),
        initWithEffect_: (e) => host(name),
        initWithWindowScene_: (s) => host(name),
        initWithStyle_: () => ({ prepare: () => {}, impactOccurred: () => {} }),
        init: () => host(name)
      });
      if (k === 'sharedApplication') return () => host('UIApplication');
      if (k === 'sharedInstance' || k === 'sharedTelephonyManager') return () => __hostFor(__systemState(name));
      if (k === 'mainScreen') return () => host('UIScreen');
      if (k === 'systemImageNamed:') return (n) => host('UIImage');
      if (k === 'colorWithWhite:alpha:') return () => host('UIColor');
      if (k === 'clearColor' || k === 'systemBlueColor' || k === 'systemRedColor' || k === 'systemGreenColor' ||
          k === 'systemOrangeColor' || k === 'systemYellowColor' || k === 'systemIndigoColor') return () => host('UIColor');
      if (k === 'effectWithStyle:') return () => host('UIBlurEffect');
      if (k === 'bezierPath') return () => host('UIBezierPath');
      if (k === 'layer') return () => host('CALayer');
      if (k === 'systemFontOfSize:weight:' || k === 'systemFontOfSize:') return () => host('UIFont');
      if (k === 'animationWithKeyPath:') return () => host('CABasicAnimation');
      if (k === 'functionWithName:') return () => host('CAMediaTimingFunction');
      return (...a) => undefined;
    }
  });
}
function __hook(c, s, f) { HOOKS.push([c, s, f]); return true; }
function __views(n) {
  if (n === 'CCUIModuleCollectionView' && STOCK) return [STOCK];
  return [];
}
let STOCK = null;
function __after(t, f, rep) { TIMERS.push([t, f, rep]); return () => {}; }
function __pref(k) { return Object.prototype.hasOwnProperty.call(PREFS, k) ? PREFS[k] : undefined; }
function __onPrefs(f) { PREFS_FN = f; }
function __onSwitch(f) { SWITCH_FN = f; }
function __gone(o, s, a) {}
function __log(s) { LINES.push(String(s)); }
"""

DRYRUN = r"""
;
function tick(seconds) {
  const run = TIMERS.splice(0, TIMERS.length);
  for (const [t, f] of run) { if (t <= seconds) f(); else TIMERS.push([t, f]); }
}
function touch(x, y, phase) {
  const t = host('UITouch');
  t.setPhase_(phase);
  t.setX_(x);
  t.setY_(y);
  return t;
}
function press(win, hookFn, x, y, phases) {
  for (const ph of phases) {
    const t = touch(x, y, ph);
    const ev = host('UIEvent');
    ev.setTouches_([t]);
    hookFn(win, (e) => {}, ev);
  }
}
try {
  for (let pass = 0; pass < 6; pass++) tick(0.5);
  const sendHook = HOOKS.find(h => h[0] === 'UIWindow' && h[1] === 'sendEvent:');
  const mainWin = host('UIWindow');
  // the stock Control Center opens: its window answers as the CCUIContentModuleContainerViewController one,
  // so the script finds it by name and places the sheet there; a tick then runs ccOpen()
  const ccSt = { cls: 'UIWindow', tag: 0, subs: [], frame: [0, 0, 393, 852], hidden: false, text: '', phase: 0, x: 0, y: 0, touches: [] };
  ccSt.rootVC = 'CCUIContentModuleContainerViewController';
  WINDOWS.push(ccSt);
  // the stock module grid inside that window: hidden while the stock Control Center is put away.
  // WINDOWS holds the window states; a view's -window answers the very object -[UIApplication windows]
  // hands out, so the script's identity checks (===) work as they do on the device.
  const stockSt = { cls: 'CCUIModuleCollectionView', tag: 0, subs: [], frame: [0, 0, 393, 852], hidden: true, text: '', phase: 0, x: 0, y: 0, touches: [], winIndex: 0 };
  STOCK = __hostFor(stockSt);
  for (let pass = 0; pass < 4; pass++) tick(0.5);
  const openedWhileStockPutAway = LINES.some(l => l.indexOf('open ') >= 0);
  // the stock Control Center opens: its module grid stops being hidden; a tick then opens the sheet over it
  stockSt.hidden = false;
  for (let pass = 0; pass < 4; pass++) tick(0.5);
  const hiddenWhileOpen = stockSt.hidden;
  if (sendHook) {
    press(mainWin, sendHook[2], 370, 20, [0, 1]);
    press(mainWin, sendHook[2], 370, 90, [2, 3]);
    for (let pass = 0; pass < 4; pass++) tick(0.5);
    press(mainWin, sendHook[2], 40, 250, [0, 3]);
    for (let pass = 0; pass < 4; pass++) tick(0.5);
  }
  // the stock Control Center closes again: the sheet goes with it and the stock grid is back
  stockSt.hidden = true;
  for (let pass = 0; pass < 4; pass++) tick(0.5);
  process.stdout.write(JSON.stringify({ hooks: HOOKS.map(h => h[0] + " -" + h[1]), lines: LINES, wifi: SYSTEM.wifi, windows: WINDOWS.length, subs: ccSt.subs.length, timers: TIMERS.length, openedWhileStockPutAway: openedWhileStockPutAway, hiddenWhileOpen: hiddenWhileOpen, stockHiddenAfterClose: stockSt.hidden }) + "\n");
} catch (e) {
  process.stdout.write(JSON.stringify({ error: String(e), lines: LINES }) + "\n");
}
"""

def brackets_balanced(src):
    pairs = {")": "(", "]": "[", "}": "{"}
    stack = []
    i, n = 0, len(src)
    while i < n:
        c = src[i]
        if c == "/" and i + 1 < n and src[i + 1] == "/":
            j = src.find("\n", i)
            if j < 0: break
            i = j + 1
            continue
        if c == "/" and i + 1 < n and src[i + 1] == "*":
            j = src.find("*/", i + 2)
            if j < 0: return False
            i = j + 2
            continue
        if c in ("\"", "'", "`"):
            q = c
            i += 1
            while i < n:
                if src[i] == "\\": i += 2; continue
                if src[i] == q: i += 1; break
                i += 1
            else:
                return False
            continue
        if c in "([{":
            stack.append(c)
        elif c in ")]}":
            if not stack or stack[-1] != pairs[c]: return False
            stack.pop()
        i += 1
    return not stack

def main():
    pkg = json.load(open(MANIFEST, encoding="utf-8"))
    for k in ("id", "name", "version", "description", "section"):
        check(isinstance(pkg.get(k), str) and bool(pkg[k]), "controlcenter27.json: " + k)
    check(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,99}", pkg.get("id", "")) is not None, "id is a valid jinsb identifier")
    check(pkg.get("id") == "com.urzex.controlcenter27", "id is com.urzex.controlcenter27")
    check(pkg.get("name") == "ControlCenter27", "name is ControlCenter27")
    check(pkg.get("version") == "1.1.1", "version is 1.1.1")
    kinds = {"switch", "slider", "text", "choice", "note"}
    keys = set()
    for r in pkg.get("prefs", []):
        check(r.get("kind") in kinds, "pref kind %s" % r.get("kind"))
        if r["kind"] == "note":
            check(bool(r.get("title")), "note has a title")
            continue
        check(bool(r.get("key")), "pref %s has a key" % r.get("key"))
        keys.add(r.get("key"))
        if r["kind"] == "slider":
            check(isinstance(r.get("min"), (int, float)) and isinstance(r.get("max"), (int, float)) and r["max"] > r["min"],
                  "slider %s: min < max" % r["key"])
            check(isinstance(r.get("default"), (int, float)) and r["min"] <= r["default"] <= r["max"],
                  "slider %s: default inside the range" % r["key"])
            check(isinstance(r.get("step"), (int, float)) and r["step"] > 0, "slider %s: step" % r["key"])
        if r["kind"] == "switch":
            check(isinstance(r.get("default"), bool), "switch %s: default is a bool" % r["key"])
    for key in PREFS:
        check(key in keys, "prefs have the setting %s" % key)

    script = open(SCRIPT, encoding="utf-8").read()
    check("ControlCenter27 for jinsb" in script, "controlcenter27.js is the ControlCenter27 script")
    check(not re.search(r"[\x00-\x08\x0B\x0C\x0E-\x1F]", script), "controlcenter27.js has no control characters")
    check(brackets_balanced(script), "controlcenter27.js: brackets are balanced")
    for key in PREFS:
        check(("pref('%s')" % key) in script, "controlcenter27.js reads the setting %s" % key)

    node = shutil.which("node")
    if not node:
        print("  note  node is not installed: syntax and the dry run were not checked")
        print("check: " + ("FAILED (%d)" % bad if bad else "all fine"))
        sys.exit(1 if bad else 0)

    prefs = {}
    for r in pkg.get("prefs", []):
        if r.get("kind") != "note":
            prefs[r.get("key")] = r.get("default")
    check(all(k in prefs for k in PREFS), "prefs of the manifest cover the settings the script reads")

    tmp = tempfile.mkdtemp()
    try:
        f = os.path.join(tmp, "controlcenter27.js")
        open(f, "w", encoding="utf-8").write(script)
        r = subprocess.run([node, "--check", f], capture_output=True, text=True)
        check(r.returncode == 0, "node --check: " + (r.stderr.strip().splitlines()[-1] if r.returncode else "syntax is fine"))

        code = PRELUDE + STANDIN.replace("__PREFS__", json.dumps(prefs)) + "\n" + script + "\n" + DRYRUN
        open(os.path.join(tmp, "dry.js"), "w", encoding="utf-8").write(code)
        r = subprocess.run([node, os.path.join(tmp, "dry.js")], capture_output=True, text=True)
        if r.returncode != 0:
            check(False, "dry run: " + (r.stderr.strip().splitlines()[-1] if r.stderr.strip() else "failed"))
        else:
            res = json.loads(r.stdout.strip().splitlines()[-1])
            check("error" not in res, "dry run: nothing threw" + (" (" + str(res.get("error")) + ")" if res.get("error") else ""))
            lines = res.get("lines", [])
            check("UIWindow -sendEvent:" in res.get("hooks", []), "dry run: UIWindow -sendEvent: is hooked")
            check(any(l.startswith("[ControlCenter27]") and "started on" in l for l in lines), "dry run: the start line was logged")
            check(any("hooked UIWindow sendEvent:" in l for l in lines), "dry run: the hook was reported installed")
            check(any(l.startswith("[ControlCenter27]") and "open " in l for l in lines), "dry run: the panel opened")
            check(any(l.startswith("[ControlCenter27]") and "sheet placed in" in l for l in lines), "dry run: the sheet was placed in the Control Center window")
            check(res.get("windows", 0) >= 1, "dry run: the Control Center window was found")
            check(res.get("subs", 0) >= 1, "dry run: the sheet became a subview of that window")
            check(res.get("openedWhileStockPutAway") is False, "dry run: the sheet stays down while the stock Control Center is put away")
            check(res.get("hiddenWhileOpen") is True, "dry run: the stock module grid is hidden while the sheet covers it")
            check(res.get("stockHiddenAfterClose") is True, "dry run: the stock module grid is put back (left as the stock Control Center had it) after the sheet closes")
            check(res.get("wifi") is False, "dry run: the tap on Wi-Fi reached the system controller")
            errs = [l for l in lines if ("err" in l.lower() or "fail" in l.lower())]
            check(not errs, "dry run: no warnings" + (" (" + " | ".join(errs) + ")" if errs else ""))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    print("check: " + ("FAILED (%d)" % bad if bad else "all fine"))
    sys.exit(1 if bad else 0)

if __name__ == "__main__": main()
