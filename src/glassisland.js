// ======================================================================
// GlassIsland v1.2.5 for jinsb (iOS 27.0 - 27.2.x)
// Fixes from live v1.2.2 log & screenshots:
//   - Confirmed UIGlassEffect=true on iOS 27.2
//   - Confirmed _SBSystemAperturePlatterView does not exist; real view is
//     _SBSystemApertureContentBorderView (370x197 opaque=true)
//   - Stops inserting UIGlassEffect into SAUIElementView (fixes clipped
//     progress bar / controls inside the expanded music player)
//   - Clears _SBSystemApertureContentBorderView opaque black background
//   - Logs SBSystemApertureContainerView superview and layer sublayers
//     once on expand to spot any remaining black shape layer
//   - Plain ASCII only, hooks install immediately
// ======================================================================

const GI_BLUR_TAG = 170027001;
const GI_DEFAULT_ALPHA = 0.18;
const GI_DEFAULT_BORDER = 0.65;
const GI_DEFAULT_GLOW = 0.85;

let giEnabled = true;
let giHooksInstalled = false;
let giGlowActive = false;
let giUsingNativeGlass = null;
let giDumpedExpanded = false;

const GI_APP_COLORS = {
  "telegram": [0.16, 0.65, 0.96],
  "telegraph": [0.16, 0.65, 0.96],
  "swiftgram": [0.22, 0.70, 0.98],
  "messages": [0.20, 0.84, 0.40],
  "mobilesms": [0.20, 0.84, 0.40],
  "whatsapp": [0.15, 0.80, 0.42],
  "youtube": [1.00, 0.18, 0.22],
  "music": [0.98, 0.24, 0.36],
  "spotify": [0.12, 0.84, 0.38],
  "gmail": [0.92, 0.26, 0.21],
  "mail": [0.10, 0.52, 0.98],
  "instagram": [0.88, 0.22, 0.52],
  "tiktok": [0.00, 0.92, 0.88],
  "safari": [0.12, 0.58, 0.98],
  "discord": [0.35, 0.40, 0.95],
  "notes": [0.98, 0.78, 0.16],
  "ozon": [0.00, 0.36, 1.00],
  "wildberries": [0.76, 0.14, 0.84],
  "chatgpt": [0.10, 0.76, 0.58]
};

function giLog(msg) { log("[GlassIsland] " + msg); }
function giCls(name) { try { return cls(name) || null; } catch (e) { return null; } }
function giNum(v, d) { const n = Number(v); return isFinite(n) ? n : d; }
function giClamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

function giMsg(obj, sel, args) {
  if (!obj) return null;
  const a = args || [];
  const stem = sel.split(":").filter(function (s) { return s.length > 0; }).join("_");
  const order = sel.indexOf(":") < 0 ? [sel, stem + "_"] : [stem + "_", sel];
  for (let i = 0; i < order.length; i++) {
    const m = obj[order[i]];
    if (typeof m === "function") { try { return m.apply(obj, a); } catch (e) {} }
  }
  try {
    const c = obj.call;
    if (typeof c === "function") return c.apply(obj, [sel].concat(a));
  } catch (e) {}
  return null;
}

function giClassName(obj) {
  if (!obj) return "nil";
  try {
    const desc = String(giMsg(obj, "description") || "");
    return desc.split(":")[0].replace("<", "").trim() || "Unknown";
  } catch (e) {
    return "Unknown";
  }
}

function giSizeStr(view) {
  const b = giMsg(view, "bounds");
  if (!b || b.length < 4) return "?";
  return Math.round(giNum(b[2], 0)) + "x" + Math.round(giNum(b[3], 0));
}

function giWhite(w, a) {
  return giMsg(giCls("UIColor"), "colorWithWhite:alpha:", [w, a]);
}

function giClear() {
  return giMsg(giCls("UIColor"), "clearColor");
}

function giRGB(r, g, b, a) {
  return giMsg(giCls("UIColor"), "colorWithRed:green:blue:alpha:", [r, g, b, a]);
}

