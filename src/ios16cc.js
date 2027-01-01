// ======================================================================
// ClassicCC16 v1.0.4 for jinsb (iOS 27.0 - 27.2.x)
// Clean, zero-lag iOS 16-inspired polish without "circle inside square" bugs:
//   - Does NOT paint opaque boxes behind round buttons (removes ugly outlines)
//   - Smoothly strips borders/shadows on CC containers and buttons
//   - Enforces sane iOS 16 squircle radii (prevents broken sharp 1-2pt sliders)
//   - No recursive walks, no extra UIVisualEffectView, no setValue: lag
//   - Plain ASCII only
// ======================================================================

const CC16_DEFAULT_RADIUS = 18;
const CC16_DEFAULT_SLIDER_RADIUS = 20;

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

function cc16Prefs() {
  return {
    // Keep minimum at 14pt so tiles look like clean iOS 16 squircles, not harsh boxes
    radius: cc16Clamp(cc16Num(pref("cornerRadius"), CC16_DEFAULT_RADIUS), 14, 24),
    sliderRadius: cc16Clamp(cc16Num(pref("sliderRadius"), CC16_DEFAULT_SLIDER_RADIUS), 16, 26),
    hideBorders: pref("hideGlassBorders") !== false
  };
}

function cc16CleanLayer(view, targetRadius, hideBorders, clipWhenCompact) {
  if (!view) return;
  try {
    const bounds = cc16Msg(view, "bounds");
    if (!bounds || bounds.length < 4) return;
    const w = cc16Num(bounds[2], 0);
    const h = cc16Num(bounds[3], 0);
    if (w < 28 || h < 28) return;

    const layer = cc16Msg(view, "layer");
    if (!layer) return;

    const minSide = Math.min(w, h);
    const r = Math.min(targetRadius, minSide * 0.34);

    cc16Msg(layer, "setCornerRadius:", [r]);
    cc16Msg(layer, "setCornerCurve:", ["continuous"]);

    if (hideBorders) {
      cc16Msg(layer, "setBorderWidth:", [0]);
      cc16Msg(layer, "setShadowOpacity:", [0]);
    }

    // Never clip expanded modules or long-press context menus
    const isExpanded = (w > 240 && h > 200);
    if (isExpanded) {
      cc16Msg(view, "setClipsToBounds:", [false]);
    } else if (clipWhenCompact) {
      cc16Msg(view, "setClipsToBounds:", [true]);
    }
  } catch (e) {}
}

function cc16StyleContainer(view) {
  if (!cc16Enabled || !view) return;
  const p = cc16Prefs();
  // IMPORTANT: Do NOT set backgroundColor here - avoids dark square box around round buttons.
  cc16CleanLayer(view, p.radius, p.hideBorders, false);
}

function cc16StyleButton(view) {
  if (!cc16Enabled || !view) return;
  const p = cc16Prefs();
  cc16CleanLayer(view, p.radius, p.hideBorders, true);
}

function cc16StyleSlider(view) {
  if (!cc16Enabled || !view) return;
  const p = cc16Prefs();
  cc16CleanLayer(view, p.sliderRadius, p.hideBorders, true);
}

function cc16RestyleOnce() {
  if (!cc16Enabled) return;
  let count = 0;

  let containers = [];
  try { containers = views("CCUIContentModuleContentContainerView") || []; } catch (e) {}
  for (let i = 0; i < containers.length; i++) {
    cc16StyleContainer(containers[i]);
    count++;
  }

  let btns = [];
  try { btns = views("CCUIButtonModuleView") || []; } catch (e) {}
  for (let i = 0; i < btns.length; i++) {
    cc16StyleButton(btns[i]);
    count++;
  }

  let roundBtns = [];
  try { roundBtns = views("CCUIRoundButton") || []; } catch (e) {}
  for (let i = 0; i < roundBtns.length; i++) {
    cc16StyleButton(roundBtns[i]);
    count++;
  }

  let sliders = [];
  try { sliders = views("CCUIContinuousSliderView") || []; } catch (e) {}
  for (let i = 0; i < sliders.length; i++) {
    cc16StyleSlider(sliders[i]);
    count++;
  }

  cc16Log("v1.0.4 styled " + count + " view(s)");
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
    cc16StyleContainer(self);
  });

  cc16HookSafe("CCUIButtonModuleView", "layoutSubviews", function (self, orig) {
    orig();
    cc16StyleButton(self);
  });

  cc16HookSafe("CCUIRoundButton", "layoutSubviews", function (self, orig) {
    orig();
    cc16StyleButton(self);
  });

  cc16HookSafe("CCUIContinuousSliderView", "layoutSubviews", function (self, orig) {
    orig();
    cc16StyleSlider(self);
  });

  cc16Log("v1.0.4 hooks ready");
}

cc16InstallHooks();
after(0.4, function () {
  if (cc16Enabled) cc16RestyleOnce();
});

onSwitch(function (on) {
  cc16Enabled = !!on;
  if (cc16Enabled) {
    cc16InstallHooks();
    after(0.2, function () { cc16RestyleOnce(); });
  }
  cc16Log(cc16Enabled ? "on" : "off");
});

onPrefs(function () {
  if (cc16Enabled) {
    after(0.05, function () { cc16RestyleOnce(); });
  }
});

cc16Log("v1.0.4 loaded");
