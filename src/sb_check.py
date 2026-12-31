#!/usr/bin/env python3
# sb_check.py - checks the SnowBoard port without a device: the same kind of dry run as src/check.py (the script
# against stand-ins for jinsb's bridge), the parts of it that can be checked nowhere else, and the manifest.
import json, os, re, shutil, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
bad = 0
def check(ok, what):
    global bad
    print(("  ok   " if ok else "  FAIL ") + what)
    if not ok: bad += 1

SCRIPT = os.path.join(HERE, "snowboard.js")
MANIFEST = os.path.join(HERE, "snowboard.json")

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

# a stand-in for SpringBoard: every message works and returns another stand-in; the calls the script makes are
# counted, so that the dry run can say whether an image was ever set on a view
STANDIN = r"""
const LINES = [], HOOKS = [], TIMERS = [], PREFS = __PREFS__;
const device = { model: "iPhone18,1", system: "27.2", width: 393, height: 852, scale: 3, duo: false };
let SETS = 0;
const ARITY = {
  "setImage:": 1, "imageWithData:": 1, "setHidden:": 1, "setAlpha:": 1, "setFrame:": 1, "setTag:": 1,
  "addSubview:": 1, "initWithFrame_": 1, "setBackgroundColor:": 1, "setOpaque:": 1, "setClipsToBounds:": 1,
  "setUserInteractionEnabled:": 1, "setContentMode:": 1, "setText:": 1, "setFont:": 1, "setTextColor:": 1,
  "setNumberOfLines:": 1, "setWindowLevel_": 1, "setRootViewController_:": 1, "setCornerRadius_": 1,
  "dataWithBase64EncodedString:": 1, "initWithBase64EncodedString:options:": 2, "colorWithWhite:alpha:": 2,
  "systemFontOfSize:": 1, "whiteColor": 0, "new": 0, "window": 0, "view": 0, "bounds": 0, "frame": 0, "image": 0,
  "windowLevel": 0, "setImage": 0, "layer": 0, "subviews": 0, "class": 0, "hash": 0, "CGImage": 0, "contents": 0,
  "setContents:": 1, "iconImageView": 0, "icon": 0, "identifier": 0, "displayName": 0, "superview": 0, "tag": 0,
};
function arity_of(name) {
  if (name in ARITY) return ARITY[name];
  let n = 0; for (let i = 0; i < name.length; i++) if (name[i] === ':') n++;
  return (name.slice(-1) === '_' && n === 0) ? 1 : n;
}
function host(cls) {
  const fn = function () { return host("r"); };
  const o = new Proxy(fn, {
    get(t, k) {
      if (k === 'toString') return () => 'host(' + cls + ')';
      if (k === 'call') return (s, ...a) => __send(null, s, a);
      if (k === 'class') return () => "SBIconView";
      if (k === 'hash') return () => 7;
      if (typeof k !== 'string') return undefined;
      return (...a) => __send(null, k, a);
    },
    apply() { return host('r'); },
  });
  return o;
}
function __send(t, s, a) {
  const want = arity_of(s);
  if (a.length !== want) throw new Error(s + ' takes ' + want + ' argument(s), ' + a.length + ' given');
  if (s === 'setImage:') SETS++;
  return host(s);
}
const KNOWN = ["SBIconView", "SBIconImageView", "SBIconMaskImageView", "SBDockView", "SBIconBadgeView", "SBIconListPageControl",
  "UIView", "UILabel", "UIImageView", "UIImage", "UIColor", "UIFont", "UIWindow", "UIViewController", "UIWebView", "WKWebView", "NSData"];
function __cls(name) { return KNOWN.indexOf(name) < 0 ? null : host(name); }
function __hook(c, s, f) { HOOKS.push([c, s, f]); return true; }
function __views(n) { return [host(n)]; }
function __after(t, f, rep) { TIMERS.push([t, f, rep]); return () => {}; }
function __pref(k) { return Object.prototype.hasOwnProperty.call(PREFS, k) ? PREFS[k] : undefined; }
function __onPrefs(f) {}
function __onSwitch(f) {}
function __gone(o, s, a) {}
function __log(s) { LINES.push(String(s)); }
"""