function giCGColor(uiColor) {
  return uiColor ? giMsg(uiColor, "CGColor") : null;
}

function giPrefs() {
  return {
    glassAlpha: giClamp(giNum(pref("glassAlpha"), GI_DEFAULT_ALPHA), 0.05, 0.75),
    borderWidth: giClamp(giNum(pref("borderWidth"), GI_DEFAULT_BORDER), 0.0, 2.5),
    glowEnabled: pref("glowEnabled") !== false,
    glowStrength: giClamp(giNum(pref("glowStrength"), GI_DEFAULT_GLOW), 0.2, 1.0),
    showInIsland: pref("showInIsland") !== false,
    compactBanners: pref("compactBanners") !== false
  };
}

function giColorForText(text) {
  const s = String(text || "").toLowerCase();
  const keys = Object.keys(GI_APP_COLORS);
  for (let i = 0; i < keys.length; i++) {
    if (s.indexOf(keys[i]) >= 0) return GI_APP_COLORS[keys[i]];
  }
  return [0.65, 0.82, 1.0];
}

function giFindGlassView(view) {
  const subs = giMsg(view, "subviews");
  if (!Array.isArray(subs)) return null;
  for (let i = 0; i < subs.length; i++) {
    if (giNum(giMsg(subs[i], "tag"), 0) === GI_BLUR_TAG) {
      return subs[i];
    }
  }
  return null;
}

function giRemoveGlassBackdrop(view) {
  try {
    const existing = giFindGlassView(view);
    if (existing) {
      giMsg(existing, "setHidden:", [true]);
      giMsg(existing, "removeFromSuperview");
    }
    // The glass may now sit inside one of the direct subviews (INNER[1]): take it out there too,
    // so a collapsed island leaves no dark blob behind.
    const subs = giMsg(view, "subviews");
    if (Array.isArray(subs)) {
      for (let i = 0; i < subs.length; i++) {
        const inner = subs[i];
        if (!inner) continue;
        const inGlass = giFindGlassView(inner);
        if (inGlass) {
          giMsg(inGlass, "setHidden:", [true]);
          giMsg(inGlass, "removeFromSuperview");
        }
      }
    }
  } catch (e) {}
}

// Clear every background that paints the expanded island's black fill: the container, the two direct
// subviews (393x207 and 370x197), and the content border view.
function giClearIslandBackgrounds(view) {
  if (!view) return;
  try {
    const clear = giClear();

    function clearView(v) {
      if (!v) return;
      giMsg(v, "setOpaque:", [false]);
      giMsg(v, "setBackgroundColor:", [clear]);
      const l = giMsg(v, "layer");
      if (l) {
        giMsg(l, "setBackgroundColor:", [null]);
        giMsg(l, "setOpaque:", [false]);
      }
    }

    clearView(view);
    const subs = giMsg(view, "subviews");
    if (Array.isArray(subs)) {
      for (let i = 0; i < Math.min(subs.length, 2); i++) {
        if (giNum(giMsg(subs[i], "tag"), 0) === GI_BLUR_TAG) continue;
        clearView(subs[i]);
      }
    }
    const borders = views("_SBSystemApertureContentBorderView") || [];
    for (let i = 0; i < borders.length; i++) clearView(borders[i]);
  } catch (e) {}
}

// A repeat 0.15 s later, once per expansion: SpringBoard repaints its black fill after the animation.
let giClearQueued = false;
let giClearQueuedAt = 0;
function giScheduleClear(view) {
  const now = Date.now();
  if (giClearQueued && now - giClearQueuedAt < 1500) return;
  giClearQueued = true;
  giClearQueuedAt = now;
  after(0.15, function () { if (giEnabled) giClearIslandBackgrounds(view); });
}

