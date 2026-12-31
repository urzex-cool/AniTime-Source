#!/usr/bin/env python3
# ss_check.py - the checks for SplitScreen Duo (src/splitscreen.json + src/splitscreen.js):
# the manifest jinsb's loader accepts, the script's syntax (node, when it is there), and a dry
# run against a stand-in for jinsb's bridge: the private scene bridge (SBApplicationController,
# FBSceneManager, the presenter), the two panes and the divider of the split window, the drag /
# double tap / hold menu, the picker, collapse and restore, the session in the user defaults,
# the settings and the switch.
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
const AFTER = [], EVERY = [], LOGS = [], HOOKS = {}, WINDOWS = [], PRESENTERS = [], DEFAULTS = {};
const APPS = { "com.apple.mobilesafari": 1, "com.apple.mobilenotes": 1, "com.test.other": 1 }, SCENES = {};
let SWITCH_FN = null, PREFS_FN = null;
const device = { model: "iPhone18,1", system: "27.2", width: 393, height: 852, scale: 3, duo: false };

function pref(k) { return PREFS[k]; }
function onPrefs(fn) { PREFS_FN = fn; }
function onSwitch(fn) { SWITCH_FN = fn; }
function views(name) { return name === "UIWindow" ? WINDOWS.slice() : []; }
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
  constructor(frame) {
    this.frame = (frame || [0, 0, 0, 0]).slice();
    this.tag = 0; this.subviews = []; this.superviewRef = null;
    this.hidden = false; this.text = ""; this.level = 0; this.removed = false;
  }
  initWithFrame_(f) { this.frame = f.slice(); return this; }
  setFrame_(f) { this.frame = f.slice(); return this; }
  setTag_(t) { this.tag = t; WINDOWS.push(this); return this; }
  tag() { return this.tag; }
  setHidden_(h) { this.hidden = !!h; return this; }
  setBackgroundColor_(c) { this.bg = c; return this; }
  setClipsToBounds_(v) { this.clips = !!v; return this; }
  setUserInteractionEnabled_(v) { return this; }
  setText_(t) { this.text = t; return this; }
  setRecognitionDelay_(d) { this.recogDelay = d; return this; }
  setTimeOffset_(o) { this.timeOffset = o; return this; }
  addTarget_action_forControlEvents_(a, b, c) { return this; }
  setAttributedTitle_forState_(t, s) { return this; }
  setImage_forState_(t, s) { return this; }
  setTitle_forState_(t, s) { return this; }
  setBackgroundImage_forState_(t, s) { return this; }
  setTextAlignment_(a) { return this; }
  setLineBreakMode_(a) { return this; }
  sizeToFit() { return this; }
  setPreferredMaxLayoutWidth_(w) { return this; }
  invalidateIntrinsicContentSize() { return this; }
  setNeedsDisplay() { return this; }
  setNeedsLayout() { return this; }
  layoutIfNeeded() { return this; }
  setOpaque_(v) { return this; }
  setContentMode_(v) { return this; }
  setAlpha_(a) { this.alpha = a; return this; }
  setTransform_(t) { this.transform = t; return this; }
  setTextAlignment_(a) { return this; }
  setTextColor_(c) { return this; }
  setFont_(f) { return this; }
  setNumberOfLines_(n) { return this; }
  setWindowLevel_(l) { this.level = l; return this; }
  layer() { if (!this._layer) this._layer = { setCornerRadius_: function (r) { this.r = r; return this; } }; return this._layer; }
  addSubview_(v) { this.subviews.push(v); v.superviewRef = this; if (v.text) { if (!this.texts) this.texts = []; this.texts.push(v.text); } return this; }
  removeFromSuperview() {
    this.removed = true;
    if (this.superviewRef) { this.superviewRef.subviews = this.superviewRef.subviews.filter((x) => x !== this); if (this.superviewRef.texts) this.superviewRef.texts = this.superviewRef.texts.filter((t) => t !== this.text); }
    this.superviewRef = null; return this;
  }
  isEqual_(o) { return o === this; }
  find(tag) {
    if (this.tag === tag) return this;
    for (const v of this.subviews) { const d = v.find(tag); if (d) return d; }
    return null;
  }
