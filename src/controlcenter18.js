// ControlCenter18 2.0.0 for jinsb — an iOS 18 Control Center drawn by the script itself, on iOS 27.2.
//
// Rewritten from scratch: the previous version tried to restyle SpringBoard's own Control Center
// views in place (replace the material, round the stock tiles). On iOS 27.2 those stock views are not
// the ones it looked for, so nothing changed on screen. This version does not depend on the stock
// tile classes at all. It builds its own Control Center view: a blurred sheet with iOS 18 flat tiles,
// round 1x1 buttons, vertical capsule sliders, page dots and two pages, and places it in the Control
// Center's window when that window appears. The stock Control Center underneath is covered.
//
// Everything is an ordinary UIView/UILabel/UIImageView in SpringBoard, made through the bridge:
//   UIVisualEffectView (UIBlurEffect dark material)  the matte blur of the sheet
//   tiles                                            flat colour fill, 34 pt corners (2x2) / circles (1x1)
//   sliders                                          vertical capsules, fill drawn by us (brightness works)
//   pages                                            swipe left/right, page dots on the right
//
// Touches: a hook on -[UIWindow sendEvent:] reads the touches of the Control Center window while the
// sheet is up: taps toggle the Connectivity tiles, drags on the sliders set brightness (UIScreen) and
// volume (AVAudioSession, when present), a horizontal swipe changes page, a swipe up (or a tap on an
// empty spot) closes the Control Center. No stock view is removed.
//
// Settings (package.json): style (Тёмный / Светлый), tiles (1 page / 2 pages), brightnessSlider, volumeSlider.

const CCX_ID = 'ControlCenter18';
const CCX_VERSION = '2.0.0';
const CCX_TAG = 0x433139;

// window/root/view state
const st = {
  started: false,
  enabled: false,
  built: false,
  root: null,
  content: null,
  pages: [],
  page: 0,
  dots: [],
  hostWindow: null,
  hostVisible: false,
  attached: false,
  tiles: [],              // {key, x,y,w,h, view, fill?, label?, sub?, kind}
  sliders: {},            // key -> { tile, value, fill, x,y,w,h }
  states: {},             // toggle states
  touch: null,
  dark: true,
  twoPages: true,
  scanned: 0,
  foundWindow: '',
  hooked: [],
};

function cxlog(...a) {
  try { log(CCX_ID + ': ' + a.join(' ')); } catch (e) {}
}
let warned = {};
function cxwarn(m) {
  const s = String(m);
  if (warned[s]) return;
  warned[s] = true;
  cxlog(s);
}

