// ======================================================================
// ClassicCC16 v1.0.2 for jinsb (iOS 27.0 - 27.2.x)
// Restyles Control Center towards classic iOS 16:
//   - Hooks installed immediately at load (like AniTime; onSwitch toggles off/on)
//   - Recursive squircle rounding (subviews + sublayers, depth 4)
//   - Sliders stay rounded-square after drag/value updates + monochrome glyphs
//   - No clipping on long-press / context menu / expanded module containers
//   - Strips Liquid Glass borders/gradient rims, applies dark frosted blur
//   - Plain ASCII only
// ======================================================================

const CC16_DEFAULT_RADIUS = 18;
const CC16_DEFAULT_SLIDER_RADIUS = 22;
const CC16_DEFAULT_BLUR_ALPHA = 0.62;
const CC16_BLUR_TAG = 160027001;
const CC16_MAX_DEPTH = 4;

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
    sliderRadius: cc16Clamp(cc16Num(pref("sliderRadius"), CC16_DEFAULT_SLIDER_RADIUS), 10, 30),
    blurAlpha: cc16Clamp(cc16Num(pref("blurAlpha"), CC16_DEFAULT_BLUR_ALPHA), 0.25, 0.90),
    hideBorders: pref("hideGlassBorders") !== false
  };
}

function cc16Desc(obj) {
  try { return String(cc16Msg(obj, "description") || ""); } catch (e) { return ""; }
}

function cc16IsContextOrMenu(view) {
  const d = cc16Desc(view);
  return d.indexOf("ContextMenu") >= 0 ||
         d.indexOf("CCUIMenuModule") >= 0 ||
         d.indexOf("Platter") >= 0;
}

function cc16IsInsideCC(view) {
  let cur = view;
  let depth = 0;
  while (cur && depth < 12) {
    const d = cc16Desc(cur);
    if (d.indexOf("CCUI") >= 0 || d.indexOf("ControlCenter") >= 0 || d.indexOf("SBControlCenter") >= 0) {
      return true;
    }
    try { cur = cc16Msg(cur, "superview"); } catch (e) { break; }
    depth++;
  }
  return false;
}

function cc16ClampLayerTree(layer, targetRadius, hideBorders, depth) {
  if (!layer || depth > CC16_MAX_DEPTH) return;
  try {
    const desc = cc16Desc(layer);
    const bounds = cc16Msg(layer, "bounds");
    if (bounds && bounds.length >= 4) {
      const w = cc16Num(bounds[2], 0);
      const h = cc16Num(bounds[3], 0);
      if (w >= 26 && h >= 26) {
        const minSide = Math.min(w, h);
        const curR = cc16Num(cc16Msg(layer, "cornerRadius"), 0);
        const nextR = Math.min(targetRadius, minSide * 0.36);

        // Clamp circular/capsule layers down to iOS 16 squircle radius
        if (curR >= minSide * 0.32 || curR > nextR) {
          cc16Msg(layer, "setCornerRadius:", [nextR]);
          cc16Msg(layer, "setCornerCurve:", ["continuous"]);
        } else if (depth === 0 && curR === 0 && w >= 44 && h >= 44) {
          cc16Msg(layer, "setCornerRadius:", [nextR]);
          cc16Msg(layer, "setCornerCurve:", ["continuous"]);
        }
      }
    }

    if (hideBorders) {
      cc16Msg(layer, "setBorderWidth:", [0]);
      cc16Msg(layer, "setShadowOpacity:", [0]);
      // Hide glossy Liquid Glass rim gradients
      if (desc.indexOf("CAGradientLayer") >= 0) {
        cc16Msg(layer, "setHidden:", [true]);
        cc16Msg(layer, "setOpacity:", [0]);
      }
    }

    const mask = cc16Msg(layer, "mask");
    if (mask) cc16ClampLayerTree(mask, targetRadius, hideBorders, depth + 1);

    const sublayers = cc16Msg(layer, "sublayers");
    if (Array.isArray(sublayers)) {
      for (let i = 0; i < sublayers.length; i++) {
        cc16ClampLayerTree(sublayers[i], targetRadius, hideBorders, depth + 1);
      }
    }
  } catch (e) {}
}

function cc16ApplyRoundedSquare(view, targetRadius, hideBorders, allowClipping) {
  if (!view) return;
  try {
    const isMenu = cc16IsContextOrMenu(view);
    const bounds = cc16Msg(view, "bounds");
    if (!bounds || bounds.length < 4) return;
    const w = cc16Num(bounds[2], 0);
    const h = cc16Num(bounds[3], 0);
    if (w < 26 || h < 26) return;

    const minSide = Math.min(w, h);
    const r = Math.min(targetRadius, minSide * 0.36);

    const layer = cc16Msg(view, "layer");
    if (layer) {
      cc16Msg(layer, "setCornerRadius:", [r]);
      cc16Msg(layer, "setCornerCurve:", ["continuous"]);
      cc16ClampLayerTree(layer, r, hideBorders, 0);
    }

    // Do not clip expanded modules or long-press context menus
    const looksExpanded = (w > 260 && h > 220) || isMenu;
    if (allowClipping && !looksExpanded) {
      cc16Msg(view, "setClipsToBounds:", [true]);
    } else if (looksExpanded) {
      cc16Msg(view, "setClipsToBounds:", [false]);
    }
  } catch (e) {
    cc16Log("rounded err: " + e);
  }
}