function giDumpLayerOnce(label, view) {
  try {
    const layer = giMsg(view, "layer");
    if (!layer) return;
    const bg = giMsg(layer, "backgroundColor");
    const sublayers = giMsg(layer, "sublayers");
    let parts = [];
    if (Array.isArray(sublayers)) {
      const max = Math.min(sublayers.length, 6);
      for (let i = 0; i < max; i++) {
        parts.push(giClassName(sublayers[i]));
      }
    }
    giLog("LAYER " + label + " cls=" + giClassName(layer) + " hasBg=" + !!bg + " subs=[" + parts.join(",") + "]");
  } catch (e) {}
}

// The short class name of an object: the description's part before the first ':' (or the address).
function giClsShort(obj) {
  if (!obj) return "nil";
  try {
    const d = String(giMsg(obj, "description") || "");
    let s = d;
    const i = s.indexOf(":");
    if (i > 0) s = s.substring(0, i);
    s = s.replace("<", "").replace(">", "").trim();
    if (!s) return "Unknown";
    return s;
  } catch (e) { return "Unknown"; }
}

// A list of the classes of up to max entries of a subview / sublayer list, comma separated.
function giSubNames(list, max) {
  let parts = [];
  if (!Array.isArray(list)) return "";
  const n = Math.min(list.length, max || 6);
  for (let i = 0; i < n; i++) parts.push(giClsShort(list[i]));
  return parts.join(",");
}

// Every window of the app (or the active scene's) whose class or description says it is part of
// the aperture / island / status bar: the window that may paint the black area behind the island.
function giDumpWindows() {
  try {
    const appCls = giCls("UIApplication");
    const app = appCls ? giMsg(appCls, "sharedApplication") : null;
    if (!app) { giLog("WIN none (no UIApplication)"); return; }

    let wins = [];
    const scenes = giMsg(app, "connectedScenes");
    if (Array.isArray(scenes)) {
      for (let s = 0; s < scenes.length; s++) {
        const ws = giMsg(scenes[s], "windows");
        if (Array.isArray(ws)) {
          for (let i = 0; i < ws.length; i++) wins.push(ws[i]);
        }
      }
    }
    if (!wins.length) {
      const wl = giMsg(app, "windows");
      if (Array.isArray(wl)) wins = wl;
    }

    let seen = 0;
    for (let i = 0; i < wins.length; i++) {
      const w = wins[i];
      if (!w) continue;
      const cls = giClsShort(w);
      const desc = String(giMsg(w, "description") || "");
      const hit = cls.indexOf("Aperture") >= 0 || cls.indexOf("Island") >= 0 ||
        cls.indexOf("SystemAperture") >= 0 || cls.indexOf("StatusBar") >= 0 ||
        desc.indexOf("Aperture") >= 0 || desc.indexOf("Island") >= 0 ||
        desc.indexOf("SystemAperture") >= 0 || desc.indexOf("StatusBar") >= 0;
      if (!hit) continue;
      const subs = giMsg(w, "subviews");
      giLog("WIN " + cls + " " + giSizeStr(w) +
        " level=" + giNum(giMsg(w, "windowLevel"), 0) +
        " hidden=" + !!giMsg(w, "isHidden") +
        " subs=[" + giSubNames(subs, 6) + "]");
      seen++;
    }
    if (!seen) giLog("WIN none matched (" + wins.length + " window(s))");
  } catch (e) {
    giLog("WIN err: " + e);
  }
}

// The description of a view's background color, as the log shows it ("nil" when there is none).
function giBgDesc(view) {
  try {
    return String(giMsg(giMsg(view, "backgroundColor"), "description") || "nil");
  } catch (e) {
    return "nil";
  }
}