// ------------------------------------------------------------------ colours and small UIKit helpers
function uiColorWhite(a) {
  try { return cls('UIColor').colorWithWhite_alpha_(1, a); } catch (e) { return null; }
}
function uiColorBlack(a) {
  try { return cls('UIColor').colorWithWhite_alpha_(0, a); } catch (e) { return null; }
}
function uiColorBlue() {
  try { return cls('UIColor').systemBlueColor(); } catch (e) { return uiColorWhite(0.6); }
}
function makeView(frame, bg, radius) {
  let v = null;
  try {
    v = cls('UIView').alloc().initWithFrame_(frame);
    if (!v) return null;
    if (bg) v.setBackgroundColor_(bg);
    if (radius != null) {
      v.setClipsToBounds_(true);
      const layer = v.layer();
      if (layer) { layer.setCornerRadius_(radius); layer.setCornerCurve_('continuous'); }
    }
    return v;
  } catch (e) { cxwarn('view: ' + e); return null; }
}
function makeLabel(text, frame, size, weight, alpha) {
  try {
    const l = cls('UILabel').alloc().initWithFrame_(frame);
    if (!l) return null;
    l.setText_(String(text));
    l.setFont_(cls('UIFont').systemFontOfSize_weight_(size, weight || 0));
    l.setTextColor_(uiColorWhite(alpha == null ? 1 : alpha));
    l.setBackgroundColor_(null);
    l.setNumberOfLines_(1);
    l.setAdjustsFontSizeToFitWidth_(true);
    return l;
  } catch (e) { cxwarn('label: ' + e); return null; }
}
function makeIcon(symbol, frame, size, alpha) {
  let iv = null;
  try {
    const img = cls('UIImage').systemImageNamed_(symbol);
    if (img) {
      iv = cls('UIImageView').alloc().initWithFrame_(frame);
      if (iv) {
        iv.setImage_(img);
        iv.setContentMode_(1);              // aspect fit
        iv.setTintColor_(uiColorWhite(alpha == null ? 1 : alpha));
        iv.setBackgroundColor_(null);
      }
    }
  } catch (e) { cxwarn('icon ' + symbol + ': ' + e); }
  if (!iv) {
    iv = makeLabel('•', frame, size || 22, 0.3, alpha == null ? 1 : alpha);
    if (iv) { try { iv.setTextAlignment_(1); iv.setFont_(cls('UIFont').systemFontOfSize_(size || 22)); } catch (e) {} }
  }
  return iv;
}
function add(parent, child) {
  if (parent && child) { try { parent.addSubview_(child); return child; } catch (e) { cxwarn('add: ' + e); } }
  return child;
}
function removeAll(view) {
  if (!view) return;
  try {
    const list = view.subviews() || [];
    for (let i = list.length - 1; i >= 0; i--) { try { list[i].removeFromSuperview(); } catch (e) {} }
  } catch (e) {}
}

// ------------------------------------------------------------------ touch-safe manager calls
function callAny(obj, sels, args) {
  if (!obj) return null;
  for (const sel of sels) {
    try {
      if (obj.respondsToSelector_(sel)) return obj.call(sel, ...(args || []));
    } catch (e) {}
  }
  return null;
}
function callDo(obj, sels, args) {
  if (!obj) return false;
  for (const sel of sels) {
    try {
      if (obj.respondsToSelector_(sel)) { obj.call(sel, ...(args || [])); return true; }
    } catch (e) {}
  }
  return false;
}
// the toggle state as the system knows it (null when the class is not there)
function wifiState() {
  try {
    const C = cls('SBWiFiManager');
    if (!C) return null;
    const m = callAny(C, ['sharedInstance']);
    if (!m) return null;
    const v = callAny(m, ['isWiFiEnabled', 'isWiFiPowered', 'wifiEnabled']);
    return v == null ? null : !!v;
  } catch (e) { return null; }
}
function setWifi(on) {
  try {
    const C = cls('SBWiFiManager');
    if (!C) return false;
    const m = callAny(C, ['sharedInstance']);
    if (!m) return false;
    return callDo(m, ['setWiFiEnabled:', 'setWiFiPowered:', 'setWiFiEnabled'], [!!on]);
  } catch (e) { return false; }
}
function bluetoothState() {
  try {
    const C = cls('SBBluetoothController');
    if (!C) return null;
    const m = callAny(C, ['sharedInstance']);
    const v = callAny(m, ['isBluetoothEnabled', 'bluetoothEnabled', 'isBluetoothPowered']);
    return v == null ? null : !!v;
  } catch (e) { return null; }
}
function setBluetooth(on) {
  try {
    const C = cls('SBBluetoothController');
    if (!C) return false;
    const m = callAny(C, ['sharedInstance']);
    return callDo(m, ['setBluetoothEnabled:', 'setBluetoothPowered:'], [!!on]);
  } catch (e) { return false; }
}
function airplaneState() {
  try {
    const C = cls('SBAirplaneModeController');
    if (!C) return null;
    const m = callAny(C, ['sharedInstance']);
    const v = callAny(m, ['isInAirplaneMode', 'inAirplaneMode']);
    return v == null ? null : !!v;
  } catch (e) { return null; }
}
function setAirplane(on) {
  try {
    const C = cls('SBAirplaneModeController');
    if (!C) return false;
    const m = callAny(C, ['sharedInstance']);
    return callDo(m, ['setInAirplaneMode:'], [!!on]);
  } catch (e) { return false; }
}
function brightness() {
  try { const s = cls('UIScreen').mainScreen(); const b = Number(s.brightness()); return Number.isFinite(b) ? Math.max(0.05, Math.min(1, b)) : 0.5; }
  catch (e) { return 0.5; }
}
function setBrightness(v) {
  try { cls('UIScreen').mainScreen().setBrightness_(Math.max(0.01, Math.min(1, v))); } catch (e) {}
}
function volumeValue() {
  try {
    const A = cls('AVAudioSession');
    if (!A) return 0.5;
    const s = A.sharedInstance();
    const v = Number(callAny(s, ['outputVolume']));
    return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0.5;
  } catch (e) { return 0.5; }
}
function setVolume(v) {
  try {
    const A = cls('AVAudioSession');
    if (!A) return;
    const s = A.sharedInstance();
    callAny(s, ['setOutputVolume:', 'setVolume:'], [Math.max(0, Math.min(1, v))]);
  } catch (e) {}
}

