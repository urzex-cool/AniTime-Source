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
// the apps whose scene -scenes lists: a scene is in the set once the app was opened (appScene made it)
const LISTED = {};
var problems = [];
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
function viewClass() {
  function SV(frame) {
    this.frame = (frame || [0, 0, 0, 0]).slice();
    this.tag = 0; this.subviews = []; this.superviewRef = null;
    this.hidden = false; this.text = ""; this.level = 0; this.removed = false;
  }
  SV.prototype.initWithFrame_ = function (f) { this.frame = f.slice(); return this; };
  SV.prototype.setFrame_ = function (f) { this.frame = f.slice(); return this; };
  SV.prototype.setTag_ = function (t) { if (!this.tag) WINDOWS.push(this); this.tag = t; return this; };
  SV.prototype.initWithFrame_ = function (f) { this.frame = f.slice(); this.bid = this.bid || undefined; return this; };
  SV.prototype.tag = function () { return this.tag; };
// a jinsb proxy answers the selector directly (obj.setHidden_(true)) and .call("setHidden:", ...)
  SV.prototype.call = function (sel) { const f = this[sel]; return typeof f === "function" ? f.apply(this, [].slice.call(arguments, 1)) : null; };
  SV.prototype.setHidden_ = function (h) { this.hidden = !!h; return this; };
  SV.prototype.setBackgroundColor_ = function (c) { this.bg = c; return this; };
  SV.prototype.setClipsToBounds_ = function (v) { this.clips = !!v; return this; };
  SV.prototype.setUserInteractionEnabled_ = function (v) { return this; };
  SV.prototype.setText_ = function (t) { this.text = t; return this; };
  SV.prototype.setTextAlignment_ = function (a) { return this; };
  SV.prototype.setTextColor_ = function (c) { return this; };
  SV.prototype.setFont_ = function (f) { return this; };
  SV.prototype.setNumberOfLines_ = function (n) { return this; };
  SV.prototype.setWindowLevel_ = function (l) { this.level = l; return this; };
  SV.prototype.layer = function () { if (!this._layer) this._layer = { setCornerRadius_: function (r) { this.r = r; return this; } }; return this._layer; };
  SV.prototype.addSubview_ = function (v) { this.subviews.push(v); v.superviewRef = this; if (v.text) { if (!this.texts) this.texts = []; this.texts.push(v.text); } return this; };
  SV.prototype.removeFromSuperview = function () {
    this.removed = true;
    if (this.superviewRef) {
      const p = this.superviewRef;
      p.subviews = p.subviews.filter((x) => x !== this);
      if (p.texts) p.texts = p.texts.filter((t) => t !== this.text);
    }
    this.superviewRef = null; return this;
  };
  SV.prototype.isEqual_ = function (o) { return o === this; };
  SV.prototype.find = function (tag) {
    if (this.tag === tag) return this;
    for (const v of this.subviews) { const d = v.find(tag); if (d) return d; }
    return null;
  };
  SV.prototype.labels = function () {
    let out = this.text ? [this.text] : [];
    if (this.texts) out = out.concat(this.texts);
    for (const v of this.subviews) out = out.concat(v.labels());
    return out;
  };
  SV.prototype.call = function (sel, ...a) { const f = this[sel]; return typeof f === "function" ? f.apply(this, a) : null; };
  return SV;
}
const StandView = viewClass();
const PresenterView = viewClass();
function newPresenterView(bid) { const v = new PresenterView(); v.bid = bid; return wrap(v); }
function StandPresenter(sid, bid) { this.sid = sid; this.bid = bid; this.active = false; this.dead = false; }
StandPresenter.prototype.activate = function () { this.active = true; return this; };
StandPresenter.prototype.deactivate = function () { this.active = false; return this; };
StandPresenter.prototype.invalidate = function () { this.dead = true; return this; };
StandPresenter.prototype.presentationView = function () { if (!this.view) this.view = newPresenterView(this.bid); return this.view; };
StandPresenter.prototype.call = function (sel) { const f = this[sel]; return typeof f === "function" ? f.apply(this, [].slice.call(arguments, 1)) : null; };
const SD_LOG = [];
function sdlog(s) { SD_LOG.push(String(s)); }
function appScene(bid) {
  // the stand-in: a scene for every app that was opened (APPS), made when first asked for
  if (!APPS[bid]) { problems.push("appScene: no app " + bid); return null; }
  if (!Object.prototype.hasOwnProperty.call(SCENES, bid)) {
    const sc = {
      identifier: () => "scene." + bid,
      bundleIdentifier: () => bid,
      uiPresentationManager: () => wrap({
        createPresenterWithIdentifier_: (sid) => { const p = wrap(new StandPresenter(sid, bid)); PRESENTERS.push(p); return p; }
      })
    };
    SCENES[bid] = sc;
    LISTED[bid] = 1;
  }
  const out = SCENES[bid];
  return out;
}
// jinsb: a class answers .call(sel, ...args) and an object its selector as a method (obj.foo_()), so
// the stand-in's class table is called with call(cls, "sharedInstance") and its objects are the
// plain objects below (both ways work: a method's this is the object that holds it). An object that
// makes another object returns it wrapped, and a class's .call(cls, sel, ...) makes one too.
// The stand-in: a class is an object with -alloc and +call(sel, ...), the way jinsb's cls() gives
// one; an object made by the script answers obj.foo_(...) directly as well as obj.call("foo:", ...).
function wrap(x) { return x; }
function cls(name) { const C = SD_CLASSES[name]; if (!C) return null; return C; }
const SD_CLASSES = {
    SBApplicationController: { sharedInstance: () => wrap({ applicationWithBundleIdentifier_: (bid) => APPS[bid] ? wrap({ bundleID: bid, _scene: () => wrap(appScene(bid)) }) : null }) },
  FBSceneManager: { sharedInstance: () => wrap({
    sceneWithIdentifier_: (id) => { const s = String(id); if (s.indexOf("com.jinsb.splitscreen.host.") !== 0) return APPS[s] ? appScene(s) : null; const known = Object.keys(SCENES).filter((k) => s.slice("com.jinsb.splitscreen.host.".length).endsWith(k)); return known.length ? appScene(known[0]) : null; },
    scenes: () => { const arr = Object.keys(LISTED).map((k) => wrap(SCENES[k])); return { countValue: arr.length, count: () => arr.length, objectAtIndex_: (i) => arr[i] || null, allObjects: () => arr }; }
  }) },
  FBApplicationUpdateScenesTransaction: { transaction: () => wrap({ setApplication_: () => {}, updateSceneWithIdentifier_: (bid) => { appScene(bid); }, begin: () => {}, synchronize: () => {} }) },
  LSApplicationWorkspace: { defaultWorkspace: () => wrap({ allInstalledApplications: () => wrap(Object.keys(APPS).map((bid) => wrap({ applicationIdentifier: () => bid, localizedName: () => "App " + bid.split(".").pop() }))) }) },
  NSUserDefaults: { standardUserDefaults: () => wrap({
    setObject_forKey_: (o, k) => { DEFAULTS[k] = o; return true; },
    objectForKey_: (k) => DEFAULTS[k] === undefined ? null : DEFAULTS[k],
    removeObjectForKey_: (k) => { delete DEFAULTS[k]; return true; }
  }) },
  UIView: { alloc: () => wrap(new StandView()) },
  UIWindow: { alloc: () => wrap(new StandView()) },
  UILabel: { alloc: () => wrap(new StandView()) },
  UIColor: { call: (sel, a, b) => wrap({ sel: sel, white: a, alpha: b }) },
  UIFont: { call: (sel, size) => wrap({ sel: sel, size: size }) }
};
"""

TESTS = r"""
const FAILS = [];
function ok(cond, what) { if (!cond) FAILS.push(what); }
function eq(actual, want, what) { if (JSON.stringify(actual) !== JSON.stringify(want)) problems.push(what + ": expected " + JSON.stringify(want) + ", got " + JSON.stringify(actual)); }
function winByTag(tag) { for (const w of WINDOWS) if (w.tag === tag && !w.hidden) return w; return null; }
function root() { return winByTag(1397780001); }
function toggleWin() { return winByTag(1397780008); }
function part(tag) { const r = root(); return r ? r.find(tag) : null; }
function counts() { return "W " + WINDOWS.length + " roots " + WINDOWS.filter((w) => w.tag === 1397780001).length + " hidden " + WINDOWS.filter((w) => w.tag === 1397780001 && w.hidden).length + " tags " + WINDOWS.map((w) => w.tag).join(","); }
function mkTouch(phase, x, y, id) { return { phase: () => phase, locationInWindow: () => [x, y], hash: () => id || 7 }; }
function sendTo(win, phases) {
  const h = HOOKS["UIWindow sendEvent:"];
  if (!h) { problems.push("UIWindow sendEvent: hook missing"); return; }
  for (const p of phases) {
    const ev = { allTouches: () => ({ allObjects: () => [mkTouch(p[0], p[1], p[2], 7)] }) };
    h(win, () => {}, ev);
  }
}
function send(phases) { sendTo(root(), phases); }
function setPrefs(patch) { for (const k of Object.keys(patch)) PREFS[k] = patch[k]; if (PREFS_FN) PREFS_FN(); drainAfter(); }
function tap(x, y) { send([[0, x, y], [3, x, y]]); drainAfter(); }
function tapToggle() { const w = toggleWin(); if (!w) { problems.push("no Duo pill to tap"); return; } sendTo(w, [[0, 26, 17], [3, 26, 17]]); drainAfter(); }

