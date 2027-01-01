// ClassicCC15 for jinsb: replaces the iOS Control Center with an iOS 15 layout.
// (The jinsb package is ControlCenter27, com.urzex.controlcenter27; this is its script.)
// Modules: Bridge, Sys (adapters), UI, Touch, Widgets, Popup, Grid, CC (lifecycle).
// Not tested on a device. Every optional system API is probed with respondsToSelector:.

const TAG = 150015;
const VC = "CCUIModularControlCenterOverlayViewController";

// ===================================================================== Bridge
function safe(tag, fn, fallback) {
  try { return fn(); } catch (e) { log("CC15 " + tag + ": " + e); return fallback; }
}
function has(o, sel) { return !!(o && o.respondsToSelector_(sel)); }
const warned = {};
function missing(what) {
  if (!warned[what]) { warned[what] = true; log("CC15: API unavailable: " + what); }
  return null;
}
function shared(name, sel) {
  const c = cls(name);
  if (!c || !has(c, sel)) return missing(name + " " + sel);
  return c.call(sel);
}
function id(o) { return String(o.hash()); }
function opt(key, def) {
  const v = pref(key);
  return v === undefined || v === null ? def : v;
}

// ===================================================================== Sys
// read() returns true/false, or null when the state cannot be read.
// write(on) returns false when nothing could be done.
function adapter(getObj, readSel, writeFn) {
  return {
    read() {
      return safe(readSel, () => {
        const o = getObj();
        return has(o, readSel) ? !!o.call(readSel) : null;
      }, null);
    },
    write(on) {
      return safe("write " + readSel, () => {
        const o = getObj();
        return o ? writeFn(o, on) : false;
      }, false);
    }
  };
}
function setter(sel) {
  return (o, v) => { if (!has(o, sel)) return false; o.call(sel, v); return true; };
}

