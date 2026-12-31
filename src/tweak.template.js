// ====================================================================== AniTime for jinsb
// AniTime 1.0.3 (Havoc, xyz.cypwn.anitime) - the animated anime-girl clock on the lock screen, as a jinsb
// script tweak (jinsb source_template/README.md): JavaScript in jinsb's Script.m that works on SpringBoard
// through the bridge - messages to SpringBoard's objects, method hooks, timers.
//
// The sprites are the original GIFs of the AniTime package, as the two public ports of it carry them:
// AniTime6 (physmathdev, iOS 6, layout/Library/Application Support/AniTime6) and LSClock (hidoxd, iOS 18,
// Resources). They travel in this file as data: URI (base64, below) and are made into UIImages inside
// SpringBoard, so the frame timing of each GIF is UIKit's own.
//
// What it hooks (all guarded: a missing class or method only logs):
//   SBFLockScreenDateView  -layoutSubviews, -didMoveToWindow
//                          the container of the lock screen's date and time. The stock TIME is hidden (the
//                          date stays), and a view of our own is laid out where the stock time was: four
//                          digits and the colon.
//   SBFLockScreenDateViewController -viewDidLayoutSubviews
//                          the same container on iOS 18+, whose layout is done by its view controller.
//
// What lasts in SpringBoard: a clock this script made is a view of a class that is a new class every run of
// jinsb (Bridge.m, "twin" classes). When jinsb is restarted (respring), the old clock stays in SpringBoard and
// nothing in the script can see it any more - the new run's script works on its own objects, and a message to
// the old view answers as if it were a plain view. So the old clock is found by its tag and its view marked
// with this run's key, and switched off without a single message to it: the animations of its layers are
// removed by their NAMES (removeAnimationForKey: is understood by the layer, a plain object of SpringBoard)
// and the view hidden. If one slips by, a further look at the date view does the same.
//
// The sprites animate with a CAKeyframeAnimation each - the render server plays the GIF frames, so the digits
// move even when jinsb is not on screen, and SpringBoard's watchdog never waits for the script.
//
// Settings (package.json "prefs"): style, scale, yOffset, timeFormat. The tweak's switch in the Tweaks tab
// turns it off and puts the stock clock back.

const CLOCK_TAG = 4242421;                      // a tag of our own, to find the clock view again
const AliveKey = "__anitimeAlive";              // the script's own mark on its views: a view without it is another run's
const STOCK_HIDDEN_KEY = "anitimeHidden";       // a view the pass hid (its tag is not ours: it is what unhideStockTime shows again)
const ANIM_KEYS = ["0", "1", "2", "3", "colon"]; // the animation keys of the clock's layers (fixed names: stripAnimations needs no message to our views)

// The sprites: the original GIFs of the AniTime package as the two ports carry them (AniTime6, LSClock),
// as data: URIs. src/make_payload.py puts them in place of the PAYLOAD marker in the next line: gifs["0"]..["9"],
// ["colon"], ["dot"] are the animated GIFs, "static" the still first frame of each.
const SPRITE_DATA = @@PAYLOAD@@;

function loadSprites() {
  return { gifs: SPRITE_DATA.gifs, "static": SPRITE_DATA["static"] };
}

// A UIImage in SpringBoard from a data: URI of a GIF: the base64 bytes are the argument of
// +[UIImage imageWithData:], which takes NSData - a JavaScript string is copied into the target as a UTF-8
// string and the UTF-8 of base64 text is the same base64 text, which NSData takes as its base64 encoding.
// Each sprite is made once and kept: a UIImage per digit, not one per minute.
let imageCache = {};
// The base64 of the URI as NSData inside SpringBoard: a JavaScript string crosses the bridge as an NSString,
// and +[UIImage imageWithData:] needs NSData. +[NSData dataWithBase64EncodedString:] takes the string.
function dataFromBase64(body) {
  const NSData = cls("NSData");
  if (NSData && NSData.respondsToSelector_("dataWithBase64EncodedString:")) {
    return NSData.call("dataWithBase64EncodedString:", body);
  }
  const data = NSData.alloc().call("initWithBase64EncodedString:options:", body, 0);
  return data;
}
function imageFromURI(uri) {
  if (!uri) return null;
  if (imageCache[uri] !== undefined) return imageCache[uri];
  let image = null;
  try {
    const i = uri.indexOf(",");
    const body = i < 0 ? uri : uri.slice(i + 1);
    const data = dataFromBase64(body);
    if (data) image = cls("UIImage").call("imageWithData:", data);
    if (!image) log("AniTime: no image from " + body.length + " base64 chars");
  } catch (e) { log("AniTime: image: " + e); }
  imageCache[uri] = image;
  return image;
}

