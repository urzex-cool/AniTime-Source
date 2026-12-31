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
// A theme can also be given as a .deb: themeDebURL names one on the web (the script downloads it) or themeDeb
// carries its bytes, base64, pasted from the Files app. A .deb is an ar archive of two tar members (control.tar.*
// and data.tar.*, the second with the files); the script reads the ar header, the tar, and the compression the
// member uses itself: data.tar (none), data.tar.gz (a small inflate here) and data.tar.xz (an LZMA2 decoder here).
//
// What is applied: SBIconView's icon image view (home screen, dock, folders, app switcher, Spotlight), the icon
// mask, the dock, the badge and the page dots; and of the icons' own corners (cornerRadius, pt: the icon image
// view's layer is clipped to that radius - the parts of an icon image that stick out of the rounded square are cut).
// What cannot be done from a script (SnowBoard is compiled into every process on a jailbroken device; a script
// runs in SpringBoard's bridge only): themes are not put into app bundles (an app started from its own icon still
// shows its own image), and the Settings app, Control Center, status bar, respring logo, sounds, fonts, share
// sheet and widget extensions have no views here to change.
//
// Settings (package.json "prefs"): themeURL, themeDebURL, themeDeb, reload, showIcons, showMask, showDock,
// showBadge, showDots, roundCorners, cornerRadius, preview.

const images = {};                               // theme image name -> base64 (AppIcon@3x.png, AppIconMask@2x.png, ...)
const themeIcons = {};                           // bundle id -> base64 of its icon (IconBundles/<id>-large.png of a .deb)
const themeBundles = {};                         // "bundle id/name" -> base64 (Bundles/<id>/<name>.png of a .deb)
let active = true, loading = false, themeName = "", themeLog = "";
const slots = {};                                // SBIconView hash -> { target, was, image } - what the theme put there
const corners = {};                              // SBIconView hash -> { layer, was, mask, radius } - corners put there

// ---------------------------------------------------------------- settings
function prefBool(key) { const v = pref(key); return !(v === false || v === 0 || v === "false" || v === "0"); }
function prefStr(key) { const v = pref(key); return v == null ? "" : String(v); }
function prefNum(key, fallback) { const v = Number(pref(key)); return Number.isFinite(v) ? v : fallback; }
function cornerRadius() { const r = prefNum("cornerRadius", 22); return Math.max(0, Math.min(60, r)); }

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

// ---------------------------------------------------------------- a theme from a .deb
// A .deb is an ar archive: "!<arch>\n" then members of a 60-byte header (name, size in decimal) and their data. The
// one that matters is data.tar.* - the files of the theme (<name>.theme/*.png), in a tar; the tar is usually
// compressed, and a package manager's usual choice is xz (data.tar.xz), sometimes gzip (data.tar.gz) or nothing.
// The script has no browser APIs and no module loading, so all three readers are in this file: the ar and tar
// structure, and the LZMA / LZMA2 decoder that xz streams carry (with a range decoder and an lzma decoder - about
// 200 lines), the gzip through the JavaScriptCore of modern iOS if it has DecompressionStream, else a small
// inflate over here. A .deb arrives either as themeDeb (its bytes, base64, pasted) or as themeDebURL (downloaded
// with NSData). The theme's images then go the same way as from a folder: base64 -> UIImage.
function arMembers(bytes) {
  const members = [];
  const magic = "!<arch>\n";
  for (let i = 0; i < magic.length; i++) if (bytes[i] !== magic.charCodeAt(i)) return null;
  let p = 8;
  while (p + 60 <= bytes.length) {
    const hdr = latin1(bytes, p, p + 60);
    if (hdr.slice(58, 60) !== "`\n") break;
    const name = hdr.slice(0, 16).trim().replace(/\/$/, "");
    const size = parseInt(hdr.slice(48, 58).trim(), 10) || 0;
    p += 60;
    members.push({ name: name, offset: p, size: size });
    p += size + (size % 2);
  }
  return members;
}
function latin1(bytes, from, to) { let s = ""; for (let i = from; i < to && i < bytes.length; i++) s += String.fromCharCode(bytes[i]); return s; }
function base64OfBytes(bytes, from, to) {
  let s = "";
  for (let i = from; i < to; i += 32768) s += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(to, i + 32768)));
  return btoa(s);
}
function bytesOfBase64(b64) {
  const out = atob(String(b64).replace(/\s+/g, "").replace(/^data:[^,]+,/, ""));
  const bytes = new Uint8Array(out.length);
  for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i);
  return bytes;
}
function compressionOf(bytes) {
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) return "gzip";
  if (bytes[0] === 0xfd && bytes[1] === 0x37 && bytes[2] === 0x7a && bytes[3] === 0x58) return "xz";
  if (bytes[0] === 0x42 && bytes[1] === 0x5a && bytes[2] === 0x68) return "bzip2";
  return "none";                                    // a tar
}

