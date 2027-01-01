// ======================================================================
// StatusPill v1.1.0 for jinsb (iOS 27.0 - 27.2.x)
// Implements the user's polished status bar concept + VPN badge:
//   - Compact vertical dark pill (#1C1C1E) framed by an open U-shaped
//     battery progress arc (#34C759 green, amber <30%, red <20%)
//   - Inside top-to-bottom: Wi-Fi icon, 5 cellular signal dots, bold
//     battery percentage
//   - Compact outlined [VPN] badge shown when VPN is active, positioned
//     beside the clock ("time") or next to StatusPill ("pill")
//   - Positioned above SBStatusBarWindow (level 1001), non-blocking
//   - Zero ObjC blocks, zero bridge spam (respondsToSelector: guards)
//   - Plain ASCII only, hooks install immediately
// ======================================================================

const SP_TAG_WIN = 170028001;
const SP_TAG_VPN_WIN = 170028002;
const SP_REFRESH_SEC = 5.0;

let spEnabled = true;
let spTimerRunning = false;
let spWin = null;
let spCard = null;
let spArcFill = null;
let spArcTrack = null;
let spWifiIcon = null;
let spDots = [];
let spPctLbl = null;
let spVpnWin = null;
let spVpnBadge = null;
let spLastPct = -1;
let spLastWifi = null;
let spLastBars = -1;
let spLastVpn = null;
let spHooksInstalled = false;

function spLog(msg) { log("[StatusPill] " + msg); }
function spCls(name) { try { return cls(name) || null; } catch (e) { return null; } }
function spNum(v, d) { const n = Number(v); return isFinite(n) ? n : d; }
function spClamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