const Sys = {
  wifi: adapter(() => shared("SBWiFiManager", "sharedInstance"), "wiFiEnabled", setter("setWiFiEnabled:")),
  wifiName() {
    return safe("wifiName", () => {
      const m = shared("SBWiFiManager", "sharedInstance");
      return has(m, "currentNetworkName") ? m.call("currentNetworkName") : null;
    }, null);
  },
  bt: adapter(() => shared("BluetoothManager", "sharedInstance"), "enabled", (o, on) => {
    let done = false;
    if (has(o, "setPowered:")) { o.call("setPowered:", on); done = true; }
    if (has(o, "setEnabled:")) { o.call("setEnabled:", on); done = true; }
    return done;
  }),
  air: adapter(() => shared("SBAirplaneModeController", "sharedInstance"), "isInAirplaneMode", setter("setInAirplaneMode:")),
  cell: adapter(() => cls("PSCellularDataSettingsDetail") || missing("PSCellularDataSettingsDetail"), "isEnabled", setter("setEnabled:")),
  rotation: adapter(() => shared("SBOrientationLockManager", "sharedInstance"), "isUserLocked", (o, on) => {
    const sel = on ? "lock" : "unlock";
    if (!has(o, sel)) return false;
    o.call(sel);
    return true;
  }),
  mirroring() {
    return safe("mirroring", () => cls("UIScreen").screens().length > 1, false);
  },
  focus: {
    client: "com.apple.donotdisturb.control-center.module",
    read() {
      return safe("focus read", () => {
        const c = cls("DNDStateService");
        if (!has(c, "serviceForClientIdentifier:")) return missing("DNDStateService");
        const s = c.serviceForClientIdentifier_(this.client);
        if (!has(s, "queryCurrentStateWithError:")) return null;
        const st = s.queryCurrentStateWithError_(null);
        return has(st, "isActive") ? !!st.isActive() : null;
      }, null);
    },
    write(on) {
      return safe("focus write", () => {
        const c = cls("DNDModeAssertionService");
        const d = cls("DNDModeAssertionDetails");
        if (!has(c, "serviceForClientIdentifier:")) return false;
        const s = c.serviceForClientIdentifier_(this.client);
        if (!on) {
          if (!has(s, "invalidateAllActiveModeAssertionsWithError:")) return false;
          s.invalidateAllActiveModeAssertionsWithError_(null);
          return true;
        }
        const make = "userRequestedAssertionDetailsWithIdentifier:modeIdentifier:lifetime:";
        if (!has(d, make) || !has(s, "takeModeAssertionWithDetails:error:")) return false;
        const details = d.call(make, this.client, "com.apple.donotdisturb.mode.default", null);
        s.takeModeAssertionWithDetails_error_(details, null);
        return true;
      }, false);
    }
  },
  dark: {
    obj() {
      const c = cls("UISUserInterfaceStyleMode");
      return c ? c.alloc().init() : missing("UISUserInterfaceStyleMode");
    },
    read() {
      return safe("dark read", () => {
        const o = this.obj();
        return has(o, "modeValue") ? Number(o.modeValue()) === 2 : null;
      }, null);
    },
    write(on) {
      return safe("dark write", () => {
        const o = this.obj();
        if (!has(o, "setModeValue:")) return false;
        o.setModeValue_(on ? 2 : 1);
        return true;
      }, false);
    }
  },
  brightness: {
    get() { return safe("brightness", () => Number(cls("UIScreen").mainScreen().brightness()), 0.5); },
    set(v) { safe("setBrightness", () => cls("UIScreen").mainScreen().setBrightness_(v)); }
  },
  volume: {
    get() {
      return safe("volume", () => {
        const c = shared("SBVolumeControl", "sharedInstance");
        if (has(c, "_effectiveVolume")) return Number(c.call("_effectiveVolume"));
        const s = shared("AVAudioSession", "sharedInstance");
        return has(s, "outputVolume") ? Number(s.outputVolume()) : 0;
      }, 0);
    },
    set(v) {
      safe("setVolume", () => {
        const c = shared("SBVolumeControl", "sharedInstance");
        if (has(c, "setActiveCategoryVolume:")) { c.setActiveCategoryVolume_(v); return; }
        const a = shared("AVSystemController", "sharedAVSystemController");
        if (has(a, "setVolumeTo:forCategory:")) a.setVolumeTo_forCategory_(v, "Audio/Video");
      });
    }
  },
  torch: {
    ctl() {
      const c = shared("SBUIFlashlightController", "sharedInstance");
      return has(c, "setLevel:") && has(c, "level") ? c : null;
    },
    dev() {
      const c = cls("AVCaptureDevice");
      if (!has(c, "defaultDeviceWithMediaType:")) return null;
      const d = c.defaultDeviceWithMediaType_("vide");
      return has(d, "hasTorch") && d.hasTorch() ? d : null;
    },
    read() {
      return safe("torch", () => {
        const c = this.ctl();
        if (c) return Number(c.level()) > 0;
        const d = this.dev();
        return d ? Number(d.torchMode()) === 1 : null;
      }, null);
    },
    write(on, level) {
      return safe("setTorch", () => {
        const c = this.ctl();
        if (c) { c.setLevel_(on ? (level || 4) : 0); return true; }
        const d = this.dev();
        if (!d || !d.lockForConfiguration_(null)) return false;
        d.setTorchMode_(on ? 1 : 0);
        d.unlockForConfiguration();
        return true;
      }, false);
    }
  },
  media: {
    ctl() { return shared("SBMediaController", "sharedInstance"); },
    info() {
      const out = { title: "Не воспроизводится", artist: "", art: null, playing: false };
      safe("media", () => {
        const m = this.ctl();
        if (!m) return;
        if (has(m, "isPlaying")) out.playing = !!m.isPlaying();
        if (has(m, "nowPlayingApplication")) {
          const app = m.nowPlayingApplication();
          if (has(app, "displayName")) { out.title = app.displayName(); }
        }
        if (!has(m, "_nowPlayingInfo")) return;
        const d = m.call("_nowPlayingInfo");
        if (!d) return;
        const k = "kMRMediaRemoteNowPlayingInfo";
        if (d[k + "Title"]) out.title = String(d[k + "Title"]);
        if (d[k + "Artist"]) out.artist = String(d[k + "Artist"]);
        const data = d[k + "ArtworkData"];
        if (data) out.art = safe("artwork", () => cls("UIImage").imageWithData_(data), null);
      });
      return out;
    },
    toggle() {
      safe("play", () => {
        const m = this.ctl();
        if (has(m, "togglePlayPauseForEventSource:")) m.togglePlayPauseForEventSource_(0);
      });
    },
    skip(dir) {
      safe("skip", () => {
        const m = this.ctl();
        if (has(m, "changeTrack:eventSource:")) m.changeTrack_eventSource_(dir, 0);
      });
    }
  },
  openApp(bundle) {
    return safe("openApp", () => {
      const w = shared("LSApplicationWorkspace", "defaultWorkspace");
      return has(w, "openApplicationWithBundleID:") ? !!w.openApplicationWithBundleID_(bundle) : false;
    }, false);
  },
  openURL(url) {
    return safe("openURL", () => {
      const w = shared("LSApplicationWorkspace", "defaultWorkspace");
      if (!has(w, "openSensitiveURL:withOptions:")) return false;
      return !!w.openSensitiveURL_withOptions_(cls("NSURL").URLWithString_(url), null);
    }, false);
  },
  battery() {
    return safe("battery", () => {
      const d = cls("UIDevice").currentDevice();
      d.setBatteryMonitoringEnabled_(true);
      const l = Number(d.batteryLevel());
      return l < 0 ? "" : Math.round(l * 100) + " %";
    }, "");
  },
  haptic(style) {
    if (opt("haptics", true) === false) return;
    safe("haptic", () => {
      const c = cls("UIImpactFeedbackGenerator");
      if (c) c.alloc().initWithStyle_(style).impactOccurred();
    });
  }
};