// the whole .deb, as bytes: themeDeb (base64, pasted) or themeDebURL (downloaded with NSData)
function debBytes() {
  const pasted = prefStr("themeDeb").trim();
  if (pasted.length > 64) {
    const bytes = bytesOfBase64(pasted);
    log("SnowBoard: .deb from the settings: " + bytes.length + " bytes");
    return bytes;
  }
  const url = prefStr("themeDebURL").trim();
  if (!url) return null;
  try {
    const u = cls("NSURL").call("URLWithString:", url);
    if (!u) return null;
    const d = cls("NSData").call("dataWithContentsOfURL:", u);
    if (!d) { log("SnowBoard: .deb could not be downloaded: " + url); return null; }
    const b64 = base64FromData(d);
    if (!b64) return null;
    const bytes = bytesOfBase64(b64);
    log("SnowBoard: .deb downloaded: " + bytes.length + " bytes");
    return bytes;
  } catch (e) { log("SnowBoard: .deb: " + e); return null; }
}

// the .deb -> the images of its data member: { "AppIcon@3x.png": base64, ... }
function readDebImages() {
  const bytes = debBytes();
  if (!bytes) return null;
  const members = arMembers(bytes);
  if (!members) { log("SnowBoard: the .deb is not an ar archive"); return null; }
  const data = members.filter(m => /^data\.tar/.test(m.name))[0] || members.filter(m => /\.tar/.test(m.name))[0];
  if (!data) { log("SnowBoard: the .deb has no data.tar member (" + members.map(m => m.name).join(", ") + ")"); return null; }
  const member = bytes.subarray(data.offset, data.offset + data.size);
  const kind = compressionOf(member);
  log("SnowBoard: .deb member " + data.name + ": " + data.size + " bytes, " + kind);
  let tar = null;
  if (kind === "none") tar = member;
  else if (kind === "xz") tar = xzDecompress(member);
  else if (kind === "gzip") tar = gunzip(member);
  else { log("SnowBoard: .deb " + kind + " is not supported (the package's data.tar.xz / .gz / .tar are)"); return null; }
  if (!tar) { log("SnowBoard: .deb " + data.name + " could not be unpacked"); return null; }
  return imagesFromTar(tar);
}