def main():
    script = open(SCRIPT, encoding="utf-8").read()
    pkg = json.load(open(MANIFEST, encoding="utf-8"))
    for k in ("id", "name", "version"):
        check(isinstance(pkg.get(k), str) and bool(pkg[k]), "snowboard.json: " + k)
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
    for key in ("themeURL", "themeDebURL", "themeDeb", "reload", "showIcons", "showMask", "showDock", "showBadge", "showDots",
                "roundCorners", "cornerRadius", "preview"):
        check(key in keys, "prefs have the setting %s" % key)
    slider = [r for r in pkg.get("prefs", []) if r.get("key") == "cornerRadius"]
    check(bool(slider) and slider[0].get("kind") == "slider" and slider[0].get("min", 1) < slider[0].get("max", 0)
          and slider[0].get("min", 1) <= slider[0].get("default", -1) <= slider[0].get("max", 0), "cornerRadius is a slider with its default inside the range")

    node = shutil.which("node")
    if not node:
        print("  note  node is not installed: syntax and the dry run were not checked")
        print("check: " + ("FAILED (%d)" % bad if bad else "all fine")); return
    tmp = tempfile.mkdtemp()
    try:
        f = os.path.join(tmp, "snowboard.js")
        open(f, "w", encoding="utf-8").write(script)
        r = subprocess.run([node, "--check", f], capture_output=True, text=True)
        check(r.returncode == 0, "node --check: " + (r.stderr.strip().splitlines()[-1] if r.returncode else "syntax is fine"))

        prefs = {"themeURL": "", "themeDebURL": "", "themeDeb": "", "reload": "", "showIcons": True, "showMask": True, "showDock": True,
                 "showBadge": True, "showDots": True, "roundCorners": True, "cornerRadius": 22, "preview": True}
        code = PRELUDE + STANDIN.replace("__PREFS__", json.dumps(prefs)) + "\n" + script + "\n" + r"""
;
for (const [c, s, f] of HOOKS) { f(host(c), (...a) => host('orig')); }
for (const [t, f] of TIMERS) { try { f(); } catch (e) {} }
process.stdout.write(JSON.stringify({hooks: HOOKS.map(h => h[0] + " -" + h[1]), timers: TIMERS.length, sets: SETS, lines: LINES}) + "\n");
"""
        open(os.path.join(tmp, "dry.js"), "w", encoding="utf-8").write(code)
        r = subprocess.run([node, os.path.join(tmp, "dry.js")], capture_output=True, text=True)
        if r.returncode != 0:
            check(False, "dry run: " + (r.stderr.strip().splitlines()[-1] if r.stderr.strip() else "failed"))
        else:
            res = json.loads(r.stdout.strip().splitlines()[-1])
            check(any("SBIconView" in h for h in res["hooks"]), "dry run: SBIconView hooks installed (%s)" % "; ".join(res["hooks"]))
            check(any("SnowBoard started" in l for l in res["lines"]), "dry run: the start line was logged")
            errs = [l for l in res["lines"] if ("Error" in l or "exception" in l.lower())]
            check(not errs, "dry run: nothing threw" + (" (" + " | ".join(errs) + ")" if errs else ""))
            # with a theme address the images are fetched (NSData gives a stand-in: no real bytes) - the dry run
            # only has to show that the code path runs and logs
            prefs2 = dict(prefs); prefs2["themeURL"] = "https://example.com/theme/"
            code2 = PRELUDE + STANDIN.replace("__PREFS__", json.dumps(prefs2)) + "\n" + script + "\n" + r"""
;
for (const [c, s, f] of HOOKS) f(host(c), (...a) => host('orig'));
for (const [t, f] of TIMERS) { try { f(); } catch (e) {} }
for (const [t, f] of TIMERS) { try { f(); } catch (e) {} }
process.stdout.write(JSON.stringify({hooks: HOOKS.length, sets: SETS, lines: LINES}) + "\n");
"""
            open(os.path.join(tmp, "dry2.js"), "w", encoding="utf-8").write(code2)
            r2 = subprocess.run([node, os.path.join(tmp, "dry2.js")], capture_output=True, text=True)
            if r2.returncode != 0:
                check(False, "dry run with a theme URL: " + (r2.stderr.strip().splitlines()[-1] if r2.stderr.strip() else "failed"))
            else:
                res2 = json.loads(r2.stdout.strip().splitlines()[-1])
                check(any("theme " in l for l in res2["lines"]), "dry run with a theme URL: a theme line was logged")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    print("check: " + ("FAILED (%d)" % bad if bad else "all fine"))
    sys.exit(1 if bad else 0)

if __name__ == "__main__": main()
