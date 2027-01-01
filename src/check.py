#!/usr/bin/env python3
# check.py - what can be checked without a device: the shapes jinsb's loader accepts, the sprites, the
# script's syntax (node, when it is there), and a dry run of the script against stand-ins for the bridge.
import json, os, re, subprocess, sys, shutil, base64

HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(HERE)
bad = 0
def check(ok, what):
    global bad
    print(("  ok   " if ok else "  FAIL ") + what)
    if not ok: bad += 1

# the prelude of jinsb's Script.m (kPrelude), as it gives the script its functions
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
# a stand-in for SpringBoard: an object whose every message works and returns another stand-in
STANDIN = r"""
const LINES = [], HOOKS = [], TIMERS = [], PREFS = __PREFS__;
const HOSTS = [];                                // the stand-in objects, so a probe can hand the script real views
const IMAGES = { set: 0 };                       // how many times a sprite image was put into a view
// the images each view has been given: a view that got more than one, one after another, is being animated
const GIVEN = new Map();
// the hidden changes the script made, as [class, which] where which is "hidden" or "alpha" (it must hide the stock date)
const HIDDEN = { seen: [] };
// the objects of the view tree a probe builds: each host keeps its subviews and superview in these maps,
// so -subviews and -superview are answered in __send like every other message a script sends. A host
// remembers whether the script hid it (HIDE_HID), as a real view reports hidden == true after setHidden:true.
const SUBS = new WeakMap(), SUPER = new WeakMap(), HIDE_HID = new WeakMap();
const device = { model: "iPhone18,1", system: "27.2", width: 393, height: 852, scale: 3, duo: false };   // what jinsb's Script.m sets
// how many arguments each selector takes, as Script.m's send() checks against the method's signature: a call
// with another number of arguments fails the same way it does in jinsb ("%@ takes %lu argument(s), %lu given")
const ARITY = {
  "imageWithData:": 1, "whiteColor": 0, "blackColor": 0, "CGColor": 0, "currentLocale": 0,
  "dateFormatFromTemplate:options:locale:": 3, "date": 0, "localeWithLocaleIdentifier:": 1,
  "stringFromDate:": 1, "fontWithName:size:": 2, "systemFontOfSize:weight:": 2,
  "animateWithDuration:animations:": 2, "valueForKey:": 1, "setValue:forKey:": 2, "window": 0, "view": 0,
  "initWithFrame:": 1, "alloc": 0,
  "superview": 0, "text": 0, "class": 0, "subviews": 0, "bounds": 0, "frame": 0, "hidden": 0,
  "dataWithBase64EncodedString:": 1, "initWithBase64EncodedString:options:": 2, "layer": 0,
  "animationWithKeyPath:": 1, "functionWithName:": 1, "duration": 0, "images": 0,
  "setImage:": 1, "setHidden:": 1, "setAlpha:": 1, "setFrame:": 1, "setTag:": 1, "addSubview:": 1,
  "setValues:": 1, "setDuration:": 1, "setRepeatCount:": 1, "setRemovedOnCompletion:": 1,
  "setCalculationMode:": 1, "setKeyTimes:": 1, "setTimingFunction:": 1, "removeAnimationForKey:": 1,
  "addAnimation:forKey:": 2, "removeAllAnimations": 0, "count": 0, "objectAtIndex:": 1, "array": 0,
  "addObject:": 1, "setAnimationImages:": 1, "setAnimationDuration:": 1, "setAnimationRepeatCount:": 1,
  "startAnimating": 0, "stopAnimating": 0,
  "setBackgroundColor:": 1, "setOpaque:": 1, "setUserInteractionEnabled:": 1, "setClipsToBounds:": 1,
  "setTextAlignment:": 1, "setTextColor:": 1, "setFont:": 1, "setAdjustsFontSizeToFitWidth:": 1,
  "setMinimumScaleFactor:": 1, "setNumberOfLines:": 1, "setText:": 1, "setAutoresizingMask:": 1,
  "setMagnificationFilter:": 1, "setMinificationFilter:": 1, "setContentsGravity:": 1,
  "setShadowColor:": 1, "setShadowOpacity:": 1, "setShadowRadius:": 1, "setShadowOffset:": 1,
};
// the selector in the one spelling the stand-in's branches compare: the "_" form Script.m accepts is the same
// method, so removeAnimationForKey_ reaches the branch of removeAnimationForKey: (as addAnimation_forKey_ does)
function plain_sel(name) {
  if (name.slice(-1) !== "_" || name.indexOf(":") >= 0) return name;
  return name.slice(0, -1).replace(/_/g, ":") + ":";
}
function arity_of(name) {
  const s = plain_sel(name);
  if (s in ARITY) return ARITY[s];
  // a selector the table does not know: count its colons, as Script.m counts the parts of the method's name
  let n = 0; for (let i = 0; i < s.length; i++) if (s[i] === ":") n++;
  return n;
}
function host(cls, subs, superview) {
  const fn = function () { return host("r"); };
  const o = new Proxy(fn, {
    get(t, k) {
      // the stand-in answers with the same values a real view does: its class, a subview list, its
      // superview, a frame, and a window; only what the script changes is counted
      if (k === "__cls") return cls;                              // what the object is, for the log
      if (k === "toString") return () => "host(" + cls + ")";      // String(obj) in the script
      if (k === "call") return (s, ...a) => __send(o, s, a);
      if (typeof k !== "string" || k === "then" || k === "toJSON") return undefined;
      return (...a) => __send(o, k, a);
    },
    apply() { return host("r"); },
  });
  SUBS.set(o, subs || []);
  SUPER.set(o, superview || null);
  HOSTS.push(o);
  return o;
}
function __send(t, s, a) {
  const want = arity_of(s);
  if (a.length !== want) throw new Error(s + " takes " + want + " argument(s), " + a.length + " given");
  // the selector in its one spelling: the script sends a call either as "setFrame:" or as "setFrame_"
  // (Script.m makes the last underscore a colon and the others too), so both reach the same entry here
  s = plain_sel(s);
  // t is the object the message went to; its own class is what the log records
  const cls = () => (t && t.__cls ? String(t.__cls) : "?");
  // a view remembers that the script hid it, as a real one does; what the script asks it afterwards
  // (-hidden) is the question "is it hidden already: skip my alpha", so the stand-in answers false
  // there: both messages of the hide then reach the log and every view shows up in it.
  // (the selector was put into its ":" spelling above, so one branch serves both spellings)
  if (s === "setHidden:" && a[0]) { HIDDEN.seen.push(cls() + " hidden"); if (t) HIDE_HID.set(t, true); }
  if (s === "setAlpha:" && a[0] === 0) HIDDEN.seen.push(cls() + " alpha");
  if (s === "setImage:" && a[0]) { IMAGES.set++; let seen = GIVEN.get(t); if (!seen) GIVEN.set(t, seen = new Set()); seen.add(a[0]); }
  if (s === "removeAllAnimations") { if (t) ANIMS.set(t, {}); return host(s); }
  if (s === "objectAtIndex:") return host("frame");
  if (s === "hash") return idFor(t);               // one number per object, as -[NSObject hash] gives a view
  if (s === "isAnimating") return false;           // a fresh sprite view is not playing until -startAnimating
  if (s === "setTag:") { if (t) TAG.set(t, a[0]); return host(s); }
  if (s === "setValue:forKey:") { if (t) { const m = valuesAt(t); m[a[1]] = a[0]; VALUES.set(t, m); } return host(s); }
  if (s === "valueForKey:") { const v = valuesAt(t)[a[0]]; return v === undefined ? null : v; }
  if (s === "addAnimation:forKey:") { if (t) { const m = animsAt(t); m[a[1]] = a[0]; ANIMS.set(t, m); } return host(s); }
  if (s === "removeAnimationForKey:") { if (t) { const m = animsAt(t); delete m[a[0]]; ANIMS.set(t, m); } return host(s); }
  if (s === "layer") return t || host("layer");     // the layer of a view is the view itself here: one animation table
  if (s === "stringFromDate:") return "0536";      // a clock in HHmm, as NSDateFormatter gives it
  if (s === "duration") return 0.5;
  if (s === "images") return [host("f1"), host("f2"), host("f3")];
  // the view's own plain answers, as the script reading a view tree expects them: the subviews and the
  // superview the probe gave the object, its class through the getter above, a frame, a window
  if (s === "class") return cls();
  if (s === "subviews") return (t && SUBS.get(t)) || [];
  if (s === "superview") return (t && SUPER.get(t)) || null;
  // the frame of a view in the stand-in: only what the probe (or the script's own setFrame:) gave the
  // object. A view the probe gave no frame answers an empty rect, as one not laid out yet does: a full screen
  // rect would pass the script's own size test and the stock time block would never be noted.
  // The container's bounds are the screen's, as they are on a real lock screen.
  if (s === "bounds") return (t && FRAMES.has(t)) ? FRAMES.get(t) : [0, 0, 393, 852];
  if (s === "frame") return (t && FRAMES.has(t)) ? FRAMES.get(t) : [0, 0, 0, 0];
  if (s === "setFrame:") { if (t) FRAMES.set(t, a[0]); return host(s); }
  if (s === "window") return host("w");
  if (s === "hidden") return false;
  if (s === "alpha") return 1;
  if (s === "text") return "";
  if (s === "respondsToSelector_") return true;
  if (s === "tag") return (t && TAG.has(t)) ? TAG.get(t) : 0;
  return host(s);
}
const TAG = new Map(), VALUES = new Map(), ANIMS = new Map(), FRAMES = new Map();   // per-object state: tags, values, animations, frames
// One number per stand-in object, as -[NSObject hash] is a view's identity in SpringBoard: the script tells two
// references to one view apart by it, because jinsb gives a new JS wrapper on every crossing.
const IDS = new WeakMap(); let nextId = 0;
function idFor(o) { if (!o) return 0; let i = IDS.get(o); if (!i) { i = ++nextId; IDS.set(o, i); } return i; }
const valuesAt = (o) => (VALUES.get(o) || {});
const animsAt = (o) => (ANIMS.get(o) || {});
const KNOWN = ["UIView", "UILabel", "UIImageView", "UIImage", "UIColor", "UIFont", "NSDateFormatter", "NSDate", "NSLocale", "NSData", "NSMutableArray", "CAKeyframeAnimation", "CAMediaTimingFunction"];
function __cls(name) { return KNOWN.indexOf(name) < 0 ? null : host(name); }
function __hook(c, s, f) { HOOKS.push([c, s, f]); return true; }
function __views(n) { return []; }
function __after(t, f, rep) { TIMERS.push([t, f, rep]); return () => {}; }
// after(0, fn) is what the script defers its work to: the dry run runs it when the timer runs, through
// the same TIMERS list - the ones with t === 0 are the deferred steps. The script queues one timer at a
// time from inside a timer (one sprite per step, see pumpSprites), so the run drains them: each pass runs
// the timers there are, a pass that queued more runs again, and a run that keeps queueing stops (a loop).
function __pref(k) { return Object.prototype.hasOwnProperty.call(PREFS, k) ? PREFS[k] : undefined; }
function __onPrefs(f) {}
function __onSwitch(f) {}
function __gone(o, s, a) {}
function __log(s) { LINES.push(String(s)); }
"""