function cc16ApplyBlurBackdrop(view, blurAlpha) {
  if (!view) return;
  try {
    const bounds = cc16Msg(view, "bounds");
    if (!bounds || bounds.length < 4) return;
    const w = cc16Num(bounds[2], 0);
    const h = cc16Num(bounds[3], 0);
    if (w < 38 || h < 38) return;

    const subviews = cc16Msg(view, "subviews");
    let blurView = null;
    if (Array.isArray(subviews)) {
      for (let i = 0; i < subviews.length; i++) {
        if (cc16Num(cc16Msg(subviews[i], "tag"), 0) === CC16_BLUR_TAG) {
          blurView = subviews[i];
          break;
        }
      }
    }

    if (!blurView) {
      const blurEffectCls = cc16Cls("UIBlurEffect");
      const visualCls = cc16Cls("UIVisualEffectView");
      if (blurEffectCls && visualCls) {
        // Style 2 = UIBlurEffectStyleDark (classic iOS 16 frosted dark blur)
        const eff = cc16Msg(blurEffectCls, "effectWithStyle:", [2]);
        const alloced = visualCls.alloc();
        if (eff && alloced) {
          blurView = alloced.initWithEffect_(eff);
          if (blurView) {
            cc16Msg(blurView, "setTag:", [CC16_BLUR_TAG]);
            cc16Msg(blurView, "setUserInteractionEnabled:", [false]);
            cc16Msg(view, "insertSubview:atIndex:", [blurView, 0]);
          }
        }
      }
    }

    if (blurView) {
      cc16Msg(blurView, "setFrame:", [[0, 0, w, h]]);
      cc16Msg(blurView, "setAlpha:", [blurAlpha]);
      const bLayer = cc16Msg(blurView, "layer");
      if (bLayer) {
        cc16Msg(bLayer, "setCornerRadius:", [Math.min(cc16Prefs().radius, Math.min(w, h) * 0.36)]);
        cc16Msg(bLayer, "setCornerCurve:", ["continuous"]);
        cc16Msg(bLayer, "setMasksToBounds:", [true]);
      }
    }

    // Dark frosted tint to cover translucent Liquid Glass shimmer
    cc16Msg(view, "setBackgroundColor:", [cc16Color(0.08, Math.min(0.88, blurAlpha * 0.90))]);
  } catch (e) {
    cc16Log("blur err: " + e);
  }
}

function cc16TintSliderGlyphs(view, depth) {
  if (!view || depth > CC16_MAX_DEPTH) return;
  try {
    const d = cc16Desc(view);
    if (d.indexOf("UIImageView") >= 0 || d.indexOf("Glyph") >= 0 || d.indexOf("CAPackage") >= 0) {
      cc16Msg(view, "setTintColor:", [cc16Color(0.20, 0.92)]);
    }
    const subviews = cc16Msg(view, "subviews");
    if (Array.isArray(subviews)) {
      for (let i = 0; i < subviews.length; i++) {
        cc16TintSliderGlyphs(subviews[i], depth + 1);
      }
    }
  } catch (e) {}
}

function cc16WalkTree(view, radius, hideBorders, allowClipping, depth) {
  if (!view || depth > CC16_MAX_DEPTH) return;
  cc16ApplyRoundedSquare(view, radius, hideBorders, allowClipping);
  try {
    const subviews = cc16Msg(view, "subviews");
    if (Array.isArray(subviews)) {
      for (let i = 0; i < subviews.length; i++) {
        cc16WalkTree(subviews[i], radius, hideBorders, allowClipping, depth + 1);
      }
    }
  } catch (e) {}
}

function cc16StyleSlider(view) {
  if (!cc16Enabled || !view) return;
  const p = cc16Prefs();
  cc16WalkTree(view, p.sliderRadius, p.hideBorders, true, 0);
  // Also style superview so the outer pill mask becomes rounded-square
  try {
    const parent = cc16Msg(view, "superview");
    if (parent) {
      cc16ApplyRoundedSquare(parent, p.sliderRadius, p.hideBorders, true);
      cc16ApplyBlurBackdrop(parent, p.blurAlpha);
    }
  } catch (e) {}
  cc16TintSliderGlyphs(view, 0);
}

function cc16StyleTile(view, isContainer) {
  if (!cc16Enabled || !view) return;
  const p = cc16Prefs();
  // Do NOT force clipsToBounds on outer module containers (prevents context-menu clipping)
  cc16WalkTree(view, p.radius, p.hideBorders, !isContainer, 0);
  if (isContainer) {
    cc16ApplyBlurBackdrop(view, p.blurAlpha);
  }
}