// ---------------------------------------------------------------- settings
function num(key, fallback) { const v = Number(pref(key)); return Number.isFinite(v) ? v : fallback; }
function scaleOf() { return num("scale", 1.0); }            // a digit is 45 x 100 pt at 1.0 - the size AniTime draws at
function clockHeight() { return 100 * scaleOf(); }
function digitWidth() { return 45 * scaleOf(); }
function colonWidth() { return 18 * scaleOf(); }
function gapWidth() { return 3 * scaleOf(); }
function verticalOffset() { return num("yOffset", 0); }
function staticMode() { return String(pref("style") || "Animated") === "Static"; }
function use24h() { return String(pref("timeFormat") || "24-Hour") === "24-Hour"; }

// ---------------------------------------------------------------- the clock
// clocks: one entry for each lock screen date view seen. Its view holds four digit image views and the
// colon, placed in the container's own coordinates - no screen coordinates anywhere, so a rotation, a second
// display or another device need no case of its own. The GIF frames of each digit play as a
// CAKeyframeAnimation on the view's layer (animateSprite), driven by the render server.
let clocks = [];
// What the clock still has to be given, a sprite at a time (see pumpSprites): decoding a GIF costs SpringBoard's
// main thread, and ten of them in one step is what the watchdog kills SpringBoard for.
let spriteJobs = [];
let spriteTimer = null;

function setSprite(v, index) {
  if (!v) return;
  // digit: the GIF of that girl; colon: colon.gif; "dot": dot.gif (not placed, the package has it)
  const wanted = index === "colon" || index === "dot" ? index : String(index);
  const all = loadSprites();
  // the UIImageView always shows a STILL frame: an animated GIF given to -setImage: has its own timer inside
  // UIKit, which rewrites the layer's contents while our CAKeyframeAnimation plays over it - the two fight and
  // the digit flickers. The frames are the animation's alone (animateSprite).
  const still = all["static"][wanted];
  if (!still) return;
  const image = imageFromURI(still);
  if (image) v.setImage_(image);
  // the animation is redone for another digit only: a view that already shows this digit keeps its play
  if (v.__sprite !== wanted) animateSprite(v, wanted);
}

// A sprite is given to its view in the next ticks, one GIF at a time: a UIImage out of a data: URI and its
// frames for the animation are made on SpringBoard's main thread, and ten of them at once (the four girls, the
// colon, and every digit they change to) held it long enough for the watchdog to kill SpringBoard - a look
// like a reboot, the tweak never seen. Each step handles one job, 30 ms apart.
function queueSprite(v, index) {
  if (!v) return;
  v.__pending = index;                          // the digit this view is waiting for (setSprite marks __sprite)
  let found = false;
  for (let i = 0; i < spriteJobs.length; i++) {
    if (spriteJobs[i].v === v) { spriteJobs[i].index = index; found = true; break; }
  }
  if (!found) spriteJobs.push({ v: v, index: index });
  if (!spriteTimer) spriteTimer = after(0.03, pumpSprites);
}
function pumpSprites() {
  spriteTimer = null;
  // the view may be gone by now (its clock was dropped, the date view left the screen) - skip those jobs
  while (spriteJobs.length) {
    const job = spriteJobs.shift();
    if (!job || !job.v) continue;
    try { setSprite(job.v, job.index); } catch (e) { log("AniTime: sprite " + job.index + ": " + e); }
    break;                                       // one sprite per step: the main thread back to SpringBoard
  }
  if (spriteJobs.length) spriteTimer = after(0.03, pumpSprites);
}

