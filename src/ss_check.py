#!/usr/bin/env python3
# ss_check.py - the checks for SplitScreen (src/splitscreen.json + src/splitscreen.js):
# the manifest jinsb's loader accepts, the script's syntax (node, when it is there), and a dry
# run against a stand-in for jinsb's bridge with two MilkyWay windows: frames of the presets,
# collapse, swap, a divider drag and double-tap swap, automatic snap when a window closes and
# opens, and the divider an earlier run left behind.
import json, os, re, shutil, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
bad = 0

def check(ok, what):
    global bad
    print(("  ok   " if ok else "  FAIL ") + what)
    if not ok:
        bad += 1

HARNESS = r"""
const PREFS = __PREFS__;
const WINDOWS = [], AFTER = [], EVERY = [], LOGS = [], HOOKS = {};
let SWITCH_FN = null, PREFS_FN = null;
const device = { model: "iPhone18,1", system: "27.2", width: 393, height: 852, scale: 3, duo: false };

function pref(k) { return PREFS[k]; }
function onPrefs(fn) { PREFS_FN = fn; }
function onSwitch(fn) { SWITCH_FN = fn; }
function views(name) { return name === "MWWindowView" ? WINDOWS.slice() : []; }
function hook(c, s, fn) { HOOKS[c + " " + s] = fn; return true; }
function after(sec, fn) { AFTER.push({ sec: sec, fn: fn }); return function () {}; }
function every(sec, fn) { EVERY.push({ sec: sec, fn: fn }); return function () {}; }
function log() { LOGS.push(Array.prototype.slice.call(arguments).map(String).join(" ")); }

function drainAfter() {
  let guard = 0;
  while (AFTER.length && guard++ < 80) {
    const batch = AFTER.splice(0, AFTER.length);
    batch.sort(function (a, b) { return a.sec - b.sec; });
    for (const t of batch) t.fn();
  }
}

class StandView {
  constructor(frame, fullScreen) {
    this.frame = (frame || [0, 0, 0, 0]).slice();
    this.tag = 0;
    this.subviews = [];
    this.superviewRef = null;
    this.hidden = false;
    this.userInteractionEnabled = true;
    this.fullScreen = !!fullScreen;
    this.removed = false;
  }
  initWithFrame_(f) { this.frame = f.slice(); return this; }
  setTag_(t) { this.tag = t; return this; }
  setUserInteractionEnabled_(v) { this.userInteractionEnabled = !!v; return this; }
  setBackgroundColor_(c) { this.bg = c; return this; }
  addSubview_(v) { this.subviews.push(v); v.superviewRef = this; return this; }
  removeFromSuperview() {
    this.removed = true;
    if (this.superviewRef) {
      this.superviewRef.subviews = this.superviewRef.subviews.filter((x) => x !== this);
      this.superviewRef = null;
    }
    this.removedByScript = true;
    return this;
  }
  viewWithTag_(t) {
    for (const v of this.subviews) {
      if (v.tag === t) return v;
      const deep = v.viewWithTag_(t);
      if (deep) return deep;
    }
    return null;
  }
  bounds() { return this.fullScreen ? [0, 0, 393, 852] : this.frame.slice(); }
  setFrame_(f) { this.frame = f.slice(); return this; }
  setHidden_(h) { this.hidden = !!h; return this; }
  layer() { if (!this._layer) this._layer = { setCornerRadius_(r) { this.r = r; return this; } }; return this._layer; }
  isEqual_(o) { return o === this; }
}

class MWWindow {
  constructor(id, x, y) {
    this.id = id;
    this.frameArr = [x, y, 300, 400];
    this.open = true;
    this.host = null;
    this.bundle = "com.test." + id;
    this.hiddenFlag = false;
    this.updates = 0;
  }
  hash() { return this.id; }
  frame() { return this.frameArr.slice(); }
  setFrame_(f) { this.frameArr = f.slice(); return this; }
  setNeedsLayout() { return this; }
  layoutIfNeeded() { return this; }
  updateLayers() { this.updates++; return this; }
  isOpen() { return this.open; }
  hidden() { return this.hiddenFlag; }
  bundleIdentifier() { return this.bundle; }
  superview() { return this.host; }
  isEqual_(o) { return o === this; }
}

const UIViewClass = { alloc: function () { return new StandView(); } };
const UIColorClass = {
  call: function (sel, a, b) { return { sel: sel, white: a, alpha: b }; },
  colorWithWhite_alpha_: function (a, b) { return { sel: "colorWithWhite:alpha:", white: a, alpha: b }; }
};
const DictClass = {
  dictionaryWithContentsOfFile_: function () { return null; },
  dictionary: function () { return { setObject_forKey_: function () { return this; }, writeToFile_atomically_: function () { return true; } }; }
};
const NSNumberClass = { numberWithBool_: function (b) { return { bool: !!b }; } };
function cls(name) {
  if (name === "UIView") return UIViewClass;
  if (name === "UIColor") return UIColorClass;
  if (name === "NSMutableDictionary") return DictClass;
  if (name === "NSNumber") return NSNumberClass;
  if (name === "MWWindowView") return {};
  return {};
}
"""