ok(!!SWITCH_FN, "onSwitch was not registered");
ok(!!PREFS_FN, "onPrefs was not registered");
if (SWITCH_FN) { SWITCH_FN(true); drainAfter(); }

// the switch on shows only the floating Duo pill (52x34, window level 2); the split waits for a tap
const pill0 = toggleWin();
eq(pill0 ? pill0.frame.slice(2) : null, [52, 34], "the Duo pill size");
eq(pill0 ? pill0.level : -1, 2, "the Duo pill window level");
eq(pill0 ? pill0.labels().join(" ").indexOf("Duo") >= 0 : false, true, "the Duo pill says Duo");
eq(!!root(), false, "the switch on alone does not open the split window");

// drag the pill to the left: it snaps to the left edge and remembers the place, then back to the right
if (pill0) { sendTo(pill0, [[0, 26, 17], [1, -200, 60], [3, -200, 60]]); drainAfter(); }
const pillL = toggleWin();
eq(pillL ? pillL.frame[0] : -1, 6, "the pill snaps to the left edge");
const savedPill = DEFAULTS["com.jinsb.splitscreen.toggle.v1"];
eq(savedPill ? savedPill.x : -1, 6, "the pill position is saved");
if (pillL) { sendTo(pillL, [[0, 26, 17], [1, 400, -20], [3, 400, -20]]); drainAfter(); }
const pillR = toggleWin();
eq(pillR ? pillR.frame[0] : -1, 393 - 52 - 6, "the pill snaps to the right edge");