function makeSpriteView(index) {
  let v = null;
  try {
    v = cls("UIImageView").alloc().initWithFrame_([0, 0, 1, 1]);
    if (!v) return null;
    v.setBackgroundColor_(null);                  // clear
    v.setOpaque_(false);
    v.setUserInteractionEnabled_(false);
    v.setClipsToBounds_(false);
    v.layer().setMagnificationFilter_("nearest"); // pixel art: no smoothing
    v.layer().setMinificationFilter_("nearest");
    v.layer().setContentsGravity_("resizeAspect");
  } catch (e) { log("AniTime: sprite view: " + e); }
  if (index !== null) queueSprite(v, index);
  return v;
}

// Only the clock: no date label of our own - the lock screen's date and the stock clock are hidden
// (hideStock), and the four girls and the colon stand alone, centred in the date view.
function makeClock(host) {
  let view = null;
  try {
    view = cls("UIView").alloc().initWithFrame_([0, 0, 1, 1]);
    if (!view) return null;
    view.setBackgroundColor_(null);
    view.setUserInteractionEnabled_(false);
    view.setClipsToBounds_(false);
    view.setTag_(CLOCK_TAG);
    view.setAutoresizingMask_(18);                // flexible width and height
  } catch (e) { log("AniTime: clock view: " + e); return null; }
  const slots = [];
  for (let i = 0; i < 4; i++) { const v = makeSpriteView(null); slots.push(v); if (v) view.addSubview_(v); }
  const colon = makeSpriteView("colon");
  if (colon) view.addSubview_(colon);
  host.addSubview_(view);
  // the mark of the run that made this view: a view of another run is left alone and hidden (see hideForeign)
  try { view.setValue_forKey_(true, AliveKey); } catch (e) {}
  return {
    host: host, view: view, slots: slots, colon: colon, lastTime: null, running: false, size: null,
    stockHidden: false,                          // the stock clock was hidden
    timeFrame: null, laidOutTo: null,            // the stock time block's frame: where the digits go (layoutClock)
    passesQueued: false,                         // the closing passes (old clocks, stock time) are on their way
  };
}

// The GIF frames of a sprite as a CAKeyframeAnimation on its layer, driven by SpringBoard's render server:
// UIImageView's own GIF playback does not run for a view made through the bridge (the digits stood still),
// and the render server keeps the frames moving while jinsb is not on screen.
let frameCache = {};
function gifFrames(index) {
  if (frameCache[index] !== undefined) return frameCache[index];
  let result = null;
  try {
    const gif = SPRITE_DATA.gifs && SPRITE_DATA.gifs[index];
    if (gif) {
      const source = cls("UIImage").call("imageWithData:", dataFromBase64(gif.slice(gif.indexOf(",") + 1)));
      if (source) {
        const duration = Number(source.call("duration")) || 0;
        let arr = [];
        try { arr = source.call("images") || []; } catch (e) { arr = []; }
        if (arr && arr.length > 1 && duration > 0) {
          const frames = [];
          for (let i = 0; i < arr.length; i++) frames.push(arr[i]);
          result = { frames: frames, duration: duration };
        }
        log("AniTime: sprite " + index + ": " + (arr ? arr.length : 0) + " frame(s), " + duration.toFixed(2) + " s a loop");
      }
    }
  } catch (e) { log("AniTime: frames " + index + ": " + e); }
  frameCache[index] = result;
  return result;
}
function animateSprite(v, index) {
  if (!v || staticMode()) return;
  const key = index === "colon" || index === "dot" ? index : String(index);
  v.__sprite = key;                              // the digit this view shows: the animation is only redone when it changes
  try {
    const frames = gifFrames(key);
    if (!frames) return;
    const animation = cls("CAKeyframeAnimation").call("animationWithKeyPath:", "contents");
    if (!animation) return;
    animation.setValues_(frames.frames);
    animation.setDuration_(frames.duration);
    animation.setRepeatCount_(1e9);
    animation.setRemovedOnCompletion_(false);
    animation.setCalculationMode_("discrete");
    animation.setTimingFunction_(cls("CAMediaTimingFunction").call("functionWithName:", "linear"));
    const times = [];
    for (let i = 0; i < frames.frames.length; i++) times.push(i / frames.frames.length);
    animation.setKeyTimes_(times);
    const layer = v.layer();
    layer.removeAnimationForKey_(key);
    layer.addAnimation_forKey_(animation, key);
  } catch (e) { log("AniTime: animation " + key + ": " + e); }
}