// ------------------------------------------------------------------ layout numbers
function metrics() {
  let W = 393, H = 852;
  try { const b = st.root ? st.root.bounds() : null; if (b && b[2] > 0) { W = b[2]; H = b[3]; } } catch (e) {}
  const pad = 20, gap = 10;
  const cell = (W - pad * 2 - gap * 3) / 4;
  return { W, H, pad, gap, cell, top: Math.max(96, H * 0.115) };
}
function rectOf(c, r, w, h, m) {
  return [m.pad + c * (m.cell + m.gap), m.top + r * (m.cell + m.gap),
          w * m.cell + (w - 1) * m.gap, h * m.cell + (h - 1) * m.gap];
}

// page 0: the iOS 18 first page (Connectivity, Media, sliders, Focus, Alarm, round buttons)
const PAGE0 = [
  { key: 'wifi',      c: 0, r: 0, w: 2, h: 1, kind: 'toggle', symbol: 'wifi',      title: 'Wi-Fi',        sub: true },
  { key: 'cellular',  c: 2, r: 0, w: 1, h: 1, kind: 'round',  symbol: 'cellularbars', label: 'Сотовая' },
  { key: 'airplane',  c: 3, r: 0, w: 1, h: 1, kind: 'round',  symbol: 'airplane',    label: 'Авиарежим' },
  { key: 'bluetooth', c: 0, r: 1, w: 2, h: 1, kind: 'toggle', symbol: 'bluetooth',   title: 'Bluetooth',    sub: true },
  { key: 'airdrop',   c: 2, r: 1, w: 1, h: 1, kind: 'round',  symbol: 'dot.radiowaves.left.and.right', label: 'AirDrop' },
  { key: 'hotspot',   c: 3, r: 1, w: 1, h: 1, kind: 'round',  symbol: 'personalhotspot', label: 'Модем' },
  { key: 'music',     c: 0, r: 2, w: 2, h: 2, kind: 'media',  symbol: 'music.note',  title: 'Музыка' },
  { key: 'brightness',c: 2, r: 2, w: 1, h: 2, kind: 'slider', symbol: 'sun.max.fill', label: 'Яркость' },
  { key: 'volume',    c: 3, r: 2, w: 1, h: 2, kind: 'slider', symbol: 'speaker.wave.2.fill', label: 'Громкость' },
  { key: 'focus',     c: 0, r: 4, w: 2, h: 1, kind: 'toggle', symbol: 'moon.fill',   title: 'Фокусировка' },
  { key: 'alarm',     c: 2, r: 4, w: 2, h: 1, kind: 'toggle', symbol: 'alarm.fill',  title: 'Будильник' },
  { key: 'flashlight',c: 0, r: 5, w: 1, h: 1, kind: 'round',  symbol: 'flashlight.on.fill', label: 'Фонарик' },
  { key: 'timer',     c: 1, r: 5, w: 1, h: 1, kind: 'round',  symbol: 'timer',       label: 'Таймер' },
  { key: 'calculator',c: 2, r: 5, w: 1, h: 1, kind: 'round',  symbol: 'calculator',  label: 'Калькулятор' },
  { key: 'camera',    c: 3, r: 5, w: 1, h: 1, kind: 'round',  symbol: 'camera.fill', label: 'Камера' },
];
// page 1: the iOS 18 controls made of toggles
const PAGE1 = [
  { key: 'lowpower',  c: 0, r: 0, w: 2, h: 2, kind: 'toggle', symbol: 'battery.25',  title: 'Режим экономии' },
  { key: 'rotation',  c: 2, r: 0, w: 1, h: 1, kind: 'round',  symbol: 'lock.rotation', label: 'Ориентация' },
  { key: 'recording', c: 3, r: 0, w: 1, h: 1, kind: 'round',  symbol: 'record.circle', label: 'Запись' },
  { key: 'code',      c: 2, r: 1, w: 1, h: 1, kind: 'round',  symbol: 'qrcode.viewfinder', label: 'Код' },
  { key: 'silent',    c: 3, r: 1, w: 1, h: 1, kind: 'round',  symbol: 'bell.slash.fill', label: 'Тишина' },
  { key: 'hearing',   c: 0, r: 2, w: 2, h: 1, kind: 'toggle', symbol: 'ear.fill',    title: 'Слух' },
  { key: 'notes',     c: 2, r: 2, w: 2, h: 1, kind: 'toggle', symbol: 'note.text',   title: 'Заметки' },
  { key: 'flashlight2',c: 0, r: 3, w: 1, h: 1, kind: 'round', symbol: 'flashlight.on.fill', label: 'Фонарик' },
  { key: 'battery',   c: 1, r: 3, w: 1, h: 1, kind: 'round',  symbol: 'battery.75',  label: 'Батарея' },
  { key: 'camera2',   c: 2, r: 3, w: 1, h: 1, kind: 'round',  symbol: 'camera.fill', label: 'Камера' },
  { key: 'calculator2',c: 3, r: 3, w: 1, h: 1, kind: 'round', symbol: 'calculator',  label: 'Калькулятор' },
];

