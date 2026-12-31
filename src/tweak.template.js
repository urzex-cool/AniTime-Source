// ====================================================================== AniTime for jinsb
// AniTime 1.0.3 (Havoc, xyz.cypwn.anitime) - the animated anime-girl clock on the lock screen, as a jinsb
// script tweak (jinsb source_template/README.md): JavaScript in jinsb's Script.m that works on SpringBoard
// through the bridge - messages to SpringBoard's objects, method hooks, timers.
//
// The sprites are the original GIFs of the AniTime package, as the two public ports of it carry them:
// AniTime6 (physmathdev, iOS 6, layout/Library/Application Support/AniTime6) and LSClock (hidoxd, iOS 18,
// Resources). They travel in this file as data: URI (base64, below) and are made into UIImages inside
// SpringBoard; the frames and the loop time UIKit decodes out of the GIF set the pace of the frame ticker.
//
// What it hooks (all guarded: a missing class or method only logs):
//   SBFLockScreenDateView  -layoutSubviews, -didMoveToWindow
//                          the container of the lock screen's date and time. The stock TIME is hidden (the
//                          date stays), and a view of our own is laid out where the stock time was: four
//                          digits and the colon.
//   SBFLockScreenDateViewController -viewDidLayoutSubviews
//                          the same container on iOS 18+, whose layout is done by its view controller.
//
// What lasts in SpringBoard: a clock this script made is a plain UIView of SpringBoard with a tag of ours, and
// it outlives the jinsb run that made it: after a respring the old clock is still in the lock screen's view tree
// while the new run works on its own references. So before anything else the old ones are found by that tag
// (a view with it that is not one of this run's clocks), their layers' animations removed and the view hidden.
//
// jinsb wraps a SpringBoard object in a new JS object every time it crosses the bridge (Script.m, obj_to_js), so
// two references to one view are never ===. Views are told apart by idOf(): the object's hash, which is one
// number for one view, and a proxy keeps its object alive for as long as the script holds it. Without that the
// script made a new clock on every layout - the "doubled clocks" - and hid its own clocks as if they were another
// run's.
//
// The sprites are animated here, frame by frame: one timer (animTick) puts the next GIF frame of every playing
// sprite into its view with -setImage:, the same message that puts the still first frame there. (A UIImageView's
// own animationImages / -startAnimating did not play on the lock screen: the digits stayed on frame one.)
//
// Nothing is stored on SpringBoard's own views with setValue:forKey: - a key that is not a property of the
// view is no good there. What the script knows about a view it keeps here, in JavaScript.
//
// Settings (package.json "prefs"): style, scale, yOffset, timeFormat. The tweak's switch in the Tweaks tab
// turns it off and puts the stock clock back.

const CLOCK_TAG = 4242421;                      // a tag of our own, to find the clock view again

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
// display or another device need no case of its own. The GIF frames of each digit are stepped by one timer
// (animateSprite, animTick).
let clocks = [];
// The sprite views that are playing frames: view id -> { id, view, key, frames, step, idx, next }
let steppers = new Map();
// What the clock still has to be given, a sprite at a time (see pumpSprites): decoding a GIF costs SpringBoard's
// main thread, and ten of them in one step is what the watchdog kills SpringBoard for.
let spriteJobs = [];
let spriteTimer = null;

function setSprite(v, index) {
  if (!v) return;
  // digit: the GIF of that girl; colon: colon.gif; "dot": dot.gif (not placed, the package has it)
  const wanted = index === "colon" || index === "dot" ? index : String(index);
  const all = loadSprites();
  const still = all["static"][wanted];
  if (!still) return;
  const id = idOf(v);
  const running = id ? steppers.get(id) : null;
  // the frames of this very sprite are already going: nothing to do (a minute's re-queue of an unchanged digit)
  if (running && running.key === wanted && !staticMode()) return;
  // the still frame of the new digit, at once; Static mode keeps it
  const image = imageFromURI(still);
  if (image) v.setImage_(image);
  if (staticMode()) { if (id) steppers.delete(id); return; }
  animateSprite(v, wanted);
}