// The direct subviews of the expanded island: which one is opaque or paints a background of its own.
function giDumpInnerViews(view) {
  try {
    const subs = giMsg(view, "subviews");
    if (!Array.isArray(subs)) return;
    const limit = Math.min(subs.length, 4);
    for (let i = 0; i < limit; i++) {
      const sub = subs[i];
      if (!sub) continue;
      const layer = giMsg(sub, "layer");
      const before = giBgDesc(sub);
      giLog("INNER[" + i + "] " + giClsShort(sub) + " " + giSizeStr(sub) +
        " bg=" + !!giMsg(sub, "backgroundColor") +
        " layerBg=" + !!(layer && giMsg(layer, "backgroundColor")) +
        " hasContents=" + !!(layer && giMsg(layer, "contents")) +
        " hasMask=" + !!(layer && giMsg(layer, "mask")) +
        " sublayers=[" + giSubNames(layer ? giMsg(layer, "sublayers") : null, 6) + "]");
      // Clear the background right here and show what it was before and after: a black
      // UIExtendedGrayColorSpace 0 1 that comes back means SpringBoard repainted it.
      if (i < 2) {
        giMsg(sub, "setOpaque:", [false]);
        giMsg(sub, "setBackgroundColor:", [giClear()]);
        if (layer) {
          giMsg(layer, "setBackgroundColor:", [null]);
          giMsg(layer, "setOpaque:", [false]);
        }
        giLog("INNER_BG[" + i + "] before=" + before + " after=" + giBgDesc(sub) +
          " alpha=" + giNum(giMsg(sub, "alpha"), 1) +
          " hidden=" + !!giMsg(sub, "isHidden"));
      }
    }
  } catch (e) {}
}

// The SAUIElementView instances of the island: they carry the app content of the expanded player.
function giDumpElements() {
  try {
    const elems = views("SAUIElementView") || [];
    const limit = Math.min(elems.length, 3);
    for (let i = 0; i < limit; i++) {
      const e = elems[i];
      if (!e) continue;
      const layer = giMsg(e, "layer");
      giLog("ELEMENT[" + i + "] " + giClsShort(e) + " " + giSizeStr(e) +
        " bg=" + !!giMsg(e, "backgroundColor") +
        " layerBg=" + !!(layer && giMsg(layer, "backgroundColor")) +
        " subs=[" + giSubNames(giMsg(e, "subviews"), 6) + "]");
    }
  } catch (e) {}
}

function giDumpContextOnce(view) {
  if (giDumpedExpanded) return;
  giDumpedExpanded = true;
  try {
    giDumpWindows();
    giDumpLayerOnce("Container", view);
    giDumpInnerViews(view);
    giDumpElements();
    const sup = giMsg(view, "superview");
    if (sup) {
      giLog("SUPERVIEW " + giClsShort(sup) + " " + giSizeStr(sup) + " opaque=" + giMsg(sup, "isOpaque"));
      const supSubs = giMsg(sup, "subviews");
      if (Array.isArray(supSubs)) {
        const limit = Math.min(supSubs.length, 8);
        for (let i = 0; i < limit; i++) {
          const s = supSubs[i];
          giLog("  SUP_SUB " + giClsShort(s) + " " + giSizeStr(s) + " opaque=" + giMsg(s, "isOpaque"));
        }
      }
      giDumpLayerOnce("Superview", sup);
    }
    const borders = views("_SBSystemApertureContentBorderView") || [];
    for (let i = 0; i < Math.min(borders.length, 2); i++) {
      giLog("BORDER[" + i + "] " + giSizeStr(borders[i]) + " opaque=" + giMsg(borders[i], "isOpaque"));
      giDumpLayerOnce("Border" + i, borders[i]);
    }
  } catch (e) {}
}

function giClearBorderView(view) {
  if (!view) return;
  try {
    const b = giMsg(view, "bounds");
    if (!b || b.length < 4) return;
    const w = giNum(b[2], 0);
    const h = giNum(b[3], 0);
    // Only clear when expanded; leave compact Dynamic Island black
    if (w < 200 || h < 70) return;

    const clear = giClear();
    giMsg(view, "setOpaque:", [false]);
    giMsg(view, "setBackgroundColor:", [clear]);
    const layer = giMsg(view, "layer");
    if (layer) {
      giMsg(layer, "setBackgroundColor:", [null]);
      giMsg(layer, "setOpaque:", [false]);
    }
  } catch (e) {}
}

