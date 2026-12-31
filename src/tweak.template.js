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

function makeDateLabel() {
  let label = null;
  try {
    label = cls("UILabel").alloc().initWithFrame_([0, 0, 300, 18]);
    if (!label) return null;
    label.setBackgroundColor_(null);
    label.setTextAlignment_(1);                   // NSTextAlignmentCenter
    label.setTextColor_(cls("UIColor").call("whiteColor"));
    let font = cls("UIFont").call("fontWithName:size:", "HelveticaNeue-Light", 17);
    if (!font) font = cls("UIFont").call("systemFontOfSize:weight:", 17, 0.3);
    label.setFont_(font);
    label.setAdjustsFontSizeToFitWidth_(true);
    label.setMinimumScaleFactor_(0.7);
    label.setNumberOfLines_(1);
    label.layer().setShadowColor_(cls("UIColor").call("blackColor").call("CGColor"));
    label.layer().setShadowOpacity_(0.65);
    label.layer().setShadowRadius_(1.6);
    label.layer().setShadowOffset_([0, 1]);
  } catch (e) { /* the label is cosmetic */ }
  return label;
}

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
  const dateLabel = makeDateLabel();
  if (dateLabel) view.addSubview_(dateLabel);
  const slots = [];
  for (let i = 0; i < 4; i++) { const v = makeSpriteView(null); slots.push(v); if (v) view.addSubview_(v); }
  const colon = makeSpriteView("colon");
  if (colon) view.addSubview_(colon);
  host.addSubview_(view);
  // if jinsb goes away (killed, or SpringBoard respawned), SpringBoard's own clock comes back: one message,
  // on the container view - nothing dead stays on screen keeping a stale time
  try { whenGone(view, "setHidden:", 1); } catch (e) {}
  return { host: host, view: view, dateLabel: dateLabel, slots: slots, colon: colon, dateFormatter: null, lastTime: null, lastDate: null, running: false, size: null, stockHidden: false };
}

// The date in the language of the device, as "Пятница, 30 декабря" (first letter in capitals, as AniTime did).
function makeDateFormat() {
  const formatter = cls("NSDateFormatter").alloc().init();
  const locale = cls("NSLocale").call("currentLocale");
  let template = null;
  try { template = cls("NSDateFormatter").call("dateFormatFromTemplate:options:locale:", "EEEEdMMMM", 0, locale); } catch (e) {}
  formatter.setLocale_(locale);
  formatter.setDateFormat_(template || "EEEE, d MMMM");
  return formatter;
}

function updateClock(c, animate) {
  if (!c || !c.view) return;
  const now = cls("NSDate").call("date");
  const formatter = cls("NSDateFormatter").alloc().init();
  formatter.setLocale_(cls("NSLocale").call("localeWithLocaleIdentifier:", "en_US_POSIX"));
  formatter.setDateFormat_(use24h() ? "HHmm" : "hhmm");
  const time = String(formatter.call("stringFromDate:", now));
  if (time.length < 4) return;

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

  let dateText = "";
  try {
    if (!c.dateFormatter) c.dateFormatter = makeDateFormat();
    dateText = String(c.dateFormatter.call("stringFromDate:", now) || "");
  } catch (e) {}
  if (dateText.length) dateText = dateText.charAt(0).toUpperCase() + dateText.slice(1);
  if (dateText !== c.lastDate) {
    const firstDate = c.lastDate === null;
    c.lastDate = dateText;
    if (c.dateLabel) {
      try {
        c.dateLabel.setText_(dateText);
        if (!firstDate && animate) {
          const label = c.dateLabel;
          label.setAlpha_(0);
          cls("UIView").call("animateWithDuration:animations:", 0.35, () => label.setAlpha_(1));
        } else c.dateLabel.setAlpha_(1);
      } catch (e) {}
    }
  }
}

// Layout in the container's own coordinates: the date above, the clock centred in the container.
function layoutClock(c) {
  if (!c || !c.view) return;
  let b;
  try { b = c.view.bounds(); } catch (e) { return; }
  const W = b[2], H = b[3];
  const digitH = clockHeight(), digitW = digitWidth(), colonW = colonWidth(), gap = gapWidth();
  const totalW = digitW * 4 + colonW + gap * 4;
  let x = Math.floor((W - totalW) * 0.5);
  const top = Math.round((H - digitH) * 0.5 + verticalOffset());
  const dateH = 18;
  try {
    if (c.dateLabel) c.dateLabel.setFrame_([Math.floor((W - 300) * 0.5), Math.max(0, top - dateH - 2), 300, dateH]);
  } catch (e) {}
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

// The stock time label inside the container: hidden, not removed (Apple's layout still uses it). Found by
// its ivar name, or, if iOS renamed it, as the label of the container that holds a clock string.
function hideStockTime(host) {
  try {
    const label = host.call("valueForKey:", "_timeLabel");
    if (label && label.respondsToSelector_("setHidden:")) {
      label.setHidden_(true);
      label.setAlpha_(0);
      return true;
    }
  } catch (e) { /* no such key */ }
  try {
    const subs = host.subviews() || [];
    for (let i = 0; i < subs.length; i++) {
      const v = subs[i];
      if (String(v.class()) !== "UILabel") continue;
      const t = String(v.call("text") || "").trim();
      if (t.length >= 3 && t.length <= 12 && /^[0-9:.\s]+$/.test(t)) {
        v.setHidden_(true);
        v.setAlpha_(0);
        return true;
      }
    }
  } catch (e) {}
  return false;
}

function clockFor(host) {
  let i = clockIndexFor(host);
  if (i < 0) {
    const c = makeClock(host);
    if (!c) return null;
    clocks.push(c);
    i = clocks.length - 1;
    log("AniTime: clock made on " + host.class() + " (" + clocks.length + " in all)");
  }
  const c = clocks[i];
  // the container is laid out again and again: only a change of its size costs a pass over our views
  let size = null;
  try { const b = host.bounds(); size = b[2] + "x" + b[3]; } catch (e) {}
  const resized = size !== null && size !== c.size;
  if (resized) { c.size = size; try { c.view.setFrame_(host.bounds()); } catch (e) {} }
  if (c.view.hidden) { try { c.view.setHidden_(false); } catch (e) {} }
  if (!c.running) { c.running = true; c.lastTime = null; c.lastDate = null; }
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
      c.lastTime = null; c.lastDate = null;
      c.stockHidden = false;                     // let hideStockTime look again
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