// gzip: the container's header, then DEFLATE (RFC 1951) - a small inflate, in plain JavaScript too
function gunzip(src) {
  try {
    if (!(src[0] === 0x1f && src[1] === 0x8b)) return null;
    const flg = src[3]; let p = 10;
    if (flg & 4) p += 2 + (src[p] | (src[p + 1] << 8));           // FEXTRA
    if (flg & 8) while (src[p++]) {}
    if (flg & 16) while (src[p++]) {}
    if (flg & 2) p += 2;                                          // FHCRC
    return inflate(src, p);
  } catch (e) { log("SnowBoard: gzip: " + e); return null; }
}
// DEFLATE: stored blocks, and the fixed and dynamic Huffman codes of RFC 1951
function inflate(src, start) {
  const out = []; let outLen = 0;
  let p = start, bb = 0, bc = 0;                                   // the bit reader
  const bits = (n) => { while (bc < n) { bb |= (src[p++] | 0) << bc; bc += 8; } const v = bb & ((1 << n) - 1); bb >>>= n; bc -= n; return v; };
  const decode = (lengths) => {                                    // a canonical Huffman code from a table of bit lengths
    let max = 0; for (let i = 0; i < lengths.length; i++) if (lengths[i] > max) max = lengths[i];
    const count = new Array(max + 1).fill(0); for (let i = 0; i < lengths.length; i++) if (lengths[i]) count[lengths[i]]++;
    const offs = new Array(max + 2).fill(0); for (let i = 1; i <= max; i++) offs[i + 1] = offs[i] + count[i];
    const syms = new Array(offs[max + 1]);
    for (let i = 0; i < lengths.length; i++) if (lengths[i]) syms[offs[lengths[i]]++] = i;
    return { counts: count, symbols: syms };
  };
  const fromCode = (h) => {
    // the canonical Huffman decode of RFC 1951 (zlib's [inflate.c] inflate): code starts at the first code of
    // the first length; for each length the codes run from first to first + count[len] - 1, and the next length's
    // first is (first + count[len]) << 1. The bits of a code arrive most significant first.
    let code = 0, first = 0, index = 0;
    for (let len = 1; len < h.counts.length; len++) {
      code = (code << 1) | bits(1);
      const count = h.counts[len];
      if (code < first + count) return h.symbols[index + (code - first)];
      index += count; first = (first + count) << 1;
    }
    throw new Error("bad Huffman code");
  };
  const LEN = [3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258];
  const LEXT = [0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0];
  const DIST = [1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577];
  const DEXT = [0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13];
  for (;;) {
    const last = bits(1), type = bits(2);
    if (type === 0) {                                              // stored: the rest of the byte, then a length
      bb = 0; bc = 0; const len = src[p] | (src[p + 1] << 8); p += 4;
      for (let i = 0; i < len; i++) out.push(src[p++]); outLen += len; if (last) break; continue;
    }
    let litLens, distLens;
    if (type === 1) {
      // the fixed Huffman code of RFC 1951 3.2.6: 0-143 = 8 bits, 144-255 = 9, 256-279 = 7, 280-287 = 8
      litLens = new Array(288).fill(8); for (let i = 144; i < 256; i++) litLens[i] = 9; for (let i = 256; i < 280; i++) litLens[i] = 7;
      distLens = new Array(32).fill(5);
    }
    else {
      const hlit = bits(5) + 257, hdist = bits(5) + 1, hclen = bits(4) + 4;
      const order = [16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15];
      const clLens = new Array(19).fill(0); for (let i = 0; i < hclen; i++) clLens[order[i]] = bits(3);
      const cl = decode(clLens); const lens = new Array(hlit + hdist).fill(0);
      for (let i = 0; i < hlit + hdist;) {
        const sym = fromCode(cl);
        if (sym < 16) lens[i++] = sym;
        else if (sym === 16) { const prev = lens[i - 1], n = bits(2) + 3; for (let k = 0; k < n; k++) lens[i++] = prev; }
        else if (sym === 17) { const n = bits(3) + 3; i += n; }
        else { const n = bits(7) + 11; i += n; }
      }
      litLens = lens.slice(0, hlit); distLens = lens.slice(hlit);
    }
    const lh = decode(litLens), dh = decode(distLens);
    for (;;) {
      const sym = fromCode(lh);
      if (sym < 256) { out.push(sym); outLen++; continue; }
      if (sym === 256) break;
      const li = sym - 257, len = LEN[li] + bits(LEXT[li]);
      const di = fromCode(dh), dist = DIST[di] + bits(DEXT[di]);
      for (let k = 0; k < len; k++) { const b = out[outLen - dist]; out.push(b); outLen++; }
    }
    if (last) break;
  }
  const all = new Uint8Array(outLen); for (let i = 0; i < outLen; i++) all[i] = out[i];
  return all;
}