function spMsg(obj, sel, args) {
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

function spResponds(obj, sel) {
  if (!obj) return false;
  try {
    const r = obj.respondsToSelector_;
    if (typeof r === "function") return !!r.call(obj, sel);
    const stem = sel.split(":").filter(function (s) { return s.length > 0; }).join("_");
    return typeof obj[sel] === "function" || typeof obj[stem + "_"] === "function";
  } catch (e) {
    return false;
  }
}

function spSafeCall(obj, sel, args, fallback) {
  if (!obj || !spResponds(obj, sel)) return fallback;
  const v = spMsg(obj, sel, args);
  return v === null || typeof v === "undefined" ? fallback : v;
}

function spWhite(w, a) {
  return spMsg(spCls("UIColor"), "colorWithWhite:alpha:", [w, a]);
}

function spClear() {
  return spMsg(spCls("UIColor"), "clearColor");
}

function spRGB(r, g, b, a) {
  return spMsg(spCls("UIColor"), "colorWithRed:green:blue:alpha:", [r, g, b, a]);
}

function spCGColor(c) {
  return c ? spMsg(c, "CGColor") : null;
}

function spPrefs() {
  const posRaw = String(pref("vpnPosition") || "time").toLowerCase().trim();
  return {
    offsetX: spClamp(spNum(pref("offsetX"), 12), 2, 48),
    offsetY: spClamp(spNum(pref("offsetY"), 5), 0, 32),
    scale: spClamp(spNum(pref("scale"), 1.0), 0.75, 1.35),
    hideSystemRight: pref("hideSystemRight") !== false,
    showTrackGray: pref("showTrackGray") !== false,
    showVpn: pref("showVpn") !== false,
    vpnPosition: posRaw === "pill" ? "pill" : "time",
    vpnOffsetX: spClamp(spNum(pref("vpnOffsetX"), 80), 40, 140)
  };
}

function spSymbol(name, size) {
  const imgCls = spCls("UIImage");
  if (!imgCls) return null;
  let img = spMsg(imgCls, "systemImageNamed:", [name]);
  if (!img) return null;
  const cfgCls = spCls("UIImageSymbolConfiguration");
  if (cfgCls && size) {
    const cfg = spMsg(cfgCls, "configurationWithPointSize:weight:", [size, 6]);
    if (cfg) {
      const s = spMsg(img, "imageByApplyingSymbolConfiguration:", [cfg]);
      if (s) img = s;
    }
  }
  return img;
}

function spBatteryInfo() {
  let pct = 100;
  let charging = false;
  try {
    const devCls = spCls("UIDevice");
    const dev = devCls ? spMsg(devCls, "currentDevice") : null;
    if (dev) {
      spSafeCall(dev, "setBatteryMonitoringEnabled:", [true], null);
      const lvl = spNum(spSafeCall(dev, "batteryLevel", [], -1), -1);
      if (lvl >= 0 && lvl <= 1.0) pct = Math.round(lvl * 100);
      const st = spNum(spSafeCall(dev, "batteryState", [], 0), 0);
      charging = st === 2 || st === 3;
    }
  } catch (e) {}
  return { pct: spClamp(pct, 0, 100), charging: charging };
}

function spWifiConnected() {
  try {
    const wmCls = spCls("SBWiFiManager");
    const wm = wmCls ? spMsg(wmCls, "sharedInstance") : null;
    if (!wm) return true;
    if (spResponds(wm, "isAssociated")) return !!spMsg(wm, "isAssociated");
    if (spResponds(wm, "wiFiEnabled")) return !!spMsg(wm, "wiFiEnabled");
  } catch (e) {}
  return true;
}

function spCellBars() {
  try {
    const tmCls = spCls("SBTelephonyManager");
    const tm = tmCls ? spMsg(tmCls, "sharedTelephonyManager") : null;
    if (tm && spResponds(tm, "signalStrengthBars")) {
      const b = spNum(spMsg(tm, "signalStrengthBars"), 4);
      return spClamp(Math.round((b / 4) * 5), 0, 5);
    }
  } catch (e) {}
  return 4;
}

function spVpnActive() {
  // 1. Check SBTelephonyManager VPN flag (fastest SpringBoard source)
  try {
    const tmCls = spCls("SBTelephonyManager");
    const tm = tmCls ? spMsg(tmCls, "sharedTelephonyManager") : null;
    if (tm && spResponds(tm, "isUsingVPNConnection")) {
      if (spMsg(tm, "isUsingVPNConnection")) return true;
    }
  } catch (e) {}

  // 2. Check NEVPNManager connection status (2 = connecting, 3 = connected)
  try {
    const neCls = spCls("NEVPNManager");
    if (neCls && spResponds(neCls, "sharedManager")) {
      const mgr = spMsg(neCls, "sharedManager");
      const conn = mgr && spResponds(mgr, "connection") ? spMsg(mgr, "connection") : null;
      if (conn && spResponds(conn, "status")) {
        const st = spNum(spMsg(conn, "status"), 0);
        if (st === 2 || st === 3) return true;
      }
    }
  } catch (e) {}

  // 3. Check active STUIStatusBar indicator items for VPN label
  try {
    const list = views("STUIStatusBarStringView") || [];
    for (let i = 0; i < Math.min(list.length, 24); i++) {
      const txt = spResponds(list[i], "text") ? String(spMsg(list[i], "text") || "") : "";
      if (txt === "VPN") {
        const alpha = spNum(spSafeCall(list[i], "alpha", [], 1), 1);
        const hidden = !!spSafeCall(list[i], "isHidden", [], false);
        if (!hidden && alpha > 0.01) return true;
      }
    }
  } catch (e) {}

  return false;
}

function spBatteryColor(pct, charging) {
  if (charging) return spRGB(0.20, 0.78, 0.35, 1.0);
  if (pct <= 15) return spRGB(1.0, 0.23, 0.19, 1.0);
  if (pct <= 30) return spRGB(1.0, 0.80, 0.0, 1.0);
  return spRGB(0.20, 0.78, 0.35, 1.0);
}

function spBuildArcPath(cx, cy, radius) {
  const pathCls = spCls("UIBezierPath");
  if (!pathCls) return null;
  const startAngle = -Math.PI * 0.32;
  const endAngle = Math.PI * 1.32;
  return spMsg(pathCls, "bezierPathWithArcCenter:radius:startAngle:endAngle:clockwise:", [
    [cx, cy], radius, startAngle, endAngle, true
  ]);
}

function spMainScene() {
  try {
    const app = spMsg(spCls("UIApplication"), "sharedApplication");
    const wins = app ? spMsg(app, "windows") : null;
    if (Array.isArray(wins) && wins.length > 0) {
      return spMsg(wins[0], "windowScene");
    }
  } catch (e) {}
  return null;
}

function spEnsureWindow() {
  const p = spPrefs();
  const screenW = spNum(typeof device !== "undefined" ? device.width : 393, 393);
  const w = Math.round(44 * p.scale);
  const h = Math.round(44 * p.scale);
  const x = Math.round(screenW - w - p.offsetX);
  const y = Math.round(p.offsetY);

  if (!spWin) {
    const wCls = spCls("UIWindow");
    const vCls = spCls("UIView");
    const lCls = spCls("UILabel");
    const ivCls = spCls("UIImageView");
    const shCls = spCls("CAShapeLayer");
    if (!wCls || !vCls || !shCls) return null;

    const scene = spMainScene();
    const alloced = wCls.alloc();
    spWin = (scene && typeof alloced.initWithWindowScene_ === "function")
      ? alloced.initWithWindowScene_(scene)
      : alloced.initWithFrame_([x, y, w, h]);
    if (!spWin) return null;

    spMsg(spWin, "setTag:", [SP_TAG_WIN]);
    spMsg(spWin, "setFrame:", [[x, y, w, h]]);
    spMsg(spWin, "setWindowLevel:", [1001]);
    spMsg(spWin, "setBackgroundColor:", [spClear()]);
    spMsg(spWin, "setOpaque:", [false]);
    spMsg(spWin, "setUserInteractionEnabled:", [false]);

    spCard = vCls.alloc().initWithFrame_([0, 0, w, h]);
    spMsg(spCard, "setBackgroundColor:", [spClear()]);
    spMsg(spCard, "setOpaque:", [false]);
    spMsg(spCard, "setUserInteractionEnabled:", [false]);

    const cx = w / 2;
    const cy = h / 2 + 1;
    const arcR = Math.min(w, h) * 0.43;
    const arcPath = spBuildArcPath(cx, cy, arcR);
    const cgPath = arcPath ? spMsg(arcPath, "CGPath") : null;
    const strokeW = Math.max(2.6, 3.0 * p.scale);

    if (cgPath) {
      spArcTrack = spMsg(shCls, "layer");
      if (spArcTrack) {
        spMsg(spArcTrack, "setPath:", [cgPath]);
        spMsg(spArcTrack, "setFillColor:", [null]);
        spMsg(spArcTrack, "setStrokeColor:", [spCGColor(spWhite(0.82, p.showTrackGray ? 0.55 : 0.0))]);
        spMsg(spArcTrack, "setLineWidth:", [strokeW]);
        spMsg(spArcTrack, "setLineCap:", ["round"]);
        const cl = spMsg(spCard, "layer");
        if (cl) spMsg(cl, "addSublayer:", [spArcTrack]);
      }

      spArcFill = spMsg(shCls, "layer");
      if (spArcFill) {
        spMsg(spArcFill, "setPath:", [cgPath]);
        spMsg(spArcFill, "setFillColor:", [null]);
        spMsg(spArcFill, "setStrokeColor:", [spCGColor(spRGB(0.20, 0.78, 0.35, 1.0))]);
        spMsg(spArcFill, "setLineWidth:", [strokeW]);
        spMsg(spArcFill, "setLineCap:", ["round"]);
        spMsg(spArcFill, "setStrokeStart:", [0.0]);
        spMsg(spArcFill, "setStrokeEnd:", [1.0]);
        const cl = spMsg(spCard, "layer");
        if (cl) spMsg(cl, "addSublayer:", [spArcFill]);
      }
    }

    const pillW = Math.round(w * 0.50);
    const pillH = Math.round(h * 0.76);
    const pillX = Math.round((w - pillW) / 2);
    const pillY = Math.round((h - pillH) / 2 - 1);
    const pill = vCls.alloc().initWithFrame_([pillX, pillY, pillW, pillH]);
    if (pill) {
      spMsg(pill, "setBackgroundColor:", [spRGB(0.11, 0.11, 0.12, 0.96)]);
      spMsg(pill, "setUserInteractionEnabled:", [false]);
      const pl = spMsg(pill, "layer");
      if (pl) {
        spMsg(pl, "setCornerRadius:", [Math.round(pillW * 0.34)]);
        spMsg(pl, "setCornerCurve:", ["continuous"]);
        spMsg(pl, "setMasksToBounds:", [true]);
      }

      if (ivCls) {
        const iconSize = Math.round(pillW * 0.56);
        spWifiIcon = ivCls.alloc().initWithFrame_([
          Math.round((pillW - iconSize) / 2),
          Math.round(pillH * 0.10),
          iconSize,
          Math.round(iconSize * 0.85)
        ]);
        if (spWifiIcon) {
          const wImg = spSymbol("wifi", Math.round(9 * p.scale));
          if (wImg) spMsg(spWifiIcon, "setImage:", [wImg]);
          spMsg(spWifiIcon, "setTintColor:", [spWhite(1.0, 0.98)]);
          spMsg(spWifiIcon, "setContentMode:", [1]);
          spMsg(spWifiIcon, "setUserInteractionEnabled:", [false]);
          spMsg(pill, "addSubview:", [spWifiIcon]);
        }
      }

      spDots = [];
      const dotCount = 5;
      const dotSize = Math.max(2.2, 2.4 * p.scale);
      const gap = Math.max(1.1, 1.3 * p.scale);
      const rowW = dotCount * dotSize + (dotCount - 1) * gap;
      const startX = (pillW - rowW) / 2;
      const dotY = pillH * 0.44;
      for (let i = 0; i < dotCount; i++) {
        const dot = vCls.alloc().initWithFrame_([startX + i * (dotSize + gap), dotY, dotSize, dotSize]);
        if (dot) {
          spMsg(dot, "setBackgroundColor:", [spWhite(1.0, 0.96)]);
          spMsg(dot, "setUserInteractionEnabled:", [false]);
          const dl = spMsg(dot, "layer");
          if (dl) spMsg(dl, "setCornerRadius:", [dotSize / 2]);
          spMsg(pill, "addSubview:", [dot]);
          spDots.push(dot);
        }
      }

      if (lCls) {
        spPctLbl = lCls.alloc().initWithFrame_([0, Math.round(pillH * 0.54), pillW, Math.round(pillH * 0.38)]);
        if (spPctLbl) {
          spMsg(spPctLbl, "setTextColor:", [spWhite(1.0, 0.98)]);
          spMsg(spPctLbl, "setTextAlignment:", [1]);
          spMsg(spPctLbl, "setAdjustsFontSizeToFitWidth:", [true]);
          spMsg(spPctLbl, "setUserInteractionEnabled:", [false]);
          const fCls = spCls("UIFont");
          if (fCls) {
            const font = spMsg(fCls, "boldSystemFontOfSize:", [Math.round(10.5 * p.scale)]);
            if (font) spMsg(spPctLbl, "setFont:", [font]);
          }
          spMsg(spPctLbl, "setText:", ["99"]);
          spMsg(pill, "addSubview:", [spPctLbl]);
        }
      }

      spMsg(spCard, "addSubview:", [pill]);
    }

    spMsg(spWin, "addSubview:", [spCard]);
    spLog("pill ready frame=[" + x + "," + y + "," + w + "," + h + "]");
  }

  spMsg(spWin, "setFrame:", [[x, y, w, h]]);
  spMsg(spWin, "setHidden:", [!spEnabled]);
  return spWin;
}

function spEnsureVpnWindow() {
  const p = spPrefs();
  const screenW = spNum(typeof device !== "undefined" ? device.width : 393, 393);
  const pillW = Math.round(44 * p.scale);
  const pillX = Math.round(screenW - pillW - p.offsetX);

  const vw = Math.round(33 * p.scale);
  const vh = Math.round(16 * p.scale);
  const vx = p.vpnPosition === "pill"
    ? Math.round(pillX - vw - 5)
    : Math.round(p.vpnOffsetX);
  const vy = p.vpnPosition === "pill"
    ? Math.round(p.offsetY + (pillW - vh) / 2)
    : Math.round(p.offsetY + 13);

  if (!spVpnWin) {
    const wCls = spCls("UIWindow");
    const lCls = spCls("UILabel");
    if (!wCls || !lCls) return null;

    const scene = spMainScene();
    const alloced = wCls.alloc();
    spVpnWin = (scene && typeof alloced.initWithWindowScene_ === "function")
      ? alloced.initWithWindowScene_(scene)
      : alloced.initWithFrame_([vx, vy, vw, vh]);
    if (!spVpnWin) return null;

    spMsg(spVpnWin, "setTag:", [SP_TAG_VPN_WIN]);
    spMsg(spVpnWin, "setFrame:", [[vx, vy, vw, vh]]);
    spMsg(spVpnWin, "setWindowLevel:", [1001]);
    spMsg(spVpnWin, "setBackgroundColor:", [spClear()]);
    spMsg(spVpnWin, "setOpaque:", [false]);
    spMsg(spVpnWin, "setUserInteractionEnabled:", [false]);

    spVpnBadge = lCls.alloc().initWithFrame_([0, 0, vw, vh]);
    if (spVpnBadge) {
      spMsg(spVpnBadge, "setText:", ["VPN"]);
      spMsg(spVpnBadge, "setTextAlignment:", [1]);
      spMsg(spVpnBadge, "setTextColor:", [spWhite(1.0, 0.96)]);
      spMsg(spVpnBadge, "setBackgroundColor:", [spRGB(0.0, 0.0, 0.0, 0.16)]);
      spMsg(spVpnBadge, "setUserInteractionEnabled:", [false]);
      const fCls = spCls("UIFont");
      if (fCls) {
        const font = spMsg(fCls, "boldSystemFontOfSize:", [Math.round(8.5 * p.scale)]);
        if (font) spMsg(spVpnBadge, "setFont:", [font]);
      }
      const bl = spMsg(spVpnBadge, "layer");
      if (bl) {
        spMsg(bl, "setCornerRadius:", [Math.round(4.5 * p.scale)]);
        spMsg(bl, "setCornerCurve:", ["continuous"]);
        spMsg(bl, "setMasksToBounds:", [true]);
        spMsg(bl, "setBorderWidth:", [Math.max(1.0, 1.2 * p.scale)]);
        spMsg(bl, "setBorderColor:", [spCGColor(spWhite(1.0, 0.95))]);
      }
      spMsg(spVpnWin, "addSubview:", [spVpnBadge]);
    }
    spLog("vpn badge ready pos=" + p.vpnPosition + " frame=[" + vx + "," + vy + "," + vw + "," + vh + "]");
  }

  spMsg(spVpnWin, "setFrame:", [[vx, vy, vw, vh]]);
  if (spVpnBadge) spMsg(spVpnBadge, "setFrame:", [[0, 0, vw, vh]]);
  return spVpnWin;
}

function spUpdateStatus() {
  if (!spEnabled) return;
  const p = spPrefs();
  const win = spEnsureWindow();
  if (!win) return;

  const bat = spBatteryInfo();
  const wifi = spWifiConnected();
  const bars = spCellBars();
  const vpn = p.showVpn ? spVpnActive() : false;

  if (bat.pct !== spLastPct) {
    spLastPct = bat.pct;
    if (spPctLbl) spMsg(spPctLbl, "setText:", [String(bat.pct)]);
    if (spArcFill) {
      const ratio = spClamp(bat.pct / 100.0, 0.04, 1.0);
      spMsg(spArcFill, "setStrokeEnd:", [ratio]);
      spMsg(spArcFill, "setStrokeColor:", [spCGColor(spBatteryColor(bat.pct, bat.charging))]);
    }
  }

  if (wifi !== spLastWifi && spWifiIcon) {
    spLastWifi = wifi;
    const img = spSymbol(wifi ? "wifi" : "wifi.slash", 9);
    if (img) spMsg(spWifiIcon, "setImage:", [img]);
    spMsg(spWifiIcon, "setAlpha:", [wifi ? 1.0 : 0.42]);
  }

  if (bars !== spLastBars && spDots.length > 0) {
    spLastBars = bars;
    for (let i = 0; i < spDots.length; i++) {
      spMsg(spDots[i], "setAlpha:", [i < bars ? 1.0 : 0.28]);
    }
  }

  if (p.showVpn) {
    const vWin = spEnsureVpnWindow();
    if (vWin) {
      spMsg(vWin, "setHidden:", [!vpn]);
    }
    if (vpn !== spLastVpn) {
      spLastVpn = vpn;
      spLog("vpn=" + vpn);
    }
  } else if (spVpnWin) {
    spMsg(spVpnWin, "setHidden:", [true]);
  }
}

function spHideNativeRightCluster(wrapper) {
  if (!spEnabled || !wrapper) return;
  const p = spPrefs();
  if (!p.hideSystemRight) return;
  try {
    const subs = spMsg(wrapper, "subviews");
    if (!Array.isArray(subs)) return;
    const screenW = spNum(typeof device !== "undefined" ? device.width : 393, 393);
    for (let i = 0; i < subs.length; i++) {
      const sub = subs[i];
      if (!sub) continue;
      const inner = spMsg(sub, "subviews");
      if (!Array.isArray(inner)) continue;
      for (let j = 0; j < inner.length; j++) {
        const el = inner[j];
        const f = spMsg(el, "frame");
        if (!f || f.length < 4) continue;
        const ex = spNum(f[0], 0);
        const ew = spNum(f[2], 0);
        if (ex > screenW * 0.58 && ew > 8 && ew < screenW * 0.45) {
          spMsg(el, "setAlpha:", [0.0]);
        }
      }
    }
  } catch (e) {}
}

function spRestoreNativeRightCluster() {
  try {
    const list = views("STUIStatusBar_Wrapper") || [];
    for (let k = 0; k < list.length; k++) {
      const subs = spMsg(list[k], "subviews");
      if (!Array.isArray(subs)) continue;
      for (let i = 0; i < subs.length; i++) {
        const inner = spMsg(subs[i], "subviews");
        if (!Array.isArray(inner)) continue;
        for (let j = 0; j < inner.length; j++) {
          spMsg(inner[j], "setAlpha:", [1.0]);
        }
      }
    }
  } catch (e) {}
}

function spStartTimer() {
  if (spTimerRunning) return;
  spTimerRunning = true;
  function tick() {
    if (!spEnabled) {
      spTimerRunning = false;
      return;
    }
    spUpdateStatus();
    after(SP_REFRESH_SEC, tick);
  }
  tick();
}

function spInstallHooks() {
  if (spHooksInstalled) return;
  spHooksInstalled = true;
  if (spCls("STUIStatusBar_Wrapper")) {
    try {
      hook("STUIStatusBar_Wrapper", "layoutSubviews", function (self, orig) {
        orig();
        spHideNativeRightCluster(self);
      });
      spLog("hooked STUIStatusBar_Wrapper layoutSubviews");
    } catch (e) {
      spLog("hook fail STUIStatusBar_Wrapper: " + e);
    }
  }
}

spInstallHooks();
spStartTimer();

onSwitch(function (on) {
  spEnabled = !!on;
  if (spEnabled) {
    spInstallHooks();
    spUpdateStatus();
    spStartTimer();
  } else {
    if (spWin) spMsg(spWin, "setHidden:", [true]);
    if (spVpnWin) spMsg(spVpnWin, "setHidden:", [true]);
    spRestoreNativeRightCluster();
  }
  spLog(spEnabled ? "on" : "off");
});

onPrefs(function () {
  spLastPct = -1;
  spLastWifi = null;
  spLastBars = -1;
  spLastVpn = null;
  spUpdateStatus();
  spLog("prefs updated");
});

spLog("v1.1.0 loaded: STUIStatusBar_Wrapper=" + !!spCls("STUIStatusBar_Wrapper") +
  " SBWiFiManager=" + !!spCls("SBWiFiManager") +
  " SBTelephonyManager=" + !!spCls("SBTelephonyManager") +
  " NEVPNManager=" + !!spCls("NEVPNManager"));