function giClearInnerOpaqueBackgrounds(view) {
  // Clear large opaque background platters up to 2 levels deep
  try {
    const clear = giClear();
    const vb = giMsg(view, "bounds");
    const vw = (vb && vb.length >= 4) ? giNum(vb[2], 0) : 0;
    const vh = (vb && vb.length >= 4) ? giNum(vb[3], 0) : 0;

    function clearLevel(parent, depth) {
      if (depth > 2) return;
      const subs = giMsg(parent, "subviews");
      if (!Array.isArray(subs)) return;
      for (let i = 0; i < subs.length; i++) {
        const sub = subs[i];
        if (!sub) continue;
        if (giNum(giMsg(sub, "tag"), 0) === GI_BLUR_TAG) continue;
        const sb = giMsg(sub, "bounds");
        if (!sb || sb.length < 4) continue;
        const sw = giNum(sb[2], 0);
        const sh = giNum(sb[3], 0);
        if (sw >= vw * 0.85 && sh >= vh * 0.85) {
          giMsg(sub, "setOpaque:", [false]);
          giMsg(sub, "setBackgroundColor:", [clear]);
          const sl = giMsg(sub, "layer");
          if (sl) {
            giMsg(sl, "setBackgroundColor:", [null]);
            giMsg(sl, "setOpaque:", [false]);
          }
          clearLevel(sub, depth + 1);
        }
      }
    }
    clearLevel(view, 1);
  } catch (e) {}
}

function giCreateGlassEffect(tintAlpha) {
  const glassCls = giCls("UIGlassEffect");
  if (glassCls) {
    const eff = giMsg(glassCls, "effectWithStyle:", [1]) ||
      giMsg(glassCls, "effectWithStyle:", [0]);
    if (eff) {
      giMsg(eff, "setTintColor:", [giWhite(0.0, tintAlpha)]);
      giMsg(eff, "setInteractive:", [false]);
      if (giUsingNativeGlass !== true) {
        giUsingNativeGlass = true;
        giLog("using native UIGlassEffect (Liquid Glass)");
      }
      return { effect: eff, nativeGlass: true };
    }
  }

  const blurCls = giCls("UIBlurEffect");
  if (blurCls) {
    const eff = giMsg(blurCls, "effectWithStyle:", [16]) ||
      giMsg(blurCls, "effectWithStyle:", [2]);
    if (eff) {
      if (giUsingNativeGlass !== false) {
        giUsingNativeGlass = false;
        giLog("UIGlassEffect unavailable, fallback to UIBlurEffect");
      }
      return { effect: eff, nativeGlass: false };
    }
  }
  return null;
}

function giEnsureGlassBackdrop(view, alpha) {
  if (!view) return;
  try {
    const bounds = giMsg(view, "bounds");
    if (!bounds || bounds.length < 4) return;
    const w = giNum(bounds[2], 0);
    const h = giNum(bounds[3], 0);
    if (w < 200 || h < 70) {
      giRemoveGlassBackdrop(view);
      return;
    }

    if (w >= 280 && h >= 120) {
      giDumpContextOnce(view);
    }

    giClearIslandBackgrounds(view);
    giScheduleClear(view);

    // The glass goes into INNER[1] (370x197) at index 0: under the two filling subviews of the
    // island the container's glass would be hidden, so it is put inside the one that shows.
    const subs0 = giMsg(view, "subviews");
    let host = view;
    if (Array.isArray(subs0) && subs0.length > 1 && subs0[1]) host = subs0[1];

    let blur = giFindGlassView(view) || giFindGlassView(host);
    if (!blur) {
      const created = giCreateGlassEffect(alpha);
      const veCls = giCls("UIVisualEffectView");
      if (created && created.effect && veCls) {
        const alloced = veCls.alloc();
        if (alloced) {
          blur = alloced.initWithEffect_(created.effect);
          if (blur) {
            giMsg(blur, "setTag:", [GI_BLUR_TAG]);
            giMsg(blur, "setUserInteractionEnabled:", [false]);
            giMsg(host, "insertSubview:atIndex:", [blur, 0]);
          }
        }
      }
    } else {
      giMsg(blur, "setHidden:", [false]);
      if (giUsingNativeGlass === true) {
        const curEff = giMsg(blur, "effect");
        if (curEff) giMsg(curEff, "setTintColor:", [giWhite(0.0, alpha)]);
      }
    }

    if (blur) {
      const hb = giMsg(host, "bounds");
      const hw = (hb && hb.length >= 4) ? giNum(hb[2], w) : w;
      const hh = (hb && hb.length >= 4) ? giNum(hb[3], h) : h;
      giMsg(blur, "setFrame:", [[0, 0, hw, hh]]);
      const targetAlpha = giUsingNativeGlass === true
        ? 1.0
        : giClamp(alpha + 0.30, 0.35, 0.72);
      giMsg(blur, "setAlpha:", [targetAlpha]);
      const bLayer = giMsg(blur, "layer");
      const vLayer = giMsg(view, "layer");
      if (bLayer && vLayer) {
        const cr = giNum(giMsg(vLayer, "cornerRadius"), 34);
        giMsg(bLayer, "setCornerRadius:", [cr]);
        giMsg(bLayer, "setCornerCurve:", ["continuous"]);
        giMsg(bLayer, "setMasksToBounds:", [true]);
      }
    }

    const vLayer = giMsg(view, "layer");
    if (vLayer && giUsingNativeGlass === true) {
      giMsg(vLayer, "setBackgroundColor:", [null]);
    }
    giMsg(view, "setBackgroundColor:", [
      giUsingNativeGlass === true ? giClear() : giWhite(0.0, alpha)
    ]);
  } catch (e) {}
}