# a look at the script's own hiding of the stock clock against views laid out the way iOS 18+ lays out the
# lock screen: the date view (-SBFLockScreenDateView) holds a container, the container holds the time's image
# view, whose subview is the glyph label (_UILegibilityLabel); the stock date is a UILabel in a date-string
# view. Only the time is hidden (hidden + alpha 0): the date stays visible on purpose. Run after the hooks.
HIDE_PROBE = r"""
let probeProblems = [];
try {
  // the HIDDEN log is compared as the view tree the probe built, not as what the hooks did before
  HIDDEN.seen.length = 0;
  const glyphLabel = host("_UILegibilityLabel", [], host("SBFLegibilityView"));
  const timeImage = host("UIImageView", [glyphLabel], host("UIView"));
  FRAMES.set(timeImage, [46, 120, 300, 92]);     // the stock time block sits high in the container
  const dateLabel = host("UILabel", [], host("_SBFLockScreenDateStringView"));
  const dateString = host("_SBFLockScreenDateStringView", [dateLabel], host("SBFLockScreenDateView"));
  const container = host("UIView", [timeImage], host("SBFLockScreenDateView"));
  const dateView = host("SBFLockScreenDateView", [container, dateString], host("SBFLockScreenDateView"));
  hideStockTime(dateView);
  const made = HIDDEN.seen.slice();
  const hidden = ["UIImageView", "UIView", "_UILegibilityLabel"];
  const missing = [];
  for (const c of hidden) {
    const hid = made.indexOf(c + " hidden") >= 0;
    const dim = made.indexOf(c + " alpha") >= 0;
    if (!hid || !dim) missing.push(c + (hid ? "" : " (not hidden)") + (dim ? "" : " (alpha not 0)"));
  }
  const kept = made.filter(function (m) { return m === "UILabel hidden" || m === "UILabel alpha" || m === "_SBFLockScreenDateStringView hidden" || m === "_SBFLockScreenDateStringView alpha"; });
  if (missing.length || kept.length) {
    probeProblems.push("hideStockTime: " + (missing.length ? "missing " + missing.join(", ") : "time hidden") + (kept.length ? "; the date must stay: " + kept.join(", ") : "") + " | log: " + JSON.stringify(made));
  }
  // the time block's frame is remembered (layoutClock anchors the digits there, not at the centre of the screen)
  const tf = hideStockTime.frame;
  if (!tf || Math.abs(tf[1] - 120) > 1 || Math.abs(tf[3] - 92) > 1) probeProblems.push("hideStockTime.frame: expected the time block 120..212, got " + JSON.stringify(tf));
  // a clock of an earlier run (a view with our tag that is not one of this run's clocks): its layers stop
  // animating and it is hidden; a clock this run made stays
  const foreignDigit = host("UIImageView", [], null);
  const foreign = host("UIView", [foreignDigit], host("SBFLockScreenDateView"));
  SUPER.set(foreignDigit, foreign);              // the digit is a subview of the clock view, as it is on the phone
  foreign.setTag_(4242421);
  foreignDigit.layer().addAnimation_forKey_(host("a"), "0");
  foreignDigit.layer().addAnimation_forKey_(host("a"), "colon");
  const our = host("UIView", [], host("SBFLockScreenDateView"));
  our.setTag_(4242421);
  clocks.push({ view: our, viewId: idOf(our) });  // this run's clock: kept in the script, no mark on the view
  const host2 = host("SBFLockScreenDateView", [foreign, our], host("SBFLockScreenDateView"));
  HIDDEN.seen.length = 0;
  hideForeign(host2, null);
  const stillThere = (ANIMS.get(foreignDigit) || {});
  if (Object.keys(stillThere).length) probeProblems.push("hideForeign: the earlier run's clock still animates: " + JSON.stringify(Object.keys(stillThere)));
  if (HIDDEN.seen.indexOf("UIView hidden") < 0) probeProblems.push("hideForeign: the earlier run's clock was not hidden | log: " + JSON.stringify(HIDDEN.seen));
  // this run's own clock, found again on a second look: it must not be hidden
  HIDDEN.seen.length = 0;
  hideForeign(host("SBFLockScreenDateView", [our], host("SBFLockScreenDateView")), null);
  if (HIDDEN.seen.length) probeProblems.push("hideForeign hid this run's own clock: " + JSON.stringify(HIDDEN.seen));
} catch (e) { probeProblems.push(String(e)); }
"""

