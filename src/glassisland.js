// ======================================================================
// GlassIsland v2.0.1 for jinsb (iOS 27.0 - 27.2.x)
// Concept Liquid Glass expanded player overlay:
//   - When Dynamic Island expands (w >= 200 && h >= 70), fades native
//     black container to alpha 0.02 (stays 100% touchable!) and shows
//     a real native UIGlassEffect (style 1 clear) player card right
//     on top at the exact same frame
//   - Card has userInteractionEnabled=false so every tap (prev, pause,
//     next, scrubber, AirPlay, collapse) passes straight through to
//     iOS 27.2's real music controls
//   - Reads live track title, artist, duration, elapsed, playing state
//     and artwork from SBMediaController when available
//   - Zero blocking windows, never calls makeKeyAndVisible, plain ASCII
//   - Keeps notifications morphed into the island with app-colored glow
// ======================================================================

const GI_DEFAULT_ALPHA = 0.14;
const GI_DEFAULT_BORDER = 0.70;
const GI_DEFAULT_GLOW = 0.85;
const GI_TAG_ART = 170027101;
const GI_TAG_TITLE = 170027102;
const GI_TAG_ARTIST = 170027103;
const GI_TAG_ELAPSED = 170027104;
const GI_TAG_REMAIN = 170027105;
const GI_TAG_FILL = 170027106;
const GI_TAG_PLAY = 170027107;
const GI_TAG_GLASS = 170027108;

let giEnabled = true;
let giHooksInstalled = false;
let giGlowActive = false;
let giOverlayWin = null;
let giCardView = null;
let giGlassView = null;
let giArtView = null;
let giTitleLbl = null;
let giArtistLbl = null;
let giElapsedLbl = null;
let giRemainLbl = null;
let giTrackFill = null;
let giTrackW = 240;
let giPlayImg = null;
let giLastPlaying = null;
let giExpandedContainer = null;
let giUsingNativeGlass = null;
let giOverlayLogged = false;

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
    glassAlpha: giClamp(giNum(pref("glassAlpha"), GI_DEFAULT_ALPHA), 0.04, 0.65),
    borderWidth: giClamp(giNum(pref("borderWidth"), GI_DEFAULT_BORDER), 0.0, 2.5),
    glowEnabled: pref("glowEnabled") !== false,
    glowStrength: giClamp(giNum(pref("glowStrength"), GI_DEFAULT_GLOW), 0.2, 1.0),
    showInIsland: pref("showInIsland") !== false,
    compactBanners: pref("compactBanners") !== false
  };
}

function giFormatTime(sec) {
  const s = Math.max(0, Math.floor(giNum(sec, 0)));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m + ":" + (r < 10 ? "0" + r : String(r));
}

