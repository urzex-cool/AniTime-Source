// ======================================================================
// GlassIsland v2.0.2 for jinsb (iOS 27.0 - 27.2.x)
// The native expanded player, with a real Liquid Glass sheet under it:
//   - The island's own view (SBSystemApertureContainerView) is left alone at
//     alpha 1.0: it shows the real track, artwork, timer and buttons
//   - On expand (w >= 200 && h >= 70) an empty UIGlassEffect sheet is put
//     behind it at the island's own window level and frame, and every other
//     SBSystemApertureWindow is faded out (one of them paints the black slab)
//   - Nothing of ours is drawn inside the player: no fake labels or icons
//   - No SBMediaController calls (iOS 27.2 does not answer them: no spam)
//   - Notifications still morph into the island with an app-colored glow
//   - Plain ASCII only, hooks install immediately, no ObjC blocks
// ======================================================================

const GI_DEFAULT_ALPHA = 0.14;
const GI_DEFAULT_BORDER = 0.70;
const GI_DEFAULT_GLOW = 0.85;
const GI_TAG_GLASS = 170027108;

let giEnabled = true;
let giHooksInstalled = false;
let giGlowActive = false;
let giOverlayWin = null;
let giCardView = null;
let giGlassView = null;
let giExpandedContainer = null;
let giUsingNativeGlass = null;
let giHiddenApertureWins = [];
let giExpanding = false;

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
    const d = String(giMsg(obj, "description") || "");
    const i = d.indexOf(":");
    return (i > 0 ? d.substring(0, i) : d).replace("<", "").replace(">", "").trim() || "Unknown";
  } catch (e) { return "Unknown"; }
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
    glassAlpha: giClamp(giNum(pref("glassAlpha"), GI_DEFAULT_ALPHA), 0.04, 0.65),
    borderWidth: giClamp(giNum(pref("borderWidth"), GI_DEFAULT_BORDER), 0.0, 2.5),
    glowEnabled: pref("glowEnabled") !== false,
    glowStrength: giClamp(giNum(pref("glowStrength"), GI_DEFAULT_GLOW), 0.2, 1.0),
    showInIsland: pref("showInIsland") !== false,
    compactBanners: pref("compactBanners") !== false
  };
}

function giAllWindows() {
  let out = [];
  try {
    const app = giMsg(giCls("UIApplication"), "sharedApplication");
    if (!app) return out;
    const wins = giMsg(app, "windows");
    if (Array.isArray(wins)) return wins;
  } catch (e) {}
  return out;
}

function giIsApertureWindow(w) {
  if (!w) return false;
  const cls = giClassName(w);
  return cls.indexOf("SystemApertureWindow") >= 0 || cls.indexOf("ApertureWindow") >= 0 ||
    cls.indexOf("SBSystemApertureWindow") >= 0;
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
      return eff;
    }
  }
  const blurCls = giCls("UIBlurEffect");
  if (blurCls) {
    const eff = giMsg(blurCls, "effectWithStyle:", [16]) ||
      giMsg(blurCls, "effectWithStyle:", [2]);
    if (eff) {
      if (giUsingNativeGlass !== false) {
        giUsingNativeGlass = false;
        giLog("fallback to UIBlurEffect");
      }
      return eff;
    }
  }
  return null;
}

