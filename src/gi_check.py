#!/usr/bin/env python3
# gi_check.py - checks GlassIsland (src/glassisland.json + src/glassisland.js) without a device: the
# manifest jinsb's loader accepts, the script's syntax (node, when it is there), and a dry run against
# stand-ins for jinsb's bridge: the Dynamic Island and notification classes the script hooks, the
# views() it restyles, and the log lines it writes.
import json, os, re, shutil, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
bad = 0
def check(ok, what):
    global bad
    print(("  ok   " if ok else "  FAIL ") + what)
    if not ok: bad += 1

SCRIPT = os.path.join(HERE, "glassisland.js")
MANIFEST = os.path.join(HERE, "glassisland.json")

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

# a stand-in for the SpringBoard of the Dynamic Island: every message works and returns another
# stand-in; the island and a banner report a laid out frame so the script's size checks pass, and
# views() hands out one host per class so the glow pass runs.
STANDIN = r"""
const LINES = [], HOOKS = [], TIMERS = [], PREFS = __PREFS__;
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
  // the shapes the script reads: a laid out island / banner, no subviews yet, a tag of its own
  if (s === 'bounds') return [0, 0, 240, 60];
  if (s === 'frame') return [10, 60, 320, 64];
  if (s === 'subviews') return [];
  if (s === 'tag') return 0;
  if (s === 'description') return 'host(' + cls + ') Telegram';
  if (s === 'cornerRadius') return 28;
  if (s === 'windowLevel') return 0;
  if (s === 'isEqual:') return a && a[0] === host("SBSystemApertureWindow");
  if (s === 'isHidden') return false;
  if (s === 'alpha') return 1;
  if (s === 'windows') return [host("SBSystemApertureWindow"), host("SBSystemApertureWindow"), host("UIWindow")];
  if (s === 'sharedApplication') return host("UIApplication");
  if (s === 'windowScene') return host("UIWindowScene");
  if (s === 'window') return host("SBSystemApertureWindow");
  return host(s);
}
const KNOWN = ["SBSystemApertureContainerView", "_SBSystemApertureContentBorderView", "SAUIElementView",
  "NCNotificationShortLookView", "SBMediaController", "UIWindow", "UIWindowScene", "SBSystemApertureWindow",
  "UIImage", "UIImageView", "UILabel", "UIFont", "UIImageSymbolConfiguration", "UIBlurEffect",
  "UIGlassEffect", "UIVisualEffectView", "UIColor", "UIView", "UIApplication"];
function __cls(name) { return KNOWN.indexOf(name) < 0 ? null : host(name); }
function __hook(c, s, f) { HOOKS.push([c, s, f]); return true; }
function __views(n) { return [host(n)]; }
function __after(t, f, rep) { TIMERS.push([t, f, rep]); return () => {}; }
function __pref(k) { return Object.prototype.hasOwnProperty.call(PREFS, k) ? PREFS[k] : undefined; }
function __onPrefs(f) { PREFS_FN = f; }
function __onSwitch(f) { SWITCH_FN = f; }
function __gone(o, s, a) {}
function __log(s) { LINES.push(String(s)); }
"""

DRYRUN = r"""
;
// the script installs its hooks on load; the tweak's switch is exercised too
if (SWITCH_FN) { SWITCH_FN(false); SWITCH_FN(true); }
for (let pass = 0; pass < 12; pass++) {
  const run = TIMERS.splice(0, TIMERS.length);
  if (!run.length) break;
  for (const [t, f] of run) f();
}
for (const [c, s, f] of HOOKS) f(host(c), (...a) => host('orig'));
if (PREFS_FN) PREFS_FN();
for (let pass = 0; pass < 12; pass++) {
  const run = TIMERS.splice(0, TIMERS.length);
  if (!run.length) break;
  for (const [t, f] of run) f();
}
process.stdout.write(JSON.stringify({hooks: HOOKS.map(h => h[0] + " -" + h[1]), lines: LINES}) + "\n");
"""

def main():
    pkg = json.load(open(MANIFEST, encoding="utf-8"))
    for k in ("id", "name", "version", "description", "section"):
        check(isinstance(pkg.get(k), str) and bool(pkg[k]), "glassisland.json: " + k)
    check(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,99}", pkg.get("id", "")) is not None, "id is a valid jinsb identifier")
    check(pkg.get("id") == "com.urzex.glassisland", "id is com.urzex.glassisland")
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
        if r["kind"] == "text":
            check(isinstance(r.get("default"), str), "text %s: default is text" % r["key"])
    for key in ("showInIsland", "glassAlpha", "borderWidth", "glowEnabled", "glowStrength", "compactBanners"):
        check(key in keys, "prefs have the setting %s" % key)

    script = open(SCRIPT, encoding="utf-8").read()
    check(re.search(r"GlassIsland[^\n]*for jinsb", script) is not None, "glassisland.js is the GlassIsland script")
    check(not re.search(r"[^\x00-\x7F]", script), "glassisland.js is plain ASCII")
    for key in ("showInIsland", "glassAlpha", "borderWidth", "glowEnabled", "glowStrength", "compactBanners"):
        check('pref("%s")' % key in script, "glassisland.js reads the setting %s" % key)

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
        f = os.path.join(tmp, "glassisland.js")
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
            names = [h.split(" -")[0] for h in res["hooks"]]
            for clsName in ("SBSystemApertureContainerView", "NCNotificationShortLookView"):
                check(clsName in names, "dry run: %s -layoutSubviews is hooked" % clsName)
            for clsName in ("SAUIElementView", "_SBSystemAperturePlatterView"):
                check(clsName not in names, "dry run: %s is left to the system" % clsName)
            check(any(l.startswith("[GlassIsland]") and " loaded:" in l for l in res["lines"]),
                  "dry run: the start line was logged")
            check(any("hooks ready" in l for l in res["lines"]), "dry run: the hooks were reported ready")
            errs = [l for l in res["lines"] if ("err" in l or "fail" in l)]
            check(not errs, "dry run: nothing threw" + (" (" + " | ".join(errs) + ")" if errs else ""))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    print("check: " + ("FAILED (%d)" % bad if bad else "all fine"))
    sys.exit(1 if bad else 0)

if __name__ == "__main__": main()