def dry_run(node, script, prefs, probe=None):
    # probe (a string of JS run after the hooks, with HOSTS, HIDDEN and IMAGES in reach) is an optional look
    # at the script's own functions against views that are laid out like a lock screen's
    code = PRELUDE + STANDIN.replace("__PREFS__", json.dumps(prefs)) + "\n" + script + r"""
;
if (HOOKS.length < 3) throw new Error("no hooks were registered");
for (const [c, s, f] of HOOKS) { f(host(c), (...a) => host("orig")); }
// the script's timers, drained: a timer that queues another one (the sprite queue, 30 ms apart; a sprite's
// next frame) is run in the next pass, until nothing is left to run; a bound keeps a script that re-queues
// for ever from hanging
for (let pass = 0; pass < 64; pass++) {
  const run = TIMERS.splice(0, TIMERS.length);
  if (!run.length) break;
  for (const [t, f] of run) f();
}
""" + (probe or "") + r"""
let animatedViews = 0; for (const seen of GIVEN.values()) if (seen.size > 1) animatedViews++;
process.stdout.write(JSON.stringify({hooks: HOOKS.map(h => h[0] + " -" + h[1]), timers: TIMERS.length, images: IMAGES.set, animated: animatedViews, hidden: HIDDEN.seen.length, problems: (typeof probeProblems !== "undefined" ? probeProblems : []), lines: LINES}) + "\n");
"""
    tmp = os.path.join(ROOT, "src", ".dryrun.js")
    open(tmp, "w", encoding="utf-8").write(code)
    r = subprocess.run([node, tmp], capture_output=True, text=True)
    try: os.remove(tmp)
    except OSError: pass
    return r