function updateClock(c, animate) {
  if (!c || !c.view) return;
  let time = null;
  try {
    if (!c.timeFormatter) {
      const formatter = cls("NSDateFormatter").alloc().init();
      formatter.setLocale_(cls("NSLocale").call("localeWithLocaleIdentifier:", "en_US_POSIX"));
      c.timeFormatter = formatter;
    }
    c.timeFormatter.setDateFormat_(use24h() ? "HHmm" : "hhmm");
    time = String(c.timeFormatter.call("stringFromDate:", cls("NSDate").call("date")));
  } catch (e) { log("AniTime: time: " + e); return; }
  if (!time || time.length < 4) return;

  if (time !== c.lastTime) {
    const first = c.lastTime === null;
    c.lastTime = time;
    for (let i = 0; i < 4; i++) {
      const digit = Number(time.charAt(i));
      if (isNaN(digit) || !c.slots[i]) continue;
      // queued: one GIF is decoded per step (pumpSprites), so a minute's four digits never hold SpringBoard
      if (first || !animate || staticMode()) queueSprite(c.slots[i], digit);
      else after(0.04 * i, () => { if (c.running) queueSprite(c.slots[i], digit); });
    }
  }
}

// The clock goes where the stock time block is (its frame inside the date view), not the centre of the whole
// date view: on iOS 26+ SBFLockScreenDateView spans the whole screen, so a centre there is the middle of the
// screen, while the stock time sits high in it. The frame of the hidden time block (found by hideStockTime)
// is the anchor: the digits are sized to fit the digit height and centred in that block. Without one, the
// centre of the container is used.
function layoutClock(c) {
  if (!c || !c.view) return;
  let b;
  try { b = c.view.bounds(); } catch (e) { return; }
  const W = b[2], H = b[3];
  let digitH = clockHeight(), digitW = digitWidth(), colonW = colonWidth(), gap = gapWidth();
  let area = null;
  if (c.timeFrame) area = c.timeFrame;
  if (area) {
    const ah = area[3];
    // the digits take the stock time's height, keeping their 45:100 ratio (scale 1.0 is the stock clock's size)
    const k = ah > 10 ? ah / clockHeight() : 1;
    digitH = clockHeight() * k; digitW = digitWidth() * k; colonW = colonWidth() * k; gap = gapWidth() * k;
  }
  const totalW = digitW * 4 + colonW + gap * 4;
  let x, top;
  if (area) {
    x = Math.round(area[0] + (area[2] - totalW) * 0.5);
    top = Math.round(area[1] + (area[3] - digitH) * 0.5 + verticalOffset() * (digitH / clockHeight()));
  } else {
    x = Math.floor((W - totalW) * 0.5);
    top = Math.round((H - digitH) * 0.5 + verticalOffset());
  }
  // the order AniTime6 lays them out in: digit 0, digit 1, colon, digit 2, digit 3
  const order = [0, 1, -1, 2, 3];
  for (let k = 0; k < order.length; k++) {
    const which = order[k];
    try {
      if (which < 0) { if (c.colon) c.colon.setFrame_([x, top, colonW, digitH]); x += colonW + gap; }
      else if (c.slots[which]) { c.slots[which].setFrame_([x, top, digitW, digitH]); x += digitW + gap; }
    } catch (e) {}
  }
}