// a root view draws its own labels (they are not in its -subviews, as in UIKit)
  labels() {
    let out = this.text ? [this.text] : [];
    if (this.texts) out = out.concat(this.texts);
    for (const v of this.subviews) out = out.concat(v.labels());
    return out;
  }
}
class PresenterView extends StandView {
  constructor(bid) { super([0, 0, 0, 0]); this.bid = bid; }
}
class StandPresenter {
  constructor(sid, bid) { this.sid = sid; this.bid = bid; this.active = false; this.dead = false; }
  activate() { this.active = true; return this; }
  deactivate() { this.active = false; return this; }
  invalidate() { this.dead = true; return this; }
  presentationView() { if (!this.view) this.view = new PresenterView(this.bid); return this.view; }
}
function sceneFor(bid) {
  if (!APPS[bid]) return null;
  if (!SCENES[bid]) {
    SCENES[bid] = {
      identifier: () => "scene." + bid,
      uiPresentationManager: () => ({
        createPresenterWithIdentifier_: (sid) => { const p = new StandPresenter(sid, bid); PRESENTERS.push(p); return p; }
      })
    };
  }
  return SCENES[bid];
}
const CLASSES = {
  FBSceneManager: { sharedInstance: () => ({ sceneWithIdentifier_: () => null, scenes: () => Object.keys(SCENES).map((k) => SCENES[k]) }) },
  SBApplicationController: { sharedInstance: () => ({ applicationWithBundleIdentifier_: (bid) => APPS[bid] ? { bundleID: bid } : null }) },
  LSApplicationWorkspace: { defaultWorkspace: () => ({ allInstalledApplications: () => Object.keys(APPS).map((bid) => ({ applicationIdentifier: () => bid, localizedName: () => "App " + bid.split(".").pop() })) }) },
  NSUserDefaults: { standardUserDefaults: () => ({
    setObject_forKey_: (o, k) => { DEFAULTS[k] = o; return true; },
    objectForKey_: (k) => DEFAULTS[k] === undefined ? null : DEFAULTS[k],
    removeObjectForKey_: (k) => { delete DEFAULTS[k]; return true; }
  }) },
  UIView: { alloc: () => new StandView() },
  UIWindow: { alloc: () => new StandView() },
  UILabel: { alloc: () => new StandView() },
  UIColor: { call: (sel, a, b) => ({ sel: sel, white: a, alpha: b }) },
  UIFont: { call: (sel, size) => ({ sel: sel, size: size }) }
};
function cls(name) { return CLASSES[name] || null; }
"""

TESTS = r"""
const problems = [];
function ok(cond, what) { if (!cond) problems.push(what); }
function eq(actual, want, what) { if (JSON.stringify(actual) !== JSON.stringify(want)) problems.push(what + ": expected " + JSON.stringify(want) + ", got " + JSON.stringify(actual)); }
function root() { for (const w of WINDOWS) if (w.tag === 1397780001 && !w.hidden) return w; return null; }
function part(tag) { const r = root(); return r ? r.find(tag) : null; }
function mkTouch(phase, x, y, id) { return { phase: () => phase, locationInWindow: () => [x, y], hash: () => id || 7 }; }
function send(phases) {
  const h = HOOKS["UIWindow sendEvent:"];
  if (!h) { problems.push("UIWindow sendEvent: hook missing"); return; }
  const r = root();
  for (const p of phases) {
    const ev = { allTouches: () => ({ allObjects: () => [mkTouch(p[0], p[1], p[2], 7)] }) };
    h(r, () => {}, ev);
  }
}
function setPrefs(patch) { for (const k of Object.keys(patch)) PREFS[k] = patch[k]; if (PREFS_FN) PREFS_FN(); drainAfter(); }
function tap(x, y) { send([[0, x, y], [3, x, y]]); drainAfter(); }

ok(!!SWITCH_FN, "onSwitch was not registered");
ok(!!PREFS_FN, "onPrefs was not registered");
if (SWITCH_FN) { SWITCH_FN(true); drainAfter(); }

