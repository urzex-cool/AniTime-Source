// SnowBoard 2.0.6 for jinsb — the theming engine of SparkDev (com.spark.snowboard, iOS 13–27) as a jinsb script
// tweak. A theme is a folder (SnowBoard / Anemone / WinterBoard format) of images named for what they replace:
// AppIcon@3x.png (and 2x), AppIconMask@3x.png, Dock@3x.png, Badge@3x.png, PageDots@3x.png, FolderIcon@3x.png ...
// SnowBoard composes the installed themes (in their order) and puts the images into SpringBoard's views.
//
// What a jinsb script has: the bridge (messaging SpringBoard's objects, hooking, views(), timers, its settings) —
// no file system, no pages of its own, no UIWebView it could make (an object can be made only from classes jinsb
// hands to the script or from objects SpringBoard gives back). So this port reads a theme from a web address with
// the bridge's own networking classes: NSURL and NSData (dataWithContentsOfURL:), classes of SpringBoard, asked
// for through the same bridge as everything else. A folder on a GitHub Pages site (or any web server with an
// index) answers with a listing of its images; each image is fetched, its bytes come back as base64 and go
// straight into +[UIImage imageWithData:] inside SpringBoard.
//
// What is applied: SBIconView's icon image view (home screen, dock, folders, app switcher, Spotlight), the icon
// mask, the dock, the badge and the page dots. What cannot be done from a script (SnowBoard is compiled into every
// process on a jailbroken device; a script runs in SpringBoard's bridge only): themes are not put into app bundles
// (an app started from its own icon still shows its own image), and the Settings app, Control Center, status bar,
// respring logo, sounds, fonts, share sheet and widget extensions have no views here to change.
//
// Settings (package.json "prefs"): themeURL, reload, showIcons, showMask, showDock, showBadge, showDots, preview.

const images = {};                               // theme image name -> base64 (AppIcon@3x.png, AppIconMask@2x.png, ...)
let active = true, loading = false, themeName = "", themeLog = "";
const slots = {};                                // SBIconView hash -> { target, was, image } - what the theme put there

// ---------------------------------------------------------------- settings
function prefBool(key) { const v = pref(key); return !(v === false || v === 0 || v === "false" || v === "0"); }
function prefStr(key) { const v = pref(key); return v == null ? "" : String(v); }

// ---------------------------------------------------------------- images
const imgCache = {};
function dataFromBase64(body) {
  const NSData = cls("NSData");
  if (NSData && NSData.respondsToSelector_("dataWithBase64EncodedString:")) return NSData.call("dataWithBase64EncodedString:", body);
  return NSData.alloc().call("initWithBase64EncodedString:options:", body, 0);
}
function base64FromData(data) {
  if (!data) return null;
  try { if (data.call("respondsToSelector:", "base64EncodedStringWithOptions:")) return String(data.call("base64EncodedStringWithOptions:", 0)); } catch (e) {}
  try { return String(data.call("base64Encoding")); } catch (e) {}
  return null;
}
function imageFromBase64(b64) {
  if (!b64) return null;
  if (imgCache[b64] !== undefined) return imgCache[b64];
  let image = null;
  try {
    const data = dataFromBase64(b64);
    if (data) image = cls("UIImage").call("imageWithData:", data);
    if (!image) log("SnowBoard: no image from " + b64.length + " base64 chars");
  } catch (e) { log("SnowBoard: image: " + e); }
  imgCache[b64] = image;
  return image;
}
function themeImage(name) { return images[name] || null; }

// ---------------------------------------------------------------- reading the theme over the network
// The theme's address is a folder on a web server (GitHub Pages shows a listing; so does any server with an index
// on). The listing is text with the file names in href="..."; the names that look like a SnowBoard image are
// fetched one after the other with -[NSData dataWithContentsOfURL:]. No WebView, no files: only NSData.
// One image file is one small object in SpringBoard: each is fetched on the main queue (the bridge sends the
// message there), so the loop is cut into steps - the theme is read a few images at a time, never in one block
// of SpringBoard's main thread.
function fetchText(url) {
  try {
    const NSURL = cls("NSURL");
    const NSData = cls("NSData");
    if (!NSURL || !NSData) return null;
    const u = NSURL.call("URLWithString:", url);
    if (!u) return null;
    const data = NSData.call("dataWithContentsOfURL:", u);
    if (!data) return null;
    const s = cls("NSString").call("alloc").call("initWithData:encoding:", data, 4);   // NSUTF8StringEncoding
    return s == null ? null : String(s);
  } catch (e) { log("SnowBoard: fetch: " + e); return null; }
}
const IMAGE_NAME = /\.(png|jpg|jpeg|gif|webp)$/i;
const THEME_IMAGE = /^(AppIcon|AppIconMask|Dock|Badge|PageDots|FolderIcon|IconLabel|IconShadow|StatusBarTime|Respring)[^\/]*$/i;