// a tar: 512-byte headers, name at 0..100, size in octal at 124..136, type at 156, data after; the entries that
// a tar: 512-byte headers; the entries a SnowBoard / Anemone theme has are sorted into what they replace:
//   IconBundles/<bundle id>-large.png (or @3x / @2x / .png)  -> an app's icon, by its bundle id
//   Bundles/<bundle id>/<name>.png                           -> an image of a bundle (Settings and its frameworks)
//   the image names at the top (AppIcon@3x.png, Dock@3x.png, ...) -> the general images
// GNU long names ('L') and PAX headers ('x', path=) are honoured, as tar makes them for long paths.
function imagesFromTar(tar) {
  const images = {}, icons = {}, bundles = {};
  let p = 0, n = 0, longName = null;
  while (p + 512 <= tar.length) {
    const name = latin1(tar, p, p + 100).replace(/\0.*$/, "");
    if (!name) break;
    const size = parseInt(latin1(tar, p + 124, p + 136).trim() || "0", 8) || 0;
    const type = tar[p + 156];
    const prefix = latin1(tar, p + 345, p + 500).replace(/\0.*$/, "");
    let full = (prefix ? prefix + "/" + name : name);
    p += 512;
    if (type === 0x4c) {                                // 'L': the name of the next entry, in the data
      longName = latin1(tar, p, p + size).replace(/\0.*$/, "");
    } else if (type === 0x78 || type === 0x67) {        // 'x' / 'g': PAX attributes, path=
      const t = latin1(tar, p, p + size), m = /(?:^|\n)\d+ path=([^\n]+)\n/.exec(t); if (m) longName = m[1];
    } else if (type === 0 || type === 48) {
      if (longName) full = longName;
      const base = full.split("/").pop(), dir = full.replace(/^\.\//, "");
      if (IMAGE_NAME.test(base) && size > 0 && size < 8 * 1024 * 1024) {
        const b64 = base64OfBytes(tar, p, Math.min(tar.length, p + size));
        if (/IconBundles\//i.test(dir)) {
          const id = base.replace(/@\dx\.png$/i, "").replace(/-large(?:@\dx)?\.png$/i, "").replace(/\.png$/i, "");
          // a -large / @3x image wins over a @2x / plain one of the same id
          if (id && (!icons[id] || /-large|@3x/i.test(base))) { icons[id] = b64; n++; }
        } else if (/\/Bundles\/[^\/]+\//i.test(dir)) {
          const m = /\/Bundles\/([^\/]+)\/(.+)$/i.exec(dir);
          if (m) { const key = m[1] + "/" + base.replace(/@\dx\.png$/i, ".png"); if (!bundles[key]) { bundles[key] = b64; n++; } }
        } else if (THEME_IMAGE.test(base) && !images[base]) {
          images[base] = b64; n++;
        }
      }
    }
    if (type !== 0x4c && type !== 0x78 && type !== 0x67) longName = null;
    p += Math.ceil(size / 512) * 512;
  }
  log("SnowBoard: .deb: " + n + " image(s): " + Object.keys(icons).length + " app icon(s), " + Object.keys(bundles).length + " bundle image(s)");
  return { images: images, icons: icons, bundles: bundles };
}

// ---------------------------------------------------------------- xz / LZMA2 (data.tar.xz), in plain JavaScript
// The .xz container around one LZMA2 stream; the decoder is the one of xz-utils (its tables and state machine),
// written out for a script. Only what a data.tar.xz needs: a single block, the LZMA2 filter, no BCJ or delta
// filter. Returns the tar's bytes, or null.
function xzDecompress(src) {
  try {
    if (!(src[0] === 0xfd && src[1] === 0x37 && src[2] === 0x7a && src[3] === 0x58)) return null;
    const check = (src[6] & 0x0f), checkSize = [0, 4, 4, 4, 8, 8, 8, 16, 16, 16, 32, 32, 32, 64, 64, 0][check] || 0;
    const out = []; let outLen = 0;
    let p = 12;                                      // 6 bytes of magic + 2 of flags + 4 of CRC32
    while (p < src.length) {
      if (src[p] === 0) break;                       // the index: the end of the blocks
      // the block header size is one byte: (the byte + 1) * 4 - it includes itself and the CRC32 at its end
      const headerSize = (src[p] + 1) * 4, headerStart = p + 1;
      // block header: flags (filter count - 1 in the low two bits; 0x40 = a compressed size follows, 0x80 = an
      // uncompressed size follows - each a varint), then the filters (id, props size, props), padding, CRC32
      const flags = src[headerStart]; const nf = (flags & 0x03) + 1;
      let hp = headerStart + 1, dictProp = 0;
      if (flags & 0x40) { const cs = readVarint(src, hp); if (!cs) return null; hp += cs.bytes; }
      if (flags & 0x80) { const us = readVarint(src, hp); if (!us) return null; hp += us.bytes; }
      for (let f = 0; f < nf; f++) {
        const id = readVarint(src, hp); if (!id) return null; hp += id.bytes;
        const ps = readVarint(src, hp); if (!ps) return null; hp += ps.bytes;   // props size
        if (id.value === 0x21 && ps.value === 1) dictProp = src[hp];
        hp += ps.value;
      }
      p = p + headerSize;                            // the compressed data starts after the header (with its CRC in it)
      const r = lzma2Decode(src, p, dictProp);
      if (!r) { log("SnowBoard: xz: block could not be decoded"); return null; }
      out.push(r.out); outLen += r.out.length;
      p = r.end + checkSize;                         // then the block's check
    }
    const all = new Uint8Array(outLen); let o = 0; for (const c of out) { all.set(c, o); o += c.length; }
    return all;
  } catch (e) { log("SnowBoard: xz: " + e); return null; }
}
function readVarint(b, p) { let v = 0, sh = 0, n = 0; for (let i = 0; i < 9; i++) { const c = b[p + i]; if (c === undefined) return null; v += (c & 0x7f) * Math.pow(2, sh); sh += 7; n++; if (!(c & 0x80)) return { value: v, bytes: n }; } return null; }

// LZMA2 as xz uses it for a block: a sequence of chunks
//   0x00                      end of the stream (and of the block's data)
//   0x01 / 0x02               uncompressed data (0x01: reset the dictionary) - 2 bytes of size
//   0x80..0xFF                LZMA: bits 4-0 give the top of the unpacked size (for 0xC0 and above), bit 5-6 the reset
//       0x80..0x9F            reset the state, a new "props" byte (lc / lp / pb) follows
//       0xE0..0xFF            reset everything (dictionary too)
// then: unpacked size (16 bits), compressed size (16 bits), data
function lzma2Decode(src, start, dictProp) {
  const dictSize = dictProp >= 40 ? 0xFFFFFFFF : (2 | (dictProp & 1)) << ((dictProp >> 1) + 11);
  const ringSize = Math.min(dictSize, 1 << 24);     // 16 MB is enough for a tar of a theme
  const ring = new Uint8Array(ringSize); let rpos = 0;
  const out = []; let outLen = 0;
  let posTotal = 0;                                  // bytes decoded since the dictionary was reset (for the posState)
  let p = start, lc = 3, lp = 0, pb = 2, state = 0, rep0 = 0, rep1 = 0, rep2 = 0, rep3 = 0;
  let probs = null;

  function makeProbs() {
    const kNumLenToPosStates = 4, kNumAlignBits = 4, kEndPosModelIndex = 14, kNumFullDistances = 1 << (kEndPosModelIndex >> 1);
    probs = {
      lit: new Uint16Array(0x300 * (1 << (lc + lp))).fill(1024),
      isMatch: new Uint16Array(12 * 16).fill(1024), isRep: new Uint16Array(12).fill(1024),
      isRepG0: new Uint16Array(12).fill(1024), isRepG1: new Uint16Array(12).fill(1024), isRepG2: new Uint16Array(12).fill(1024),
      isRep0Long: new Uint16Array(12 * 16).fill(1024),
      posSlot: new Uint16Array(kNumLenToPosStates * 64).fill(1024),
      specPos: new Uint16Array(kNumFullDistances - kEndPosModelIndex + 8).fill(1024),
      align: new Uint16Array(1 << kNumAlignBits).fill(1024),
      len: new Uint16Array(2 + 128 + 128 + 256).fill(1024),          // the length coder: choices, low, mid, high
      repLen: new Uint16Array(2 + 128 + 128 + 256).fill(1024),        // the same, for the repeated distances
    };
  }
  // one LZMA chunk: a range decoder over the chunk's bytes
  function rangeDecode(data, dataLen, outLimit, outChunks, posBase) {
    const rc = { pos: 1, range: 0xFFFFFFFF, code: 0 };
    for (let i = 0; i < 4; i++) rc.code = ((rc.code * 256) + (data[rc.pos++] | 0)) >>> 0;
    const norm = () => { if (rc.range < 0x01000000) { rc.range = (rc.range * 256) >>> 0; rc.code = ((rc.code * 256) + (rc.pos < dataLen ? (data[rc.pos++] | 0) : 0)) >>> 0; } };
    const bit = (arr, i) => { const pr = arr[i]; const bound = (rc.range >>> 11) * pr; let b;
      if (rc.code < bound) { rc.range = bound; arr[i] = pr + ((2048 - pr) >>> 5); b = 0; } else { rc.range = (rc.range - bound) >>> 0; rc.code = (rc.code - bound) >>> 0; arr[i] = pr - (pr >>> 5); b = 1; }
      norm(); return b; };
    const bittree = (arr, base, bits) => { let sym = 1; for (let i = 0; i < bits; i++) sym = (sym << 1) | bit(arr, base + sym); return sym - (1 << bits); };
    const bittreeRev = (arr, base, bits) => { let sym = 1, r = 0; for (let i = 0; i < bits; i++) { const b = bit(arr, base + sym); sym = (sym << 1) | b; r |= b << i; } return r; };
    const direct = (n) => { let r = 0; for (let i = 0; i < n; i++) { rc.range >>>= 1; let b = 0; if (rc.code >= rc.range) { rc.code = (rc.code - rc.range) >>> 0; b = 1; } norm(); r = (r * 2 + b) >>> 0; } return r; };
    const lenDecode = (arr, base, posState) => {
      // the LZMA length coder: choice (1 bit), then choice2 (1 bit) whether the length is in the "low" (2-9) or
      // "mid" (10-17) bittree of the pos state, else the "high" bittree (18-273) of 8 bits
      const b0 = 2 + (posState << 3);                // low: 16 pos states * 8 entries from base + 2
      const b1 = 2 + 128 + (posState << 3);          // mid: 16 pos states * 8 entries from base + 130
      if (!bit(arr, base)) return bittree(arr, base + b0, 3);
      if (!bit(arr, base + 1)) return 8 + bittree(arr, base + b1, 3);
      return 16 + bittree(arr, base + 258, 8);       // high: 256 entries from base + 2 + 128 + 128
    };
    const posMask = (1 << pb) - 1;
    let limit = outLimit, done = 0, curChunk = [];
    const put = (b) => { ring[rpos] = b; rpos = (rpos + 1) & (ringSize - 1); };
    const get = (dist) => ring[(rpos - dist - 1) & (ringSize - 1)];
    while (done < limit) {
      const posState = (posBase + done) & posMask;
      if (!bit(probs.isMatch, (state << 4) + posState)) {
        // literal: the context is the previous byte's top bits (lc / lp), the bittree over the literal probabilities
        const prev = (posBase + done) > 0 ? ring[(rpos - 1) & (ringSize - 1)] : 0;
        const litCtx = (((posBase + done) & ((1 << lp) - 1)) << lc) + (prev >> (8 - lc));
        const base = 0x300 * litCtx;
        let sym = 1;
        if (state >= 7) { let matchByte = get(rep0); do { const mbit = (matchByte >>> 7) & 1; matchByte <<= 1; const b = bit(probs.lit, base + 0x100 + (mbit << 8) + sym); sym = (sym << 1) | b; if (b !== mbit) break; } while (sym < 0x100); }
        while (sym < 0x100) sym = (sym << 1) | bit(probs.lit, base + sym);
        const b = sym & 0xff; put(b); curChunk.push(b); done++;
        state = state < 4 ? 0 : state < 10 ? state - 3 : state - 6;
      } else {
        let len;
        if (bit(probs.isRep, state)) {
          if (!bit(probs.isRepG0, state)) {
            if (!bit(probs.isRep0Long, (state << 4) + posState)) { state = state < 7 ? 9 : 11; const b = get(rep0); put(b); curChunk.push(b); done++; continue; }
          } else { let d;
            if (!bit(probs.isRepG1, state)) d = rep1; else { if (!bit(probs.isRepG2, state)) d = rep2; else { d = rep3; rep3 = rep2; } rep2 = rep1; } rep1 = rep0; rep0 = d; }
          len = lenDecode(probs.repLen, 0, posState) + 2;
          state = state < 7 ? 8 : 11;
        } else {
          rep3 = rep2; rep2 = rep1; rep1 = rep0;
          len = lenDecode(probs.len, 0, posState) + 2;
          state = state < 7 ? 7 : 10;
          const lenState = len - 2 < 4 ? len - 2 : 3;
          const slot = bittree(probs.posSlot, lenState * 64, 6);
          if (slot < 4) rep0 = slot;
          else { const nd = (slot >> 1) - 1; rep0 = (2 | (slot & 1)) << nd;
            if (slot < 14) rep0 += bittreeRev(probs.specPos, rep0 - slot - 1, nd); else { rep0 += direct(nd - 4) << 4; rep0 += bittreeRev(probs.align, 0, 4); } }
          if (rep0 < 0) break;                        // the end marker (rep0 = 0xFFFFFFFF, as -1 in 32-bit arithmetic)
        }
        for (let i = 0; i < len && done < limit; i++) { const b = get(rep0); put(b); curChunk.push(b); done++; }
      }
      if (curChunk.length > 65536) { for (let i = 0; i < curChunk.length; i += 65536) outChunks.push(new Uint8Array(curChunk.slice(i, i + 65536))); curChunk = []; }
    }
    if (curChunk.length) outChunks.push(new Uint8Array(curChunk));
    return { read: rc.pos, out: done };
  }
  while (p < src.length) {
    const c = src[p++];
    if (c === 0x00) break;                            // end of the LZMA2 stream: this is where the block's data ends
    // the dictionary is reset by control >= 0xE0 and by an uncompressed chunk of control 0x01 (liblzma's rule);
    // after it the next LZMA chunk must carry properties (control >= 0xC0)
    if (c >= 0xE0 || c === 0x01) { ring.fill(0); rpos = 0; state = 0; rep0 = rep1 = rep2 = rep3 = 0; posTotal = 0; probs = null; }
    if (c === 0x01 || c === 0x02) {
      const len = (src[p] << 8) | src[p + 1]; p += 2;
      const d = src.subarray(p, p + len); p += len;
      for (let i = 0; i < d.length; i++) { ring[rpos] = d[i]; rpos = (rpos + 1) & (ringSize - 1); }
      out.push(d); outLen += d.length; posTotal += len;
      continue;
    }
    if (c < 0x80) { log("SnowBoard: xz: bad LZMA2 control byte " + c); return null; }
    const u16 = (src[p] << 8) | src[p + 1], c16 = (src[p + 2] << 8) | src[p + 3]; p += 4;
    // an LZMA chunk: the high five bits of the unpacked size come from the control byte; both sizes are stored
    // minus one (liblzma's lzma2_decoder.c: uncompressed_size = ((control & 0x1F) << 16) + u16 + 1)
    const unpacked = ((c & 0x1F) << 16) + u16 + 1, compressed = c16 + 1;
    if (c >= 0xC0) {
      // new properties (a new lc / lp / pb byte), which also resets the state, the distances and the probability models
      const pr = src[p++]; lc = pr % 9; lp = Math.floor((pr / 9) % 5); pb = Math.floor(pr / 45);
      state = 0; rep0 = rep1 = rep2 = rep3 = 0; probs = null;
    } else if (c >= 0xA0) {
      state = 0; rep0 = rep1 = rep2 = rep3 = 0; probs = null;      // state reset, the properties stay
    }
    if (probs === null) makeProbs();
    const data = src.subarray(p, p + compressed); p += compressed;
    const chunks = [];
    const r = rangeDecode(data, compressed, unpacked, chunks, posTotal);
    if (r.out !== unpacked) { log("SnowBoard: xz: chunk size " + r.out + " != " + unpacked); return null; }
    posTotal += unpacked;
    for (const ch of chunks) { out.push(ch); outLen += ch.length; }
  }
  const all = new Uint8Array(outLen); let o = 0; for (const c of out) { all.set(c, o); o += c.length; }
  return { out: all, end: p };
}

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
  if (loading) return;
  // a .deb of a theme (its bytes pasted, or its address) wins over the folder
  const debPasted = prefStr("themeDeb").trim(), debURL = prefStr("themeDebURL").trim();
  if (debPasted.length > 64 || debURL) {
    loading = true;
    // the unpacking is synchronous and can take a second on a big package: off the hook
    after(0, () => { try { loadFromDeb(debURL); } finally { loading = false; } });
    return;
  }
  const url = prefStr("themeURL").trim();
  if (!url) { log("SnowBoard: no theme URL"); return; }
  loading = true;
  pendingBase = url.replace(/\/+$/, "/");
  pendingNames = null;
  // off the hook: the fetch is synchronous NSData and a theme is tens of files (a few hundred ms each)
  after(0, () => { if (loading) spill(400); });
}
function loadFromDeb(debURL) {
  try {
    const got = readDebImages();
    if (!got) { log("SnowBoard: .deb: no theme in it"); return; }
    const g = got.images || {}, ic = got.icons || {}, bu = got.bundles || {};
    const total = Object.keys(g).length + Object.keys(ic).length + Object.keys(bu).length;
    if (!total) { log("SnowBoard: .deb: no theme images in it"); return; }
    for (const k in g) images[k] = g[k];
    for (const k in ic) themeIcons[k] = ic[k];       // IconBundles/<bundle id>-large.png: an app's icon by id
    for (const k in bu) themeBundles[k] = bu[k];
    themeName = (debURL.split("/").filter(Boolean).pop() || "theme.deb").replace(/\.[^.]+$/, "") || "theme.deb";
    themeLog = total + " image(s) from .deb";
    log("SnowBoard: theme " + themeName + ": " + total + " image(s) from the .deb");
    applyAll(true); renderPreview();
  } catch (e) { log("SnowBoard: .deb: " + e); }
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
// the bundle id of the app an SBIconView shows (SBLeafIcon's -leafIdentifier; SBIcon's -bundleIdentifier /
// -applicationBundleID in newer systems; -identifier as a last try)
function iconIdOf(iconView) {
  try {
    const icon = iconView.call("icon");
    if (icon) for (const sel of ["leafIdentifier", "bundleIdentifier", "applicationBundleID", "identifier"]) {
      try { if (hasMethod(icon, sel)) { const v = icon.call(sel); if (v) return String(v); } } catch (e) {}
    }
  } catch (e) {}
  return "";
}
function themeImageFor(iconView) {
  if (isFolderView(iconView)) return themeImage("FolderIcon@3x.png") || themeImage("FolderIcon@2x.png") || themeImage("AppIcon@3x.png");
  // a real SnowBoard theme puts each app's icon in IconBundles/<bundle id>-large.png: that one first
  const id = iconIdOf(iconView);
  if (id && themeIcons[id]) return themeIcons[id];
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

// ---------------------------------------------------------------- the icons' corners
// Every SBIconView is a view of a rounded square: its icon image view sits inside it, and on iOS 18+ a mask view
// (SBIconMaskImageView, the shape of the icon) is laid over it. The radius the user asks for goes on the layers of
// both (cornerRadius + masksToBounds), so the parts of an icon image that reach past the rounded square are cut
// and the mask takes the same shape. The values the views had are kept, to put them back when the setting is 0 or
// the tweak is switched off. SBIconView itself is left alone (its layer also carries the selection, the badge and
// the press-scale animation).
function cornersFor(iconView) {
  let key = "";
  try { key = String(iconView.call("hash")); } catch (e) {}
  if (!key) return null;
  return key;
}
// the layers of an icon view whose shape can be set: the image's (its contents are the icon) and any mask view's
function cornerTargets(iconView) {
  const out = [];
  const iv = iconImageLayerOf(iconView);
  if (iv) out.push(iv);
  for (const s of subviewsOf(iconView)) if (classOf(s).indexOf("Mask") >= 0) out.push(s);
  return out;
}
function applyCorners(iconView) {
  const radius = cornerRadius();
  const key = cornersFor(iconView); if (!key) return;
  const targets = cornerTargets(iconView); if (!targets.length) return;
  let c = corners[key];
  if (!c) c = corners[key] = { layers: [], radius: -1, set: {} };
  if (c.radius === radius) return;
  try {
    for (const t of targets) {
      const layer = t.layer();
      const id = String(t.call("hash"));
      if (!c.set[id]) {
        let prev = { corner: 0, masks: false };
        try { prev = { corner: Number(layer.call("cornerRadius")) || 0, masks: !!layer.call("masksToBounds") }; } catch (e) {}
        c.set[id] = { layer: layer, corner: prev.corner, masks: prev.masks };
      }
      if (radius <= 0) {
        layer.call("setCornerRadius:", c.set[id].corner);
        layer.call("setMasksToBounds:", c.set[id].masks);
      } else {
        layer.call("setCornerRadius:", radius);
        layer.call("setMasksToBounds:", true);
      }
    }
    c.radius = radius;
  } catch (e) { log("SnowBoard: corner: " + e); }
}
// the layer the icon's picture is drawn in: the icon image view's own layer (a UIImageView's image is its layer's
// contents), not the container's
function iconImageLayerOf(iconView) {
  let iv = null;
  try { if (iconView.call("respondsToSelector:", "iconImageView")) iv = iconView.call("iconImageView"); } catch (e) {}
  if (!iv) for (const s of subviewsOf(iconView)) if (classOf(s).indexOf("SBIconImageView") >= 0) { iv = s; break; }
  if (!iv) return null;
  try {
    if (iv.call("respondsToSelector:", "imageView")) { const x = iv.call("imageView"); if (x) return x; }
    if (iv.call("respondsToSelector:", "addImageView")) { const x = iv.call("addImageView"); if (x) return x; }
  } catch (e) {}
  return iv;
}
function restoreCorners() {
  for (const k in corners) {
    const c = corners[k];
    if (c && c.set) for (const id in c.set) {
      const s = c.set[id];
      try { s.layer.call("setCornerRadius:", s.corner); s.layer.call("setMasksToBounds:", s.masks); } catch (e) {}
    }
    delete corners[k];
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
  if (prefBool("roundCorners")) {
    for (const v of views("SBIconView") || []) {
      try { if (force || v.call("window")) applyCorners(v); } catch (e) {}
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
  restoreCorners();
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
    // a theme of IconBundles (a .deb): its first app icons are the tiles
    if (n === 0) for (const id of Object.keys(themeIcons).slice(0, 6)) {
      const tile = makeTile(id.split(".").pop(), themeIcons[id]);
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
  if (!prefBool("roundCorners")) restoreCorners();     // the switch went off: the icon layers back as they were
  schedule(); renderPreview();
});
onSwitch(state => {
  active = !!state;
  if (active) { if (!Object.keys(images).length) loadTheme(); schedule(); renderPreview(); }
  else { restoreAll(); renderPreview(); }
});

log("SnowBoard started on " + device.model + " iOS " + device.system + " (" + device.width + "x" + device.height + ")");
loadTheme();
