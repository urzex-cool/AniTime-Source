// ======================================================================
// GlassIsland v1.2.2 for jinsb (iOS 27.0 - 27.2.x)
// Fixes from live screenshots:
//   - Hides/removes added glass view when island collapses so no dark
//     blob hangs under the compact pill
//   - Adds a safe ONE-TIME class/layer dump when expanded so jinsb logs
//     show which exact nested iOS 27.2 view/layer paints the black fill
//   - Keeps native UIGlassEffect (clear/regular) + UIBlurEffect fallback
//   - Keeps notifications morphed into the island with app-colored glow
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
  } catch (e) {}
}

function giDumpTreeOnce(view, depth, maxDepth) {
  if (!view || depth > maxDepth) return;
  try {
    const pad = new Array(depth + 1).join("  ");
    const desc = String(giMsg(view, "description") || "");
    const clsPart = desc.split(":")[0].replace("<", "");
    const b = giMsg(view, "bounds");
    const sizeStr = (b && b.length >= 4)
      ? Math.round(giNum(b[2], 0)) + "x" + Math.round(giNum(b[3], 0))
      : "?";
    const opq = giMsg(view, "isOpaque");
    giLog("TREE " + pad + clsPart + " " + sizeStr + " opaque=" + opq);

    const subs = giMsg(view, "subviews");
    if (!Array.isArray(subs)) return;
    const limit = Math.min(subs.length, 8);
    for (let i = 0; i < limit; i++) {
      giDumpTreeOnce(subs[i], depth + 1, maxDepth);
    }
  } catch (e) {}
}

function giClearInnerOpaqueBackgrounds(view) {
  // Clear large opaque background platters up to 2 levels deep (fast, skips tiny icons)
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
          if (sl) giMsg(sl, "setBackgroundColor:", [null]);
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
    if (w < 140 || h < 70) {
      giRemoveGlassBackdrop(view);
      return;
    }

    if (!giDumpedExpanded && w >= 280 && h >= 120) {
      giDumpedExpanded = true;
      giDumpTreeOnce(view, 0, 3);
    }

    giMsg(view, "setOpaque:", [false]);
    giClearInnerOpaqueBackgrounds(view);

    let blur = giFindGlassView(view);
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
            giMsg(view, "insertSubview:atIndex:", [blur, 0]);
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
      giMsg(blur, "setFrame:", [[0, 0, w, h]]);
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
    // Remove glass cleanly whenever the island collapses back to compact pill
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
    "SBSystemApertureContainerView",
    "SAUIElementView",
    "_SBSystemAperturePlatterView"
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

  giLog("v1.2.2 hooks ready");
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

giLog("v1.2.2 loaded: UIGlassEffect=" + !!giCls("UIGlassEffect") +
  " SBSystemApertureContainerView=" + !!giCls("SBSystemApertureContainerView") +
  " Platter=" + !!giCls("_SBSystemAperturePlatterView") +
  " SAUIElementView=" + !!giCls("SAUIElementView") +
  " NCNotificationShortLookView=" + !!giCls("NCNotificationShortLookView"));