// ===================================================================== UI
const UI = {
  rgb(r, g, b, a) { return cls("UIColor").colorWithRed_green_blue_alpha_(r / 255, g / 255, b / 255, a === undefined ? 1 : a); },
  white(w, a) { return cls("UIColor").colorWithWhite_alpha_(w, a); },
  view(parent, frame, color, radius) {
    const v = cls("UIView").alloc().initWithFrame_(frame);
    if (color) v.setBackgroundColor_(color);
    if (radius) UI.round(v, radius);
    v.setUserInteractionEnabled_(false);
    parent.addSubview_(v);
    return v;
  },
  round(v, r) {
    const l = v.layer();
    l.setCornerRadius_(r);
    if (has(l, "setCornerCurve:")) l.setCornerCurve_("continuous");
    v.setClipsToBounds_(true);
  },
  card(parent, frame, radius) {
    const v = UI.view(parent, frame, UI.white(0, 0.42), radius);
    v.setUserInteractionEnabled_(true);
    return v;
  },
  blur(parent, frame) {
    const e = cls("UIBlurEffect").effectWithStyle_(16); // systemUltraThinMaterialDark
    const v = cls("UIVisualEffectView").alloc().initWithEffect_(e);
    v.setFrame_(frame);
    v.setUserInteractionEnabled_(false);
    parent.addSubview_(v);
    return v;
  },
  symbol(names, size) {
    const I = cls("UIImage");
    const conf = cls("UIImageSymbolConfiguration").configurationWithPointSize_weight_(size, 5);
    for (const n of names) {
      const img = I.systemImageNamed_withConfiguration_(n, conf);
      if (img) return img;
    }
    return missing("symbol " + names.join("/"));
  },
  icon(parent, frame, names, size, color) {
    const v = cls("UIImageView").alloc().initWithFrame_(frame);
    v.setContentMode_(4); // center
    v.setTintColor_(color || UI.white(1, 1));
    const img = UI.symbol(names, size);
    if (img) v.setImage_(img);
    parent.addSubview_(v);
    return v;
  },
  label(parent, frame, text, size, weight, color, align) {
    const l = cls("UILabel").alloc().initWithFrame_(frame);
    l.setText_(text);
    l.setFont_(cls("UIFont").systemFontOfSize_weight_(size, weight));
    l.setTextColor_(color || UI.white(1, 1));
    l.setTextAlignment_(align === undefined ? 1 : align);
    parent.addSubview_(l);
    return l;
  },
  // SF Symbols has no public Bluetooth glyph, so it is drawn from five bars.
  bluetooth(parent, cx, cy, s, color) {
    const box = UI.view(parent, [cx - 12 * s, cy - 15 * s, 24 * s, 30 * s]);
    const lines = [[12, 2, 12, 28], [5, 8, 19, 22], [19, 22, 12, 28], [5, 22, 19, 8], [19, 8, 12, 2]];
    for (const [x1, y1, x2, y2] of lines) {
      const len = Math.hypot(x2 - x1, y2 - y1) * s;
      const a = Math.atan2(y2 - y1, x2 - x1);
      const bar = UI.view(box, [0, 0, 1, 1], color, 1.2 * s);
      bar.setBounds_([0, 0, len + 1.5 * s, 2.4 * s]);
      bar.setCenter_([(x1 + x2) / 2 * s, (y1 + y2) / 2 * s]);
      bar.setTransform_([Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0]);
    }
    return box;
  },
  // Blocks cannot cross the bridge, so animations are plain Core Animation.
  spring(view, key, from, to) {
    safe("spring", () => {
      const a = cls("CASpringAnimation").animationWithKeyPath_(key);
      a.setFromValue_(from);
      a.setToValue_(to);
      a.setDamping_(18);
      a.setStiffness_(260);
      a.setDuration_(0.4);
      view.layer().addAnimation_forKey_(a, "cc15." + key);
    });
  },
  press(view, down) {
    if (!view) return;
    const k = down ? 0.93 : 1;
    view.setTransform_([k, 0, 0, k, 0, 0]);
    UI.spring(view, "transform.scale", down ? 1 : 0.93, k);
  }
};

// ===================================================================== Touch
// Our buttons are plain UIControls; their tracking methods are routed here by hash.
const Touch = {
  map: new Map(),
  live: new Map(),
  serial: 0,
  blocked: [],

  control(parent, frame, h, scope) {
    const c = cls("UIControl").alloc().initWithFrame_(frame);
    parent.addSubview_(c);
    const key = id(c);
    h.size = [frame[2], frame[3]];
    this.map.set(key, h);
    scope.keys.push(key);
    return c;
  },
  point(touch, view) { return touch.locationInView_(view); },

  // Stops the stock pan gestures of the views above from stealing a drag.
  block(view) {
    let v = view;
    for (let i = 0; v && i < 12; i++) {
      const list = v.gestureRecognizers();
      if (list) for (const g of list) {
        if (g.isEnabled()) { g.setEnabled_(false); this.blocked.push(g); }
      }
      v = v.superview();
    }
  },
  unblock() {
    for (const g of this.blocked) safe("unblock", () => g.setEnabled_(true));
    this.blocked = [];
  },

  down(h, self, touch) {
    const key = id(self);
    const p = this.point(touch, self);
    const s = { p0: p, moved: false, held: false, token: ++this.serial };
    this.live.set(key, s);
    this.block(self);
    UI.press(h.view, true);
    if (h.begin) h.begin();
    if (h.hold) after(0.4, () => {
      const now = this.live.get(key);
      if (now && now.token === s.token && !now.moved) this.fireHold(h, now);
    });
  },
  fireHold(h, s) {
    if (s.held) return;
    s.held = true;
    UI.press(h.view, false);
    Sys.haptic(2);
    safe("hold", h.hold);
  },
  move(h, self, touch) {
    const s = this.live.get(id(self));
    if (!s || s.held) return;
    const p = this.point(touch, self);
    if (Math.hypot(p[0] - s.p0[0], p[1] - s.p0[1]) > 8) s.moved = true;
    if (h.drag && s.moved) h.drag(p[1] - s.p0[1]);
    // 3D Touch, on the devices that still report force
    if (h.hold && !s.moved && has(touch, "maximumPossibleForce")) {
      const max = Number(touch.maximumPossibleForce());
      if (max > 1 && Number(touch.force()) / max > 0.6) this.fireHold(h, s);
    }
  },
  up(h, self, touch, cancelled) {
    const key = id(self);
    const s = this.live.get(key);
    this.live.delete(key);
    this.unblock();
    if (!s) return;
    UI.press(h.view, false);
    if (h.end) h.end();
    if (cancelled || s.held || !touch) return;
    const p = this.point(touch, self);
    if (h.swipe && p[1] - s.p0[1] < -60) { h.swipe(); return; }
    if (s.moved && h.drag) return;
    const inside = p[0] >= -20 && p[1] >= -20 && p[0] <= h.size[0] + 20 && p[1] <= h.size[1] + 20;
    if (inside && h.tap) { Sys.haptic(0); h.tap(); }
  },
  drop(scope) {
    for (const k of scope.keys) { this.map.delete(k); this.live.delete(k); }
    scope.keys = [];
    scope.updates = [];
  },
  install() {
    const route = (sel, fn, result) => hook("UIControl", sel, (self, orig, a, b) => {
      const h = this.map.size ? this.map.get(id(self)) : undefined;
      if (!h) return sel.startsWith("cancel") ? orig(a) : orig(a, b);
      safe(sel, () => fn(h, self, a));
      return result;
    });
    route("beginTrackingWithTouch:withEvent:", (h, v, t) => this.down(h, v, t), true);
    route("continueTrackingWithTouch:withEvent:", (h, v, t) => this.move(h, v, t), true);
    route("endTrackingWithTouch:withEvent:", (h, v, t) => this.up(h, v, t, false), undefined);
    route("cancelTrackingWithEvent:", (h, v) => this.up(h, v, null, true), undefined);
  }
};