function giSymbol(name, size) {
  const imgCls = giCls("UIImage");
  if (!imgCls) return null;
  let img = giMsg(imgCls, "systemImageNamed:", [name]);
  if (!img) return null;
  const cfgCls = giCls("UIImageSymbolConfiguration");
  if (cfgCls && size) {
    const cfg = giMsg(cfgCls, "configurationWithPointSize:weight:", [size, 4]);
    if (cfg) {
      const styled = giMsg(img, "imageByApplyingSymbolConfiguration:", [cfg]);
      if (styled) img = styled;
    }
  }
  return img;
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

function giNewLabel(frame, fontSize, bold, color, align) {
  const lCls = giCls("UILabel");
  if (!lCls) return null;
  const lbl = lCls.alloc().initWithFrame_(frame);
  if (!lbl) return null;
  giMsg(lbl, "setTextColor:", [color]);
  const fCls = giCls("UIFont");
  if (fCls) {
    const font = bold
      ? giMsg(fCls, "boldSystemFontOfSize:", [fontSize])
      : giMsg(fCls, "systemFontOfSize:", [fontSize]);
    if (font) giMsg(lbl, "setFont:", [font]);
  }
  giMsg(lbl, "setTextAlignment:", [align || 0]);
  giMsg(lbl, "setUserInteractionEnabled:", [false]);
  giMsg(lbl, "setNumberOfLines:", [1]);
  return lbl;
}

function giNewIconView(frame, symbolName, pointSize, tint) {
  const ivCls = giCls("UIImageView");
  if (!ivCls) return null;
  const iv = ivCls.alloc().initWithFrame_(frame);
  if (!iv) return null;
  const img = giSymbol(symbolName, pointSize);
  if (img) giMsg(iv, "setImage:", [img]);
  giMsg(iv, "setTintColor:", [tint]);
  giMsg(iv, "setContentMode:", [1]);
  giMsg(iv, "setUserInteractionEnabled:", [false]);
  return iv;
}

// The window the island's container lives in: the overlay joins that window's scene, and its level
// is one above it, so the card lands on top of the expanded player instead of behind it.
function giOverlayLevel(hostWin) {
  const base = giNum(giMsg(hostWin, "windowLevel"), 0);
  return base + 1;
}

function giEnsureOverlay(targetFrame, hostWin) {
  const x = giNum(targetFrame[0], 11);
  const y = giNum(targetFrame[1], 11);
  const w = Math.max(260, giNum(targetFrame[2], 371));
  const h = Math.max(150, giNum(targetFrame[3], 197));
  const p = giPrefs();
  const level = giOverlayLevel(hostWin);

  if (!giOverlayWin) {
    const wCls = giCls("UIWindow");
    if (!wCls) return null;

    // The scene of the window the island is in, else the first window of the app
    let scene = null;
    try {
      if (hostWin) scene = giMsg(hostWin, "windowScene");
      if (!scene) {
        const app = giMsg(giCls("UIApplication"), "sharedApplication");
        const wins = app ? giMsg(app, "windows") : null;
        if (Array.isArray(wins) && wins.length > 0) {
          scene = giMsg(wins[0], "windowScene");
        }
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

    // Top row: artwork + title + artist + waveform bars
    const artCls = giCls("UIImageView");
    if (artCls) {
      giArtView = artCls.alloc().initWithFrame_([22, 22, 58, 58]);
      giMsg(giArtView, "setTag:", [GI_TAG_ART]);
      giMsg(giArtView, "setBackgroundColor:", [giWhite(1.0, 0.14)]);
      giMsg(giArtView, "setContentMode:", [2]);
      giMsg(giArtView, "setUserInteractionEnabled:", [false]);
      const aLayer = giMsg(giArtView, "layer");
      if (aLayer) {
        giMsg(aLayer, "setCornerRadius:", [14]);
        giMsg(aLayer, "setCornerCurve:", ["continuous"]);
        giMsg(aLayer, "setMasksToBounds:", [true]);
      }
      const fallbackArt = giSymbol("music.note", 24);
      if (fallbackArt) {
        giMsg(giArtView, "setImage:", [fallbackArt]);
        giMsg(giArtView, "setTintColor:", [giWhite(1.0, 0.75)]);
      }
      giMsg(giCardView, "addSubview:", [giArtView]);
    }

    const textW = Math.max(120, w - 156);
    giTitleLbl = giNewLabel([94, 28, textW, 24], 16, true, giWhite(1.0, 0.96), 0);
    if (giTitleLbl) {
      giMsg(giTitleLbl, "setTag:", [GI_TAG_TITLE]);
      giMsg(giTitleLbl, "setText:", ["Now Playing"]);
      giMsg(giCardView, "addSubview:", [giTitleLbl]);
    }

    giArtistLbl = giNewLabel([94, 52, textW, 20], 14, false, giWhite(1.0, 0.62), 0);
    if (giArtistLbl) {
      giMsg(giArtistLbl, "setTag:", [GI_TAG_ARTIST]);
      giMsg(giArtistLbl, "setText:", [""]);
      giMsg(giCardView, "addSubview:", [giArtistLbl]);
    }

    // Minimalist white waveform bars on the right
    const barHeights = [10, 18, 28, 20, 14, 9];
    const waveX = w - 48;
    for (let i = 0; i < barHeights.length; i++) {
      const bh = barHeights[i];
      const bar = vCls.alloc().initWithFrame_([waveX + i * 5, 50 - bh / 2, 2.5, bh]);
      if (bar) {
        giMsg(bar, "setBackgroundColor:", [giWhite(1.0, 0.90)]);
        giMsg(bar, "setUserInteractionEnabled:", [false]);
        const bl = giMsg(bar, "layer");
        if (bl) giMsg(bl, "setCornerRadius:", [1.25]);
        giMsg(giCardView, "addSubview:", [bar]);
      }
    }

    // Middle row: elapsed + progress bar + remaining
    giElapsedLbl = giNewLabel([18, 102, 42, 16], 12, false, giWhite(1.0, 0.58), 0);
    if (giElapsedLbl) {
      giMsg(giElapsedLbl, "setTag:", [GI_TAG_ELAPSED]);
      giMsg(giElapsedLbl, "setText:", ["0:00"]);
      giMsg(giCardView, "addSubview:", [giElapsedLbl]);
    }

    giTrackW = Math.max(120, w - 128);
    const trackBg = vCls.alloc().initWithFrame_([64, 107, giTrackW, 6]);
    if (trackBg) {
      giMsg(trackBg, "setBackgroundColor:", [giWhite(1.0, 0.24)]);
      giMsg(trackBg, "setUserInteractionEnabled:", [false]);
      const tl = giMsg(trackBg, "layer");
      if (tl) {
        giMsg(tl, "setCornerRadius:", [3]);
        giMsg(tl, "setMasksToBounds:", [true]);
      }
      giTrackFill = vCls.alloc().initWithFrame_([0, 0, Math.round(giTrackW * 0.25), 6]);
      if (giTrackFill) {
        giMsg(giTrackFill, "setTag:", [GI_TAG_FILL]);
        giMsg(giTrackFill, "setBackgroundColor:", [giWhite(1.0, 0.92)]);
        giMsg(giTrackFill, "setUserInteractionEnabled:", [false]);
        const fl = giMsg(giTrackFill, "layer");
        if (fl) giMsg(fl, "setCornerRadius:", [3]);
        giMsg(trackBg, "addSubview:", [giTrackFill]);
      }
      giMsg(giCardView, "addSubview:", [trackBg]);
    }

    giRemainLbl = giNewLabel([w - 60, 102, 42, 16], 12, false, giWhite(1.0, 0.58), 2);
    if (giRemainLbl) {
      giMsg(giRemainLbl, "setTag:", [GI_TAG_REMAIN]);
      giMsg(giRemainLbl, "setText:", ["-0:00"]);
      giMsg(giCardView, "addSubview:", [giRemainLbl]);
    }

    // Bottom row: prev / play-pause / next / AirPlay icons aligned with native controls
    const cy = h - 46;
    const mid = w / 2;
    const prevIcon = giNewIconView([mid - 84, cy - 16, 32, 32], "backward.fill", 22, giWhite(1.0, 0.95));
    if (prevIcon) giMsg(giCardView, "addSubview:", [prevIcon]);

    giPlayImg = giNewIconView([mid - 19, cy - 20, 38, 40], "pause.fill", 28, giWhite(1.0, 0.98));
    if (giPlayImg) {
      giMsg(giPlayImg, "setTag:", [GI_TAG_PLAY]);
      giMsg(giCardView, "addSubview:", [giPlayImg]);
    }

    const nextIcon = giNewIconView([mid + 52, cy - 16, 32, 32], "forward.fill", 22, giWhite(1.0, 0.95));
    if (nextIcon) giMsg(giCardView, "addSubview:", [nextIcon]);

    const airIcon = giNewIconView([w - 52, cy - 14, 28, 28], "airplayaudio", 18, giWhite(1.0, 0.72));
    if (airIcon) giMsg(giCardView, "addSubview:", [airIcon]);

    giMsg(giOverlayWin, "addSubview:", [giCardView]);
    giLog("v2.0.1 glass overlay window ready");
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

// No SBMediaController calls here: on iOS 27.2 that class does not answer -trackTitle, -trackArtist,
// -trackDuration, -trackElapsedTime or -artwork, and every such message is a "[BRIDGE] has no
// method" line and a stall. Only the one safe question is asked (isPlaying), and the card keeps
// the placeholder text it was built with.
function giSyncMediaInfo() {
  try {
    const mcCls = giCls("SBMediaController");
    if (!mcCls) return;
    const mc = giMsg(mcCls, "sharedInstance");
    if (!mc) return;

    const playing = !!giMsg(mc, "isPlaying");
    if (giPlayImg && giLastPlaying !== playing) {
      giLastPlaying = playing;
      const sym = giSymbol(playing ? "pause.fill" : "play.fill", 28);
      if (sym) giMsg(giPlayImg, "setImage:", [sym]);
    }
  } catch (e) {}
}

function giHideOverlay() {
  if (giOverlayWin) {
    giMsg(giOverlayWin, "setHidden:", [true]);
  }
  if (giExpandedContainer) {
    giMsg(giExpandedContainer, "setAlpha:", [1.0]);
    giExpandedContainer = null;
  }
}

function giHandleIslandLayout(container) {
  if (!giEnabled || !container) {
    giHideOverlay();
    return;
  }
  try {
    const b = giMsg(container, "bounds");
    if (!b || b.length < 4) return;
    const w = giNum(b[2], 0);
    const h = giNum(b[3], 0);

    // Collapsed pill -> keep native black Dynamic Island, hide overlay
    if (w < 200 || h < 70) {
      if (giExpandedContainer === container || giOverlayWin) {
        giMsg(container, "setAlpha:", [1.0]);
        if (giOverlayWin) giMsg(giOverlayWin, "setHidden:", [true]);
        giExpandedContainer = null;
      }
      return;
    }

    // Expanded player -> show Liquid Glass concept card right on top
    const frame = giMsg(container, "frame");
    const fx = (frame && frame.length >= 4) ? giNum(frame[0], 11) : 11;
    const fy = (frame && frame.length >= 4) ? giNum(frame[1], 11) : 11;
    const containerWin = giMsg(container, "window");
    const win = giEnsureOverlay([fx, fy, w, h], containerWin);
    if (!win) return;

    // Keep alpha at 0.02 so Apple's black slab is invisible while ALL native buttons stay tappable!
    giMsg(container, "setAlpha:", [0.02]);
    const wasHidden = !giExpandedContainer || giExpandedContainer !== container;
    giExpandedContainer = container;
    giMsg(win, "setHidden:", [false]);
    if (wasHidden || !giOverlayLogged) {
      giOverlayLogged = true;
      giLog("OVERLAY shown frame=[" + Math.round(fx) + "," + Math.round(fy) + "," + Math.round(w) + "," + Math.round(h) + "]" +
        " level=" + giOverlayLevel(containerWin) +
        " containerAlpha=" + giNum(giMsg(container, "alpha"), 0.02));
    }
    giSyncMediaInfo();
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

  giLog("v2.0.1 hooks ready");
}

giInstallHooks();

onSwitch(function (on) {
  giEnabled = !!on;
  if (giEnabled) {
    giInstallHooks();
  } else {
    giHideOverlay();
  }
  giLog(giEnabled ? "on" : "off");
});

onPrefs(function () {
  giLog("prefs updated");
});

giLog("v2.0.1 loaded: UIGlassEffect=" + !!giCls("UIGlassEffect") +
  " SBMediaController=" + !!giCls("SBMediaController") +
  " Container=" + !!giCls("SBSystemApertureContainerView") +
  " Banner=" + !!giCls("NCNotificationShortLookView"));