function giApplyBorder(view, width, uiColor, glowRadius, glowOpacity) {
  if (!view) return;
  try {
    const layer = giMsg(view, "layer");
    if (!layer) return;
    giMsg(layer, "setBorderWidth:", [width]);
    const cg = giCGColor(uiColor);
    if (cg) {
      giMsg(layer, "setBorderColor:", [cg]);
      if (glowRadius > 0) {
        giMsg(layer, "setShadowColor:", [cg]);
        giMsg(layer, "setShadowRadius:", [glowRadius]);
        giMsg(layer, "setShadowOpacity:", [glowOpacity]);
        giMsg(layer, "setShadowOffset:", [[0, 0]]);
      } else {
        giMsg(layer, "setShadowOpacity:", [0]);
      }
    }
  } catch (e) {}
}

function giStyleIslandView(view) {
  if (!giEnabled || !view) return;
  const p = giPrefs();
  try {
    const bounds = giMsg(view, "bounds");
    if (!bounds || bounds.length < 4) return;
    const w = giNum(bounds[2], 0);
    const h = giNum(bounds[3], 0);
    if (w < 200 || h < 70) {
      giRemoveGlassBackdrop(view);
      if (!giGlowActive) {
        giApplyBorder(view, 0, giClear(), 0, 0);
      }
      return;
    }

    giEnsureGlassBackdrop(view, p.glassAlpha);
    if (!giGlowActive) {
      const rimAlpha = giUsingNativeGlass === true ? 0.18 : 0.28;
      giApplyBorder(view, p.borderWidth, giWhite(1.0, rimAlpha), 0, 0);
    }
  } catch (e) {}
}

function giPulseIslandGlow(rgb) {
  const p = giPrefs();
  if (!giEnabled || !p.glowEnabled) return;
  giGlowActive = true;

  const islandClasses = [
    "SBSystemApertureContainerView"
  ];
  const color = giRGB(rgb[0], rgb[1], rgb[2], 0.94);

  for (let c = 0; c < islandClasses.length; c++) {
    let list = [];
    try { list = views(islandClasses[c]) || []; } catch (e) { continue; }
    for (let i = 0; i < list.length; i++) {
      giApplyBorder(list[i], Math.max(1.25, p.borderWidth), color, 18, p.glowStrength);
    }
  }

  after(3.5, function () {
    giGlowActive = false;
    const rimAlpha = giUsingNativeGlass === true ? 0.18 : 0.28;
    const idleColor = giWhite(1.0, rimAlpha);
    for (let c = 0; c < islandClasses.length; c++) {
      let list = [];
      try { list = views(islandClasses[c]) || []; } catch (e) { continue; }
      for (let i = 0; i < list.length; i++) {
        giApplyBorder(list[i], p.borderWidth, idleColor, 0, 0);
      }
    }
  });
}