function namesFromListing(text) {
  const out = [];
  if (!text) return out;
  const re = /href\s*=\s*["']([^"'?#]+)["']/gi;
  let m;
  while ((m = re.exec(text)) !== null) {
    let h = m[1].trim();
    if (/^(https?:)?\/\//i.test(h) || h.indexOf("..") >= 0) continue;
    h = h.replace(/^.*\//, "");
    if (IMAGE_NAME.test(h) && out.indexOf(h) < 0) out.push(h);
  }
  return out;
}

function loadTheme() {
  const url = prefStr("themeURL").trim();
  if (!url) { log("SnowBoard: no theme URL"); return; }
  if (loading) return;
  loading = true;
  pendingBase = url.replace(/\/+$/, "/");
  pendingNames = null;
  // off the hook: the fetch is synchronous NSData and a theme is tens of files (a few hundred ms each)
  after(0, () => { if (loading) spill(400); });
}
// the names a theme can have, when the server gives no listing to read them from
const KNOWN_IMAGES = ["AppIcon@3x.png", "AppIcon@2x.png", "AppIcon.png", "AppIconMask@3x.png", "AppIconMask@2x.png",
                      "AppIconMask.png", "Dock@3x.png", "Dock@2x.png", "Dock.png", "Badge@3x.png", "Badge@2x.png",
                      "PageDots@3x.png", "PageDots@2x.png", "FolderIcon@3x.png", "FolderIcon@2x.png"];
let pendingBase = "", pendingNames = null, pendingList = [], gotCount = 0;
// fetches the next few images of the pending theme (one step of the main queue), then stops
function spill(budget) {
  if (!pendingNames) {
    const listing = fetchText(pendingBase);
    let list = namesFromListing(listing).filter(n => THEME_IMAGE.test(n));
    if (!list.length) list = KNOWN_IMAGES.slice();     // no listing: the theme's usual names
    pendingNames = list.slice();
    pendingList = list.slice();
    gotCount = 0;
  }
  const step = 4;                                  // images per turn
  let n = 0;
  while (pendingList.length && n < step && budget-- > 0) {
    const name = pendingList.shift();
    if (!THEME_IMAGE.test(name)) continue;
    try {
      const u = cls("NSURL").call("URLWithString:", pendingBase + name);
      if (!u) continue;
      const d = cls("NSData").call("dataWithContentsOfURL:", u);
      if (!d) continue;
      const b64 = base64FromData(d);
      if (!b64) continue;
      images[name] = b64;
      gotCount++;
    } catch (e) { log("SnowBoard: " + name + ": " + e); }
    n++;
  }
  if (pendingList.length && budget > 0) { after(0.05, () => { if (loading) spill(budget); }); return; }
  // done: the theme has whatever arrived
  loading = false;
  themeName = pendingBase.split("/").filter(Boolean).pop() || "";
  themeLog = gotCount + " image(s)";
  log("SnowBoard: theme " + themeName + ": " + gotCount + " image(s)");
  pendingNames = null; pendingList = [];
  if (gotCount) { applyAll(true); renderPreview(); }
}

// ---------------------------------------------------------------- the views
function classOf(v) { try { return String(v.call("class")); } catch (e) { return ""; } }
function subviewsOf(v) { try { return v.subviews() || []; } catch (e) { return []; } }
function hasMethod(o, sel) { try { return !!o.call("respondsToSelector:", sel); } catch (e) { return false; } }

// An SBIconView draws its icon in an SBIconImageView. SnowBoard changes the image that view shows: for an app
// icon the theme's AppIcon image. The view that carries the picture (a UIImageView inside the icon image view, or
// the image view itself, which is a UIImageView) gets setImage:.
function imageTargetOf(iconView) {
  let iv = null;
  try { if (iconView.call("respondsToSelector:", "iconImageView")) iv = iconView.call("iconImageView"); } catch (e) {}
  if (!iv) for (const s of subviewsOf(iconView)) if (classOf(s).indexOf("SBIconImageView") >= 0) { iv = s; break; }
  if (!iv) return null;
  try {
    if (iv.call("respondsToSelector:", "imageView")) { const x = iv.call("imageView"); if (x) return x; }
    if (iv.call("respondsToSelector:", "addImageView")) { const x = iv.call("addImageView"); if (x) return x; }
    if (iv.call("respondsToSelector:", "setImage:")) return iv;
    for (const s of subviewsOf(iv)) if (s.call("respondsToSelector:", "setImage:")) return s;
  } catch (e) {}
  return null;
}
function isFolderView(iconView) {
  try { const n = classOf(iconView.call("icon")); if (n) return n.indexOf("Folder") >= 0; } catch (e) {}
  return classOf(iconView).indexOf("Folder") >= 0;
}
function themeImageFor(iconView) {
  if (isFolderView(iconView)) return themeImage("FolderIcon@3x.png") || themeImage("FolderIcon@2x.png") || themeImage("AppIcon@3x.png");
  return themeImage("AppIcon@3x.png") || themeImage("AppIcon@2x.png");
}

function applyIconView(iconView) {
  let key = "";
  try { key = String(iconView.call("hash")); } catch (e) {}
  if (!key) return;
  const image = themeImageFor(iconView);
  if (!image) return;
  const ui = imageFromBase64(image);
  if (!ui) return;
  const target = imageTargetOf(iconView);
  if (!target) return;
  const s = slots[key] || (slots[key] = { target: target, was: null, image: null });
  if (s.image === image && s.target === target) return;
  try {
    if (s.was === null) { try { s.was = target.call("image"); } catch (e) { s.was = undefined; } }
    target.call("setImage:", ui);
    s.image = image; s.target = target;
  } catch (e) { log("SnowBoard: icon: " + e); }
}

function applyMask(iconView) {
  const image = themeImage("AppIconMask@3x.png") || themeImage("AppIconMask@2x.png");
  if (!image) return;
  const ui = imageFromBase64(image);
  if (!ui) return;
  // the icon's mask view (SBIconMaskImageView, a UIImageView) shows the mask; without one, a mask layer takes the
  // mask image as its contents, as SnowBoard's mask extension does
  for (const s of subviewsOf(iconView)) {
    if (classOf(s).indexOf("Mask") < 0) continue;
    try { if (s.call("respondsToSelector:", "setImage:")) { s.call("setImage:", ui); return; } } catch (e) {}
    try { s.call("layer").call("setContents:", ui.call("CGImage")); return; } catch (e) {}
  }
}

function applyNamed(clsName, imageNames) {
  const image = themeImage(imageNames[0]) || themeImage(imageNames[1]);
  if (!image) return;
  const ui = imageFromBase64(image);
  if (!ui) return;
  for (const v of views(clsName) || []) {
    try { if (v.call("respondsToSelector:", "setImage:")) v.call("setImage:", ui); } catch (e) {}
  }
}

function applyAll(force) {
  if (!active) return;
  if (prefBool("showIcons")) {
    for (const v of views("SBIconView") || []) {
      try { if (force || v.call("window")) applyIconView(v); } catch (e) {}
      try { if (prefBool("showMask") && (force || v.call("window"))) applyMask(v); } catch (e) {}
    }
  }
  try { if (prefBool("showDock")) applyNamed("SBDockView", ["Dock@3x.png", "Dock@2x.png"]); } catch (e) {}
  try { if (prefBool("showBadge")) applyNamed("SBIconBadgeView", ["Badge@3x.png", "Badge@2x.png"]); } catch (e) {}
  try { if (prefBool("showDots")) applyNamed("SBIconListPageControl", ["PageDots@3x.png", "PageDots@2x.png"]); } catch (e) {}
}

function restoreAll() {
  for (const k in slots) {
    const s = slots[k];
    if (s && s.target && s.was !== undefined && s.was !== null) { try { s.target.call("setImage:", s.was); } catch (e) {} }
    delete slots[k];
  }
}

// ---------------------------------------------------------------- preview of the composed theme
// One small sheet over the home screen that draws what the theme is: the icon image, the mask, dock, badge and
// the page dots, each on its own tile — composed exactly as it is put on SpringBoard's views. Rebuilt when the
// theme or a setting changes; hidden when the "preview" setting is off.
const PREVIEW_TAG = 4242423;
let preview = null;
function makeLabel(text, x, y, w, h, size) {
  try {
    const l = cls("UILabel").alloc().initWithFrame_([x, y, w, h]);
    l.setText_(text);
    l.setFont_(cls("UIFont").call("systemFontOfSize:", size));
    l.setTextColor_(cls("UIColor").call("whiteColor"));
    l.setNumberOfLines_(1);
    return l;
  } catch (e) { return null; }
}
function makeTile(caption, b64) {
  const tile = cls("UIView").alloc().initWithFrame_([0, 0, 120, 150]);
  const cap = makeLabel(caption, 0, 126, 120, 20, 11);
  if (cap) tile.addSubview_(cap);
  const ui = imageFromBase64(b64);
  if (ui) {
    const iv = cls("UIImageView").alloc().initWithFrame_([12, 12, 96, 96]);
    iv.setImage_(ui);
    iv.setContentMode_(1);                       // aspect fit
    iv.setClipsToBounds_(true);
    tile.addSubview_(iv);
  }
  return tile;
}
function renderPreview() {
  try {
    if (preview) { preview.setHidden_(true); }
    if (!prefBool("preview") || !active) return;
    const w = cls("UIWindow").alloc().initWithFrame_([40, 120, 270, 360]);
    if (!w) return;
    w.setWindowLevel_(1000);
    w.setHidden_(false);
    const root = cls("UIView").alloc().initWithFrame_([0, 0, 270, 360]);
    root.setBackgroundColor_(cls("UIColor").call("colorWithWhite:alpha:", 0.1, 0.82));
    root.layer().setCornerRadius_(18);
    root.setClipsToBounds_(true);
    w.setRootViewController_(cls("UIViewController").call("new"));
    w.rootViewController().view().addSubview_(root);
    root.addSubview_(makeLabel("SnowBoard · " + (themeName || "no theme"), 14, 10, 240, 22, 15));
    const tiles = [["AppIcon@3x.png", "AppIcon"], ["AppIconMask@3x.png", "Mask"], ["Dock@3x.png", "Dock"], ["Badge@3x.png", "Badge"], ["PageDots@3x.png", "Page dots"], ["FolderIcon@3x.png", "Folder"]];
    let n = 0;
    for (const [name, caption] of tiles) {
      const b64 = images[name]; if (!b64) continue;
      const tile = makeTile(caption, b64);
      tile.setFrame_([14 + (n % 2) * 122, 40 + Math.floor(n / 2) * 100, 120, 100]);
      root.addSubview_(tile);
      n++;
    }
    if (n === 0) root.addSubview_(makeLabel("no images in the theme", 14, 60, 240, 22, 13));
    preview = w;
  } catch (e) { log("SnowBoard: preview: " + e); }
}

// ---------------------------------------------------------------- hooks and timers
// The icon views are laid out constantly; the hook only queues a step, as AniTime does, and the images are set
// there (never inside SpringBoard's own layout).
let queued = false;
function schedule() {
  if (queued) return;
  queued = true;
  after(0.05, () => { queued = false; try { applyAll(false); } catch (e) { log("SnowBoard step: " + e); } });
}
hook("SBIconView", "layoutSubviews", (self, orig) => { orig(); if (active) schedule(); });
hook("SBIconView", "didMoveToWindow", (self, orig) => { orig(); if (active) schedule(); });
every(2, () => { if (active && !queued) schedule(); });

// ---------------------------------------------------------------- settings and the switch
let appliedReload = prefStr("reload");
onPrefs(() => {
  if (prefStr("reload") !== appliedReload) { appliedReload = prefStr("reload"); loadTheme(); }
  schedule(); renderPreview();
});
onSwitch(state => {
  active = !!state;
  if (active) { if (!Object.keys(images).length) loadTheme(); schedule(); renderPreview(); }
  else { restoreAll(); renderPreview(); }
});

log("SnowBoard started on " + device.model + " iOS " + device.system + " (" + device.width + "x" + device.height + ")");
loadTheme();