// The glass sheet: an empty UIVisualEffectView with the system Liquid Glass, rounded and rimmed.
// It carries no content of its own - the native island draws the real player on top of it.
function giEnsureGlass(containerWin, targetFrame) {
  const x = giNum(targetFrame[0], 11);
  const y = giNum(targetFrame[1], 11);
  const w = Math.max(260, giNum(targetFrame[2], 371));
  const h = Math.max(150, giNum(targetFrame[3], 197));
  const p = giPrefs();
  const level = giNum(giMsg(containerWin, "windowLevel"), 0);

  if (!giOverlayWin) {
    const wCls = giCls("UIWindow");
    if (!wCls) return null;

    let scene = null;
    try {
      if (containerWin) scene = giMsg(containerWin, "windowScene");
      if (!scene) {
        const wins = giAllWindows();
        if (wins.length > 0) scene = giMsg(wins[0], "windowScene");
      }
    } catch (e) {}

    const alloced = wCls.alloc();
    giOverlayWin = (scene && typeof alloced.initWithWindowScene_ === "function")
      ? alloced.initWithWindowScene_(scene)
      : alloced.initWithFrame_([x, y, w, h]);
    if (!giOverlayWin) return null;

    giMsg(giOverlayWin, "setFrame:", [[x, y, w, h]]);
    giMsg(giOverlayWin, "setWindowLevel:", [level]);
    giMsg(giOverlayWin, "setBackgroundColor:", [giClear()]);
    giMsg(giOverlayWin, "setOpaque:", [false]);
    giMsg(giOverlayWin, "setUserInteractionEnabled:", [false]);
    giMsg(giOverlayWin, "setHidden:", [true]);

    const vCls = giCls("UIView");
    giCardView = vCls.alloc().initWithFrame_([0, 0, w, h]);
    giMsg(giCardView, "setBackgroundColor:", [giClear()]);
    giMsg(giCardView, "setOpaque:", [false]);
    giMsg(giCardView, "setUserInteractionEnabled:", [false]);
    const cLayer = giMsg(giCardView, "layer");
    if (cLayer) {
      giMsg(cLayer, "setCornerRadius:", [40]);
      giMsg(cLayer, "setCornerCurve:", ["continuous"]);
      giMsg(cLayer, "setMasksToBounds:", [true]);
      giMsg(cLayer, "setBorderWidth:", [p.borderWidth]);
      giMsg(cLayer, "setBorderColor:", [giCGColor(giWhite(1.0, 0.24))]);
    }

    const eff = giCreateGlassEffect(p.glassAlpha);
    const veCls = giCls("UIVisualEffectView");
    if (eff && veCls) {
      giGlassView = veCls.alloc().initWithEffect_(eff);
      if (giGlassView) {
        giMsg(giGlassView, "setTag:", [GI_TAG_GLASS]);
        giMsg(giGlassView, "setFrame:", [[0, 0, w, h]]);
        giMsg(giGlassView, "setAlpha:", [giUsingNativeGlass === true ? 1.0 : 0.72]);
        giMsg(giGlassView, "setUserInteractionEnabled:", [false]);
        giMsg(giCardView, "addSubview:", [giGlassView]);
      }
    }

    giMsg(giOverlayWin, "addSubview:", [giCardView]);
    giLog("v2.0.2 glass sheet ready");
  }

  giMsg(giOverlayWin, "setFrame:", [[x, y, w, h]]);
  giMsg(giOverlayWin, "setWindowLevel:", [level]);
  if (giCardView) giMsg(giCardView, "setFrame:", [[0, 0, w, h]]);
  if (giGlassView) {
    giMsg(giGlassView, "setFrame:", [[0, 0, w, h]]);
    if (giUsingNativeGlass === true) {
      const curEff = giMsg(giGlassView, "effect");
      if (curEff) giMsg(curEff, "setTintColor:", [giWhite(0.0, p.glassAlpha)]);
    }
  }
  return giOverlayWin;
}

// Every other SBSystemApertureWindow is faded out while the island is expanded: one of them paints
// the black slab behind the glass.
function giHideOtherApertureWins(containerWin) {
  giHiddenApertureWins = [];
  const wins = giAllWindows();
  let hidden = 0;
  for (let i = 0; i < wins.length; i++) {
    const w = wins[i];
    if (!w || !giIsApertureWindow(w)) continue;
    if (containerWin && giMsg(w, "isEqual:", [containerWin])) continue;
    giMsg(w, "setAlpha:", [0.0]);
    giHiddenApertureWins.push(w);
    hidden++;
  }
  return hidden;
}

function giRestoreApertureWins() {
  for (let i = 0; i < giHiddenApertureWins.length; i++) {
    try { giMsg(giHiddenApertureWins[i], "setAlpha:", [1.0]); } catch (e) {}
  }
  giHiddenApertureWins = [];
}

function giHideGlass() {
  if (giOverlayWin) giMsg(giOverlayWin, "setHidden:", [true]);
  giRestoreApertureWins();
  if (giExpandedContainer) giExpandedContainer = null;
}