// ------------------------------------------------------------------ tile drawing
function tileBackground(active) {
  if (active) return uiColorBlue();
  return st.dark ? uiColorWhite(0.16) : uiColorBlack(0.12);
}
function drawTile(def, m) {
  const f = rectOf(def.c, def.r, def.w, def.h, m);
  const w = f[2], h = f[3];
  const side = Math.min(w, h);
  const active = !!st.states[def.key];
  if (def.kind === 'slider') return drawSlider(def, f, m);
  let radius = 34;
  if (def.kind === 'round') radius = side / 2;
  else if (h < m.cell * 1.5) radius = Math.min(34, side * 0.34);
  else radius = 34;
  const bg = (def.kind === 'round' && !active) ? tileBackground(false) : tileBackground(active);
  const tile = makeView(f, bg, radius);
  if (!tile) return null;
  add(st.content, tile);
  const entry = { key: def.key, x: f[0], y: f[1], w: w, h: h, view: tile, kind: def.kind, def: def };
  st.tiles.push(entry);

  if (def.kind === 'round') {
    const size = Math.min(30, side * 0.42);
    add(tile, makeIcon(def.symbol, [(w - size) / 2, (h - size) / 2, size, size], size, 1));
    return entry;
  }
  if (def.kind === 'toggle') {
    const iconSize = Math.min(28, h * 0.5);
    add(tile, makeIcon(def.symbol, [16, (h - iconSize) / 2, iconSize, iconSize], iconSize, 1));
    const tx = 16 + iconSize + 12;
    if (def.sub) {
      const title = makeLabel(def.title, [tx, h / 2 - 19, w - tx - 10, 20], 16, 0.3, 1);
      add(tile, title);
      const sub = makeLabel('', [tx, h / 2 + 1, w - tx - 10, 16], 12, 0, 0.62);
      add(tile, sub);
      entry.label = title; entry.sub = sub;
    } else {
      add(tile, makeLabel(def.title, [tx, h / 2 - 11, w - tx - 10, 22], 16, 0.3, 1));
    }
    return entry;
  }
  if (def.kind === 'media') {
    const art = makeView([16, 16, 56, 56], st.dark ? uiColorWhite(0.12) : uiColorBlack(0.08), 12);
    add(tile, art);
    add(art, makeIcon(def.symbol, [14, 14, 28, 28], 24, 0.9));
    add(tile, makeLabel(def.title, [16, h - 58, w - 32, 20], 16, 0.3, 1));
    add(tile, makeLabel('Нет воспроизведения', [16, h - 38, w - 32, 16], 12, 0, 0.6));
    add(tile, makeLabel('◀   ▶   ▶▶', [16, h - 28, w - 32, 20], 13, 0.3, 0.9));
    return entry;
  }
  return entry;
}