def main():
    # the script to check: src/tweak.js if it is built (the sprites in it), else the template
    built = os.path.join(HERE, "tweak.js")
    templ = os.path.join(HERE, "tweak.template.js")
    script = open(built if os.path.exists(built) else templ, encoding="utf-8").read()
    is_template = not os.path.exists(built)
    if not is_template:
        # the built script must be the template with the sprites in it: no marker left anywhere
        check("@@PAYLOAD@@" not in script, "src/tweak.js: the payload marker is gone (the sprites are in)")

    # ---- the source this folder would publish
    pkg = json.load(open(os.path.join(HERE, "package.json"), encoding="utf-8"))
    for k in ("id", "name", "version"):
        check(isinstance(pkg.get(k), str) and bool(pkg[k]), "package." + k + " is text")
    check(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,99}", pkg["id"]) is not None, "package.id is a valid identifier")
    KINDS = {"switch", "slider", "text", "choice", "note"}
    for r in pkg.get("prefs", []):
        check(r.get("kind") in KINDS, "pref kind %s" % r.get("kind"))
        if r["kind"] != "note": check(bool(r.get("key")), "pref %s has a key" % r.get("key"))
        if r["kind"] == "slider":
            check(isinstance(r.get("min"), (int, float)) and isinstance(r.get("max"), (int, float)) and r["max"] > r["min"], "slider %s: min < max" % r["key"])
            check(isinstance(r.get("default"), (int, float)) and r["min"] <= r["default"] <= r["max"], "slider %s: default inside the range" % r["key"])
            check(isinstance(r.get("step"), (int, float)) and r["step"] > 0, "slider %s: step" % r["key"])
        if r["kind"] == "text":
            check(isinstance(r.get("default"), str), "text %s: default is text" % r["key"])
        if r["kind"] == "choice":
            check(isinstance(r.get("options"), list) and len(r["options"]) >= 2, "choice %s: options" % r["key"])
            check(r.get("default") in r.get("options", []), "choice %s: default is one of the options" % r["key"])

    # ---- the sprites, when they are in
    m = re.search(r'const SPRITE_DATA = (\{.*?\});', script, re.S)
    if is_template:
        print("  note  src/tweak.js is not built here (no sprites yet): the sprites are checked by the build workflow")
    else:
        check(m is not None, "SPRITE_DATA is a constant of its own")
        sp = json.loads(m.group(1))
        frames = sp.get("frames", {})
        check(isinstance(frames, dict), "sprites: frames is an object")
        names = [str(i) for i in range(10)] + ["colon", "dot"]
        check(all(k in frames for k in names), "sprites: 0-9, colon, dot")
        def gif_ok(uri):
            if not (isinstance(uri, str) and uri.startswith("data:image/gif;base64,")): return 0
            try: raw = base64.b64decode(uri.split(",", 1)[1], validate=True)
            except Exception: return 0
            # a GIF starts with "GIF87a"/"GIF89a" and ends with the trailer byte 0x3b
            return len(raw) if raw[:6] in (b"GIF87a", b"GIF89a") and raw[-1:] == b"\x3b" else 0
        for k in names:
            ent = frames.get(k) or {}
            fr = ent.get("f") if isinstance(ent, dict) else None
            dl = ent.get("d") if isinstance(ent, dict) else None
            ok = isinstance(fr, list) and len(fr) > 0 and isinstance(dl, list) and len(dl) == len(fr) \
                 and all(isinstance(x, (int, float)) and x > 0 for x in dl)
            # a digit is the animated part: its GIF has more than one frame
            if k in "0123456789": ok = ok and len(fr) > 1
            size = sum(gif_ok(u) for u in (fr or [])) if ok else 0
            check(ok and size > 0, "sprite %s: %s frame(s), a GIF each (%d bytes)" % (k, len(fr) if isinstance(fr, list) else "?", size))

    # the script as the app gets it; for the template, the marker is made harmless
    runnable = script.replace("@@PAYLOAD@@", '{frames:{}}') if is_template else script

    # ---- the published folder (when it has been built): the three names carry the same packages, plus
    # cc15.json (ClassicCC15 alone) and index.html
    pages = os.path.join(ROOT, "build", "pages")
    if os.path.isdir(pages):
        docs = {}
        for name in ("stable.json", "beta.json", "repo.json"):
            path = os.path.join(pages, name)
            check(os.path.exists(path), "build/pages/" + name + " is there")
            if os.path.exists(path): docs[name] = json.load(open(path, encoding="utf-8"))
        if "stable.json" in docs:
            check(isinstance(docs["stable.json"].get("packages"), list) and docs["stable.json"]["packages"], "stable.json: packages")
            for other in ("beta.json", "repo.json"):
                if other in docs:
                    check(docs[other].get("packages") == docs["stable.json"]["packages"], "%s carries the same packages as stable.json" % other)
        check(os.path.exists(os.path.join(pages, "index.html")), "build/pages/index.html is there")
        # cc15.json is the ClassicCC15 tweak alone, under its own id, for whoever wants only that tweak
        c15 = os.path.join(pages, "cc15.json")
        check(os.path.exists(c15), "build/pages/cc15.json is there")
        if os.path.exists(c15):
            d = json.load(open(c15, encoding="utf-8"))
            pk = (d.get("packages") or [{}])[0]
            check(pk.get("id") == "com.pups.classiccc15" and pk.get("name") == "ClassicCC15", "cc15.json: ClassicCC15 (com.pups.classiccc15)")
            check(bool(pk.get("script")) and "ClassicCC15 for jinsb" in pk["script"], "cc15.json: carries the ClassicCC15 script")
    else:
        print("  note  build/pages is not built here: the Pages folder is checked by the build workflow")

    node = shutil.which("node")
    if node:
        tmp = os.path.join(HERE, ".syntax.js")
        open(tmp, "w", encoding="utf-8").write(runnable)
        r = subprocess.run([node, "--check", tmp], capture_output=True, text=True)
        check(r.returncode == 0, "node --check: " + (r.stderr.strip().splitlines()[-1] if r.returncode else "syntax is fine"))
        try: os.remove(tmp)
        except OSError: pass
        base = {"style": "Animated", "scale": 1.0, "yOffset": 0, "timeFormat": "24-Hour"}
        r = dry_run(node, runnable, base)
        if r.returncode != 0:
            check(False, "dry run: " + (r.stderr.strip().splitlines()[-1] if r.stderr.strip() else "failed"))
        else:
            res = json.loads(r.stdout.strip().splitlines()[-1])
            check(len(res["hooks"]) >= 3, "dry run: %d hooks installed (%s)" % (len(res["hooks"]), "; ".join(res["hooks"])))
            check(any("AniTime started" in l for l in res["lines"]), "dry run: the start line was logged")
            # a hook may log its own progress ("AniTime: clock made on ..."), but nothing may be an error:
            # the script logs failures as "...: <message>" with a caught exception, or "AniTime <hook>: <error>"
            bad_lines = [l for l in res["lines"] if not l.startswith("AniTime started") and not l.startswith("AniTime: clock made on ")
                         and not l.startswith("AniTime: in the date view ")
                         and ("Error" in l or "exception" in l.lower() or "no image" in l)]
            check(len(bad_lines) == 0, "dry run: no error was logged from inside the hooks" + (" (" + " | ".join(bad_lines) + ")" if bad_lines else ""))
            # the whole point of the tweak: the digit views get their images (this is what failed on the phone:
            # the date label showed, the digits stayed empty because no sprite image was ever made)
            if not is_template:
                check(res.get("images", 0) > 0, "dry run: %d sprite image(s) were put into the views" % res.get("images", 0))
                # and the frames of the GIFs follow one another in the sprite views (the script's own stepping)
                check(res.get("animated", 0) > 0,
                      "dry run: %d sprite view(s) were given one frame after another" % res.get("animated", 0))
            # the hide of the stock date is the probe's line below: the bare hooks get stand-ins for every
            # subview, and what they hide is counted there on a real-looking view tree
            rp = dry_run(node, runnable, base, HIDE_PROBE)
            if rp.returncode != 0:
                check(False, "dry run: the hide probe crashed (" + (rp.stderr.strip().splitlines()[-1] if rp.stderr.strip() else "failed") + ")")
            else:
                rres = json.loads(rp.stdout.strip().splitlines()[-1])
                prob = rres.get("problems") or []
                check(len(prob) == 0, "dry run: the stock time is hidden (date stays), an earlier run's clock is cleaned up" + (" (" + " | ".join(prob) + ")" if prob else ""))
        for style in ("Static", "Animated"):
            prefs2 = dict(base); prefs2.update({"style": style, "scale": 1.3, "yOffset": -20, "timeFormat": "12-Hour"})
            r = dry_run(node, runnable, prefs2)
            check(r.returncode == 0, "dry run, style=%s scale=1.3 yOffset=-20 12h: %s" % (style, "quiet" if r.returncode == 0 else (r.stderr.strip().splitlines()[-1] if r.stderr.strip() else "failed")))
    else:
        print("  note  node is not installed: the script's syntax was not checked here")
    print("check: " + ("FAILED (%d)" % bad if bad else "all fine"))
    sys.exit(1 if bad else 0)

if __name__ == "__main__": main()