// ===================================================================== Widgets
const Scope = () => ({ keys: [], updates: [] });
const BLUE = () => UI.rgb(0, 122, 255);

// Runs an adapter toggle; falls back to Settings or the stock Control Center.
function flip(adapterObj, url) {
  const now = adapterObj.read();
  if (now === null || !adapterObj.write(!now)) {
    if (url) { Sys.openURL(url); CC.dismiss(); } else CC.peekStock();
    return;
  }
  after(0.25, () => CC.refresh());
}

const NET = [
  { name: "Авиарежим", icon: ["airplane"], sys: () => Sys.air, url: "prefs:root=AIRPLANE_MODE" },
  { name: "Сотовые данные", icon: ["antenna.radiowaves.left.and.right"], sys: () => Sys.cell, url: "prefs:root=MOBILE_DATA_SETTINGS_ID" },
  { name: "Wi-Fi", icon: ["wifi"], sys: () => Sys.wifi, url: "prefs:root=WIFI" },
  { name: "Bluetooth", icon: null, sys: () => Sys.bt, url: "prefs:root=Bluetooth" }
];

function netButton(parent, cx, cy, d, spec, s, scope, hold) {
  const bg = UI.view(parent, [cx - d / 2, cy - d / 2, d, d], UI.white(1, 0.13), d / 2);
  if (spec.icon) UI.icon(bg, [0, 0, d, d], spec.icon, 23 * s);
  else UI.bluetooth(bg, d / 2, d / 2, s * 0.9, UI.white(1, 1));
  Touch.control(parent, [cx - d / 2, cy - d / 2, d, d], {
    view: bg, hold,
    tap: () => flip(spec.sys(), spec.url)
  }, scope);
  let last;
  scope.updates.push(() => {
    const st = spec.sys().read();
    if (st === last) return;
    last = st;
    bg.setBackgroundColor_(st ? BLUE() : UI.white(1, 0.13));
    bg.setAlpha_(st === null ? 0.45 : 1);
  });
}

function connectivity(parent, f, s, scope) {
  const card = UI.card(parent, f, 19 * s);
  Touch.control(card, [0, 0, f[2], f[3]], { view: card, hold: () => Popup.network(s) }, scope);
  NET.forEach((spec, i) => {
    netButton(card, (i % 2 ? 114 : 44) * s, (i > 1 ? 114 : 44) * s, 56 * s, spec, s, scope, () => Popup.network(s));
  });
}

// Media player; used for the small card (158 x 158) and the big popup.
function mediaPanel(card, w, s, scope, hold) {
  const art = cls("UIImageView").alloc().initWithFrame_([14 * s, 10 * s, 32 * s, 32 * s]);
  art.setContentMode_(2);
  UI.round(art, 6 * s);
  card.addSubview_(art);
  const title = UI.label(card, [10 * s, 46 * s, w - 20 * s, 22 * s], "", 17 * s, 0.3);
  const artist = UI.label(card, [10 * s, 68 * s, w - 20 * s, 22 * s], "", 16 * s, 0, UI.white(1, 0.55));

  const button = (cx, cy, names, size, tap) => {
    const box = UI.view(card, [cx - 22 * s, cy - 22 * s, 44 * s, 44 * s]);
    const img = UI.icon(box, [0, 0, 44 * s, 44 * s], names, size * s);
    Touch.control(card, [cx - 22 * s, cy - 22 * s, 44 * s, 44 * s], { view: box, tap, hold }, scope);
    return img;
  };
  const later = () => after(0.5, () => CC.refresh());
  button(w / 2 - 50 * s, 120 * s, ["backward.fill"], 18, () => { Sys.media.skip(-1); later(); });
  const play = button(w / 2, 120 * s, ["play.fill"], 27, () => { Sys.media.toggle(); later(); });
  button(w / 2 + 50 * s, 120 * s, ["forward.fill"], 18, () => { Sys.media.skip(1); later(); });
  button(w - 24 * s, 24 * s, ["airplayaudio"], 16, () => CC.airplay());

  let last = "";
  scope.updates.push(() => {
    const m = Sys.media.info();
    const sig = [m.title, m.artist, m.playing, !!m.art].join("|");
    if (sig === last) return;
    last = sig;
    title.setText_(m.title);
    artist.setText_(m.artist);
    art.setImage_(m.art);
    art.setHidden_(!m.art);
    const img = UI.symbol([m.playing ? "pause.fill" : "play.fill"], 27 * s);
    if (img) play.setImage_(img);
  });
}