// ---------------------------------------------------------------- the lock screen date view
function clockIndexFor(host) {
  for (let i = 0; i < clocks.length; i++) if (clocks[i].host === host) return i;
  return -1;
}

// Everything the container holds besides our clock view - the stock time and the date ("Чт 31 дек.") - is
// hidden, not removed (Apple's layout still uses it). Only the clock shows.
// What the lock screen draws there (iOS 18+): the time is a _UILegibilityLabel's glyphs in a UIImageView,
// the date a UILabel, possibly inside a _SBFLockScreenDateStringView. They are looked for by name as well,
// because the date can sit a level down, or beside the date view rather than in it.
function classOf(v) { try { return String(v.class()); } catch (e) { return "?"; } }

// Was a view hidden by the "hide stock" pass rather than by the switch of the tweak? The pass keeps the value
// STOCK_HIDDEN_KEY = true on each view it hid; only those the tweak may show again (unhideStockTime).
function valueOf(v, key) { let r = null; try { r = v.call("valueForKey:", key); } catch (e) {} return r; }
function setValue(v, key, value) { try { v.call("setValue:forKey:", value, key); } catch (e) {} }
function hiddenByPass(v) {
  const mark = valueOf(v, STOCK_HIDDEN_KEY);
  return mark !== null && mark !== undefined && mark !== false;
}
function hideStockTime(host) {
  let any = false;
  // The frame of the stock time block (in the container's coordinates): the anchor layoutClock places the
  // digits at - the stock time sits where the clock of the lock screen is, whatever the container covers.
  let timeFrame = null;
  function noteFrame(v, isTime) {
    if (timeFrame) return;
    if (!isTime) return;                           // only the time block (a glyph image), not the container around it
    let f = null;
    try { f = v.frame(); } catch (e) {}
    if (f && f[2] > 20 && f[3] > 10) timeFrame = [f[0], f[1], f[2], f[3]];
  }
  // The date ("Чт 31 дек.") stays: only the stock TIME is hidden. On iOS 18+ the time is a
  // _UILegibilityLabel's glyphs (in a UIImageView), the date a UILabel possibly inside a
  // _SBFLockScreenDateStringView. Told apart by class name.
  function isDatePart(v) {
    let name = "";
    try { name = String(v.class()); } catch (e) {}
    return name.indexOf("DateString") >= 0 || name === "UILabel";
  }
  function isTimePart(v) {
    let name = "";
    try { name = String(v.class()); } catch (e) {}
    return name !== "UILabel" && (name.indexOf("UIImageView") >= 0 || name.indexOf("UILegibility") >= 0 || name.indexOf("Time") >= 0);
  }
  function subsOf(v) {
    let list = [];
    try { list = v.subviews() || []; } catch (e) {}
    return list;
  }
  function notOurs(v) {
    let tag = null;
    try { tag = v.tag(); } catch (e) {}
    return tag !== CLOCK_TAG;
  }
  function hide(v) {
    let hidden = false;
    try { hidden = !!v.hidden(); } catch (e) {}
    if (!hidden) { try { v.setHidden_(true); } catch (e) {} }
    try { v.setAlpha_(0); } catch (e) {}
    setValue(v, STOCK_HIDDEN_KEY, true);
    noteFrame(v, isTimePart(v));
  }
  function hideTextBelow(v, depth) {
    if (depth > 4) return;
    const list = subsOf(v);
    for (let i = 0; i < list.length; i++) {
      const child = list[i];
      if (!child || !notOurs(child)) continue;
      if (isTimePart(child) && !hiddenByPass(child)) { hide(child); any = true; }
      hideTextBelow(child, depth + 1);
    }
  }
  try {
    const subs = subsOf(host);
    for (let i = 0; i < subs.length; i++) {
      if (!subs[i] || !notOurs(subs[i]) || isDatePart(subs[i])) continue;
      if (!hiddenByPass(subs[i])) { hide(subs[i]); any = true; }
    }
    for (let i = 0; i < subs.length; i++) {
      if (subs[i] && notOurs(subs[i]) && !isDatePart(subs[i])) hideTextBelow(subs[i], 1);
    }
    // the date view's neighbours: the stock time can be laid out beside it instead of in it; the date stays
    let parent = null;
    try { parent = host.call("superview"); } catch (e) {}
    const sibs = parent ? subsOf(parent) : [];
    for (let i = 0; i < sibs.length; i++) {
      const v = sibs[i];
      if (!v || v === host || isDatePart(v)) continue;
      if (isTimePart(v)) { if (!hiddenByPass(v)) { hide(v); any = true; } continue; }
      const inner = subsOf(v);
      for (let k = 0; k < inner.length; k++) {
        if (inner[k] && notOurs(inner[k]) && isTimePart(inner[k]) && !hiddenByPass(inner[k])) { hide(inner[k]); any = true; }
      }
    }
  } catch (e) {}
  hideStockTime.frame = timeFrame;
  return any;
}
// The tweak is off: the stock clock comes back (only what the pass hid), the clock view disappears.
function unhideStockTime(host) {
  function show(v) { try { v.setHidden_(false); } catch (e) {} try { v.setAlpha_(1); } catch (e) {} }
  function walk(v, depth) {
    if (depth > 4) return;
    const list = (function () { try { return v.subviews() || []; } catch (e) { return []; } })();
    for (let i = 0; i < list.length; i++) {
      const w = list[i];
      if (!w) continue;
      try { if (w.tag() === CLOCK_TAG) continue; } catch (e) {}
      if (hiddenByPass(w)) show(w);
      walk(w, depth + 1);
    }
  }
  try {
    const subs = (function () { try { return host.subviews() || []; } catch (e) { return []; } })();
    for (let i = 0; i < subs.length; i++) {
      const v = subs[i];
      if (!v) continue;
      try { if (v.tag() === CLOCK_TAG) continue; } catch (e) {}
      if (hiddenByPass(v)) show(v);
      walk(v, 1);
    }
    let parent = null;
    try { parent = host.call("superview"); } catch (e) {}
    const sibs = parent ? (function () { try { return parent.subviews() || []; } catch (e) { return []; } })() : [];
    for (let i = 0; i < sibs.length; i++) {
      const v = sibs[i];
      if (!v || v === host) continue;
      if (hiddenByPass(v)) show(v);
      const inner = (function () { try { return v.subviews() || []; } catch (e) { return []; } })();
      for (let k = 0; k < inner.length; k++) if (inner[k] && hiddenByPass(inner[k])) show(inner[k]);
    }
  } catch (e) {}
}

