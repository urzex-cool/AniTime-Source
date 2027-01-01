// ======================================================================
// GlassIsland v1.1.0 for jinsb (iOS 27.0 - 27.2.x)
//   - Translucent frosted glass background on expanded Dynamic Island
//   - Morphs incoming notification banners directly into the Dynamic Island
//     (centered pill at y=11, height capped compactly, zero extra UIWindow)
//   - App-colored contour glow on the island and notification pill
//   - Preserves native tap, swipe-to-dismiss, and expand/quick-reply
//   - Zero recursion, hooks load immediately (same pattern as AniTime)
//   - Plain ASCII only
// ======================================================================

const GI_BLUR_TAG = 170027001;
const GI_DEFAULT_ALPHA = 0.50;
const GI_DEFAULT_BORDER = 0.75;
const GI_DEFAULT_GLOW = 0.85;

let giEnabled = true;
let giHooksInstalled = false;
let giGlowActive = false;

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

function giWhite(w, a) {
  return giMsg(giCls("UIColor"), "colorWithWhite:alpha:", [w, a]);
}

function giRGB(r, g, b, a) {
  return giMsg(giCls("UIColor"), "colorWithRed:green:blue:alpha:", [r, g, b, a]);
}

function giCGColor(uiColor) {
  return uiColor ? giMsg(uiColor, "CGColor") : null;
}

function giPrefs() {
  return {
    glassAlpha: giClamp(giNum(pref("glassAlpha"), GI_DEFAULT_ALPHA), 0.15, 0.90),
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

function giEnsureGlassBackdrop(view, alpha) {
  if (!view) return;
  try {
    const bounds = giMsg(view, "bounds");
    if (!bounds || bounds.length < 4) return;
    const w = giNum(bounds[2], 0);
    const h = giNum(bounds[3], 0);
    if (w < 80 || h < 32) return;

    let blur = null;
    const subs = giMsg(view, "subviews");
    if (Array.isArray(subs)) {
      for (let i = 0; i < subs.length; i++) {
        if (giNum(giMsg(subs[i], "tag"), 0) === GI_BLUR_TAG) {
          blur = subs[i];
          break;
        }
      }
    }

    if (!blur) {
      const effCls = giCls("UIBlurEffect");
      const veCls = giCls("UIVisualEffectView");
      if (effCls && veCls) {
        const eff = giMsg(effCls, "effectWithStyle:", [16]) || giMsg(effCls, "effectWithStyle:", [2]);
        const alloced = veCls.alloc();
        if (eff && alloced) {
          blur = alloced.initWithEffect_(eff);
          if (blur) {
            giMsg(blur, "setTag:", [GI_BLUR_TAG]);
            giMsg(blur, "setUserInteractionEnabled:", [false]);
            giMsg(view, "insertSubview:atIndex:", [blur, 0]);
          }
        }
      }
    }

    if (blur) {
      giMsg(blur, "setFrame:", [[0, 0, w, h]]);
      giMsg(blur, "setAlpha:", [Math.min(0.95, alpha + 0.25)]);
      const bLayer = giMsg(blur, "layer");
      const vLayer = giMsg(view, "layer");
      if (bLayer && vLayer) {
        const cr = giNum(giMsg(vLayer, "cornerRadius"), 28);
        giMsg(bLayer, "setCornerRadius:", [cr]);
        giMsg(bLayer, "setCornerCurve:", ["continuous"]);
        giMsg(bLayer, "setMasksToBounds:", [true]);
      }
    }

    giMsg(view, "setBackgroundColor:", [giWhite(0.04, alpha)]);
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
    if (w < 140 || h < 42) return;

    giEnsureGlassBackdrop(view, p.glassAlpha);
    if (!giGlowActive) {
      giApplyBorder(view, p.borderWidth, giWhite(1.0, 0.22), 0, 0);
    }
  } catch (e) {}
}

function giPulseIslandGlow(rgb) {
  const p = giPrefs();
  if (!giEnabled || !p.glowEnabled) return;
  giGlowActive = true;

  const islandClasses = [
    "SBSystemApertureContainerView",
    "SAUIElementView",
    "_SBSystemAperturePlatterView"
  ];
  const color = giRGB(rgb[0], rgb[1], rgb[2], 0.94);

  for (let c = 0; c < islandClasses.length; c++) {
    let list = [];
    try { list = views(islandClasses[c]) || []; } catch (e) { continue; }
    for (let i = 0; i < list.length; i++) {
      giApplyBorder(list[i], Math.max(1.2, p.borderWidth), color, 18, p.glowStrength);
    }
  }

  after(3.5, function () {
    giGlowActive = false;
    const idleColor = giWhite(1.0, 0.22);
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

    giEnsureGlassBackdrop(view, p.showInIsland ? Math.max(0.76, p.glassAlpha) : p.glassAlpha);

    const frame = giMsg(view, "frame");
    const screenW = giNum(typeof device !== "undefined" ? device.width : 393, 393);

    if (p.showInIsland && frame && frame.length >= 4) {
      // Morph banner into the Dynamic Island footprint at the top of the screen.
      // Native tap/swipe/expand-to-reply continues to work without any extra UIWindow.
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
      p.glowEnabled ? accent : giWhite(1.0, 0.22),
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

  giHookSafe("_SBSystemAperturePlatterView", "layoutSubviews", function (self, orig) {
    orig();
    giStyleIslandView(self);
  });

  giHookSafe("SAUIElementView", "layoutSubviews", function (self, orig) {
    orig();
    giStyleIslandView(self);
  });

  giHookSafe("NCNotificationShortLookView", "layoutSubviews", function (self, orig) {
    orig();
    giMorphBannerIntoIsland(self);
  });

  giLog("v1.1.0 hooks ready");
}

// Install immediately on load (same pattern as AniTime)
giInstallHooks();

onSwitch(function (on) {
  giEnabled = !!on;
  if (giEnabled) giInstallHooks();
  giLog(giEnabled ? "on" : "off");
});

onPrefs(function () {
  giLog("prefs updated");
});

giLog("v1.1.0 loaded: SBSystemApertureContainerView=" + !!giCls("SBSystemApertureContainerView") +
  " Platter=" + !!giCls("_SBSystemAperturePlatterView") +
  " SAUIElementView=" + !!giCls("SAUIElementView") +
  " NCNotificationShortLookView=" + !!giCls("NCNotificationShortLookView"));