function media(parent, f, s, scope) {
  const card = UI.card(parent, f, 19 * s);
  const hold = () => Popup.media(s);
  Touch.control(card, [0, 0, f[2], f[3]], { view: card, hold }, scope);
  mediaPanel(card, f[2], s, scope, hold);
}

// Square toggle. o: {icon, onIcon, read(), tap(), hold, activeIcon: color}
function tile(parent, f, o, s, scope) {
  const card = UI.card(parent, f, 19 * s);
  const ic = UI.icon(card, [0, 0, f[2], f[3]], o.icon, 27 * s);
  Touch.control(card, [0, 0, f[2], f[3]], { view: card, tap: o.tap, hold: o.hold }, scope);
  if (!o.read) return;
  let last;
  scope.updates.push(() => {
    const on = o.read();
    if (on === last) return;
    last = on;
    card.setBackgroundColor_(on ? UI.white(0.92, 1) : UI.white(0, 0.42));
    ic.setTintColor_(on ? o.activeColor() : UI.white(1, 1));
    const img = UI.symbol(on && o.onIcon ? o.onIcon : o.icon, 27 * s);
    if (img) ic.setImage_(img);
  });
}

function focusTile(parent, f, s, scope) {
  const card = UI.card(parent, f, 19 * s);
  const d = 50 * s;
  const circle = UI.view(card, [12 * s, (f[3] - d) / 2, d, d], UI.white(1, 0.13), d / 2);
  const ic = UI.icon(circle, [0, 0, d, d], ["person.fill"], 22 * s);
  const text = UI.label(card, [70 * s, 0, f[2] - 76 * s, f[3]], "Focus", 16 * s, 0.3, null, 0);
  text.setNumberOfLines_(2);
  Touch.control(card, [0, 0, f[2], f[3]], {
    view: card,
    tap: () => flip(Sys.focus, "prefs:root=DO_NOT_DISTURB"),
    hold: () => Popup.focus(s)
  }, scope);
  let last;
  scope.updates.push(() => {
    const on = Sys.focus.read();
    if (on === last) return;
    last = on;
    card.setBackgroundColor_(on ? UI.white(0.92, 1) : UI.white(0, 0.42));
    circle.setBackgroundColor_(on ? UI.rgb(94, 92, 230) : UI.white(1, 0.13));
    const img = UI.symbol(on ? ["moon.fill"] : ["person.fill"], 22 * s);
    if (img) ic.setImage_(img);
    text.setText_(on ? "Не беспокоить" : "Focus");
    text.setTextColor_(on ? UI.white(0.05, 1) : UI.white(1, 1));
  });
}

// Vertical slider with iOS-style relative dragging.
// o: {get(), set(v), icon(v) -> names, fill: color, hold}
function slider(parent, f, o, s, scope) {
  const card = UI.card(parent, f, 19 * s);
  const w = f[2], h = f[3];
  const fill = UI.view(card, [0, h, w, 0], o.fill);
  const ic = UI.icon(card, [0, h - 54 * s, w, 36 * s], o.icon(0.5), 24 * s);
  let value = -1, start = 0, dragging = false, iconKey = "";
  const paint = v => {
    value = v;
    fill.setFrame_([0, h * (1 - v), w, h * v]);
    const names = o.icon(v);
    if (names[0] !== iconKey) {
      iconKey = names[0];
      const img = UI.symbol(names, 24 * s);
      if (img) ic.setImage_(img);
    }
    ic.setTintColor_(v > 0.22 ? UI.white(0.25, 1) : UI.white(1, 1));
  };
  Touch.control(card, [0, 0, w, h], {
    hold: o.hold,
    begin: () => { dragging = true; start = o.get(); },
    drag: dy => {
      const v = Math.max(0, Math.min(1, start - dy / h));
      if (Math.abs(v - value) < 0.008 && v > 0 && v < 1) return;
      o.set(v);
      paint(v);
    },
    end: () => { dragging = false; }
  }, scope);
  scope.updates.push(() => {
    if (dragging) return;
    const v = o.get();
    if (Math.abs(v - value) > 0.005) paint(v);
  });
}

function brightnessSpec(s) {
  return {
    get: () => Sys.brightness.get(), set: v => Sys.brightness.set(v),
    icon: () => ["sun.max.fill"], fill: UI.white(0.93, 1),
    hold: () => Popup.slider(s, brightnessSpec(s))
  };
}
function volumeSpec(s) {
  const kind = opt("volumeFill", "Акцент");
  const fill = kind === "Белое" ? UI.white(0.93, 1) : kind === "Тёмное" ? UI.white(0.45, 0.85) : UI.rgb(255, 176, 64, 0.92);
  return {
    get: () => Sys.volume.get(), set: v => Sys.volume.set(v),
    icon: v => v <= 0.001 ? ["speaker.slash.fill"] : ["speaker.wave.2.fill"], fill,
    hold: () => Popup.slider(s, volumeSpec(s))
  };
}

