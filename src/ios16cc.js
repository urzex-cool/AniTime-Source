// ======================================================================
// ClassicCC16 for jinsb (iOS 27.0 - 27.2.x)
// Restyles Control Center towards iOS 16:
//   - Rounded-square module tiles instead of circular Liquid Glass buttons
//   - Dark frosted blur backdrop instead of glossy Liquid Glass borders
//   - No extra UIWindow overlay (safe: never locks the screen)
//
// Plain ASCII only for jinsb JS bridge and CI checks.
// ======================================================================

const CC16_DEFAULT_RADIUS = 18;
const CC16_SLIDER_RADIUS = 22;
const CC16_BLUR_TAG = 160027001;

let cc16Enabled = true;
let cc16HooksInstalled = false;

function cc16Log(msg) { log("[ClassicCC16] " + msg); }
function cc16Cls(name) { try { return cls(name) || null; } catch (e) { return null; } }
function cc16Num(v, d) { const n = Number(v); return isFinite(n) ? n : d; }
function cc16Clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

function cc16Msg(obj, sel, args) {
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

function cc16Color(w, a) {
  return cc16Msg(cc16Cls("UIColor"), "colorWithWhite:alpha:", [w, a]);
}

function cc16Prefs() {
  return {
    radius: cc16Clamp(cc16Num(pref("cornerRadius"), CC16_DEFAULT_RADIUS), 8, 28),
    sliderRadius: cc16Clamp(cc16Num(pref("sliderRadius"), CC16_SLIDER_RADIUS), 10, 30),
    blurAlpha: cc16Clamp(cc16Num(pref("blurAlpha"), 0.58), 0.25, 0.90),
    hideBorders: pref("hideGlassBorders") !== false
  };
}

function cc16IsInsideCC(view) {
  let cur = view;
  let depth = 0;
  while (cur && depth < 10) {
    try {
      const desc = String(cc16Msg(cur, "description") || "");
      if (desc.indexOf("CCUI") >= 0 || desc.indexOf("ControlCenter") >= 0 || desc.indexOf("SBControlCenter") >= 0) {
        return true;
      }
      cur = cc16Msg(cur, "superview");
    } catch (e) {
      break;
    }
    depth++;
  }
  return false;
}

function cc16ApplyRoundedSquare(view, targetRadius, hideBorders) {
  if (!view) return;
  try {
    const frame = cc16Msg(view, "bounds");
    if (!frame || frame.length < 4) return;
    const w = cc16Num(frame[2], 0);
    const h = cc16Num(frame[3], 0);
    if (w < 30 || h < 30) return;

    const layer = cc16Msg(view, "layer");
    if (!layer) return;

    const minSide = Math.min(w, h);
    const r = Math.min(targetRadius, minSide * 0.36);

    cc16Msg(layer, "setCornerRadius:", [r]);
    // "continuous" matches iOS 16 squircle corners
    cc16Msg(layer, "setCornerCurve:", ["continuous"]);
    cc16Msg(view, "setClipsToBounds:", [true]);

    if (hideBorders) {
      cc16Msg(layer, "setBorderWidth:", [0]);
      cc16Msg(layer, "setShadowOpacity:", [0]);
    }
  } catch (e) {
    cc16Log("roundedSquare err: " + e);
  }
}

function cc16ApplyBlurBackdrop(view, blurAlpha) {
  if (!view) return;
  try {
    const bounds = cc16Msg(view, "bounds");
    if (!bounds || bounds.length < 4) return;
    const w = cc16Num(bounds[2], 0);
    const h = cc16Num(bounds[3], 0);
    if (w < 40 || h < 40) return;

    const subviews = cc16Msg(view, "subviews");
    let found = null;
    if (Array.isArray(subviews)) {
      for (let i = 0; i < subviews.length; i++) {
        if (cc16Num(cc16Msg(subviews[i], "tag"), 0) === CC16_BLUR_TAG) {
          found = subviews[i];
          break;
        }
      }
    }

    if (!found) {
      const blurEffectCls = cc16Cls("UIBlurEffect");
      const visualCls = cc16Cls("UIVisualEffectView");
      if (blurEffectCls && visualCls) {
        // Style 2 = UIBlurEffectStyleDark, 16 = systemUltraThinMaterialDark
        const eff = cc16Msg(blurEffectCls, "effectWithStyle:", [2]);
        const alloced = visualCls.alloc();
        if (eff && alloced) {
          found = alloced.initWithEffect_(eff);
          if (found) {
            cc16Msg(found, "setTag:", [CC16_BLUR_TAG]);
            cc16Msg(found, "setUserInteractionEnabled:", [false]);
            cc16Msg(view, "insertSubview:atIndex:", [found, 0]);
          }
        }
      }
    }

    if (found) {
      cc16Msg(found, "setFrame:", [[0, 0, w, h]]);
      cc16Msg(found, "setAlpha:", [blurAlpha]);
    }

    // Soft dark iOS 16 module tint
    cc16Msg(view, "setBackgroundColor:", [cc16Color(0.08, blurAlpha * 0.72)]);
  } catch (e) {
    cc16Log("blur err: " + e);
  }
}

function cc16StyleModuleView(view, isSlider) {
  if (!cc16Enabled || !view) return;
  const p = cc16Prefs();
  cc16ApplyRoundedSquare(view, isSlider ? p.sliderRadius : p.radius, p.hideBorders);
  if (p.hideBorders) {
    const layer = cc16Msg(view, "layer");
    if (layer) cc16Msg(layer, "setBorderWidth:", [0]);
  }
}

function cc16RestyleAllVisible() {
  if (!cc16Enabled) return;
  const p = cc16Prefs();
  const classTargets = [
    "CCUIContentModuleContentContainerView",
    "CCUIButtonModuleView",
    "CCUIRoundButton",
    "CCUILabeledRoundButton",
    "MTMaterialView"
  ];
  let count = 0;
  for (let c = 0; c < classTargets.length; c++) {
    const name = classTargets[c];
    let list = [];
    try { list = views(name) || []; } catch (e) { continue; }
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      if (!v) continue;
      if (name === "MTMaterialView" && !cc16IsInsideCC(v)) continue;
      cc16ApplyRoundedSquare(v, p.radius, p.hideBorders);
      if (name === "CCUIContentModuleContentContainerView" || name === "MTMaterialView") {
        cc16ApplyBlurBackdrop(v, p.blurAlpha);
      }
      count++;
    }
  }

  let sliders = [];
  try { sliders = views("CCUIContinuousSliderView") || []; } catch (e) {}
  for (let i = 0; i < sliders.length; i++) {
    cc16StyleModuleView(sliders[i], true);
    count++;
  }
  cc16Log("restyled " + count + " CC view(s)");
}

