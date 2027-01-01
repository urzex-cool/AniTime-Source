#!/usr/bin/env python3
# sp_check.py - checks StatusPill (src/statuspill.json + src/statuspill.js) without a device: the
# manifest jinsb's loader accepts, plain ASCII, balanced brackets, the script's syntax (node, when
# it is there), and a dry run against stand-ins for jinsb's bridge: the status bar wrapper hook,
# the two compact windows and the log lines it writes.
import json, os, re, shutil, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
bad = 0
def check(ok, what):
    global bad
    print(("  ok   " if ok else "  FAIL ") + what)
    if not ok: bad += 1

SCRIPT = os.path.join(HERE, "statuspill.js")
MANIFEST = os.path.join(HERE, "statuspill.json")

PREFS = ["offsetX", "offsetY", "scale", "hideSystemRight", "showTrackGray", "showVpn", "vpnPosition", "vpnOffsetX"]

# the bridge, as a script of a jinsb source sees it (jinsb/Script.m kPrelude + the resources it sets)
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

# a stand-in for SpringBoard: every message works and returns another stand-in; the status bar
# wrapper hook, the windows that are made and the values the script reads are recorded.
STANDIN = r"""
const LINES = [], HOOKS = [], TIMERS = [], PREFS = __PREFS__;
const LEVELS = [], TAGS = [];
const device = { model: "iPhone18,1", system: "27.2", width: 393, height: 852, scale: 3, duo: false };
let SWITCH_FN = null, PREFS_FN = null;
function host(cls) {
  const fn = function () { return host("r"); };
  const o = new Proxy(fn, {
    get(t, k) {
      if (k === 'toString') return () => 'host(' + cls + ')';
      if (k === 'call') return (s, ...a) => __send(cls, s, a);
      if (typeof k !== 'string') return undefined;
      return (...a) => __send(cls, k, a);
    },
    apply() { return host('r'); },
  });
  return o;
}
function __send(cls, s, a) {
  if (s === 'respondsToSelector_') return true;
  if (s === 'setWindowLevel_') { LEVELS.push(a[0]); return host(s); }
  if (s === 'setTag_') { TAGS.push(a[0]); return host(s); }
  if (s === 'windows') return [host("UIWindow")];
  if (s === 'windowScene') return host("UIWindowScene");
  if (s === 'sharedApplication') return host("UIApplication");
  if (s === 'batteryLevel') return 0.42;
  if (s === 'batteryState') return 1;
  if (s === 'isAssociated') return true;
  if (s === 'signalStrengthBars') return 3;
  if (s === 'isUsingVPNConnection') return false;
  if (s === 'status') return 3;
  if (s === 'subviews') return [];
  if (s === 'frame') return [10, 60, 320, 64];
  if (s === 'tag') return 0;
  if (s === 'text') return "";
  if (s === 'alpha') return 1;
  if (s === 'isHidden') return false;
  if (s === 'description') return 'host(' + cls + ')';
  return host(s);
}
const KNOWN = ["STUIStatusBar_Wrapper", "STUIStatusBarStringView", "SBWiFiManager", "SBTelephonyManager",
  "NEVPNManager", "UIDevice", "UIApplication", "UIWindow", "UIWindowScene", "UIView", "UILabel",
  "UIImageView", "UIImage", "UIImageSymbolConfiguration", "UIColor", "UIFont", "CAShapeLayer",
  "UIBezierPath", "CALayer", "CABasicAnimation", "CAMediaTimingFunction"];
function __cls(name) { return KNOWN.indexOf(name) < 0 ? null : host(name); }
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
if (SWITCH_FN) { SWITCH_FN(false); SWITCH_FN(true); }
for (let pass = 0; pass < 8; pass++) {
  const run = TIMERS.splice(0, TIMERS.length);
  if (!run.length) break;
  for (const [t, f] of run) f();
}
for (const [c, s, f] of HOOKS) f(host(c), (...a) => host('orig'));
if (PREFS_FN) PREFS_FN();
for (let pass = 0; pass < 8; pass++) {
  const run = TIMERS.splice(0, TIMERS.length);
  if (!run.length) break;
  for (const [t, f] of run) f();
}
process.stdout.write(JSON.stringify({hooks: HOOKS.map(h => h[0] + " -" + h[1]), levels: LEVELS, tags: TAGS, lines: LINES}) + "\n");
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
        check(isinstance(pkg.get(k), str) and bool(pkg[k]), "statuspill.json: " + k)
    check(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,99}", pkg.get("id", "")) is not None, "id is a valid jinsb identifier")
    check(pkg.get("id") == "com.urzex.statuspill", "id is com.urzex.statuspill")
    check(pkg.get("name") == "StatusPill", "name is StatusPill")
    check(pkg.get("version") == "1.1.1", "version is 1.1.1")
    check(pkg.get("script") == "statuspill.js", "script is statuspill.js")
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
        if r["kind"] == "choice":
            check(isinstance(r.get("options"), list) and len(r["options"]) >= 2, "choice %s: options" % r["key"])
            check(r.get("default") in r.get("options", []), "choice %s: default is one of the options" % r["key"])
    for key in PREFS:
        check(key in keys, "prefs have the setting %s" % key)

    script = open(SCRIPT, encoding="utf-8").read()
    check("StatusPill v1.1.1 for jinsb" in script, "statuspill.js is the StatusPill script")
    check(not re.search(r"[^\x00-\x7F]", script), "statuspill.js is plain ASCII")
    check(brackets_balanced(script), "statuspill.js: brackets are balanced")
    for key in PREFS:
        check('pref("%s")' % key in script, "statuspill.js reads the setting %s" % key)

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
        f = os.path.join(tmp, "statuspill.js")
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
            check("STUIStatusBar_Wrapper -layoutSubviews" in res["hooks"], "dry run: STUIStatusBar_Wrapper -layoutSubviews is hooked")
            check(any(l.startswith("[StatusPill]") and "v1.1.1 loaded:" in l for l in res["lines"]),
                  "dry run: the start line was logged")
            check(any("hooked STUIStatusBar_Wrapper layoutSubviews" in l for l in res["lines"]),
                  "dry run: the hook was reported installed")
            check(any("pill ready frame=" in l for l in res["lines"]), "dry run: the StatusPill window was built")
            check(any("vpn badge ready" in l for l in res["lines"]), "dry run: the VPN badge window was built")
            check(1001 in res["levels"], "dry run: the windows are at level 1001")
            check(170028001 in res["tags"] and 170028002 in res["tags"], "dry run: both windows are tagged")
            errs = [l for l in res["lines"] if ("err" in l.lower() or "fail" in l.lower())]
            check(not errs, "dry run: nothing threw" + (" (" + " | ".join(errs) + ")" if errs else ""))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    print("check: " + ("FAILED (%d)" % bad if bad else "all fine"))
    sys.exit(1 if bad else 0)

if __name__ == "__main__": main()