function launch(bundles, url) {
  return () => {
    let ok = url ? Sys.openURL(url) : false;
    for (const b of bundles) { if (ok) break; ok = Sys.openApp(b); }
    if (ok) CC.dismiss(); else CC.peekStock();
  };
}

function tileSpecs(s) {
  return [
    { icon: ["flashlight.off.fill"], onIcon: ["flashlight.on.fill"], read: () => Sys.torch.read(),
      activeColor: BLUE, tap: () => flip(Sys.torch), hold: () => Popup.torch(s) },
    { icon: ["timer"], tap: launch(["com.apple.mobiletimer"], "clock-timer:") },
    { icon: ["calculator", "plus.forwardslash.minus"], tap: launch(["com.apple.calculator"]) },
    { icon: ["camera.fill"], tap: launch(["com.apple.camera"]) },
    { icon: ["appletvremote.gen3.fill", "appletvremote.gen2.fill", "av.remote.fill"],
      tap: launch(["com.apple.TVRemoteUIService", "com.apple.TVRemote"]) },
    { icon: ["ear"], tap: launch([], "prefs:root=ACCESSIBILITY") },
    { icon: ["circle.lefthalf.filled", "circle.lefthalf.fill"], read: () => Sys.dark.read(),
      activeColor: () => UI.white(0.05, 1), tap: () => flip(Sys.dark, "prefs:root=DISPLAY") },
    { icon: ["note.text.badge.plus", "square.and.pencil"], tap: launch(["com.apple.mobilenotes"]) },
    { icon: ["alarm.fill"], tap: launch(["com.apple.mobiletimer"], "clock-alarm:") },
    { icon: ["accessibility", "figure.arms.open", "figure.stand"], tap: launch([], "prefs:root=ACCESSIBILITY") },
    { icon: ["scribble.variable", "scribble"], tap: launch(["com.apple.freeform", "com.apple.mobilenotes"]) }
  ];
}

// ===================================================================== Popup
const Popup = {
  view: null,
  scope: Scope(),

  open(w, h, s, build) {
    this.close();
    const W = CC.size[0], H = CC.size[1];
    const k = Math.min(1, (H - 40) / h, (W - 40) / w);
    this.view = UI.view(CC.root, [0, 0, W, H]);
    this.view.setUserInteractionEnabled_(true);
    UI.blur(this.view, [0, 0, W, H]);
    Touch.control(this.view, [0, 0, W, H], { tap: () => this.close() }, this.scope);
    const card = UI.card(this.view, [(W - w) / 2, (H - h) / 2, w, h], 32 * s);
    card.setTransform_([k, 0, 0, k, 0, 0]);
    build(card, w, h, this.scope);
    UI.spring(card, "transform.scale", 0.7 * k, k);
    for (const u of this.scope.updates) safe("popup update", u);
  },
  close() {
    if (!this.view) return;
    Touch.drop(this.scope);
    Touch.unblock();
    this.view.removeFromSuperview();
    this.view = null;
  },

  network(s) {
    this.open(300 * s, 330 * s, s, (card, w, h, scope) => {
      NET.forEach((spec, i) => {
        const cx = (i % 2 ? 225 : 75) * s, cy = (i > 1 ? 220 : 70) * s;
        netButton(card, cx, cy, 76 * s, spec, s, scope);
        UI.label(card, [cx - 72 * s, cy + 46 * s, 144 * s, 20 * s], spec.name, 14 * s, 0.3);
        if (spec.name === "Wi-Fi") {
          const sub = UI.label(card, [cx - 72 * s, cy + 66 * s, 144 * s, 18 * s], "", 12 * s, 0, UI.white(1, 0.55));
          scope.updates.push(() => sub.setText_(Sys.wifiName() || ""));
        }
      });
    });
  },
  media(s) {
    this.open(290 * s, 230 * s, s, (card, w, h, scope) => {
      mediaPanel(card, w, s, scope);
      const bar = UI.card(card, [24 * s, 172 * s, w - 48 * s, 34 * s], 12 * s);
      const bw = w - 48 * s;
      const fill = UI.view(bar, [0, 0, 0, 34 * s], UI.white(0.93, 1));
      // Tap the left or right half to change the volume step by step.
      const step = d => () => { Sys.volume.set(Math.max(0, Math.min(1, Sys.volume.get() + d))); after(0.1, () => CC.refresh()); };
      UI.icon(bar, [4 * s, 0, 34 * s, 34 * s], ["minus"], 15 * s, UI.white(0.5, 1));
      UI.icon(bar, [bw - 38 * s, 0, 34 * s, 34 * s], ["plus"], 15 * s, UI.white(0.5, 1));
      Touch.control(bar, [0, 0, bw / 2, 34 * s], { tap: step(-0.0625) }, scope);
      Touch.control(bar, [bw / 2, 0, bw / 2, 34 * s], { tap: step(0.0625) }, scope);
      scope.updates.push(() => fill.setFrame_([0, 0, bw * Sys.volume.get(), 34 * s]));
    });
  },
  slider(s, spec) {
    this.open(124 * s, 330 * s, s, (card, w, h, scope) => {
      slider(card, [0, 0, w, h], Object.assign({}, spec, { hold: null }), s, scope);
    });
  },
  torch(s) {
    this.open(124 * s, 300 * s, s, (card, w, h, scope) => {
      [4, 3, 2, 1, 0].forEach((level, i) => {
        const row = UI.view(card, [10 * s, (10 + i * 56) * s, w - 20 * s, 52 * s], UI.white(1, 0.13), 14 * s);
        UI.label(row, [0, 0, w - 20 * s, 52 * s], level ? String(level) : "Выкл", 17 * s, 0.3);
        Touch.control(card, [10 * s, (10 + i * 56) * s, w - 20 * s, 52 * s], {
          view: row,
          tap: () => { Sys.torch.write(level > 0, level); this.close(); after(0.2, () => CC.refresh()); }
        }, scope);
      });
    });
  },
  focus(s) {
    this.open(280 * s, 150 * s, s, (card, w, h, scope) => {
      const rows = [
        ["Не беспокоить вкл/выкл", () => { this.close(); flip(Sys.focus, "prefs:root=DO_NOT_DISTURB"); }],
        ["Настройки фокусирования", () => { Sys.openURL("prefs:root=DO_NOT_DISTURB"); CC.dismiss(); }]
      ];
      rows.forEach(([name, tap], i) => {
        const f = [12 * s, (14 + i * 64) * s, w - 24 * s, 56 * s];
        const row = UI.view(card, f, UI.white(1, 0.13), 16 * s);
        UI.label(row, [0, 0, f[2], f[3]], name, 16 * s, 0.3);
        Touch.control(card, f, { view: row, tap }, scope);
      });
    });
  }
};