function drawSlider(def, f, m) {
  const w = f[2], h = f[3];
  const isBright = def.key === 'brightness';
  const value = isBright ? brightness() : volumeValue();
  st.sliders[def.key] = { key: def.key, x: f[0], y: f[1], w: w, h: h, value: value, tile: null, fill: null };
  const tile = makeView(f, tileBackground(false), w / 2);
  if (!tile) return null;
  add(st.content, tile);
  const s = st.sliders[def.key];
  s.tile = tile;
  const fillH = Math.max(2, h * value);
  const fill = makeView([0, h - fillH, w, fillH], uiColorWhite(0.92), 0);
  add(tile, fill);
  s.fill = fill;
  const iconSize = 26;
  add(tile, makeIcon(def.symbol, [(w - iconSize) / 2, h - 30 - iconSize, iconSize, iconSize], iconSize, 0.9));
  const entry = { key: def.key, x: f[0], y: f[1], w: w, h: h, view: tile, kind: 'slider', def: def };
  st.tiles.push(entry);
  return entry;
}
function updateSliderFill(key) {
  const s = st.sliders[key];
  if (!s || !s.fill) return;
  const v = Math.max(0.01, Math.min(1, s.value));
  const fillH = Math.max(2, s.h * v);
  try { s.fill.setFrame_([0, s.h - fillH, s.w, fillH]); } catch (e) {}
}
function updateToggleVisual(entry) {
  if (!entry || !entry.view) return;
  const def = entry.def;
  const active = !!st.states[entry.key];
  try { entry.view.setBackgroundColor_(tileBackground(active)); } catch (e) {}
  if (entry.sub) {
    let text = active ? 'Вкл' : 'Выкл';
    if (entry.key === 'wifi') text = active ? 'Подключено' : 'Не подключено';
    if (entry.key === 'bluetooth') text = active ? 'Включено' : 'Выключено';
    try { entry.sub.setText_(text); } catch (e) {}
  }
}

// ------------------------------------------------------------------ pages and dots
function renderDots(m) {
  const right = m.W - 10;
  for (let i = 0; i < st.pages.length; i++) {
    if (!st.dots[i]) {
      const d = makeView([0, 0, 6, 6], uiColorWhite(0.55), 3);
      add(st.root, d);
      st.dots[i] = d;
    }
    const active = i === st.page;
    try {
      st.dots[i].setAlpha_(active ? 1 : 0.45);
      st.dots[i].setFrame_([right - 6, m.H / 2 - 20 + i * 16, 6, 6]);
      st.dots[i].setHidden_(false);
    } catch (e) {}
  }
  for (let i = st.pages.length; i < st.dots.length; i++) {
    try { st.dots[i].setHidden_(true); } catch (e) {}
  }
}
function renderPage() {
  removeAll(st.content);
  st.tiles = [];
  st.sliders = {};
  const m = metrics();
  const defs = st.pages[st.page] || [];
  for (const def of defs) {
    try { drawTile(def, m); } catch (e) { cxwarn('tile ' + def.key + ': ' + e); }
  }
  renderDots(m);
}

