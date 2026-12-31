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
//                          the container of the lock screen's date and time. The stock time label is hidden
//                          and a view of our own is laid out over it: the date, four digits, the colon.
//   SBFLockScreenDateViewController -viewDidLayoutSubviews
//                          the same container on iOS 18+, whose layout is done by its view controller.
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
// clocks: one entry for each lock screen date view seen. Its view holds the date label, four digit image
// views and the colon, placed in the container's own coordinates - no screen coordinates anywhere, so a
// rotation, a second display or another device need no case of its own.
let clocks = [];

function setSprite(v, index) {
  if (!v) return;
  // digit: the GIF of that girl; colon: colon.gif; "dot": dot.gif (not placed, the package has it)
  const wanted = index === "colon" || index === "dot" ? index : String(index);
  const all = loadSprites();
  const uri = staticMode() ? all["static"][wanted] : all.gifs[wanted];
  if (!uri) return;
  const image = imageFromURI(uri);
  if (image) v.setImage_(image);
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
  if (index !== null) setSprite(v, index);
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
  // if jinsb goes away (killed, or SpringBoard respawned), SpringBoard's own clock comes back: one message,
  // on the container view - nothing dead stays on screen keeping a stale time
  try { whenGone(view, "setHidden:", 1); } catch (e) {}
  return {
    host: host, view: view, slots: slots, colon: colon, lastTime: null, running: false, size: null,
    stockHidden: false,                          // the stock date and time were found and hidden
  };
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
      if (first || !animate || staticMode()) setSprite(c.slots[i], digit);
      // the digits change one after the other, 0.04 s apart, as AniTime6 does it
      else after(0.04 * i, () => { if (c.running) setSprite(c.slots[i], digit); });
    }
  }
}

// The girls and the colon centred in the container, nothing above them.
function layoutClock(c) {
  if (!c || !c.view) return;
  let b;
  try { b = c.view.bounds(); } catch (e) { return; }
  const W = b[2], H = b[3];
  const digitH = clockHeight(), digitW = digitWidth(), colonW = colonWidth(), gap = gapWidth();
  const totalW = digitW * 4 + colonW + gap * 4;
  let x = Math.floor((W - totalW) * 0.5);
  const top = Math.round((H - digitH) * 0.5 + verticalOffset());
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
function hideStockTime(host) {
  let any = false;
  // whether a view is text is asked of the view itself; a failure here must not stop the hiding
  function isText(v) {
    let name = "";
    try { name = String(v.class()); } catch (e) {}
    return name.indexOf("UIImageView") >= 0 || name.indexOf("Label") >= 0 || name.indexOf("DateString") >= 0;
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
  }
  function hideTextBelow(v, depth) {
    if (depth > 4) return;
    const list = subsOf(v);
    for (let i = 0; i < list.length; i++) {
      const child = list[i];
      if (!child || !notOurs(child)) continue;
      if (isText(child)) { hide(child); any = true; }
      hideTextBelow(child, depth + 1);
    }
  }
  try {
    const subs = subsOf(host);
    for (let i = 0; i < subs.length; i++) {
      if (!subs[i] || !notOurs(subs[i])) continue;
      hide(subs[i]);
      any = true;
    }
    // all the way down: the time's glyph label inside its image view, the date label inside its string view
    for (let i = 0; i < subs.length; i++) {
      if (subs[i] && notOurs(subs[i])) hideTextBelow(subs[i], 1);
    }
    // the date view's neighbours: the stock date and time can be laid out beside it instead of in it
    let parent = null;
    try { parent = host.call("superview"); } catch (e) {}
    const sibs = parent ? subsOf(parent) : [];
    for (let i = 0; i < sibs.length; i++) {
      const v = sibs[i];
      if (!v || v === host) continue;
      if (isText(v)) { hide(v); any = true; continue; }
      const inner = subsOf(v);
      for (let k = 0; k < inner.length; k++) {
        if (inner[k] && notOurs(inner[k]) && isText(inner[k])) { hide(inner[k]); any = true; }
      }
    }
  } catch (e) {}
  return any;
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
  if (!c.stockHidden) c.stockHidden = hideStockTime(host);
  if (resized) layoutClock(c);
  if (resized || c.lastTime === null) updateClock(c, false);
  return c;
}
function onLayout(host) { if (host) clockFor(host); }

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
      for (let i = 0; i < 4; i++) setSprite(c.slots[i], i);
      setSprite(c.colon, "colon");
      c.lastTime = null;
      c.stockHidden = false;                     // hideStockTime looks again
      layoutClock(c);
      updateClock(c, false);
    } catch (e) { log("AniTime apply: " + e); }
  }
}
onPrefs(applyAll);
onSwitch(state => {
  for (let i = 0; i < clocks.length; i++) {
    const c = clocks[i];
    if (!c || !c.view) continue;
    try {
      if (state) { c.view.setHidden_(false); applyAll(); } else c.view.setHidden_(true);
    } catch (e) {}
  }
});

loadSprites();
log("AniTime started on " + device.model + " iOS " + device.system + " (" + device.width + "x" + device.height + " @" + device.scale + ")");