// ===================================================================== Grid
const CELL = 72, GAP = 14;
const LAYOUT = {
  // [column, row, width, height] in cells
  portrait: {
    cols: 4, rows: 7,
    net: [0, 0, 2, 2], media: [2, 0, 2, 2], lock: [0, 2, 1, 1], mirror: [1, 2, 1, 1],
    focus: [0, 3, 2, 1], bright: [2, 2, 1, 2], volume: [3, 2, 1, 2],
    tiles: i => [i % 4, 4 + Math.floor(i / 4), 1, 1]
  },
  landscape: {
    cols: 7, rows: 4,
    net: [0, 0, 2, 2], media: [2, 0, 2, 2], lock: [0, 2, 1, 1], mirror: [1, 2, 1, 1],
    focus: [0, 3, 2, 1], bright: [2, 2, 1, 2], volume: [3, 2, 1, 2],
    tiles: i => [4 + i % 3, Math.floor(i / 3), 1, 1]
  }
};

function Grid(layout, W, H, insets) {
  const gw = layout.cols * CELL + (layout.cols - 1) * GAP;
  const gh = layout.rows * CELL + (layout.rows - 1) * GAP;
  const top = insets[0], bottom = insets[2];
  const s = Math.min(1.1, (W - 48) / gw, (H - top - bottom - 56) / gh);
  const x0 = (W - gw * s) / 2;
  const y0 = Math.max(top + 38, Math.min(top + 83, H - bottom - 12 - gh * s));
  return {
    s, x0, y0, width: gw * s,
    frame: ([c, r, w, h]) => [
      x0 + c * (CELL + GAP) * s,
      y0 + r * (CELL + GAP) * s,
      (w * CELL + (w - 1) * GAP) * s,
      (h * CELL + (h - 1) * GAP) * s
    ]
  };
}

