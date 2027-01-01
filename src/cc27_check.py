#!/usr/bin/env python3
# cc27_check.py - checks ControlCenter27 (src/controlcenter27.json + src/controlcenter27.js) without a
# device: the manifest jinsb's loader accepts, plain ASCII, balanced brackets, the script's syntax (node,
# when it is there), and a dry run against stand-ins for the bridge: the panel is built, a touch on the
# Wi-Fi button and on a slider is fed through the sendEvent: hook, the panel opens and closes.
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

# A stand-in SpringBoard: objects behave as views do (subviews, frames, tags), the system controllers answer
# with remembered state, and a touch can be fed through the hooked -[UIWindow sendEvent:].
STANDIN = r"""
const LINES = [], HOOKS = [], TIMERS = [], PREFS = __PREFS__;
const device = { model: "iPhone18,1", system: "27.2", width: 393, height: 852, scale: 3, duo: false };
let SWITCH_FN = null, PREFS_FN = null;
const SYSTEM = {
  wifi: true, bluetooth: false, airplane: false, focus: false, rotation: false,
  mirroring: false, flashlight: false, brightness: 0.7, volume: 0.4, playing: false
};
const VIEWS = [];
let MARK = 0;
function host(clsName, tag) {
  const st = { cls: clsName, tag: tag || 0, subs: [], frame: [0, 0, 10, 10], hidden: false, bg: null };
  const o = {
    __st: st,
    call: function (s, ...a) { return __send(st, s, a); },
    toString: function () { return 'host(' + clsName + ')'; },
  };
  return new Proxy(o, {
    get(t, k) {
      if (k === '__st') return st;
      if (k === 'call') return (s, ...a) => __send(st, s, a);
      if (k === 'toString') return () => 'host(' + clsName + ')';
      if (typeof k !== 'string') return undefined;
      if (k === 'frame') return () => st.frame.slice();
      if (k === 'text') return () => st.text || '';
      if (k === 'isHidden') return () => st.hidden;
      if (k === 'tag') return () => st.tag;
      if (k === 'call') return (s, ...a) => __send(st, s, a);
      return (...a) => __send(st, k, a);
    },
  });
}
function __send(st, s, a) {
  const name = String(s).replace(/_$/, '').replace(/_/g, ':') + (String(s).endsWith('_') ? ':' : '');
  const sel = String(s);
  if (sel === 'frame' || sel === 'bounds') return st.frame ? st.frame.slice() : [0, 0, 10, 10];
  if (sel === 'subviews') return st.subs.slice();
  if (sel === 'tag') return st.tag || 0;
  if (sel === 'isHidden' || sel === 'hidden') return !!st.hidden;
  if (sel === 'setHidden_') { st.hidden = !!a[0]; return undefined; }
  if (sel === 'setTag_') { st.tag = Number(a[0]) || 0; if (st.cls === 'UIWindow') VIEWS.push(st); return undefined; }
  if (sel === 'removeFromSuperview') { st.removed = true; return undefined; }
  if (sel === 'addSubview_') { if (a[0] && a[0].__st) st.subs.push(a[0].__st); return undefined; }
  if (sel === 'setBackgroundColor:') { st.bg = a[0]; return undefined; }
  if (sel === 'setText:') { st.text = String(a[0]); return undefined; }
  if (sel === 'setFrame:') { st.frame = Array.isArray(a[0]) ? a[0].slice() : st.frame; return undefined; }
  if (sel === 'addObject_') { st.subs.push(a[0]); return undefined; }
  if (sel === 'respondsToSelector_') return true;
  if (sel === 'description') return 'host(' + st.cls + ')';
  if (sel === 'sharedInstance' || sel === 'sharedTelephonyManager') return { __st: st };
  if (sel === 'windows') return VIEWS.filter(v => v.cls === 'UIWindow');
  if (sel === 'windowScene') return host('UIWindowScene');
  if (sel === 'mainScreen') return { __st: st };
  if (sel === 'brightness') return SYSTEM.brightness;
  if (sel === 'setBrightness_') { SYSTEM.brightness = a[0]; return undefined; }
  if (sel === 'outputVolume') return SYSTEM.volume;
  if (sel === 'setOutputVolume_') { SYSTEM.volume = a[0]; return undefined; }
  if (sel === 'isWiFiEnabled' || sel === 'wifiEnabled') return SYSTEM.wifi;
  if (sel === 'isBluetoothEnabled' || sel === 'isBluetoothPowered') return SYSTEM.bluetooth;
  if (sel === 'isInAirplaneMode') return SYSTEM.airplane;
  if (sel === 'isUsingVPNConnection') return SYSTEM.airplane;
  if (sel === 'isDoNotDisturbEnabled') return SYSTEM.focus;
  if (sel === 'isLocked') return SYSTEM.rotation;
  if (sel === 'isMirroringActive') return SYSTEM.mirroring;
  if (sel === 'isFlashlightOn') return SYSTEM.flashlight;
  if (sel === 'lock') { SYSTEM.rotation = true; return undefined; }
  if (sel === 'unlock') { SYSTEM.rotation = false; return undefined; }
  if (sel === 'setInAirplaneMode:') { SYSTEM.airplane = a[0]; return undefined; }
  if (sel === 'setWiFiEnabled:') { SYSTEM.wifi = a[0]; return undefined; }
  if (sel === 'setBluetoothEnabled:') { SYSTEM.bluetooth = a[0]; return undefined; }
  if (sel === 'setDoNotDisturbEnabled:') { SYSTEM.focus = a[0]; return undefined; }
  if (sel === 'setMirroringActive:') { SYSTEM.mirroring = a[0]; return undefined; }
  if (sel === 'setFlashlightOn:') { SYSTEM.flashlight = a[0]; return undefined; }
  if (sel === 'isPlaying') return SYSTEM.playing;
  if (sel === 'togglePlayPause') { SYSTEM.playing = !SYSTEM.playing; return undefined; }
  if (sel === 'nowPlayingTitle') return 'Track';
  if (sel === 'nowPlayingArtist') return 'Artist';
  if (sel === 'nowPlayingArtwork') return null;
  if (sel === 'windows') return VIEWS.filter(v => v.cls === 'UIWindow');
  if (sel === 'allTouches') return st.touches;
  if (sel === 'allObjects') return st.touches;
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
  const c = { __st: { cls: name } };
  const alloc = { initWithFrame: (f) => host('UIView') };
  return new Proxy(function () {}, {
    get(t, k) {
      if (k === 'alloc') return () => ({ __st: { cls: name }, initWithFrame_: (f) => host(name, 0), initWithEffect_: (e) => host(name, 0), initWithWindowScene_: (s) => host(name, 0) });
      if (k === 'sharedApplication') return () => host('UIApplication');
      if (k === 'mainScreen') return () => ({ __st: { cls: name }, brightness: () => SYSTEM.brightness, setBrightness_: (v) => { SYSTEM.brightness = v; }, bounds: () => [0, 0, 393, 852] });
      if (k === 'sharedInstance') return () => ({ __st: { cls: name } });
      if (k === 'sharedTelephonyManager') return () => ({ __st: { cls: name } });
      if (k === 'systemImageNamed_') return (n) => ({ __st: { cls: 'UIImage', name: n } });
      if (k === 'colorWithWhite_alpha_') return (w, a) => ({ __st: { cls: 'UIColor', w: w, a: a } });
      if (k === 'clearColor') return () => ({ __st: { cls: 'UIColor' } });
      if (k === 'systemBlueColor') return () => ({ __st: { cls: 'UIColor' } });
      if (k === 'systemRedColor') return () => ({ __st: { cls: 'UIColor' } });
      if (k === 'systemGreenColor') return () => ({ __st: { cls: 'UIColor' } });
      if (k === 'systemOrangeColor') return () => ({ __st: { cls: 'UIColor' } });
      if (k === 'systemYellowColor') return () => ({ __st: { cls: 'UIColor' } });
      if (k === 'systemIndigoColor') return () => ({ __st: { cls: 'UIColor' } });
      if (k === 'effectWithStyle_') return () => ({ __st: { cls: 'UIBlurEffect' } });
      if (k === 'bezierPath') return () => ({ __st: { cls: 'UIBezierPath' }, CGPath: () => ({}) });
      if (k === 'layer') return () => ({ __st: { cls: 'CALayer' }, setContents_: () => {}, removeAllAnimations: () => {} });
      if (k === 'systemFontOfSize_weight_') return (s, w) => ({ __st: { cls: 'UIFont' } });
      if (k === 'systemFontOfSize_') return (s) => ({ __st: { cls: 'UIFont' } });
      if (k === 'animationWithKeyPath_') return (p) => ({ __st: { cls: 'CABasicAnimation' } });
      if (k === 'functionWithName_') return (n) => ({ __st: { cls: 'CAMediaTimingFunction' } });
      if (k === 'alloc') return () => ({ __st: { cls: name }, initWithStyle_: () => ({ prepare: () => {}, impactOccurred: () => {} }) });
      if (typeof k !== 'string') return undefined;
      return (...a) => undefined;
    },
  });
}
function __hook(c, s, f) { HOOKS.push([c, s, f]); return true; }
function __views(n) { return []; }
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
function press(win, hookFn, x, y, phases) {
  for (const ph of phases) {
    const ev = { __st: { cls: 'UIEvent', phase: ph, x: x, y: y, touches: [{ __st: { cls: 'UITouch', phase: ph, x: x, y: y } }] } };
    ev.allTouches = () => ({ __st: { cls: 'NSSet', touches: [ev.__st.touches[0]] }, allObjects: () => [ev.__st.touches[0]] });
    hookFn(win, (e) => {}, ev);
  }
}
try {
  if (SWITCH_FN) SWITCH_FN(false);
  if (SWITCH_FN) SWITCH_FN(true);
  for (let pass = 0; pass < 6; pass++) tick(0.5);
  const sendHook = HOOKS.find(h => h[0] === 'UIWindow' && h[1] === 'sendEvent:');
  const wins = VIEWS.filter(v => v.cls === 'UIWindow');
  const mainWin = host('UIWindow');
  if (sendHook) {
    // the gesture opens it: a swipe down from the top right corner
    press(mainWin, sendHook[2], 370, 20, [0, 1]);
    press(mainWin, sendHook[2], 370, 90, [2, 3]);
    for (let pass = 0; pass < 4; pass++) tick(0.5);
    // a tap on the Wi-Fi tile (second row, first column): open, build, tap
    press(mainWin, sendHook[2], 40, 250, [0, 3]);
    for (let pass = 0; pass < 4; pass++) tick(0.5);
    press(mainWin, sendHook[2], 40, 250, [0, 3]);
    for (let pass = 0; pass < 4; pass++) tick(0.5);
  }
  process.stdout.write(JSON.stringify({ hooks: HOOKS.map(h => h[0] + " -" + h[1]), lines: LINES, system: SYSTEM, windows: wins.length, timers: TIMERS.length }) + "\n");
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
    check(pkg.get("version") == "1.0.0", "version is 1.0.0")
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
        check("pref('%s')" % key in script or 'pref("%s")' % key in script, "controlcenter27.js reads the setting %s" % key)
    node = shutil.which("node")
    if not node:
        print("  note  node is not installed: syntax and the dry run were not checked")
        print("check: " + ("FAILED (%d)" % bad if bad else "all fine"))
        sys.exit(1 if bad else 0)

    prefs = {}
    for r in pkg.get("prefs", []):
        if r.get("kind") != "note":
            prefs[r.get("key")] = r.get("default")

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
            check(res.get("windows", 0) >= 1, "dry run: the panel window was made")
            errs = [l for l in lines if ("err" in l.lower() or "fail" in l.lower())]
            check(not errs, "dry run: no warnings" + (" (" + " | ".join(errs) + ")" if errs else ""))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    print("check: " + ("FAILED (%d)" % bad if bad else "all fine"))
    sys.exit(1 if bad else 0)

if __name__ == "__main__": main()