// a tap on the pill opens the split window
tapToggle();
let r = root();
ok(!!r, "the split window was not created (" + counts() + " log " + SD_LOG.slice(-8).join(" | ") + ")");
eq(r ? r.frame : null, [0, 0, 393, 852], "window frame");
eq(r ? r.level : -1, 1, "the split window level is 1");
const top = part(1397780002), bottom = part(1397780003), div = part(1397780004);
ok(!!top && !!bottom && !!div, "panes / divider missing (" + counts() + ")");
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
let tf = top ? top.frame[3] : 0;
ok(tf > 420 && tf < 445, "drag down 60 pt should make the top pane about 432 pt, got " + tf);
eq(bottom ? bottom.frame : null, [6, 54 + tf + 20, 381, 744 - tf], "bottom follows the dragged top");
eq(div ? div.frame[1] : null, 54 + tf, "divider follows the drag");

// double tap on the divider: back to 50/50
const mid = 54 + tf + 10;
tap(196, mid); tap(196, mid);
eq(top ? top.frame[3] : -1, 372, "double tap resets to 50/50 (" + counts() + " log " + SD_LOG.slice(-6).join(" | ") + ")");

// the X button in the top-left corner hides the split window; the Duo pill stays and brings it back
const xb = part(1397780009);
ok(!!xb, "the X close button is in the split window");
if (xb) {
  tap(xb.frame[0] + 18, xb.frame[1] + 18);
  eq(!!root(), false, "the X button hides the split window");
  eq(!!toggleWin(), true, "the Duo pill stays after the split is hidden");
  tapToggle();
  eq(!!root(), true, "the pill brings the split window back");
}

// hold 0.5 s on the divider: the menu
send([[0, 196, 436]]);
drainAfter();
ok(WINDOWS.some((w) => !w.hidden && (w.texts || []).indexOf("Swap") >= 0), "holding the divider did not open the menu");
send([[3, 196, 436]]);
drainAfter();