// ===================================================================== CC
const CC = {
  host: null,        // the stock controller's view
  controller: null,
  root: null,
  size: [0, 0],
  scope: Scope(),
  stop: null,
  peeking: false,
  hidden: new Map(), // stock views we hid

  insets(host) {
    return safe("insets", () => {
      const w = host.window();
      if (has(w, "safeAreaInsets")) {
        const i = w.safeAreaInsets();
        if (i[0] > 0 || i[2] > 0) return i;
      }
      return device.height >= 812 ? [59, 0, 34, 0] : [20, 0, 0, 0];
    }, [47, 0, 34, 0]);
  },

  build(host, W, H) {
    this.destroy();
    this.size = [W, H];
    // views left over from an earlier Inject
    const old = host.subviews().filter(v => Number(v.tag()) === TAG);
    if (old.length) for (const v of host.subviews()) v.setHidden_(false); // undo the earlier cover
    for (const v of old) v.removeFromSuperview();

    const root = UI.view(host, [0, 0, W, H]);
    root.setUserInteractionEnabled_(true);
    root.setTag_(TAG);
    this.root = root;
    whenGone(root, "setHidden:", 1);
    UI.blur(root, [0, 0, W, H]);
    Touch.control(root, [0, 0, W, H], { tap: () => this.dismiss(), swipe: () => this.dismiss() }, this.scope);

    const insets = this.insets(host);
    const L = W > H ? LAYOUT.landscape : LAYOUT.portrait;
    const g = Grid(L, W, H, insets);
    const s = g.s;

    const left = UI.label(root, [g.x0, g.y0 - 30, g.width / 2, 20], "", 14, 0.3, null, 0);
    const right = UI.label(root, [g.x0 + g.width / 2, g.y0 - 30, g.width / 2, 20], "", 14, 0.3, null, 2);
    this.scope.updates.push(() => {
      left.setText_(Sys.wifiName() || "");
      right.setText_(Sys.battery());
    });

    const part = (name, fn) => safe("build " + name, fn);
    part("network", () => connectivity(root, g.frame(L.net), s, this.scope));
    part("media", () => media(root, g.frame(L.media), s, this.scope));
    part("rotation", () => tile(root, g.frame(L.lock), {
      icon: ["lock.rotation"], read: () => Sys.rotation.read(),
      activeColor: () => UI.rgb(255, 69, 84), tap: () => flip(Sys.rotation)
    }, s, this.scope));
    part("mirroring", () => tile(root, g.frame(L.mirror), {
      icon: ["rectangle.on.rectangle"], read: () => Sys.mirroring(),
      activeColor: BLUE, tap: () => this.peekStock()
    }, s, this.scope));
    part("focus", () => focusTile(root, g.frame(L.focus), s, this.scope));
    part("brightness", () => slider(root, g.frame(L.bright), brightnessSpec(s), s, this.scope));
    part("volume", () => slider(root, g.frame(L.volume), volumeSpec(s), s, this.scope));
    tileSpecs(s).forEach((o, i) => part("tile " + i, () => tile(root, g.frame(L.tiles(i)), o, s, this.scope)));
    this.refresh();
  },

  // Hides the stock modules under our view. whenGone brings them back if jinsb's run ends.
  cover() {
    const mine = id(this.root);
    for (const v of this.host.subviews()) {
      const key = id(v);
      if (key === mine) continue;
      if (!this.hidden.has(key)) {
        if (v.isHidden()) continue;
        this.hidden.set(key, v);
        whenGone(v, "setHidden:", 0);
      }
      v.setHidden_(true);
    }
    this.host.bringSubviewToFront_(this.root);
  },
  uncover() {
    for (const v of this.hidden.values()) safe("uncover", () => v.setHidden_(false));
    this.hidden.clear();
  },

  show(controller, fresh) {
    if (fresh) this.peeking = false;
    if (this.peeking) return;
    this.controller = controller;
    const host = controller.view();
    const b = host.bounds();
    const W = b[2], H = b[3];
    if (W < 200 || H < 200) return;
    if (!this.root || !this.host || id(this.host) !== id(host) || W !== this.size[0] || H !== this.size[1]) {
      this.host = host;
      this.build(host, W, H);
    }
    this.root.setHidden_(false);
    this.cover();
    if (fresh) this.refresh();
    if (!this.stop) this.stop = every(1, () => this.tick());
  },
  tick() {
    if (!this.root || !this.root.window()) { this.hide(); return; }
    this.refresh();
  },
  refresh() {
    if (!this.root) return;
    for (const u of this.scope.updates) safe("update", u);
    for (const u of Popup.scope.updates) safe("popup update", u);
  },
  // Called when Control Center goes away: timers, popup and gestures are released.
  hide() {
    if (this.stop) { this.stop(); this.stop = null; }
    Popup.close();
    Touch.unblock();
    Touch.live.clear();
  },
  destroy() {
    this.hide();
    this.uncover();
    Touch.drop(this.scope);
    if (this.root) this.root.removeFromSuperview();
    this.root = null;
  },
  // Shows the stock Control Center until the next time it is opened.
  peekStock() {
    this.peeking = true;
    this.hide();
    if (this.root) this.root.setHidden_(true);
    this.uncover();
  },
  dismiss() {
    this.hide();
    safe("dismiss", () => {
      const c = shared("SBControlCenterController", "sharedInstance");
      if (has(c, "dismissAnimated:")) c.dismissAnimated_(true);
      else if (has(this.controller, "dismissAnimated:withCompletionHandler:"))
        this.controller.dismissAnimated_withCompletionHandler_(true, null);
    });
  },
  airplay() {
    const ok = safe("airplay", () => {
      const c = cls("AVRoutePickerView");
      if (!c) return false;
      const picker = c.alloc().initWithFrame_([-100, -100, 44, 44]);
      this.root.addSubview_(picker);
      picker.layoutIfNeeded();
      for (const v of picker.subviews()) {
        if (has(v, "sendActionsForControlEvents:")) {
          v.sendActionsForControlEvents_(64);
          after(30, () => safe("picker release", () => picker.removeFromSuperview()));
          return true;
        }
      }
      picker.removeFromSuperview();
      return false;
    }, false);
    if (!ok) this.peekStock();
  }
};

// ===================================================================== Hooks
if (!cls(VC)) {
  log("CC15: " + VC + " not found, nothing is changed");
} else {
  Touch.install();
  const ours = self => self.isKindOfClass_(cls(VC));
  hook(VC, "viewWillAppear:", (self, orig, animated) => {
    orig(animated);
    if (ours(self)) safe("appear", () => CC.show(self, true));
  });
  hook(VC, "viewDidLayoutSubviews", (self, orig) => {
    orig();
    if (ours(self)) safe("layout", () => CC.show(self, false));
  });
  hook(VC, "viewDidDisappear:", (self, orig, animated) => {
    orig(animated);
    if (ours(self)) safe("disappear", () => { CC.peeking = false; CC.hide(); });
  });
  onPrefs(() => safe("prefs", () => CC.destroy()));
  onSwitch(on => safe("switch", () => { if (!on) CC.destroy(); }));
  log("CC15: ready. Open Control Center.");
}