function giMorphBannerIntoIsland(view) {
  if (!giEnabled || !view) return;
  const p = giPrefs();
  if (!p.showInIsland && !p.compactBanners) return;

  try {
    const desc = String(giMsg(view, "description") || "");
    const rgb = giColorForText(desc);

    giEnsureGlassBackdrop(view, p.showInIsland ? Math.min(0.42, p.glassAlpha + 0.14) : p.glassAlpha);

    const frame = giMsg(view, "frame");
    const screenW = giNum(typeof device !== "undefined" ? device.width : 393, 393);

    if (p.showInIsland && frame && frame.length >= 4) {
      const islandMargin = 10;
      const targetW = Math.min(giNum(frame[2], screenW - islandMargin * 2), screenW - islandMargin * 2);
      const targetX = Math.round((screenW - targetW) / 2);
      const targetH = Math.min(giNum(frame[3], 64), 72);
      const targetY = 11;

      giMsg(view, "setFrame:", [[targetX, targetY, targetW, targetH]]);
      const layer = giMsg(view, "layer");
      if (layer) {
        giMsg(layer, "setCornerRadius:", [Math.min(34, targetH * 0.5)]);
        giMsg(layer, "setCornerCurve:", ["continuous"]);
      }
    } else if (p.compactBanners && frame && frame.length >= 4) {
      const y = giNum(frame[1], 0);
      if (y > 46 && y < 120) {
        giMsg(view, "setFrame:", [[frame[0], 46, frame[2], frame[3]]]);
      }
      const layer = giMsg(view, "layer");
      if (layer) {
        giMsg(layer, "setCornerRadius:", [24]);
        giMsg(layer, "setCornerCurve:", ["continuous"]);
      }
    }

    const accent = giRGB(rgb[0], rgb[1], rgb[2], 0.90);
    giApplyBorder(
      view,
      p.glowEnabled ? 1.25 : p.borderWidth,
      p.glowEnabled ? accent : giWhite(1.0, 0.24),
      p.glowEnabled ? 14 : 0,
      p.glowStrength * 0.85
    );

    giPulseIslandGlow(rgb);
  } catch (e) {}
}

function giHookSafe(clsName, selName, fn) {
  if (!giCls(clsName)) {
    giLog("skip missing class: " + clsName);
    return;
  }
  try {
    hook(clsName, selName, fn);
    giLog("hooked " + clsName + " " + selName);
  } catch (e) {
    giLog("hook fail " + clsName + " " + selName + ": " + e);
  }
}

function giInstallHooks() {
  if (giHooksInstalled) return;
  giHooksInstalled = true;

  giHookSafe("SBSystemApertureContainerView", "layoutSubviews", function (self, orig) {
    orig();
    giStyleIslandView(self);
  });

  giHookSafe("_SBSystemApertureContentBorderView", "layoutSubviews", function (self, orig) {
    orig();
    if (giEnabled) giClearBorderView(self);
  });

  giHookSafe("NCNotificationShortLookView", "layoutSubviews", function (self, orig) {
    orig();
    giMorphBannerIntoIsland(self);
  });

  giLog("v1.2.5 hooks ready");
}

giInstallHooks();

onSwitch(function (on) {
  giEnabled = !!on;
  if (giEnabled) giInstallHooks();
  giLog(giEnabled ? "on" : "off");
});

onPrefs(function () {
  giLog("prefs updated");
});

giLog("v1.2.5 loaded: UIGlassEffect=" + !!giCls("UIGlassEffect") +
  " Container=" + !!giCls("SBSystemApertureContainerView") +
  " Border=" + !!giCls("_SBSystemApertureContentBorderView") +
  " Banner=" + !!giCls("NCNotificationShortLookView"));