TESTS = r"""
const problems = [];
function ok(cond, what) { if (!cond) problems.push(what); }
function eqFrame(w, want, what) {
  const f = w.frame();
  if (Math.abs(f[0] - want[0]) > 0.6 || Math.abs(f[1] - want[1]) > 0.6 || Math.abs(f[2] - want[2]) > 0.6 || Math.abs(f[3] - want[3]) > 0.6) {
    problems.push(what + ": expected " + JSON.stringify(want) + ", got " + JSON.stringify(f));
  }
}
function setPrefs(patch, what) {
  for (const k of Object.keys(patch)) PREFS[k] = patch[k];
  if (PREFS_FN) PREFS_FN();
  drainAfter();
  if (!what) return;
}
function dividerOf(host) { return host.viewWithTag_(1397771332); }
function mkTouch(phase, x, y, id) { return { phase: function () { return phase; }, locationInWindow: function () { return [x, y]; }, hash: function () { return id || 7; } }; }
function mkEvent(t) { return { allTouches: function () { return { allObjects: function () { return [t]; } }; } }; }
function sendTouch(t) { const h = HOOKS["UIWindow sendEvent:"]; if (!h) { problems.push("UIWindow sendEvent: hook missing"); return; } h(null, function () {}, mkEvent(t)); }

const host = new StandView([0, 0, 393, 852], true);
const wA = new MWWindow(101, 10, 120);     // topmost
const wB = new MWWindow(202, 12, 520);     // second
wA.host = host; wB.host = host;
WINDOWS.push(wB, wA);                      // deliberately not in top-to-bottom order

ok(!!SWITCH_FN, "onSwitch was not registered");
if (SWITCH_FN) { SWITCH_FN(true); drainAfter(); }
ok(!!PREFS_FN, "onPrefs was not registered");

const usable = 852 - 54 - 34 - 8;          // 756
// 50/50
eqFrame(wA, [0, 54, 393, 378], "50/50 top");
eqFrame(wB, [0, 440, 393, 378], "50/50 bottom");
let div = dividerOf(host);
ok(!!div, "divider view was not added to the host");
if (div) {
  const df = div.frame;
  ok(df[0] === 0 && df[1] === 432 && df[2] === 393 && df[3] === 8, "divider frame: " + JSON.stringify(df));
}

// 30/70 and 20/80
PREFS.preset = "30/70"; setPrefs({});
eqFrame(wA, [0, 54, 393, 227], "30/70 top");
eqFrame(wB, [0, 289, 393, 529], "30/70 bottom");
PREFS.preset = "20/80"; setPrefs({});
eqFrame(wA, [0, 54, 393, 151], "20/80 top");
eqFrame(wB, [0, 213, 393, 605], "20/80 bottom");

// collapse the top window into the 56 pt strip
PREFS.preset = "50/50"; PREFS.collapse = "Top window"; setPrefs({});
eqFrame(wA, [0, 54, 393, 56], "top collapsed strip");
eqFrame(wB, [0, 118, 393, 700], "bottom beside strip");
PREFS.collapse = "Bottom window"; setPrefs({});
eqFrame(wA, [0, 54, 393, 700], "top beside strip");
eqFrame(wB, [0, 762, 393, 56], "bottom collapsed strip");
PREFS.collapse = "None"; setPrefs({});
eqFrame(wA, [0, 54, 393, 378], "uncollapsed top");
eqFrame(wB, [0, 440, 393, 378], "uncollapsed bottom");

// swap through the setting
PREFS.swap = true; setPrefs({});
eqFrame(wB, [0, 54, 393, 378], "swapped: former bottom is top");
eqFrame(wA, [0, 440, 393, 378], "swapped: former top is bottom");
PREFS.swap = false; setPrefs({});
eqFrame(wA, [0, 54, 393, 378], "swapped back: top");
eqFrame(wB, [0, 440, 393, 378], "swapped back: bottom");

// divider drag: begin in the gap, move down 50 pt, finish there. The queued 35 ms step runs.
sendTouch(mkTouch(0, 196, 436));
sendTouch(mkTouch(1, 196, 486));
drainAfter();
sendTouch(mkTouch(3, 196, 486));
drainAfter();
const dragged = wA.frame()[3];
ok(dragged > 410 && dragged < 440, "drag down 50 pt should make the top pane about 428 pt, got " + dragged);
eqFrame(wB, [0, 54 + dragged + 8, 393, 756 - dragged], "bottom follows the dragged top");
const div2 = dividerOf(host);
if (div2) ok(Math.abs(div2.frame[1] - (54 + dragged)) < 0.6, "divider follows the drag");

// double tap on the divider swaps the pair
const midY = 54 + dragged + 4;
sendTouch(mkTouch(0, 196, midY, 8)); sendTouch(mkTouch(3, 196, midY, 8));
sendTouch(mkTouch(0, 196, midY, 9)); sendTouch(mkTouch(3, 196, midY, 9));
drainAfter();
eqFrame(wB, [0, 54, 393, dragged], "double tap: former bottom at top");
eqFrame(wA, [0, 54 + dragged + 8, 393, 756 - dragged], "double tap: former top at bottom");

// auto: a window closes -> the divider goes; it opens again -> the two are snapped again
const autoHook = HOOKS["MWWindowView didMoveToWindow"];
ok(!!autoHook, "MWWindowView didMoveToWindow hook missing");
if (autoHook) {
  wA.open = false;
  autoHook(wA, function () {});
  drainAfter();
  ok(!dividerOf(host), "divider should be gone when only one window is open");
  wA.open = true;
  wA.frameArr = [20, 600, 300, 300];
  wB.frameArr = [10, 40, 300, 300];
  autoHook(wA, function () {});
  drainAfter();
  const again = dividerOf(host);
  ok(!!again, "divider should be back when two windows are open again");
  // the pair changed, so the drag ratio is dropped and the 50/50 preset is used: divider at 54 + 378
  if (again) ok(again.frame[1] === 54 + 378, "a new pair uses the preset again (divider at " + again.frame[1] + ")");
}

// switch off removes the divider
if (SWITCH_FN) SWITCH_FN(false);
drainAfter();
ok(!dividerOf(host), "divider should be removed when SplitScreen is switched off");

process.stdout.write(JSON.stringify({ problems: problems, lines: LOGS }) + "\n");
"""