// A clock view left by an earlier run of jinsb: its class belongs to that run (a twin class: a new one is made
// for every run of the app), and a message to the view itself does not arrive (Hook.m answers with the class
// above: 0). What still answers is graphic: the layer holds animations by NAME, and the render server removes
// an animation that is removed by its key. So: the view with our tag that is not this run's (has no mark of
// ours), its layers' animations removed (each by its name), and the view hidden - an empty, hidden view.
// The name keys this script uses are fixed: the digits "0".."3", "colon", "dot".
function stripAnimations(v, depth) {
  if (depth > 2 || !v) return;
  try {
    const l = v.layer();
    for (let i = 0; i < ANIM_KEYS.length; i++) { try { l.removeAnimationForKey_(ANIM_KEYS[i]); } catch (e) {} }
  } catch (e) {}
  const inner = (function () { try { return v.subviews() || []; } catch (e) { return []; } })();
  for (let i = 0; i < inner.length; i++) stripAnimations(inner[i], depth + 1);
}
function isOursView(v) { try { return v.tag() === CLOCK_TAG; } catch (e) { return false; } }
function hideForeign(host, own) {
  let found = 0;
  function sweep(container) {
    const subs = (function () { try { return container.subviews() || []; } catch (e) { return []; } })();
    for (let i = 0; i < subs.length; i++) {
      const v = subs[i];
      if (!v || !isOursView(v)) continue;
      if (own && v === own) continue;
      // a clock of an earlier run of jinsb: its class belongs to that run, so it has no mark of this
      // one (AliveKey) - a clock this run made carries it and stays
      if (valueOf(v, AliveKey)) continue;
      stripAnimations(v, 0);
      try { v.setHidden_(true); } catch (e) {}
      found++;
    }
  }
  sweep(host);
  // the date view's neighbours as well: a clock of an earlier run may have been put on a sibling
  let parent = null;
  try { parent = host.call("superview"); } catch (e) {}
  if (parent) {
    const sibs = (function () { try { return parent.subviews() || []; } catch (e) { return []; } })();
    for (let i = 0; i < sibs.length; i++) if (sibs[i] && sibs[i] !== host) sweep(sibs[i]);
  }
  if (found) log("AniTime: hid " + found + " clock view(s) of an earlier run");
  return found;
}