// A sprite is given to its view in the next ticks, one GIF at a time: a UIImage out of a data: URI and its
// frames for the animation are made on SpringBoard's main thread, and ten of them at once (the four girls, the
// colon, and every digit they change to) held it long enough for the watchdog to kill SpringBoard - a look
// like a reboot, the tweak never seen. Each step handles one job, 30 ms apart.
function queueSprite(v, index) {
  if (!v) return;
  const id = idOf(v);
  let found = false;
  for (let i = 0; i < spriteJobs.length; i++) {
    if (spriteJobs[i].id === id) { spriteJobs[i].index = index; spriteJobs[i].v = v; found = true; break; }
  }
  if (!found) spriteJobs.push({ id: id, v: v, index: index });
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
  return {
    host: host, view: view, hostId: idOf(host), viewId: idOf(view),
    slots: slots, colon: colon, lastTime: null, running: false, size: null,
    stockHidden: false,                          // the stock clock was hidden
    timeFrame: null, laidOutTo: null,            // the stock time block's frame: where the digits go (layoutClock)
    passesQueued: false,                         // the closing passes (old clocks, stock time) are on their way
  };
}

// The frames of a GIF sprite: an animated UIImage holds them (UIImage.images) and its loop time (UIImage.duration).
// A JS array or an NSArray comes back from the bridge; both are read here.
let frameCache = {};
function framesOf(arr) {
  const out = [];
  if (!arr) return out;
  try {
    const n = Number(arr.length);
    if (isFinite(n) && n > 0) { for (let i = 0; i < n; i++) out.push(arr[i]); return out; }
  } catch (e) {}
  try {
    const n = Number(arr.count());
    if (isFinite(n) && n > 0) { for (let i = 0; i < n; i++) out.push(arr.objectAtIndex_(i)); }
  } catch (e) {}
  return out;
}
function gifFrames(index) {
  if (frameCache[index] !== undefined) return frameCache[index];
  let result = null;
  try {
    const gif = SPRITE_DATA.gifs && SPRITE_DATA.gifs[index];
    if (gif) {
      const source = cls("UIImage").call("imageWithData:", dataFromBase64(gif.slice(gif.indexOf(",") + 1)));
      if (source) {
        let duration = 0;
        try { duration = Number(source.call("duration")) || 0; } catch (e) {}
        let arr = null;
        try { arr = source.call("images"); } catch (e) {}
        const frames = framesOf(arr);
        // a GIF whose loop time did not come through: 50 ms a frame, the usual GIF step
        if (!(duration > 0) && frames.length > 1) duration = frames.length * 0.05;
        if (frames.length > 1 && duration > 0) result = { frames: frames, duration: duration };
        log("AniTime: sprite " + index + ": " + frames.length + " frame(s), " + duration.toFixed(2) + " s a loop");
      }
    }
  } catch (e) { log("AniTime: frames " + index + ": " + e); }
  frameCache[index] = result;
  return result;
}
// The sprite is stepped here: animTick puts the next GIF frame into its view with -setImage:, the same message
// that puts the still frame there (a UIImageView's own animationImages / -startAnimating did not play on the
// lock screen: the digits stayed on frame one). One timer steps every sprite that is playing; a sprite whose
// next frame is not due yet costs nothing, and a frame is one small message to SpringBoard.
let animLogged = {};
function animTick() {
  if (steppers.size === 0 || staticMode()) return;
  const now = Date.now();
  steppers.forEach(function (a) {
    if (!a || now < a.next) return;
    try { a.view.setImage_(a.frames[a.idx]); } catch (e) { steppers.delete(a.id); return; }
    a.idx = a.idx + 1 >= a.frames.length ? 0 : a.idx + 1;
    a.next = now + a.step * 1000;
  });
}
let animTimer = null;
function startAnimTicker() {
  if (animTimer === null) animTimer = every(0.03, () => { try { animTick(); } catch (e) { log("AniTime: frames: " + e); } });
}
// The lock screen is gone (or the clock was dropped): its views are no longer on screen, so their frames stop.
function stopSprites(c) {
  if (!c) return;
  try {
    for (let i = 0; i < 4; i++) if (c.slots && c.slots[i]) steppers.delete(idOf(c.slots[i]));
    if (c.colon) steppers.delete(idOf(c.colon));
  } catch (e) {}
}
function animateSprite(v, index) {
  if (!v || staticMode()) return;
  const key = index === "colon" || index === "dot" ? index : String(index);
  const id = idOf(v);
  if (!id) return;
  try {
    const clip = gifFrames(key);
    if (!clip || !clip.frames || clip.frames.length < 2) return;
    const have = steppers.get(id);
    if (have && have.key === key) { have.view = v; return; }      // already stepping this digit
    // a frame every clip.duration / frames.length, the GIF's own timing; kept in a sane range
    const step = Math.min(Math.max(clip.duration / clip.frames.length, 0.02), 1.0);
    steppers.set(id, { id: id, view: v, key: key, frames: clip.frames, step: step, idx: 0, next: Date.now() + step * 1000 });
    if (!animLogged[key]) {
      animLogged[key] = true;
      log("AniTime: animation " + key + ": " + clip.frames.length + " f, " + clip.duration.toFixed(2) + " s, " + step.toFixed(3) + " s a frame");
    }
    startAnimTicker();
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
    // the digits take the stock time's height, keeping their 45:100 ratio (scale 1.0 is the stock clock's size).
    // A box that came out too big or too small (the anchor is a guess in that case) is kept in a sane range.
    const k = ah > 10 ? Math.min(Math.max(ah / clockHeight(), 0.5), 2.0) : 1;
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
// jinsb hands a SpringBoard object to the script as a new wrapper every time it crosses the bridge
// (Script.m's obj_to_js makes a new JSBox), so two references to one view are never ===, and a list of views
// cannot be searched for with indexOf. The object's hash is the same for both and the proxy keeps the object
// it stands for alive, so this number is an identity that lasts: one view, one id.
let nextViewId = 0;
let viewIds = new Map();                         // hash -> a small number of our own
function idOf(v) {
  if (!v) return 0;
  let h = 0;
  try { h = Number(v.hash()) || 0; } catch (e) { return 0; }
  if (!h) return 0;
  let id = viewIds.get(h);
  if (!id) { if (viewIds.size > 4096) viewIds.clear(); id = ++nextViewId; viewIds.set(h, id); }
  return id;
}
function clockIndexFor(host) {
  const id = idOf(host);
  if (!id) return -1;
  for (let i = 0; i < clocks.length; i++) if (clocks[i].hostId === id) return i;
  return -1;
}

// Everything the container holds besides our clock view - the stock time and the date ("Чт 31 дек.") - is
// hidden, not removed (Apple's layout still uses it). Only the clock shows.
// What the lock screen draws there (iOS 18+): the time is a _UILegibilityLabel's glyphs in a UIImageView,
// the date a UILabel, possibly inside a _SBFLockScreenDateStringView. They are looked for by name as well,
// because the date can sit a level down, or beside the date view rather than in it.
function classOf(v) { try { return String(v.class()); } catch (e) { return "?"; } }

// Which views the "hide the stock time" pass hid, by their id (see idOf). Kept in the script, not on the views:
// setValue:forKey: with a key a SpringBoard view does not have raises NSUnknownKeyException. Only what is in
// this list may be shown again (unhideStockTime).
let hiddenByPassIds = [];
function hiddenByPass(v) { return hiddenByPassIds.indexOf(idOf(v)) >= 0; }
function rememberHidden(v) { const id = idOf(v); if (id && hiddenByPassIds.indexOf(id) < 0) hiddenByPassIds.push(id); }
function forgetHidden(v) {
  const i = hiddenByPassIds.indexOf(idOf(v));
  if (i >= 0) hiddenByPassIds.splice(i, 1);
}
function hideStockTime(host) {
  let any = false;
  // The frame of the stock time block (in the container's coordinates): the anchor layoutClock places the
  // digits at - the stock time sits where the clock of the lock screen is, whatever the container covers.
  // If no view answers as the time itself, the box around everything the pass hid stands in for it.
  let timeFrame = null;
  let box = null;                                  // [x0, y0, x1, y1] around what was hidden
  let hidNames = [];                               // what the pass met, for the log
  function noteFrame(v, isTime) {
    if (timeFrame || !isTime) return;              // only the time block itself, not the container around it
    let f = null;
    try { f = v.frame(); } catch (e) {}
    if (f && f[2] > 20 && f[3] > 10) timeFrame = [f[0], f[1], f[2], f[3]];
  }
  function noteBox(f) {
    if (!f || !(f[2] > 4) || !(f[3] > 4)) return;
    if (!box) { box = [f[0], f[1], f[0] + f[2], f[1] + f[3]]; return; }
    box[0] = Math.min(box[0], f[0]); box[1] = Math.min(box[1], f[1]);
    box[2] = Math.max(box[2], f[0] + f[2]); box[3] = Math.max(box[3], f[1] + f[3]);
  }
  // The date ("Чт 31 дек.") stays: only the stock TIME is hidden. On iOS 18+ the time is a
  // _UILegibilityLabel's glyphs (in a UIImageView), the date a UILabel possibly inside a
  // _SBFLockScreenDateStringView; iOS 27 gives the date a view of its own as well. Told apart by class name:
  // a view of the date has "Date" in its name (and not "Time"), the time has "Time", "Clock", "UILegibility"
  // or is an image view.
  function className(v) { try { return String(v.class()); } catch (e) { return ""; } }
  function isDatePart(v) {
    const name = className(v);
    if (name === "UILabel") return true;
    return name.indexOf("Date") >= 0 && name.indexOf("Time") < 0;
  }
  function isTimePart(v) {
    const name = className(v);
    return name !== "UILabel" && (name.indexOf("UIImageView") >= 0 || name.indexOf("UILegibility") >= 0 ||
           name.indexOf("Time") >= 0 || name.indexOf("Clock") >= 0);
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
    rememberHidden(v);
    let f = null;
    try { f = v.frame(); } catch (e) {}
    noteFrame(v, isTimePart(v));
    noteBox(f);
    if (hidNames.length < 8) hidNames.push(className(v) + (f ? "@" + Math.round(f[1]) + "," + Math.round(f[3]) : ""));
  }
  // Is there a view of the date below this one? A container that holds the date as well as the time is not
  // hidden whole: only the branches of it that hold no date are.
  function hasDate(v, depth) {
    if (depth > 4 || !v) return false;
    if (isDatePart(v)) return true;
    const list = subsOf(v);
    for (let i = 0; i < list.length; i++) if (hasDate(list[i], depth + 1)) return true;
    return false;
  }
  function hasTime(v, depth) {
    if (depth > 4 || !v) return false;
    if (isTimePart(v)) return true;
    const list = subsOf(v);
    for (let i = 0; i < list.length; i++) if (hasTime(list[i], depth + 1)) return true;
    return false;
  }
  function hideTextBelow(v, depth) {
    if (depth > 4) return;
    const list = subsOf(v);
    for (let i = 0; i < list.length; i++) {
      const child = list[i];
      if (!child || !notOurs(child) || isDatePart(child)) continue;
      if (isTimePart(child) && !hiddenByPass(child)) { hide(child); any = true; }
      hideTextBelow(child, depth + 1);
    }
  }
  function hideTime(v, depth) {
    if (depth > 4 || !v || !notOurs(v)) return;
    // a view of the date with no time in it stays as it is
    if (isDatePart(v) && !hasTime(v, depth)) return;
    // a container that also holds the date is not hidden whole: only the branch of it that is not the date
    if (!isTimePart(v) && hasDate(v, depth)) {
      const list = subsOf(v);
      for (let i = 0; i < list.length; i++) hideTime(list[i], depth + 1);
      return;
    }
    if (!isDatePart(v) && !hiddenByPass(v)) { hide(v); any = true; }
    hideTextBelow(v, depth + 1);
  }
  // The date and everything it sits in must be visible: a pass of an earlier layout may have hidden a container
  // the date has since been put into.
  function showDates(v, depth) {
    if (depth > 4 || !v) return false;
    const list = subsOf(v);
    let below = false;
    for (let i = 0; i < list.length; i++) if (showDates(list[i], depth + 1)) below = true;
    if (isDatePart(v) || below) {
      try { v.setHidden_(false); } catch (e) {}
      try { v.setAlpha_(1); } catch (e) {}
      forgetHidden(v);
      return true;
    }
    return false;
  }
  try {
    const subs = subsOf(host);
    for (let i = 0; i < subs.length; i++) hideTime(subs[i], 0);
    // the date view's neighbours: the stock time can be laid out beside it instead of in it; the date stays
    let parent = null;
    try { parent = host.call("superview"); } catch (e) {}
    const sibs = parent ? subsOf(parent) : [];
    const hostId = idOf(host);
    for (let i = 0; i < sibs.length; i++) {
      const v = sibs[i];
      if (!v || idOf(v) === hostId || isDatePart(v)) continue;
      if (isTimePart(v)) { if (!hiddenByPass(v)) { hide(v); any = true; } continue; }
      if (hasDate(v, 0)) continue;
      const inner = subsOf(v);
      for (let k = 0; k < inner.length; k++) {
        if (inner[k] && notOurs(inner[k]) && isTimePart(inner[k]) && !hiddenByPass(inner[k])) { hide(inner[k]); any = true; }
      }
    }
    showDates(host, 0);
  } catch (e) {}
  if (!timeFrame && box) {
    const w = box[2] - box[0], h = box[3] - box[1];
    if (w > 20 && h > 10) timeFrame = [box[0], box[1], w, h];
  }
  if (any) log("AniTime: hid " + (hidNames.join(", ") || "nothing") + (timeFrame ? " | anchor " + timeFrame.map(Math.round).join(",") : " | no anchor"));
  hideStockTime.frame = timeFrame;
  return any;
}
// The tweak is off: the stock clock comes back (only what the pass hid), the clock view disappears.
function unhideStockTime(host) {
  function show(v) { try { v.setHidden_(false); } catch (e) {} try { v.setAlpha_(1); } catch (e) {} forgetHidden(v); }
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
    const hostId = idOf(host);
    for (let i = 0; i < sibs.length; i++) {
      const v = sibs[i];
      if (!v || idOf(v) === hostId) continue;
      if (hiddenByPass(v)) show(v);
      const inner = (function () { try { return v.subviews() || []; } catch (e) { return []; } })();
      for (let k = 0; k < inner.length; k++) if (inner[k] && hiddenByPass(inner[k])) show(inner[k]);
    }
  } catch (e) {}
}

// A clock view left by an earlier run of jinsb: its class belongs to that run (a twin class: a new one is made
// for every run of the app), and a message to the view itself does not arrive (Hook.m answers with the class
// above: 0). What still answers is the view's layer: removeAllAnimations is a plain CALayer message, so the
// layers of that clock stop playing (its digits were UIImageView animations), and the view is hidden.
function stripAnimations(v, depth) {
  if (depth > 2 || !v) return;
  try {
    const l = v.layer();
    try { l.call("removeAllAnimations"); } catch (e) {}
  } catch (e) {}
  const inner = (function () { try { return v.subviews() || []; } catch (e) { return []; } })();
  for (let i = 0; i < inner.length; i++) stripAnimations(inner[i], depth + 1);
}
function isOursView(v) { try { return v.tag() === CLOCK_TAG; } catch (e) { return false; } }
// Is this view one of the clocks this run made? They are held in `clocks` (by the id of their view), so no mark
// on the view itself is needed.
function isThisRunsClock(id) {
  for (let i = 0; i < clocks.length; i++) if (clocks[i] && clocks[i].viewId === id) return true;
  return false;
}
function hideForeign(host, own) {
  let found = 0;
  const ownId = own ? idOf(own) : 0;
  function sweep(container) {
    const subs = (function () { try { return container.subviews() || []; } catch (e) { return []; } })();
    for (let i = 0; i < subs.length; i++) {
      const v = subs[i];
      if (!v || !isOursView(v)) continue;
      const id = idOf(v);
      if (ownId && id === ownId) continue;
      // a clock of an earlier run of jinsb (or a second one): not one of this run's (it is in `clocks`), so it goes
      if (isThisRunsClock(id)) continue;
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
    const hostId = idOf(host);
    for (let i = 0; i < sibs.length; i++) if (sibs[i] && idOf(sibs[i]) !== hostId) sweep(sibs[i]);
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
    hiddenByPassIds.length = 0;                  // a new lock screen: what the last pass hid is gone with it
    // a lock screen that comes and goes makes a clock each time: only the last few are kept, and a view that is
    // no longer wanted is taken out of its container (its proxy holds it, so the message reaches it)
    while (clocks.length > 4) {
      const old = clocks.shift();
      stopSprites(old);
      try { if (old && old.view) old.view.call("removeFromSuperview"); } catch (e) {}
    }
    i = clocks.length - 1;
    log("AniTime: clock made on " + host.class() + " (" + clocks.length + " in all)");
    // what the date view holds and what stands beside it, by class: the log says which views the tweak
    // met, so a lock screen that still shows its date tells what to hide next
    const names = [];
    try { const subs = host.subviews() || []; for (let k = 0; k < subs.length; k++) names.push(classOf(subs[k])); } catch (e) {}
    let par = null; try { par = host.call("superview"); } catch (e) {}
    const snames = [];
    const hostId = idOf(host);
    try { const ss = par ? (par.subviews() || []) : []; for (let k = 0; k < ss.length; k++) if (idOf(ss[k]) !== hostId) snames.push(classOf(ss[k])); } catch (e) {}
    log("AniTime: in the date view " + (names.join(", ") || "nothing") + " | beside it on " + classOf(par) + ": " + (snames.join(", ") || "nothing"));
  }
  const c = clocks[i];
  // the container is laid out again and again: only a change of its size costs a pass over our views
  let size = null;
  try { const b = host.bounds(); size = b[2] + "x" + b[3]; } catch (e) {}
  const resized = size !== null && size !== c.size;
  if (resized) { c.size = size; try { c.view.setFrame_(host.bounds()); } catch (e) {} }
  let isHidden = false;
  try { isHidden = !!c.view.hidden(); } catch (e) {}
  if (isHidden) { try { c.view.setHidden_(false); } catch (e) {} }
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
  clockFor(host);
  const i = clockIndexFor(host);
  const c = i >= 0 ? clocks[i] : null;
  if (c && !c.passesQueued) {
    c.passesQueued = true;
    after(0.01, () => { try { undoLitter(host); } catch (e) { log("AniTime: old clocks: " + e); } });
    after(0.02, () => { try { hideStock(host); } catch (e) { log("AniTime: stock time: " + e); } });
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
      if (i >= 0) { clocks[i].running = false; stopSprites(clocks[i]); }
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
// screen is up. Static mode: the digits change, the sprites are not animated (updateClock decides).
every(1, () => {
  for (let i = 0; i < clocks.length; i++) {
    const c = clocks[i];
    try { if (c.running && c.view && c.view.call("window")) updateClock(c, true); } catch (e) { log("AniTime tick: " + e); }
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
      else { c.view.setHidden_(true); stopSprites(c); unhideStockTime(c.host); }
    } catch (e) {}
  }
});

loadSprites();
log("AniTime started on " + device.model + " iOS " + device.system + " (" + device.width + "x" + device.height + " @" + device.scale + ")");