def main():
    pkg = json.load(open(os.path.join(HERE, "splitscreen.json"), encoding="utf-8"))
    for k in ("id", "name", "version", "description", "section"):
        check(isinstance(pkg.get(k), str) and bool(pkg[k]), "manifest." + k + " is text")
    check(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,99}", pkg.get("id", "")) is not None, "manifest.id is a valid identifier")
    check(pkg.get("id") != "com.anitime.lockscreen", "manifest.id is not another package's id")
    kinds = {"switch", "slider", "text", "choice", "note"}
    prefs = {}
    for r in pkg.get("prefs", []):
        check(r.get("kind") in kinds, "pref kind %s" % r.get("kind"))
        if r["kind"] == "note":
            check(bool(r.get("title")), "note has a title")
            continue
        check(bool(r.get("key")), "pref %s has a key" % r.get("key"))
        prefs[r["key"]] = r.get("default")
        if r["kind"] == "slider":
            ok = isinstance(r.get("min"), (int, float)) and isinstance(r.get("max"), (int, float)) and r["max"] > r["min"]
            check(ok, "slider %s: min < max" % r["key"])
            check(isinstance(r.get("default"), (int, float)) and r["min"] <= r["default"] <= r["max"], "slider %s: default inside the range" % r["key"])
            check(isinstance(r.get("step"), (int, float)) and r["step"] > 0, "slider %s: step" % r["key"])
        if r["kind"] == "choice":
            check(isinstance(r.get("options"), list) and len(r.get("options", [])) >= 2, "choice %s: options" % r["key"])
            check(r.get("default") in r.get("options", []), "choice %s: default is one of the options" % r["key"])
        if r["kind"] == "text":
            check(isinstance(r.get("default"), str), "text %s: default is text" % r["key"])

    script = open(os.path.join(HERE, "splitscreen.js"), encoding="utf-8").read()
    check("SplitScreen for jinsb" in script, "splitscreen.js is the SplitScreen script")
    check(not re.search(r"[^\x00-\x7F]", script), "splitscreen.js is plain ASCII")

    node = shutil.which("node")
    if not node:
        print("  note  node is not installed: the script's syntax and dry run were not checked here")
    else:
        tmp = os.path.join(HERE, ".ss_check.js")
        open(tmp, "w", encoding="utf-8").write(script)
        r = subprocess.run([node, "--check", tmp], capture_output=True, text=True)
        check(r.returncode == 0, "node --check: " + (r.stderr.strip().splitlines()[-1] if r.returncode else "syntax is fine"))
        try: os.remove(tmp)
        except OSError: pass

        code = HARNESS.replace("__PREFS__", json.dumps(prefs)) + "\n" + script + "\n" + TESTS
        tmp = os.path.join(HERE, ".ss_dryrun.js")
        open(tmp, "w", encoding="utf-8").write(code)
        r = subprocess.run([node, tmp], capture_output=True, text=True)
        try: os.remove(tmp)
        except OSError: pass
        if r.returncode != 0:
            check(False, "dry run: " + (r.stderr.strip().splitlines()[-1] if r.stderr.strip() else "failed"))
        else:
            res = json.loads(r.stdout.strip().splitlines()[-1])
            problems = res.get("problems") or []
            check(len(problems) == 0, "dry run: presets, collapse, swap, drag, double tap, auto and switch-off" + (" (" + " | ".join(problems) + ")" if problems else ""))
            check(any("SplitScreen loaded" in l for l in res.get("lines", [])), "dry run: the start line was logged")

    print("ss_check: " + ("FAILED (%d)" % bad if bad else "all fine"))
    sys.exit(1 if bad else 0)

if __name__ == "__main__":
    main()