function cc16RestyleAllVisible() {
  if (!cc16Enabled) return;
  const p = cc16Prefs();
  let count = 0;

  const containers = ["CCUIContentModuleContentContainerView"];
  for (let c = 0; c < containers.length; c++) {
    let list = [];
    try { list = views(containers[c]) || []; } catch (e) { continue; }
    for (let i = 0; i < list.length; i++) {
      cc16StyleTile(list[i], true);
      count++;
    }
  }

  const buttons = ["CCUIRoundButton", "CCUIButtonModuleView", "CCUILabeledRoundButton"];
  for (let b = 0; b < buttons.length; b++) {
    let list = [];
    try { list = views(buttons[b]) || []; } catch (e) { continue; }
    for (let i = 0; i < list.length; i++) {
      cc16StyleTile(list[i], false);
      count++;
    }
  }

  let mats = [];
  try { mats = views("MTMaterialView") || []; } catch (e) {}
  for (let i = 0; i < mats.length; i++) {
    if (!cc16IsInsideCC(mats[i])) continue;
    cc16ApplyRoundedSquare(mats[i], p.radius, p.hideBorders, false);
    cc16ApplyBlurBackdrop(mats[i], p.blurAlpha);
    count++;
  }

  let sliders = [];
  try { sliders = views("CCUIContinuousSliderView") || []; } catch (e) {}
  for (let i = 0; i < sliders.length; i++) {
    cc16StyleSlider(sliders[i]);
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

  cc16HookSafe("CCUIContentModuleContentContainerView", "layoutSubviews", function (self, orig) {
    orig();
    if (!cc16Enabled) return;
    cc16StyleTile(self, true);
  });

  cc16HookSafe("CCUIRoundButton", "layoutSubviews", function (self, orig) {
    orig();
    if (!cc16Enabled) return;
    cc16StyleTile(self, false);
  });

  cc16HookSafe("CCUIRoundButton", "setSelected:", function (self, orig, val) {
    orig(val);
    if (!cc16Enabled) return;
    cc16StyleTile(self, false);
  });

  cc16HookSafe("CCUIRoundButton", "setHighlighted:", function (self, orig, val) {
    orig(val);
    if (!cc16Enabled) return;
    cc16StyleTile(self, false);
  });

  cc16HookSafe("CCUIButtonModuleView", "layoutSubviews", function (self, orig) {
    orig();
    if (!cc16Enabled) return;
    cc16StyleTile(self, false);
  });

  cc16HookSafe("CCUIButtonModuleView", "setSelected:", function (self, orig, val) {
    orig(val);
    if (!cc16Enabled) return;
    cc16StyleTile(self, false);
  });

  cc16HookSafe("CCUIContinuousSliderView", "layoutSubviews", function (self, orig) {
    orig();
    if (!cc16Enabled) return;
    cc16StyleSlider(self);
  });

  cc16HookSafe("CCUIContinuousSliderView", "setValue:", function (self, orig, val) {
    orig(val);
    if (!cc16Enabled) return;
    cc16StyleSlider(self);
  });

  cc16HookSafe("CCUIContinuousSliderView", "setGlyphState:", function (self, orig, val) {
    orig(val);
    if (!cc16Enabled) return;
    cc16StyleSlider(self);
  });

  cc16HookSafe("MTMaterialView", "layoutSubviews", function (self, orig) {
    orig();
    if (!cc16Enabled || !cc16IsInsideCC(self)) return;
    const p = cc16Prefs();
    cc16ApplyRoundedSquare(self, p.radius, p.hideBorders, false);
    cc16ApplyBlurBackdrop(self, p.blurAlpha);
  });

  cc16Log("hooks ready");
}

// Install immediately on load (same pattern as AniTime in jinsb)
cc16InstallHooks();
after(0.4, function () {
  if (cc16Enabled) cc16RestyleAllVisible();
});

onSwitch(function (on) {
  cc16Enabled = !!on;
  if (cc16Enabled) {
    cc16InstallHooks();
    after(0.2, function () { cc16RestyleAllVisible(); });
  }
  cc16Log(cc16Enabled ? "on" : "off");
});

onPrefs(function () {
  if (cc16Enabled) {
    after(0.05, function () { cc16RestyleAllVisible(); });
  }
});

cc16Log("v1.0.2 loaded: CCUIContainer=" + !!cc16Cls("CCUIContentModuleContentContainerView") +
  " CCUIRoundButton=" + !!cc16Cls("CCUIRoundButton") +
  " CCUIButtonModuleView=" + !!cc16Cls("CCUIButtonModuleView") +
  " Slider=" + !!cc16Cls("CCUIContinuousSliderView") +
  " MTMaterialView=" + !!cc16Cls("MTMaterialView"));