// ------------------------------------------------------------------ closing the Control Center
function dismissControlCenter() {
  const w = st.hostWindow;
  let done = false;
  try {
    const vc = w ? callAny(w, ['rootViewController']) : null;
    if (vc) {
      for (const sel of ['dismissControlCenterAnimated:', 'dismissControlCenter', '_dismissControlCenter']) {
        if (vc.respondsToSelector_(sel)) {
          try { if (sel.slice(-1) === ':') vc.call(sel, true); else vc.call(sel); done = true; cxlog('dismiss via ' + sel); break; } catch (e) {}
        }
      }
    }
  } catch (e) {}
  if (!done) {
    try {
      const app = cls('UIApplication').sharedApplication();
      for (const sel of ['_dismissControlCenter', 'dismissControlCenter', '_closeControlCenter']) {
        if (app.respondsToSelector_(sel)) {
          try { app.call(sel); done = true; cxlog('dismiss via app ' + sel); break; } catch (e) {}
        }
      }
    } catch (e) {}
  }
  if (!done) {
    // last resort: hide the sheet and its window so it is out of the way; the next open shows it again
    try { if (st.root) st.root.setHidden_(true); } catch (e) {}
    try { if (st.hostWindow) st.hostWindow.setHidden_(true); } catch (e) {}
    st.hostVisible = false;
    cxlog('dismiss: no selector found, sheet hidden');
  }
}

// ------------------------------------------------------------------ touches
function hitTile(x, y) {
  const list = st.tiles;
  for (let i = list.length - 1; i >= 0; i--) {
    const t = list[i];
    if (x >= t.x && x <= t.x + t.w && y >= t.y && y <= t.y + t.h) return t;
  }
  return null;
}
function stateOf(key) {
  if (key === 'wifi') { const real = wifiState(); if (real !== null) return real; }
  if (key === 'bluetooth') { const real = bluetoothState(); if (real !== null) return real; }
  if (key === 'airplane') { const real = airplaneState(); if (real !== null) return real; }
  return !!st.states[key];
}
function toggleKey(key) {
  const next = !stateOf(key);
  st.states[key] = next;
  if (key === 'wifi') setWifi(next);
  else if (key === 'bluetooth') setBluetooth(next);
  else if (key === 'airplane') setAirplane(next);
  for (const t of st.tiles) if (t.key === key) updateToggleVisual(t);
}
function setSliderFromY(slider, y) {
  if (!slider) return;
  const v = 1 - (y - slider.y) / slider.h;
  slider.value = Math.max(0.01, Math.min(1, v));
  updateSliderFill(slider.key);
  if (slider.key === 'brightness') setBrightness(slider.value);
  else if (slider.key === 'volume') setVolume(slider.value);
}
function handleTap(x, y) {
  const t = hitTile(x, y);
  if (!t) { dismissControlCenter(); return; }
  if (t.kind === 'round' || t.kind === 'toggle') toggleKey(t.key);
  else if (t.kind === 'media') toggleKey(t.key);
}
function turnPage(delta) {
  const n = st.pages.length;
  if (n < 2) return;
  const next = Math.max(0, Math.min(n - 1, st.page + delta));
  if (next === st.page) return;
  st.page = next;
  renderPage();
}