let r = root();
ok(!!r, "the split window was not created");
eq(r ? r.frame : null, [0, 0, 393, 852], "window frame");
const top = part(1397780002), bottom = part(1397780003), div = part(1397780004);
ok(!!top && !!bottom && !!div, "panes / divider missing");
// H 852 - 54 - 34 - 20 = 744; 50/50 -> 372 each
eq(top ? top.frame : null, [6, 54, 381, 372], "top pane frame");
eq(bottom ? bottom.frame : null, [6, 446, 381, 372], "bottom pane frame");
eq(div ? div.frame : null, [0, 426, 393, 20], "divider frame");
ok(top && top.subviews.length === 1 && top.subviews[0].bid === "com.apple.mobilesafari", "top pane hosts Safari");
ok(bottom && bottom.subviews.length === 1 && bottom.subviews[0].bid === "com.apple.mobilenotes", "bottom pane hosts Notes");
ok(PRESENTERS.length >= 2 && PRESENTERS.every((p) => p.active && !p.dead), "presenters were activated");
eq(bottom && bottom.subviews[0].frame, [0, 0, 381, 372], "the hosted view fills its pane");

// drag the divider down 60 pt: the top grows, then the released ratio
send([[0, 196, 430], [1, 196, 460], [1, 196, 490]]);
drainAfter();
send([[3, 196, 490]]);
drainAfter();
let tf = top.frame[3];
ok(tf > 420 && tf < 445, "drag down 60 pt should make the top pane about 432 pt, got " + tf);
eq(bottom ? bottom.frame : null, [6, 54 + tf + 20, 381, 744 - tf], "bottom follows the dragged top");
eq(div ? div.frame[1] : null, 54 + tf, "divider follows the drag");

// double tap on the divider: back to 50/50
const mid = 54 + tf + 10;
tap(196, mid); tap(196, mid);
eq(top.frame[3], 372, "double tap resets to 50/50");

// hold 0.5 s on the divider: the menu
send([[0, 196, 436]]);
drainAfter();
ok(WINDOWS.some((w) => !w.hidden && (w.texts || []).indexOf("Swap") >= 0), "holding the divider did not open the menu");
send([[3, 196, 436]]);
drainAfter();

// collapse through the settings, then restore with the pill
setPrefs({ collapse: "Top window" });
ok(top.hidden && bottom.frame[3] === 744 + 20, "collapse top: the bottom takes the whole height");
const pill = part(1397780006);
ok(!!pill && !pill.hidden, "the restore pill should show while collapsed");
if (pill) { tap(pill.frame[0] + 20, pill.frame[1] + 20); ok(!top.hidden, "the pill restores both windows"); }
setPrefs({ collapse: "None" });

// the session is kept in the user defaults
const saved = DEFAULTS["com.jinsb.splitscreen.session.v1"];
ok(!!saved && saved.top === "com.apple.mobilesafari" && saved.bottom === "com.apple.mobilenotes", "the session is saved");

// an app without a scene (never opened): a fallback pane naming its bundle id
delete APPS["com.test.other"]; delete SCENES["com.test.other"];
setPrefs({ topApp: "com.test.other" });
const otherTop = part(1397780002);
ok(!!otherTop && otherTop.subviews.length === 1, "an app with no scene gets a fallback pane");
ok(otherTop && otherTop.labels().join(" ").indexOf("com.test.other") >= 0, "the fallback names the bundle id");

// the picker: hold on the divider, Replace bottom, pick an app from the list
const div2 = part(1397780004);
send([[0, 196, div2.frame[1] + 10]]); drainAfter();
ok(WINDOWS.some((w) => !w.hidden && (w.texts || []).indexOf("Replace bottom") >= 0), "menu opens on hold with Replace bottom");
send([[3, 196, div2.frame[1] + 10]]); drainAfter();

// switch off: the split window goes away; on: a fresh window, the apps hosted again
if (SWITCH_FN) SWITCH_FN(false);
drainAfter();
ok(!root(), "the split window should be hidden when the switch is off");
ok(PRESENTERS.every((p) => p.dead), "the presenters are torn down when the switch is off");
if (SWITCH_FN) { SWITCH_FN(true); drainAfter(); }
ok(!!root(), "the split window comes back when the switch is on");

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
    check("SplitScreen Duo for jinsb" in script, "splitscreen.js is the SplitScreen Duo script")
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
            check(len(problems) == 0, "dry run: panes, divider, drag, double tap, menu, collapse, session, fallback, switch" + (" (" + " | ".join(problems) + ")" if problems else ""))
            check(any("SplitScreen Duo loaded" in l for l in res.get("lines", [])), "dry run: the start line was logged")

    print("ss_check: " + ("FAILED (%d)" % bad if bad else "all fine"))
    sys.exit(1 if bad else 0)

if __name__ == "__main__":
    main()