// collapse through the settings, then restore with the pill
setPrefs({ collapse: "Top window" });
ok(!!top && !!bottom && top.hidden && bottom.frame[3] === 744 + 20, "collapse top: the bottom takes the whole height");
const pill = part(1397780006);
ok(!!pill && !pill.hidden, "the restore pill should show while collapsed");
if (pill) { tap(pill.frame[0] + 20, pill.frame[1] + 20); if (top) ok(!top.hidden, "the pill restores both windows"); }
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

// an app with a scene that -sceneWithIdentifier: does not know (it is only listed by -scenes): it is found
// by its identifier or its bundle id in the set, and hosted as a real scene, not a fallback
APPS["com.test.listed"] = 1;
SCENES["com.test.listed"] = {
  identifier: () => "scene.com.test.listed",
  bundleIdentifier: () => "com.test.listed",
  uiPresentationManager: () => wrap({
    createPresenterWithIdentifier_: (sid) => { const p = wrap(new StandPresenter(sid, "com.test.listed")); PRESENTERS.push(p); return p; }
  })
};
LISTED["com.test.listed"] = 1;
setPrefs({ topApp: "com.test.listed" });
const listedTop = part(1397780002);
ok(listedTop && listedTop.subviews.length === 1 && listedTop.subviews[0].bid === "com.test.listed", "-scenes finds the app's scene by its bundle id");
setPrefs({ topApp: "com.apple.mobilesafari" });

// the picker: hold on the divider, Replace bottom, pick an app from the list
const div2 = part(1397780004);
const div2y = div2 ? div2.frame[1] : 0;
send([[0, 196, div2y + 10]]); drainAfter();
ok(WINDOWS.some((w) => !w.hidden && (w.texts || []).indexOf("Replace bottom") >= 0), "menu opens on hold with Replace bottom");
send([[3, 196, div2y + 10]]); drainAfter();

// switch off: both windows go away; on: only the pill again, and a tap of the pill brings the split back
if (SWITCH_FN) SWITCH_FN(false);
drainAfter();
ok(!root(), "the split window should be hidden when the switch is off");
eq(!!toggleWin(), false, "the Duo pill is hidden when the switch is off");
eq(PRESENTERS.every((p) => p.dead), true, "the presenters are torn down when the switch is off");
if (SWITCH_FN) { SWITCH_FN(true); drainAfter(); }
eq(!!root(), false, "after the switch on only the Duo pill is shown");
eq(!!toggleWin(), true, "the Duo pill comes back when the switch is on");
tapToggle();
eq(!!root(), true, "the split window comes back when the pill is tapped");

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
    # the manifest is UTF-8 text: its labels are Russian, its keys and values stay ASCII (the script
    # reads them as they are written). A file that was not valid UTF-8 would fail to decode above.
    raw_pkg = open(os.path.join(HERE, "splitscreen.json"), "rb").read()
    check(not raw_pkg.startswith(b"\xef\xbb\xbf") and "\ufffd" not in raw_pkg.decode("utf-8"),
          "splitscreen.json is clean UTF-8 text")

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
        # the tweak's log() is the bridge's; the stand-in's sdlog (the harness) keeps its lines in SD_LOG
        tmp = os.path.join(HERE, ".ss_dryrun.js")
        open(tmp, "w", encoding="utf-8").write(code)
        r = subprocess.run([node, tmp], capture_output=True, text=True)
        try: os.remove(tmp)
        except OSError: pass
        if r.returncode != 0:
            check(False, "dry run: " + (" / ".join(l.strip() for l in r.stderr.strip().splitlines()[:8]) if r.stderr.strip() else "failed"))
        else:
            res = json.loads(r.stdout.strip().splitlines()[-1])
            problems = res.get("problems") or []
            check(len(problems) == 0, "dry run: Duo pill, drag and snap, panes, divider, drag, double tap, X close, menu, collapse, session, fallback, switch" + (" (" + " | ".join(problems) + ")" if problems else ""))
            check(any("SplitScreen Duo loaded" in l for l in res.get("lines", [])), "dry run: the start line was logged")

    print("ss_check: " + ("FAILED (%d)" % bad if bad else "all fine"))
    sys.exit(1 if bad else 0)

if __name__ == "__main__":
    main()