function ccxTouchEvent(phase, x, y) {
  if (!st.touch && phase !== 0) return;
  if (phase === 0) {
    st.touch = { x0: x, y0: y, slider: null };
    const t = hitTile(x, y);
    if (t && t.kind === 'slider') {
      const s = st.sliders[t.key];
      if (s) { st.touch.slider = s; setSliderFromY(s, y); }
    }
    return;
  }
  if (!st.touch) return;
  if (phase === 2) {
    if (st.touch.slider) setSliderFromY(st.touch.slider, y);
    return;
  }
  if (phase !== 3) { st.touch = null; return; }
  const dx = x - st.touch.x0, dy = y - st.touch.y0;
  const slider = st.touch.slider;
  st.touch = null;
  if (slider) return;
  if (Math.abs(dx) < 14 && Math.abs(dy) < 14) { handleTap(x, y); return; }
  if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy)) { turnPage(dx < 0 ? 1 : -1); return; }
  if (dy < -70 && Math.abs(dy) > Math.abs(dx)) dismissControlCenter();
}
function ccxTouches(event) {
  try {
    const set = event.allTouches();
    if (!set) return;
    const list = set.allObjects ? set.allObjects() : set;
    if (!list) return;
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      try {
        const phase = Number(t.phase());
        const p = t.locationInWindow();
        if (p && p.length >= 2) ccxTouchEvent(phase, p[0], p[1]);
      } catch (e) {}
    }
  } catch (e) { cxwarn('touches: ' + e); }
}

// The touch hook: while the sheet is in the Control Center's window, its touches are read here; the
// window still sends them on, so nothing in SpringBoard is broken.
function installTouchHook() {
  try {
    const ok = hook('UIWindow', 'sendEvent:', (self, orig, event) => {
      orig(event);
      if (!st.enabled || !st.root || !st.hostWindow) return;
      try {
        if (!self.isEqual_(st.hostWindow)) return;
        if (!st.hostVisible) return;
        ccxTouches(event);
      } catch (e) { cxwarn('sendEvent: ' + e); }
    });
    if (ok) st.hooked.push('UIWindow -sendEvent:');
  } catch (e) { cxwarn('hook sendEvent: ' + e); }
}

// ------------------------------------------------------------------ building the sheet and finding its window
function buildSheet() {
  const m = metrics();
  const root = makeView([0, 0, m.W, m.H], uiColorBlack(0.35), 0);
  if (!root) { cxwarn('no root view'); return false; }
  root.setTag_(CCX_TAG);
  // the blur: a dark material behind the tiles
  try {
    const blur = cls('UIVisualEffectView').alloc().initWithEffect_(cls('UIBlurEffect').effectWithStyle_(16));
    if (blur) { blur.setFrame_([0, 0, m.W, m.H]); blur.setUserInteractionEnabled_(false); root.addSubview_(blur); }
  } catch (e) { cxwarn('blur: ' + e); }
  const dim = makeView([0, 0, m.W, m.H], st.dark ? uiColorBlack(0.28) : uiColorWhite(0.2), 0);
  dim.setUserInteractionEnabled_(false);
  add(root, dim);
  const content = makeView([0, 0, m.W, m.H], null, 0);
  add(root, content);
  st.root = root;
  st.content = content;
  st.dots = [];
  st.built = true;
  st.pages = st.twoPages ? [PAGE0, PAGE1] : [PAGE0];
  st.page = 0;
  renderPage();
  return true;
}