function giHandleIslandLayout(container) {
  if (!giEnabled || !container) {
    giHideGlass();
    return;
  }
  try {
    const b = giMsg(container, "bounds");
    if (!b || b.length < 4) return;
    const w = giNum(b[2], 0);
    const h = giNum(b[3], 0);

    // Collapsed pill: the native Dynamic Island as it is, our sheet hidden
    if (w < 200 || h < 70) {
      if (giOverlayWin || giHiddenApertureWins.length || giExpandedContainer) {
        giHideGlass();
      }
      return;
    }

    // Expanded player: the native view stays at alpha 1.0 and draws the real player
    const frame = giMsg(container, "frame");
    const fx = (frame && frame.length >= 4) ? giNum(frame[0], 11) : 11;
    const fy = (frame && frame.length >= 4) ? giNum(frame[1], 11) : 11;
    const containerWin = giMsg(container, "window");
    const win = giEnsureGlass(containerWin, [fx, fy, w, h]);
    if (!win) return;

    giMsg(container, "setAlpha:", [1.0]);
    giMsg(win, "setHidden:", [false]);

    // One log line per expansion, not per animation frame
    if (!giExpanding) {
      giExpanding = true;
      const winsAll = giAllWindows();
      let containerIdx = -1;
      for (let i = 0; i < winsAll.length; i++) {
        if (containerWin && giMsg(winsAll[i], "isEqual:", [containerWin])) { containerIdx = i; break; }
      }
      const hiddenCount = giHideOtherApertureWins(containerWin);
      giLog("EXPAND wins=" + winsAll.length + " hiddenOther=" + hiddenCount + " containerWin=" + containerIdx);
    }

    giExpandedContainer = container;
  } catch (e) {}
}

function giColorForText(text) {
  const s = String(text || "").toLowerCase();
  const keys = Object.keys(GI_APP_COLORS);
  for (let i = 0; i < keys.length; i++) {
    if (s.indexOf(keys[i]) >= 0) return GI_APP_COLORS[keys[i]];
  }
  return [0.65, 0.82, 1.0];
}

function giPulseIslandGlow(rgb) {
  const p = giPrefs();
  if (!giEnabled || !p.glowEnabled) return;
  giGlowActive = true;
  const color = giRGB(rgb[0], rgb[1], rgb[2], 0.94);

  if (giCardView) {
    const l = giMsg(giCardView, "layer");
    if (l) {
      giMsg(l, "setBorderColor:", [giCGColor(color)]);
      giMsg(l, "setBorderWidth:", [Math.max(1.25, p.borderWidth)]);
    }
  }

  after(3.5, function () {
    giGlowActive = false;
    if (giCardView) {
      const l = giMsg(giCardView, "layer");
      if (l) {
        giMsg(l, "setBorderColor:", [giCGColor(giWhite(1.0, 0.24))]);
        giMsg(l, "setBorderWidth:", [p.borderWidth]);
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
    const frame = giMsg(view, "frame");
    const screenW = giNum(typeof device !== "undefined" ? device.width : 393, 393);

    if (p.showInIsland && frame && frame.length >= 4) {
      const targetW = Math.min(giNum(frame[2], screenW - 20), screenW - 20);
      const targetX = Math.round((screenW - targetW) / 2);
      const targetH = Math.min(giNum(frame[3], 64), 72);
      giMsg(view, "setFrame:", [[targetX, 11, targetW, targetH]]);
      const layer = giMsg(view, "layer");
      if (layer) {
        giMsg(layer, "setCornerRadius:", [Math.min(34, targetH * 0.5)]);
        giMsg(layer, "setCornerCurve:", ["continuous"]);
      }
    }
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
    giHandleIslandLayout(self);
  });

  giHookSafe("NCNotificationShortLookView", "layoutSubviews", function (self, orig) {
    orig();
    giMorphBannerIntoIsland(self);
  });

  giLog("v2.0.2 hooks ready");
}

giInstallHooks();

onSwitch(function (on) {
  giEnabled = !!on;
  if (giEnabled) {
    giInstallHooks();
    giExpanding = false;
  } else {
    giExpanding = false;
    giHideGlass();
  }
  giLog(giEnabled ? "on" : "off");
});

onPrefs(function () {
  giLog("prefs updated");
});

giLog("v2.0.2 loaded: UIGlassEffect=" + !!giCls("UIGlassEffect") +
  " Container=" + !!giCls("SBSystemApertureContainerView") +
  " Banner=" + !!giCls("NCNotificationShortLookView"));