function clockFor(host) {
  let i = clockIndexFor(host);
  if (i < 0) {
    const c = makeClock(host);
    if (!c) return null;
    clocks.push(c);
    i = clocks.length - 1;
    log("AniTime: clock made on " + host.class() + " (" + clocks.length + " in all)");
    // what the date view holds and what stands beside it, by class: the log says which views the tweak
    // met, so a lock screen that still shows its date tells what to hide next
    const names = [];
    try { const subs = host.subviews() || []; for (let k = 0; k < subs.length; k++) names.push(classOf(subs[k])); } catch (e) {}
    let par = null; try { par = host.call("superview"); } catch (e) {}
    const snames = [];
    try { const ss = par ? (par.subviews() || []) : []; for (let k = 0; k < ss.length; k++) if (ss[k] !== host) snames.push(classOf(ss[k])); } catch (e) {}
    log("AniTime: in the date view " + (names.join(", ") || "nothing") + " | beside it on " + classOf(par) + ": " + (snames.join(", ") || "nothing"));
  }
  const c = clocks[i];
  // the container is laid out again and again: only a change of its size costs a pass over our views
  let size = null;
  try { const b = host.bounds(); size = b[2] + "x" + b[3]; } catch (e) {}
  const resized = size !== null && size !== c.size;
  if (resized) { c.size = size; try { c.view.setFrame_(host.bounds()); } catch (e) {} }
  if (c.view.hidden) { try { c.view.setHidden_(false); } catch (e) {} }
  if (!c.running) { c.running = true; c.lastTime = null; }
  if (resized || (c.timeFrame && !c.laidOutTo)) { layoutClock(c); c.laidOutTo = true; }
  if (resized || c.lastTime === null) updateClock(c, false);
  return c;
}
// The passes over the lock screen's own views are the expensive part (every message crosses into SpringBoard):
// looking for a clock of an earlier run, and hiding the stock time. Each runs on its own step, so no one step
// of the script holds SpringBoard's main thread for all of them at once.
function undoLitter(host) {
  const c = clocks[clockIndexFor(host)];
  if (!c || !c.view) return;
  hideForeign(host, c.view);                    // a clock of an earlier run of jinsb: it has to go
}
function hideStock(host) {
  const c = clocks[clockIndexFor(host)];
  if (!c) return;
  if (c.stockHidden) return;
  c.stockHidden = hideStockTime(host);
  c.timeFrame = hideStockTime.frame || null;
  if (c.timeFrame && !c.laidOutTo) { layoutClock(c); c.laidOutTo = true; }
}
// The first sight of a date view queues the two passes behind the clock itself: clock, then the old clocks,
// then the stock time, then the sprites (pumpSprites) - four steps instead of one.
function onLayout(host) {
  if (!host) return;
  const before = clocks.length;
  clockFor(host);
  if (clocks.length > before || (clockIndexFor(host) >= 0 && !clocks[clockIndexFor(host)].passesQueued)) {
    const c = clocks[clockIndexFor(host)];
    if (c) {
      c.passesQueued = true;
      after(0.01, () => { try { undoLitter(host); } catch (e) { log("AniTime: old clocks: " + e); } });
      after(0.02, () => { try { hideStock(host); } catch (e) { log("AniTime: stock time: " + e); } });
    }
  }
}