const CC_WINDOW_NAMES = /ControlCenter|CCUI|Overlay|CoverSheet/i;
function findControlCenterWindow() {
  // the windows of SpringBoard: the Control Center lives in its own window (its root is the CC overlay
  // controller); when the root is the main SpringBoard window, the stock module views tell the window
  try {
    const appClass = cls('UIApplication');
    if (appClass) {
      const app = appClass.sharedApplication();
      const wins = app.windows() || [];
      let best = null;
      for (let i = 0; i < wins.length; i++) {
        const w = wins[i];
        if (!w) continue;
        let hidden = false;
        try { hidden = !!w.isHidden(); } catch (e) {}
        if (hidden) continue;
        let vc = null;
        try { vc = w.rootViewController(); } catch (e) {}
        let vn = '', wn = '';
        try { vn = vc ? String(vc) : ''; } catch (e) {}
        try { wn = String(w); } catch (e) {}
        if (CC_WINDOW_NAMES.test(vn + ' ' + wn)) { best = w; st.foundWindow = vn + ' / ' + wn; break; }
      }
      if (best) return best;
    }
  } catch (e) { cxwarn('windows: ' + e); }
  // fallback: a stock Control Center module view in a window
  try {
    const mods = views('CCUIButtonModuleView') || [];
    for (let i = 0; i < mods.length; i++) {
      try {
        const w = mods[i].window();
        if (w && !w.isHidden()) { st.foundWindow = 'module view window'; return w; }
      } catch (e) {}
    }
  } catch (e) {}
  return null;
}

function placeSheet(win) {
  if (!win) return;
  const m = metrics();
  try {
    if (!st.root) return;
    if (!win.isEqual_(st.hostWindow) || !st.attached) {
      try { st.root.removeFromSuperview(); } catch (e) {}
      win.addSubview_(st.root);
      st.attached = true;
      st.hostWindow = win;
      cxlog('sheet placed in ' + st.foundWindow);
    }
    let b = null;
    try { b = win.bounds(); } catch (e) {}
    if (b && b[2] > 0) {
      try { st.root.setFrame_([0, 0, b[2], b[3]]); } catch (e) {}
      if (b[2] !== m.W || b[3] !== m.H) renderPage();
    }
    try { win.bringSubviewToFront_(st.root); } catch (e) {}
    st.root.setHidden_(false);
    st.hostVisible = true;
  } catch (e) { cxwarn('place: ' + e); }
}

function poll() {
  if (!st.enabled) return;
  st.scanned++;
  let win = null;
  try { win = findControlCenterWindow(); } catch (e) {}
  if (win) {
    if (!st.built) buildSheet();
    if (st.built) placeSheet(win);
    st.hostVisible = true;
  } else {
    // no Control Center window on screen: the sheet goes with the window (it is a subview of it)
    st.hostVisible = false;
  }
}

// ------------------------------------------------------------------ settings and switch
function readPrefs() {
  const style = String(pref('style') || 'Тёмный');
  st.dark = style !== 'Светлый';
  const pages = String(pref('pages') || '2 страницы');
  const two = pages !== '1 страница';
  const changed = two !== st.twoPages;
  st.twoPages = two;
  if (changed && st.built) {
    st.pages = st.twoPages ? [PAGE0, PAGE1] : [PAGE0];
    if (st.page >= st.pages.length) st.page = 0;
    renderPage();
  }
}
function toggle(on) {
  st.enabled = !!on;
  if (!st.enabled) {
    try { if (st.root) st.root.setHidden_(true); } catch (e) {}
    try { if (st.root) st.root.removeFromSuperview(); } catch (e) {}
    st.attached = false;
    st.hostVisible = false;
    return;
  }
  readPrefs();
  start();
  poll();
  cxlog(CCX_VERSION + ' on (' + (st.dark ? 'dark' : 'light') + ', pages=' + (st.twoPages ? 2 : 1) + ')');
}
function start() {
  if (st.started) return;
  st.started = true;
  installTouchHook();
  cxlog(CCX_VERSION + ' started on ' + (typeof device !== 'undefined' ? device.model + ' iOS ' + device.system : '?'));
  every(0.2, () => { try { poll(); } catch (e) { cxwarn('poll: ' + e); } });
}

onPrefs(() => { if (st.enabled) { readPrefs(); if (st.built) { st.built = false; if (st.root) { try { st.root.removeFromSuperview(); } catch (e) {} } st.root = null; st.attached = false; poll(); } } });
onSwitch(toggle);
start();
toggle(true);