function cc16HookSafe(clsName, selName, fn) {
  if (!cc16Cls(clsName)) {
    cc16Log("skip missing class: " + clsName);
    return;
  }
  try {
    hook(clsName, selName, fn);
    cc16Log("hooked " + clsName + " " + selName);
  } catch (e) {
    cc16Log("hook fail " + clsName + " " + selName + ": " + e);
  }
}

function cc16InstallHooks() {
  if (cc16HooksInstalled) return;
  cc16HooksInstalled = true;

  const p = cc16Prefs();

  // Control Center module container tiles (rounded squares + dark blur)
  cc16HookSafe("CCUIContentModuleContentContainerView", "layoutSubviews", function (self, orig) {
    orig();
    if (!cc16Enabled) return;
    cc16ApplyRoundedSquare(self, cc16Prefs().radius, cc16Prefs().hideBorders);
    cc16ApplyBlurBackdrop(self, cc16Prefs().blurAlpha);
  });

  // Connectivity & toggle buttons (turn circular buttons into iOS 16 rounded squares)
  cc16HookSafe("CCUIRoundButton", "layoutSubviews", function (self, orig) {
    orig();
    if (!cc16Enabled) return;
    cc16ApplyRoundedSquare(self, cc16Prefs().radius, cc16Prefs().hideBorders);
  });

  cc16HookSafe("CCUIButtonModuleView", "layoutSubviews", function (self, orig) {
    orig();
    if (!cc16Enabled) return;
    cc16ApplyRoundedSquare(self, cc16Prefs().radius, cc16Prefs().hideBorders);
  });

  // Brightness / Volume sliders
  cc16HookSafe("CCUIContinuousSliderView", "layoutSubviews", function (self, orig) {
    orig();
    if (!cc16Enabled) return;
    cc16ApplyRoundedSquare(self, cc16Prefs().sliderRadius, cc16Prefs().hideBorders);
  });

  // Strip Liquid Glass border highlights inside Control Center material views
  cc16HookSafe("MTMaterialView", "layoutSubviews", function (self, orig) {
    orig();
    if (!cc16Enabled) return;
    if (!cc16IsInsideCC(self)) return;
    cc16ApplyRoundedSquare(self, cc16Prefs().radius, cc16Prefs().hideBorders);
    cc16ApplyBlurBackdrop(self, cc16Prefs().blurAlpha);
  });

  cc16Log("hooks ready (radius=" + p.radius + ", blurAlpha=" + p.blurAlpha + ")");
}

// jinsb does not call onSwitch(true) when the script is loaded: install the hooks and restyle right
// away, the way AniTime does. The tweak's switch in the Tweaks tab still turns it off and on.
cc16InstallHooks();
after(0.4, function () { if (cc16Enabled) cc16RestyleAllVisible(); });

onSwitch(function (on) {
  cc16Enabled = !!on;
  if (!cc16Enabled) {
    cc16Log("off");
    return;
  }
  cc16InstallHooks();
  after(0.2, function () {
    if (cc16Enabled) cc16RestyleAllVisible();
  });
  cc16Log("on");
});

onPrefs(function () {
  if (cc16Enabled) {
    after(0.05, function () { cc16RestyleAllVisible(); });
  }
});

cc16Log("loaded: CCUIContainer=" + !!cc16Cls("CCUIContentModuleContentContainerView") +
  " CCUIRoundButton=" + !!cc16Cls("CCUIRoundButton") +
  " CCUIButtonModuleView=" + !!cc16Cls("CCUIButtonModuleView") +
  " MTMaterialView=" + !!cc16Cls("MTMaterialView"));