// ---------------------------------------------------------------- hooks
// A hook runs on SpringBoard's main thread while it is inside its own -layoutSubviews, and every message the
// hook sends is a round trip into SpringBoard. So the hook does one small thing and returns: the work happens
// in the step queued with after(0), when SpringBoard is done laying out. (Making twelve UIImages out of the
// GIFs and building a view tree inside the hook held the main thread long enough for the watchdog to kill
// SpringBoard, which looks like a reboot; 2026-12-30.)
let pending = null;                              // the date view to look after, while its step waits in the queue
let stepQueued = false;
function schedule(host) {
  if (host) pending = host;
  if (stepQueued) return;
  stepQueued = true;
  after(0, step);
}
function step() {
  stepQueued = false;
  const host = pending;
  pending = null;
  if (!host) return;
  try {
    let inWindow = false;
    try { inWindow = !!host.call("window"); } catch (e) {}
    if (!inWindow) {
      const i = clockIndexFor(host);
      if (i >= 0) clocks[i].running = false;
      return;
    }
    onLayout(host);
  } catch (e) { log("AniTime step: " + e); }
}

hook("SBFLockScreenDateView", "layoutSubviews", (self, orig) => {
  orig();
  schedule(self);
});

hook("SBFLockScreenDateView", "didMoveToWindow", (self, orig) => {
  orig();
  schedule(self);                                // the step looks at the window itself
});

// iOS 18 and later: the container is laid out by its view controller.
hook("SBFLockScreenDateViewController", "viewDidLayoutSubviews", (self, orig) => {
  orig();
  after(0, () => { try { schedule(self.call("view")); } catch (e) { log("AniTime viewDidLayoutSubviews: " + e); } });
});

// ---------------------------------------------------------------- the minute timer
// A clock whose minute changed is updated; the GIFs in the sprite views animate by themselves while the lock
// screen is up. Static mode: the digit views are not swapped again at the minute either.
every(1, () => {
  for (let i = 0; i < clocks.length; i++) {
    const c = clocks[i];
    try { if (c.running && c.view && c.view.call("window") && !staticMode()) updateClock(c, true); } catch (e) { log("AniTime tick: " + e); }
  }
});

// ---------------------------------------------------------------- settings at once, and the switch
function applyAll() {
  for (let j = 0; j < clocks.length; j++) {
    const c = clocks[j];
    if (!c || !c.view) continue;
    try {
      c.view.setHidden_(false);
      // the sprites of this digit set only: queued, so the frames are decoded one step at a time
      for (let i = 0; i < 4; i++) if (c.slots[i]) queueSprite(c.slots[i], i);
      if (c.colon) queueSprite(c.colon, "colon");
      c.lastTime = null;
      c.stockHidden = false;                     // hideStockTime looks again
      c.timeFrame = null; c.laidOutTo = null;
      c.passesQueued = false;                    // the passes are queued again (onLayout) - the next layout does it
      layoutClock(c);
      updateClock(c, false);
      const h = c.host;
      after(0.01, () => { try { undoLitter(h); } catch (e) { log("AniTime: old clocks: " + e); } });
      after(0.02, () => { try { hideStock(h); } catch (e) { log("AniTime: stock time: " + e); } });
      c.passesQueued = true;
    } catch (e) { log("AniTime apply: " + e); }
  }
}
onPrefs(applyAll);
// The tweak was switched in the Tweaks tab: off - the clocks go, the stock clock and date come back; on - applied again.
onSwitch(state => {
  for (let i = 0; i < clocks.length; i++) {
    const c = clocks[i];
    if (!c || !c.view) continue;
    try {
      if (state) { c.view.setHidden_(false); applyAll(); }
      else { c.view.setHidden_(true); unhideStockTime(c.host); }
    } catch (e) {}
  }
});

loadSprites();
log("AniTime started on " + device.model + " iOS " + device.system + " (" + device.width + "x" + device.height + " @" + device.scale + ")");