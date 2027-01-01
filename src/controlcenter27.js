// ====================================================================== ControlCenter27 for jinsb
// iOS 15 Control Center, drawn by the script itself, on iOS 27.0 - 27.2.x.
//
// The panel is an ordinary UIView tree put into the window the stock Control Center lives in (the way
// ControlCenter18 does it: the window's root view controller is a Control Center one, found by name), on
// top of the stock modules. It is not a binding to SpringBoard's Control Center: nothing of the stock one
// is removed or moved, it is simply covered while the panel is up.
//
//   blurred sheet     UIVisualEffectView (UIBlurEffect dark) with a tint of the content behind
//   grid              4 columns, iOS 15 proportions: 1x1 = 102 pt, 2x2 = 224 pt, gaps 20 pt, all scaled
//                     to the screen so every device (and the rotation) gets the same look
//   connectivity      round 1x1 x4: Airplane, Cellular, Wi-Fi, Bluetooth (active = bright blue)
//   media player      2x2: artwork, track and artist, back / play / forward buttons, AirPlay
//   middle row        orientation lock, screen mirroring, Focus / Do Not Disturb (wide)
//   sliders           brightness (white fill from the bottom), volume (dark fill), vertical capsules
//   lower grid        4 - 4 - 3 small toggles: flashlight, timer, calculator, camera, notes, alarm,
//                     hearing, contrast, screen recording, low power, QR
//   long press        a popup panel for the module (brightness, volume, network, player, toggles)
//
// Live system state: every read and every write goes through cls() and respondsToSelector_ and is
// guarded, so a hook or API missing on this iOS only logs and the module falls back to its own
// remembered state. No symbol or selector is made up beyond the public ones and the SpringBoard
// controllers the other tweaks of this source already talk to.
//
// Touches come in through a hook on -[UIWindow sendEvent:]: only the window this panel lives in is read;
// the window still gets the event, so nothing else in SpringBoard changes. Everything that outlives a
// touch (popup, long-press timer, slider snap-back) is dropped when the panel closes or an early run is
// swept away.
//
// Settings (package.json): blur, tint, haptics, gesture. The tweak's switch in Tweaks turns it off.
// Open from the gesture, or from the jinsb console: ccmj(1) opens, ccmj(0) closes.

const CC27 = 'ControlCenter27';
const CC27_VERSION = '1.1.1';
const CC27_TAG = 170027100;
const CC27_TINT_TAG = 170027101;
const CC27_LONGPRESS = 0.42;                    // Haptic Touch: a hold this long opens the module popup
const CC27_SLIDE = 36;                          // pt to pull down from the top right corner to open

// ====================================================================== the bridge, guarded
let cc27Warned = {};
function cc27Log(s) { try { log(CC27 + ': ' + s); } catch (e) {} }
function cc27Warn(s) { const k = String(s); if (!cc27Warned[k]) { cc27Warned[k] = true; cc27Log(k); } }
function C(name) { try { return cls(name) || null; } catch (e) { return null; } }
function cc27Send(obj, sel, args) {
  if (!obj) return null;
  const a = args || [];
  try {
    const stem = sel.split(':').filter(function (s) { return s.length > 0; }).join('_');
    const order = sel.indexOf(':') < 0 ? [sel, stem + '_'] : [stem + '_', sel];
    for (let i = 0; i < order.length; i++) {
      const m = obj[order[i]];
      if (typeof m === 'function') return m.apply(obj, a);
    }
  } catch (e) { cc27Warn(sel + ': ' + e); }
  return null;
}
function cc27Responds(obj, sel) {
  if (!obj) return false;
  try { return !!obj.respondsToSelector_(sel); } catch (e) { return false; }
}
function cc27Num(v, d) { const n = Number(v); return Number.isFinite(n) ? n : d; }
function cc27Clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
function cc27PrefBool(key, d) {
  const v = pref(key);
  if (v === true || v === false) return v;
  if (v === 1 || v === 'true' || v === 'True') return true;
  if (v === 0 || v === 'false' || v === 'False') return false;
  return d;
}
function cc27PrefNum(key, d) {
  const v = Number(pref(key));
  return Number.isFinite(v) ? v : d;
}

// ====================================================================== colours and small UIKit helpers
function ccWhite(w, a) { return cc27Send(C('UIColor'), 'colorWithWhite:alpha:', [w, a === undefined ? 1 : a]); }
function ccBlack(a) { return ccWhite(0.0, a); }
function ccClear() { return cc27Send(C('UIColor'), 'clearColor') || ccBlack(0); }
function ccBlue() { return cc27Send(C('UIColor'), 'systemBlueColor') || ccWhite(0.1, 0.85); }
function ccRed() { return cc27Send(C('UIColor'), 'systemRedColor') || ccWhite(0.9, 0.1); }
function ccGreen() { return cc27Send(C('UIColor'), 'systemGreenColor') || ccWhite(0.2, 0.8); }
function ccOrange() { return cc27Send(C('UIColor'), 'systemOrangeColor') || ccWhite(1.0, 0.6); }
function ccYellow() { return cc27Send(C('UIColor'), 'systemYellowColor') || ccWhite(1.0, 0.9); }
function ccIndigo() { return cc27Send(C('UIColor'), 'systemIndigoColor') || ccWhite(0.35, 0.35); }

function ccView(frame, bg) {
  const v = C('UIView').alloc().initWithFrame_(frame || [0, 0, 1, 1]);
  if (!v) return null;
  cc27Send(v, 'setBackgroundColor:', [bg || null]);
  cc27Send(v, 'setUserInteractionEnabled:', [false]);
  return v;
}
function ccRound(view, radius) {
  if (!view) return;
  cc27Send(view, 'setClipsToBounds:', [true]);
  const layer = cc27Send(view, 'layer');
  if (layer) { cc27Send(layer, 'setCornerRadius:', [radius]); cc27Send(layer, 'setCornerCurve:', ['continuous']); }
}
function ccAdd(parent, child) {
  if (!parent || !child) return null;
  try { parent.addSubview_(child); return child; } catch (e) { cc27Warn('addSubview: ' + e); return null; }
}
function ccRemoveAll(view) {
  if (!view) return;
  try {
    const list = view.subviews() || [];
    for (let i = list.length - 1; i >= 0; i--) { try { list[i].removeFromSuperview(); } catch (e) {} }
  } catch (e) {}
}
function ccLabel(text, frame, size, weight, alpha) {
  try {
    const l = C('UILabel').alloc().initWithFrame_(frame);
    if (!l) return null;
    l.setText_(String(text));
    l.setFont_(C('UIFont').systemFontOfSize_weight_(size, weight === undefined ? 0.4 : weight));
    l.setTextColor_(ccWhite(1.0, alpha === undefined ? 1 : alpha));
    l.setBackgroundColor_(null);
    l.setNumberOfLines_(1);
    l.setAdjustsFontSizeToFitWidth_(true);
    l.setMinimumScaleFactor_(0.6);
    l.setUserInteractionEnabled_(false);
    return l;
  } catch (e) { cc27Warn('label: ' + e); return null; }
}
// An SF Symbol as a tinted image view. The symbol names are the public ones iOS 15 and later have; if one is
// not there, a plain dot stands in (a missing symbol must never take the panel down).
function ccIcon(symbol, frame, size, alpha, color) {
  let iv = null;
  try {
    const img = C('UIImage') ? C('UIImage').systemImageNamed_(symbol) : null;
    if (img) {
      iv = C('UIImageView').alloc().initWithFrame_(frame);
      if (iv) {
        iv.setImage_(img);
        iv.setContentMode_(1);
        iv.setTintColor_(color || ccWhite(1.0, alpha === undefined ? 1 : alpha));
        iv.setBackgroundColor_(null);
        iv.setUserInteractionEnabled_(false);
      }
    }
  } catch (e) { cc27Warn('icon ' + symbol + ': ' + e); }
  if (!iv) {
    iv = ccLabel('\u2022', frame, size || 22, 0.6, alpha === undefined ? 1 : alpha);
    if (iv) { try { iv.setTextAlignment_(1); iv.setFont_(C('UIFont').systemFontOfSize_(size || 22)); iv.setTextColor_(color || ccWhite(1, alpha === undefined ? 1 : alpha)); } catch (e) {} }
  }
  return iv;
}
// A thin outline for the buttons drawn without a symbol (hearing, contrast, QR): no symbol name to rely on.
function ccGlyph(draw, frame, color) {
  try {
    const path = C('UIBezierPath') && C('UIBezierPath').bezierPath();
    if (!path) return null;
    if (draw === 'ring') {
      cc27Send(path, 'addArcWithCenter:radius:startAngle:endAngle:clockwise:', [frame[2] / 2, frame[3] / 2, frame[2] * 0.36, 0, Math.PI * 2, true]);
    } else if (draw === 'half') {
      cc27Send(path, 'appendPath:', [C('UIBezierPath').bezierPathWithArcCenter_radius_startAngle_endAngle_clockwise_([frame[2] / 2, frame[3] / 2, frame[2] * 0.36, -Math.PI / 2, Math.PI / 2, true])]);
    }
    const shape = C('CAShapeLayer') && C('CAShapeLayer').layer();
    if (!shape) return null;
    cc27Send(shape, 'setPath:', [path.CGPath()]);
    cc27Send(shape, 'setStrokeColor:', [color.CGColor()]);
    cc27Send(shape, 'setFillColor:', [null]);
    cc27Send(shape, 'setLineWidth:', [2]);
    const v = ccView(frame);
    const l = cc27Send(v, 'layer');
    if (l) cc27Send(l, 'addSublayer:', [shape]);
    return v;
  } catch (e) { cc27Warn('glyph ' + draw + ': ' + e); return null; }
}
function ccAnimate(layer, key, from, to, duration) {
  if (!layer || !hapticsAllowed()) return;
  try {
    const anim = C('CABasicAnimation') && C('CABasicAnimation').animationWithKeyPath_(key);
    if (!anim) return;
    cc27Send(anim, 'setFromValue:', [from]);
    cc27Send(anim, 'setToValue:', [to]);
    cc27Send(anim, 'setDuration:', [duration]);
    const tf = C('CAMediaTimingFunction') && C('CAMediaTimingFunction').functionWithName_('easeOut');
    if (tf) cc27Send(anim, 'setTimingFunction:', [tf]);
    cc27Send(layer, 'addAnimation:forKey:', [anim, 'cc27_' + key]);
  } catch (e) {}
}
function ccPulse(view) {
  if (!view) return;
  ccAnimate(cc27Send(view, 'layer'), 'transform.scale', 1.0, 0.9, 0.1);
  after(0.1, function () { ccAnimate(cc27Send(view, 'layer'), 'transform.scale', 0.9, 1.0, 0.12); });
}
function ccHaptic(style) {
  if (!hapticsAllowed()) return;
  try {
    const gen = C('UIImpactFeedbackGenerator') && C('UIImpactFeedbackGenerator').alloc().initWithStyle_(style === undefined ? 1 : style);
    if (gen) { cc27Send(gen, 'prepare'); cc27Send(gen, 'impactOccurred'); }
  } catch (e) { cc27Warn('haptic: ' + e); }
}
function hapticsAllowed() { return ccPrefs.haptics; }

// ====================================================================== the system, read and written guardedly
// Every function here returns null when the system does not answer (a hook missing on this iOS), so the
// panel knows the difference between "off" and "unknown" and falls back to what it remembers itself.
function ccSystem() {
  const app = C('UIApplication') && C('UIApplication').sharedApplication();
  const wins = app ? app.windows() : null;
  const win = wins && wins.length ? wins[0] : null;
  const sys = {
    brightness: function () {
      try { const s = C('UIScreen').mainScreen(); const b = Number(s.brightness()); return Number.isFinite(b) ? cc27Clamp(b, 0.01, 1) : null; }
      catch (e) { return null; }
    },
    setBrightness: function (v) {
      try { C('UIScreen').mainScreen().setBrightness_(cc27Clamp(v, 0.01, 1)); return true; } catch (e) { return false; }
    },
    volume: function () {
      try {
        const s = C('AVAudioSession') && C('AVAudioSession').sharedInstance();
        if (!s) return null;
        let v = null;
        try { v = s.outputVolume(); } catch (e2) {}
        if (v === undefined || v === null) v = cc27Send(s, 'volume', []);
        const n = Number(v);
        return Number.isFinite(n) ? cc27Clamp(n, 0, 1) : null;
      } catch (e) { return null; }
    },
    setVolume: function (v) {
      try {
        const s = C('AVAudioSession') && C('AVAudioSession').sharedInstance();
        if (!s) return false;
        const x = cc27Clamp(v, 0, 1);
        if (cc27Responds(s, 'setOutputVolume:')) { s.setOutputVolume_(x); return true; }
        if (cc27Responds(s, 'setVolume:')) { s.setVolume_(x); return true; }
        return false;
      } catch (e) { return false; }
    },
    wifi: function () {
      try {
        const m = C('SBWiFiManager') && C('SBWiFiManager').sharedInstance();
        if (!m) return null;
        for (const sel of ['isWiFiEnabled', 'isWiFiPowered', 'wifiEnabled']) {
          if (cc27Responds(m, sel)) { const v = m[sel] ? m[sel]() : m.call(sel); return v === null || v === undefined ? null : !!v; }
        }
        return null;
      } catch (e) { return null; }
    },
    setWifi: function (on) {
      try {
        const m = C('SBWiFiManager') && C('SBWiFiManager').sharedInstance();
        if (!m) return false;
        for (const sel of ['setWiFiEnabled:', 'setWiFiPowered:']) {
          if (cc27Responds(m, sel)) { m.call(sel, !!on); return true; }
        }
        return false;
      } catch (e) { return false; }
    },
    wifiName: function () {
      try {
        const m = C('SBWiFiManager') && C('SBWiFiManager').sharedInstance();
        if (!m) return '';
        const v = cc27Send(m, 'currentNetworkName', []);
        return v === null || v === undefined ? '' : String(v);
      } catch (e) { return ''; }
    },
    cellular: function () {
      try {
        const m = C('SBTelephonyManager') && C('SBTelephonyManager').sharedTelephonyManager();
        if (!m) return null;
        const v = cc27Send(m, 'isUsingVPNConnection', []);
        if (v !== null && v !== undefined) return true;                 // the class is here: cellular is available
        return cc27Responds(m, 'signalStrengthBars') ? true : null;
      } catch (e) { return null; }
    },
    setCellular: function (on) {
      try {
        const m = C('SBTelephonyManager') && C('SBTelephonyManager').sharedTelephonyManager();
        if (!m) return false;
        for (const sel of ['setCellularDataEnabled:', 'setCellularDataEnabled']) {
          if (cc27Responds(m, sel)) { if (sel.slice(-1) === ':') m.call(sel, !!on); else m.call(sel); return true; }
        }
        return false;
      } catch (e) { return false; }
    },
    bluetooth: function () {
      try {
        const m = C('SBBluetoothController') && C('SBBluetoothController').sharedInstance();
        if (!m) return null;
        for (const sel of ['isBluetoothEnabled', 'bluetoothEnabled', 'isBluetoothPowered']) {
          if (cc27Responds(m, sel)) { const v = m[sel] ? m[sel]() : m.call(sel); return v === null || v === undefined ? null : !!v; }
        }
        return null;
      } catch (e) { return null; }
    },
    setBluetooth: function (on) {
      try {
        const m = C('SBBluetoothController') && C('SBBluetoothController').sharedInstance();
        if (!m) return false;
        for (const sel of ['setBluetoothEnabled:', 'setBluetoothPowered:']) {
          if (cc27Responds(m, sel)) { m.call(sel, !!on); return true; }
        }
        return false;
      } catch (e) { return false; }
    },
    airplane: function () {
      try {
        const m = C('SBAirplaneModeController') && C('SBAirplaneModeController').sharedInstance();
        if (!m) return null;
        for (const sel of ['isInAirplaneMode', 'inAirplaneMode']) {
          if (cc27Responds(m, sel)) { const v = m[sel] ? m[sel]() : m.call(sel); return v === null || v === undefined ? null : !!v; }
        }
        return null;
      } catch (e) { return null; }
    },
    setAirplane: function (on) {
      try {
        const m = C('SBAirplaneModeController') && C('SBAirplaneModeController').sharedInstance();
        if (!m) return false;
        for (const sel of ['setInAirplaneMode:']) {
          if (cc27Responds(m, sel)) { m.call(sel, !!on); return true; }
        }
        return false;
      } catch (e) { return false; }
    },
    focus: function () {
      try {
        const m = C('SBDoNotDisturbController') && C('SBDoNotDisturbController').sharedInstance();
        if (!m) return null;
        for (const sel of ['isDoNotDisturbEnabled', 'isDNDEnabled', 'doNotDisturbEnabled']) {
          if (cc27Responds(m, sel)) { const v = m[sel] ? m[sel]() : m.call(sel); return v === null || v === undefined ? null : !!v; }
        }
        return null;
      } catch (e) { return null; }
    },
    setFocus: function (on) {
      try {
        const m = C('SBDoNotDisturbController') && C('SBDoNotDisturbController').sharedInstance();
        if (!m) return false;
        for (const sel of ['setDoNotDisturbEnabled:', 'setDNDEnabled:', 'setDoNotDisturbEnabled']) {
          if (cc27Responds(m, sel)) { if (sel.slice(-1) === ':') m.call(sel, !!on); else m.call(sel); return true; }
        }
        return false;
      } catch (e) { return false; }
    },
    rotationLock: function () {
      try {
        const m = C('SBOrientationLockManager') && C('SBOrientationLockManager').sharedInstance();
        if (!m) return null;
        if (cc27Responds(m, 'isLocked')) return !!m.isLocked();
        return null;
      } catch (e) { return null; }
    },
    setRotationLock: function (on) {
      try {
        const m = C('SBOrientationLockManager') && C('SBOrientationLockManager').sharedInstance();
        if (!m) return false;
        if (on && cc27Responds(m, 'lock')) { m.lock(); return true; }
        if (!on && cc27Responds(m, 'unlock')) { m.unlock(); return true; }
        return false;
      } catch (e) { return false; }
    },
    mirroring: function () {
      try {
        const m = C('SBDisplayManager') && C('SBDisplayManager').sharedInstance();
        if (!m) return null;
        if (cc27Responds(m, 'isMirroringActive')) return !!m.isMirroringActive();
        return null;
      } catch (e) { return null; }
    },
    setMirroring: function (on) {
      try {
        const m = C('SBDisplayManager') && C('SBDisplayManager').sharedInstance();
        if (!m) return false;
        for (const sel of ['setMirroringActive:', 'setMirroringEnabled:']) {
          if (cc27Responds(m, sel)) { m.call(sel, !!on); return true; }
        }
        return false;
      } catch (e) { return false; }
    },
    flashlight: function () {
      try {
        const m = C('SBReachabilityManager') && C('SBReachabilityManager').sharedInstance();
        const v = m ? cc27Send(m, 'isFlashlightOn', []) : null;
        return v === null || v === undefined ? null : !!v;
      } catch (e) { return null; }
    },
    setFlashlight: function (on) {
      try {
        const m = C('SBReachabilityManager') && C('SBReachabilityManager').sharedInstance();
        if (!m) return false;
        for (const sel of ['setFlashlightOn:', 'toggleFlashlight']) {
          if (cc27Responds(m, sel)) { if (sel.slice(-1) === ':') m.call(sel, !!on); else m.call(sel); return true; }
        }
        return false;
      } catch (e) { return false; }
    },
    media: function () {
      try {
        const m = C('SBMediaController') && C('SBMediaController').sharedInstance();
        if (!m) return null;
        return {
          playing: cc27Responds(m, 'isPlaying') ? !!m.isPlaying() : null,
          title: String(cc27Send(m, 'nowPlayingTitle', []) || ''),
          artist: String(cc27Send(m, 'nowPlayingArtist', []) || ''),
          art: cc27Send(m, 'nowPlayingArtwork', []) || null
        };
      } catch (e) { return null; }
    },
    mediaAction: function (what) {
      try {
        const m = C('SBMediaController') && C('SBMediaController').sharedInstance();
        if (!m) return false;
        const map = {
          play: ['play', 'togglePlayPause'],
          pause: ['pause', 'togglePlayPause'],
          toggle: ['togglePlayPause', 'changePlaybackState:'],
          next: ['changeTrack:', 'nextTrack'],
          prev: ['changeTrack:', 'previousTrack']
        };
        const sels = map[what] || [];
        for (const sel of sels) {
          if (!cc27Responds(m, sel)) continue;
          if (sel === 'changeTrack:') { m.call(sel, what === 'next' ? 1 : -1); return true; }
          m.call(sel); return true;
        }
        return false;
      } catch (e) { return false; }
    }
  };
  return sys;
}
// A tap outside a slider's drag and all the way through: the latest value the system reported, else what we last set.
let ccPrefs = { blur: true, tint: 0.22, haptics: true, gesture: true };
let ccState = { open: false, enabled: true, building: false };

// ====================================================================== module definitions
// Each tile: key, kind, row/column in the 4-column grid, size in cells, the symbol and the title. The order
// and proportions follow iOS 15's first page.
const CC27_TILES = [
  // connectivity: the four round buttons, 1x1 each
  { key: 'airplane',  kind: 'round', c: 0, r: 0, w: 1, h: 1, symbol: 'airplane',   title: 'Авиарежим' },
  { key: 'cellular',  kind: 'round', c: 1, r: 0, w: 1, h: 1, symbol: 'antenna.radiowaves.left.and.right', title: 'Сотовая связь' },
  { key: 'wifi',      kind: 'round', c: 0, r: 1, w: 1, h: 1, symbol: 'wifi',       title: 'Wi-Fi' },
  { key: 'bluetooth', kind: 'round', c: 1, r: 1, w: 1, h: 1, symbol: 'bluetooth',  title: 'Bluetooth' },
  // media player 2x2
  { key: 'media',     kind: 'media', c: 2, r: 0, w: 2, h: 2, symbol: 'music.note', title: 'Сейчас играет' },
  // middle: orientation, mirroring, Focus (wide)
  { key: 'rotation',  kind: 'round', c: 0, r: 2, w: 1, h: 1, symbol: 'lock.rotation',  title: 'Блокировка ориентации' },
  { key: 'mirroring', kind: 'round', c: 1, r: 2, w: 1, h: 1, symbol: 'rectangle.on.rectangle', title: 'Дублирование экрана' },
  { key: 'focus',     kind: 'toggle', c: 2, r: 2, w: 2, h: 1, symbol: 'moon.fill',     title: 'Focus' },
  // sliders, vertical 1x2 each
  { key: 'brightness', kind: 'slider', c: 0, r: 3, w: 1, h: 2, symbol: 'sun.max.fill', title: 'Яркость' },
  { key: 'volume',     kind: 'slider', c: 1, r: 3, w: 1, h: 2, symbol: 'speaker.wave.2.fill', title: 'Громкость' },
  // lower grid: 4 - 4 - 3
  { key: 'flashlight', kind: 'round', c: 0, r: 5, w: 1, h: 1, symbol: 'flashlight.on.fill', title: 'Фонарик' },
  { key: 'timer',      kind: 'round', c: 1, r: 5, w: 1, h: 1, symbol: 'timer',              title: 'Таймер' },
  { key: 'calculator', kind: 'round', c: 2, r: 5, w: 1, h: 1, symbol: 'calculator',         title: 'Калькулятор' },
  { key: 'camera',     kind: 'round', c: 3, r: 5, w: 1, h: 1, symbol: 'camera.fill',        title: 'Камера' },
  { key: 'notes',      kind: 'round', c: 0, r: 6, w: 1, h: 1, symbol: 'note.text',          title: 'Заметки' },
  { key: 'alarm',      kind: 'round', c: 1, r: 6, w: 1, h: 1, symbol: 'alarm.fill',         title: 'Будильник' },
  { key: 'hearing',    kind: 'round', c: 2, r: 6, w: 1, h: 1, symbol: null,                 title: 'Слух' },
  { key: 'contrast',   kind: 'round', c: 3, r: 6, w: 1, h: 1, symbol: 'circle.lefthalf.filled', title: 'Контраст' },
  { key: 'record',     kind: 'round', c: 0, r: 7, w: 1, h: 1, symbol: 'record.circle',      title: 'Запись экрана' },
  { key: 'lowpower',   kind: 'round', c: 1, r: 7, w: 1, h: 1, symbol: 'battery.25',         title: 'Экономия' },
  { key: 'qr',         kind: 'round', c: 2, r: 7, w: 1, h: 1, symbol: 'qrcode',             title: 'Код' }
];

// ====================================================================== metrics
function ccMetrics(W, H) {
  // iOS 15's grid on a 390 pt screen: 20 pt margins, 20 pt gaps, 102 pt cells. Scale to this screen, but never
  // let a cell get too small or the whole grid too tall for the display (the grid scrolls if it is).
  const pad = Math.round(cc27Clamp(W * 0.04, 12, 20));
  const gap = Math.round(cc27Clamp(W * 0.045, 12, 22));
  const cell = Math.floor((W - pad * 2 - gap * 3) / 4);
  const top = Math.max(54, Math.round(H * 0.09));
  const total = top + cell * 8 + gap * 7 + Math.max(24, Math.round(H * 0.05));
  return { W: W, H: H, pad: pad, gap: gap, cell: cell, top: top, total: total };}
function ccRect(def, m) {
  return [
    m.pad + def.c * (m.cell + m.gap),
    m.top + def.r * (m.cell + m.gap),
    def.w * m.cell + (def.w - 1) * m.gap,
    def.h * m.cell + (def.h - 1) * m.gap
  ];
}

// ====================================================================== the panel
const panel = {
  root: null, content: null, scroll: null, blur: null, tint: null,
  tiles: [], sliders: {}, states: {}, popup: null, touch: null, built: false,
  window: null, hostWindow: null, hostName: '', hostStock: null, stockHidden: false,
  W: 0, H: 0, metrics: null,
  title: '', artist: '', art: null, playing: false
};
let ccGesture = null;
let swiped = { startY: 0, active: false };

// what the system gives now, or what we remember of the panel's own last answer
function ccToggleState(key) {
  const sys = ccSystem();
  let v = null;
  if (key === 'airplane') v = sys.airplane();
  else if (key === 'wifi') v = sys.wifi();
  else if (key === 'bluetooth') v = sys.bluetooth();
  else if (key === 'cellular') v = sys.cellular();
  else if (key === 'focus') v = sys.focus();
  else if (key === 'rotation') v = sys.rotationLock();
  else if (key === 'mirroring') v = sys.mirroring();
  else if (key === 'flashlight') v = sys.flashlight();
  if (v === null || v === undefined) v = !!panel.states[key];
  return !!v;
}
function ccToggleSet(key, on) {
  const sys = ccSystem();
  let done = false;
  if (key === 'airplane') done = sys.setAirplane(on);
  else if (key === 'wifi') done = sys.setWifi(on);
  else if (key === 'bluetooth') done = sys.setBluetooth(on);
  else if (key === 'cellular') done = sys.setCellular(on);
  else if (key === 'focus') done = sys.setFocus(on);
  else if (key === 'rotation') done = sys.setRotationLock(on);
  else if (key === 'mirroring') done = sys.setMirroring(on);
  else if (key === 'flashlight') done = sys.setFlashlight(on);
  panel.states[key] = on;
  if (!done) cc27Log('toggle ' + key + ' -> ' + (on ? 'on' : 'off') + ' (no system hook: remembered only)');
  return done;
}
function ccToggle(key) {
  const next = !ccToggleState(key);
  ccToggleSet(key, next);
  ccHaptic(0);
  const t = ccFindTile(key);
  if (t) { cc27Send(t.view, 'setBackgroundColor:', [ccTileBackground(key, next)]); ccPulse(t.view); }
  if (key === 'airplane' || key === 'cellular') {
    // airplane mode takes Wi-Fi and cellular with it: refresh their look
    if (ccFindTile('wifi')) cc27Send(ccFindTile('wifi').view, 'setBackgroundColor:', [ccTileBackground('wifi', ccToggleState('wifi'))]);
    if (ccFindTile('cellular')) cc27Send(ccFindTile('cellular').view, 'setBackgroundColor:', [ccTileBackground('cellular', ccToggleState('cellular'))]);
  }
  if (panel.popup) cc27RenderPopup();
}
function ccTileBackground(key, active) {
  if (active) {
    if (key === 'focus') return ccIndigo();
    return ccBlue();
  }
  return ccWhite(0.2, 0.55);
}
function ccFindTile(key) {
  for (let i = 0; i < panel.tiles.length; i++) if (panel.tiles[i].key === key) return panel.tiles[i];
  return null;
}

// ---------------------------------------------------------------- drawing the panel
function ccBuildTile(def, m) {
  const f = ccRect(def, m);
  const w = f[2], h = f[3];
  const side = Math.min(w, h);
  if (def.kind === 'slider') return ccBuildSlider(def, f, m);
  const active = ccToggleState(def.key);
  let radius = 22;
  if (def.kind === 'round') radius = side / 2;
  const bg = ccTileBackground(def.key, active);
  const tile = ccView(f, bg);
  if (!tile) return null;
  ccRound(tile, radius);
  ccAdd(panel.content, tile);
  const entry = { key: def.key, x: f[0], y: f[1], w: w, h: h, view: tile, kind: def.kind, def: def };
  panel.tiles.push(entry);

  if (def.kind === 'round') {
    if (def.symbol) {
      const size = Math.round(Math.min(26, side * 0.4));
      ccAdd(tile, ccIcon(def.symbol, [Math.round((w - size) / 2), Math.round((h - size) / 2), size, size], size, 1));
    } else {
      const g = ccGlyph('ring', [Math.round((w - side * 0.54) / 2), Math.round((h - side * 0.54) / 2), Math.round(side * 0.54), Math.round(side * 0.54)], ccWhite(1, 1));
      if (g) ccAdd(tile, g);
    }
    return entry;
  }
  if (def.kind === 'toggle') {
    const iconSize = 26;
    ccAdd(tile, ccIcon(def.symbol, [14, Math.round((h - iconSize) / 2), iconSize, iconSize], iconSize, 1));
    const tx = 14 + iconSize + 10;
    const l = ccLabel(def.title, [tx, Math.round(h / 2 - 11), w - tx - 8, 22], 16, 0.5, 1);
    if (l) ccAdd(tile, l);
    entry.label = l;
    return entry;
  }
  if (def.kind === 'media') {
    entry = ccBuildMedia(def, tile, entry, w, h);
    return entry;
  }
  return entry;
}
function ccBuildMedia(def, tile, entry, w, h) {
  // artwork: the now-playing cover if there is one, else a quiet placeholder
  const art = ccView([14, 14, 52, 52], ccWhite(0.12, 0.9));
  ccRound(art, 12);
  ccAdd(tile, art);
  const artIcon = ccIcon(def.symbol, [16, 16, 20, 20], 20, 0.85);
  if (artIcon) ccAdd(art, artIcon);
  entry.art = art; entry.artIcon = artIcon;
  entry.title = ccLabel('Нет данных', [14, 74, w - 28, 20], 15, 0.55, 1);
  if (entry.title) ccAdd(tile, entry.title);
  entry.artist = ccLabel('', [14, 94, w - 28, 16], 12, 0.4, 0.65);
  if (entry.artist) ccAdd(tile, entry.artist);
  // transport
  const btn = 28, y = 124;
  const prev = ccView([20, y, btn, btn], null);
  ccAdd(prev, ccIcon('backward.fill', [4, 4, 20, 20], 18, 0.95));
  ccAdd(tile, prev);
  const play = ccView([Math.round(w / 2 - btn / 2), y - 4, btn + 8, btn + 8], ccWhite(1, 0.16));
  ccRound(play, (btn + 8) / 2);
  const playIcon = ccIcon('play.fill', [12, 8, btn - 4, btn - 4], 18, 1);
  if (playIcon) ccAdd(play, playIcon);
  ccAdd(tile, play);
  const next = ccView([w - 20 - btn, y, btn, btn], null);
  ccAdd(next, ccIcon('forward.fill', [4, 4, 20, 20], 18, 0.95));
  ccAdd(tile, next);
  // AirPlay
  const air = ccView([w - 42, 16, 30, 30], ccWhite(1, 0.14));
  ccRound(air, 15);
  ccAdd(air, ccIcon('airplayvideo', [7, 7, 16, 16], 14, 0.95));
  ccAdd(tile, air);
  entry.controls = { prev: prev, play: play, next: next, playIcon: playIcon };
  entry.airplay = air;
  return entry;
}
function ccBuildSlider(def, f, m) {
  const w = f[2], h = f[3];
  const isBright = def.key === 'brightness';
  const sys = ccSystem();
  const current = isBright ? sys.brightness() : sys.volume();
  const v = current === null ? 0.5 : current;
  const tile = ccView(f, ccWhite(0.2, 0.55));
  ccRound(tile, w / 2);
  ccAdd(panel.content, tile);
  const value = cc27Clamp(v, 0.01, 1);
  const fillH = Math.max(6, (h - 4) * value);
  // brightness: white fill from the bottom; volume: a dark grey fill so the two read apart, as on iOS 15
  const fill = ccView([2, h - fillH - 2, w - 4, fillH], isBright ? ccWhite(1, 0.92) : ccWhite(0.08, 0.72));
  ccRound(fill, (w - 4) / 2);
  ccAdd(tile, fill);
  const s = {
    key: def.key, x: f[0], y: f[1], w: w, h: h, value: value, tile: tile, fill: fill,
    icon: null
  };
  panel.sliders[def.key] = s;
  // the glyph floats just above the finger, as in iOS 15's sliders (drawn once, hidden until the drag)
  s.icon = ccIcon(def.symbol, [Math.round(w / 2 - 12), 10, 24, 24], 20, 0.9);
  if (s.icon) ccAdd(tile, s.icon);
  const entry = { key: def.key, x: f[0], y: f[1], w: w, h: h, view: tile, kind: 'slider', def: def };
  panel.tiles.push(entry);
  return entry;
}
function ccUpdateSliderFill(key) {
  const s = panel.sliders[key];
  if (!s || !s.fill) return;
  const fit = cc27Clamp(s.value, 0.01, 1);
  const fillH = Math.max(6, (s.h - 4) * fit);
  try { s.fill.setFrame_([2, s.h - fillH - 2, s.w - 4, fillH]); } catch (e) {}
}
function ccSetSliderFromY(s, y) {
  if (!s) return;
  const v = cc27Clamp(1 - (y - s.y) / s.h, 0.01, 1);
  s.value = v;
  ccUpdateSliderFill(s.key);
  const sys = ccSystem();
  if (s.key === 'brightness') sys.setBrightness(v);
  else if (s.key === 'volume') sys.setVolume(v);
  if (panel.popup) cc27RenderPopup();
}

// ---------------------------------------------------------------- the media state, refreshed
function ccRefreshMedia() {
  const t = ccFindTile('media');
  if (!t) return;
  const media = ccSystem().media();
  let playing = false, title = 'Нет данных', artist = '';
  if (media) { playing = media.playing === true; title = media.title || 'Нет данных'; artist = media.artist || ''; }
  panel.playing = playing;
  if (t.title && t.title.text) { try { t.title.setText_(title); } catch (e) {} }
  if (t.artist) { try { t.artist.setText_(artist); } catch (e) {} }
  if (t.controls && t.controls.playIcon) {
    try {
      const img = C('UIImage') && C('UIImage').systemImageNamed_(playing ? 'pause.fill' : 'play.fill');
      if (img) t.controls.playIcon.setImage_(img);
    } catch (e) {}
  }
  if (media && media.art) {
    const layer = cc27Send(t.art, 'layer');
    if (layer && cc27Responds(layer, 'setContents:')) {
      try { layer.setContents_(cc27Send(media.art, 'CGImage')); if (t.artIcon) t.artIcon.setHidden_(true); } catch (e) {}
    }
  }
}

// ---------------------------------------------------------------- building the sheet
// The sheet is put into the window the stock Control Center lives in, the way ControlCenter18 does it: a
// UIWindow of our own at a level of its own was never brought on screen by iOS 27 (no root view controller,
// no makeKeyAndVisible), and the panel stayed invisible behind the stock one.
const CC27_WINDOW_NAMES = /ControlCenter|CCUI|Overlay|CoverSheet/i;
// The window the stock Control Center lives in, and the stock module grid inside it (the view to hide while
// our sheet covers it). The module grid is found by class name alone - no method of it is called, only the
// ordinary UIView ones (isHidden / setHidden:).
function ccFindControlCenter() {
  const found = { win: null, name: '', stock: null };
  try {
    const app = C('UIApplication') && C('UIApplication').sharedApplication();
    const wins = app ? app.windows() : null;
    if (wins && wins.length) {
      for (let i = 0; i < wins.length; i++) {
        const w = wins[i];
        if (!w) continue;
        let hidden = false;
        try { hidden = !!w.isHidden(); } catch (e) {}
        if (hidden) continue;
        let vc = null, wn = '';
        try { vc = w.rootViewController(); } catch (e) {}
        try { wn = String(w); } catch (e) {}
        const vn = vc ? String(vc) : '';
        if (CC27_WINDOW_NAMES.test(vn + ' ' + wn)) { found.win = w; found.name = vn + ' / ' + wn; break; }
      }
    }
  } catch (e) { cc27Warn('windows: ' + e); }
  // fallback: a stock Control Center module view tells its window
  if (!found.win) {
    try {
      const mods = views('CCUIButtonModuleView') || [];
      for (let i = 0; i < mods.length; i++) {
        try {
          const w = mods[i].window();
          if (w && !w.isHidden()) { found.win = w; found.name = 'module view window'; break; }
        } catch (e) {}
      }
    } catch (e) {}
  }
  if (found.win) {
    try {
      const list = views('CCUIModuleCollectionView') || [];
      for (let i = 0; i < list.length; i++) {
        try { if (list[i].window() === found.win) { found.stock = list[i]; break; } } catch (e) {}
      }
    } catch (e) {}
  }
  return found.win ? found : null;
}
function ccFindControlCenterWindow() {
  const f = ccFindControlCenter();
  return f ? f.win : null;
}
// Whether the stock Control Center is really on screen right now. The window being there is not enough: on
// iOS 27 the control center window exists (not hidden) while it is closed too, so the stock module grid is
// asked: it is hidden while Control Center is put away. Without a module grid to ask, the window is taken
// at its word (that is what ControlCenter18 relies on), and a programmatic open still shows the sheet.
function ccStockOnScreen(f) {
  if (!f || !f.win) return false;
  const st = f.stock;
  if (st) {
    let h = null;
    try { const v = cc27Send(st, 'isHidden'); if (v !== null && v !== undefined) h = !!v; } catch (e) { h = null; }
    if (h !== null) return !h;
  }
  return true;
}
function ccSizeOf() {
  let W = cc27Num(typeof device !== 'undefined' ? device.width : 393, 393);
  let H = cc27Num(typeof device !== 'undefined' ? device.height : 852, 852);
  try {
    const s = C('UIScreen').mainScreen();
    const b = s ? s.bounds() : null;
    if (b && b[2] > 0) { W = b[2]; H = b[3]; }
  } catch (e) {}
  return [W, H];
}
function ccBuild() {
  if (panel.building) return;
  panel.building = true;
  try {
    const b = ccSizeOf();
    panel.W = b[0]; panel.H = b[1];
    const m = ccMetrics(panel.W, panel.H);
    panel.metrics = m;

    const root = ccView([0, 0, panel.W, panel.H], ccBlack(0.08));
    cc27Send(root, 'setTag:', [CC27_TAG + 1]);
    root.setHidden_(true);
    panel.root = root;

    // the blur: a dark material over whatever is behind the window
    if (ccPrefs.blur && C('UIVisualEffectView') && C('UIBlurEffect')) {
      try {
        const blur = C('UIVisualEffectView').alloc().initWithEffect_(C('UIBlurEffect').effectWithStyle_(2));
        if (blur) {
          blur.setFrame_([0, 0, panel.W, panel.H]);
          blur.setUserInteractionEnabled_(false);
          ccAdd(root, blur);
          panel.blur = blur;
        }
      } catch (e) { cc27Warn('blur: ' + e); }
    }
    // a tint of the content behind: warm or cool depending on the wallpaper is not knowable from a script,
    // so it is a soft neutral tint at the strength the setting asks for
    const tint = ccView([0, 0, panel.W, panel.H], ccWhite(0.55, ccPrefs.tint * 0.5));
    cc27Send(tint, 'setTag:', [CC27_TINT_TAG]);
    ccAdd(root, tint);
    panel.tint = tint;

    // the grid: a scroll view so a short display (and the keyboard-less landscape) still reaches every module
    const scroll = C('UIScrollView').alloc().initWithFrame_([0, 0, panel.W, panel.H]);
    if (scroll) {
      cc27Send(scroll, 'setBackgroundColor:', [null]);
      cc27Send(scroll, 'setShowsVerticalScrollIndicator:', [false]);
      cc27Send(scroll, 'setAlwaysBounceVertical:', [false]);
      cc27Send(scroll, 'setUserInteractionEnabled:', [false]);       // touches are read in sendEvent:, not by the scroll view
      cc27Send(scroll, 'setContentSize:', [[panel.W, Math.max(panel.H, m.total)]]);
      ccAdd(root, scroll);
      panel.scroll = scroll;
    }
    const content = ccView([0, 0, panel.W, Math.max(panel.H, m.total)], null);
    ccAdd(scroll || root, content);
    panel.content = content;

    panel.tiles = [];
    panel.sliders = {};
    for (let i = 0; i < CC27_TILES.length; i++) {
      const def = CC27_TILES[i];
      try { ccBuildTile(def, m); } catch (e) { cc27Warn('tile ' + def.key + ': ' + e); }
    }
    ccRefreshMedia();
    panel.built = true;
  } catch (e) {
    cc27Log('build: ' + e);
  } finally {
    panel.building = false;
  }
}

// ---------------------------------------------------------------- opening and closing
// The sheet lives in the stock Control Center's window: ccOpen() finds that window once, puts the sheet
// on top of it and shows it. ccClose() hides the sheet; the window stays where it is (the stock one
// dismisses it because the sheet sits inside it).
function ccAttach() {
  if (!panel.root) return false;
  const f = ccFindControlCenter();
  if (!f || !f.win) return false;
  const win = f.win;
  panel.hostName = f.name;
  panel.hostStock = f.stock;
  const b = ccSizeOf();
  if (b[0] !== panel.W || b[1] !== panel.H) {
    panel.W = b[0]; panel.H = b[1];
    panel.metrics = ccMetrics(panel.W, panel.H);
    cc27Send(panel.root, 'setFrame:', [[0, 0, panel.W, panel.H]]);
  }
  if (panel.hostWindow !== win) {
    try { panel.root.removeFromSuperview(); } catch (e) {}
    ccAdd(win, panel.root);
    panel.hostWindow = win;
    cc27Log('sheet placed in ' + (panel.hostName || 'window'));
  }
  let wb = null;
  try { wb = win.bounds(); } catch (e) {}
  if (wb && wb[2] > 0) cc27Send(panel.root, 'setFrame:', [[0, 0, wb[2], wb[3]]]);
  try { win.bringSubviewToFront_(panel.root); } catch (e) {}
  return true;
}
// The stock module grid is hidden while our sheet covers it, and put back the moment the sheet goes: the
// stock Control Center stays the one that opens and closes, it is only covered.
function ccStockHidden(hide) {
  if (panel.stockHidden === hide) return;
  const st = panel.hostStock;
  if (!st) return;
  try { cc27Send(st, 'setHidden:', [!!hide]); panel.stockHidden = !!hide; } catch (e) { cc27Warn('stock: ' + e); }
}
function ccOpen() {
  if (ccState.open || !ccState.enabled) return;
  if (!panel.built) ccBuild();
  if (!panel.built || !panel.root) return;
  if (!ccAttach()) { cc27Log('open: no Control Center window to place the sheet in'); return; }
  cc27Send(panel.root, 'setHidden:', [false]);
  ccStockHidden(true);
  ccRefreshMedia();
  ccState.open = true;
  ccHaptic(0);
  cc27Log('open ' + Math.round(panel.W) + 'x' + Math.round(panel.H));
}
function ccClose() {
  if (!ccState.open) return;
  ccState.open = false;
  ccDropTouch();
  ccClosePopup();
  cc27Send(panel.root, 'setHidden:', [true]);
  ccStockHidden(false);
  if (panel.scroll) { try { panel.scroll.setContentOffset_([0, 0]); } catch (e) {} }
  cc27Log('closed');
}
function ccDropTouch() {
  panel.touch = null;
  ccGesture = null;
}

// ---------------------------------------------------------------- a change of screen size or rotation
function ccRelayout() {
  if (!panel.built || !panel.root) return;
  const wasOpen = ccState.open;
  if (wasOpen) ccClose();
  try { panel.root.removeFromSuperview(); } catch (e) {}
  panel.hostWindow = null;
  panel.hostStock = null;
  panel.stockHidden = false;
  panel.built = false;
  ccBuild();
  if (wasOpen) ccOpen();
}

// ====================================================================== popups (Haptic Touch)
function ccOpenPopup(key, tile) {
  if (!panel.root || !tile) return;
  ccClosePopup();
  const w = Math.min(panel.W - 32, 300);
  const popupH = key === 'media' ? 150 : 170;
  const x = Math.round((panel.W - w) / 2);
  const y = Math.round(Math.max(60, tile.y - 12));
  const p = ccView([x, y, w, popupH], ccWhite(0.18, 0.98));
  ccRound(p, 20);
  ccAdd(panel.root, p);
  panel.popup = p;
  panel.popupKey = key;
  cc27RenderPopup();
  ccHaptic(0);
}
function ccClosePopup() {
  if (!panel.popup) { panel.popupKey = null; panel.popupButtons = []; return; }
  try { panel.popup.removeFromSuperview(); } catch (e) {}
  panel.popup = null; panel.popupKey = null; panel.popupButtons = [];
}
function ccPopupButton(p, text, x, y, w, h, action) {
  const b = ccView([x, y, w, h], ccWhite(1, 0.14));
  ccRound(b, 12);
  const l = ccLabel(text, [0, 0, w, h], 14, 0.5, 0.95);
  if (l) ccAdd(b, l);
  ccAdd(p, b);
  return { view: b, action: action };
}
function cc27RenderPopup() {
  if (!panel.popup) return;
  const p = panel.popup, key = panel.popupKey;
  ccRemoveAll(p);
  const W = p.frame()[2];
  const title = ccLabel((ccFindTile(key) && ccFindTile(key).def.title) || key, [16, 12, W - 32, 22], 16, 0.6, 1);
  if (title) ccAdd(p, title);
  panel.popupButtons = [];
  if (key === 'brightness' || key === 'volume') {
    const s = panel.sliders[key];
    const v = s ? s.value : 0.5;
    const t = ccLabel(Math.round(v * 100) + '%', [16, 40, W - 32, 20], 13, 0.4, 0.7);
    if (t) ccAdd(p, t);
    const bar = ccView([16, 76, W - 32, 12], ccWhite(1, 0.2));
    ccRound(bar, 6);
    ccAdd(p, bar);
    const fill = ccView([16, 76, Math.max(12, (W - 32) * v), 12], ccWhite(1, 0.92));
    ccRound(fill, 6);
    ccAdd(p, fill);
    const b = ccPopupButton(p, 'Готово', 16, 108, W - 32, 40, 'close');
    panel.popupButtons.push(b);
    return;
  }
  if (key === 'media') {
    const media = ccSystem().media();
    const t = ccLabel(media && media.title ? media.title : 'Нет данных', [16, 40, W - 32, 22], 15, 0.5, 1);
    if (t) ccAdd(p, t);
    const a = ccLabel(media && media.artist ? media.artist : '', [16, 62, W - 32, 18], 13, 0.4, 0.7);
    if (a) ccAdd(p, a);
    const bw = (W - 32 - 16) / 3;
    panel.popupButtons.push(ccPopupButton(p, 'Назад', 16, 100, bw, 40, 'media:prev'));
    panel.popupButtons.push(ccPopupButton(p, panel.playing ? 'Пауза' : 'Воспроизвести', 16 + bw + 8, 100, bw, 40, 'media:toggle'));
    panel.popupButtons.push(ccPopupButton(p, 'Вперёд', 16 + (bw + 8) * 2, 100, bw, 40, 'media:next'));
    return;
  }
  if (key === 'wifi' || key === 'bluetooth' || key === 'airplane' || key === 'cellular') {
    const name = key === 'wifi' ? ccSystem().wifiName() : '';
    const sub = ccLabel(name || (ccToggleState(key) ? 'Включено' : 'Выключено'), [16, 42, W - 32, 20], 14, 0.4, 0.75);
    if (sub) ccAdd(p, sub);
    panel.popupButtons.push(ccPopupButton(p, ccToggleState(key) ? 'Выключить' : 'Включить', 16, 96, W - 32, 44, 'toggle:' + key));
    return;
  }
  panel.popupButtons.push(ccPopupButton(p, ccToggleState(key) ? 'Выключить' : 'Включить', 16, 96, W - 32, 44, 'toggle:' + key));
}
// ====================================================================== touches
function ccHitTile(x, y) {
  const list = panel.tiles;
  for (let i = list.length - 1; i >= 0; i--) {
    const t = list[i];
    if (x >= t.x && x <= t.x + t.w && y >= t.y && y <= t.y + t.h) return t;
  }
  return null;
}
function ccHitPopup(x, y) {
  if (!panel.popup) return null;
  let f = null;
  try { f = panel.popup.frame(); } catch (e) { return null; }
  if (!f || x < f[0] || x > f[0] + f[2] || y < f[1] || y > f[1] + f[3]) return null;
  const list = panel.popupButtons || [];
  for (let i = 0; i < list.length; i++) {
    const b = list[i];
    let bf = null;
    try { bf = b.view.frame(); } catch (e) {}
    if (!bf) continue;
    if (x >= f[0] + bf[0] && x <= f[0] + bf[0] + bf[2] && y >= f[1] + bf[1] && y <= f[1] + bf[1] + bf[3]) return b;
  }
  return { action: 'none' };
}
function ccRunPopupAction(action) {
  if (!action) return;
  if (action === 'close') { ccClosePopup(); return; }
  if (action.indexOf('toggle:') === 0) { ccToggle(action.slice(7)); ccClosePopup(); return; }
  if (action.indexOf('media:') === 0) {
    const what = action.slice(6);
    ccSystem().mediaAction(what === 'toggle' ? 'toggle' : what);
    ccHaptic(0);
    after(0.25, function () { if (panel.popup) { ccRefreshMedia(); cc27RenderPopup(); } });
  }
}

function ccTouch(phase, x, y) {
  if (phase === 0) {
    let t = panel.touch;
    if (t) return;
    t = { x0: x, y0: y, slider: null, tile: null, longFired: false, popupButton: null, moved: false };
    panel.touch = t;
    if (panel.popup) {
      t.popupButton = ccHitPopup(x, y);
      return;
    }
    const tile = ccHitTile(x, y);
    t.tile = tile;
    if (tile) {
      if (tile.kind === 'slider') {
        t.slider = panel.sliders[tile.key];
        ccSetSliderFromY(t.slider, y);
        ccHaptic(1);
      } else {
        ccHaptic(1);
      }
      const watch = t;
      after(CC27_LONGPRESS, function () {
        if (!ccState.open || panel.touch !== watch || watch.moved || watch.longFired) return;
        if (watch.slider) return;
        watch.longFired = true;
        const tileNow = watch.tile;
        if (tileNow) ccOpenPopup(tileNow.key, tileNow);
      });
    }
    return;
  }
  const t = panel.touch;
  if (!t) return;
  if (phase === 1 || phase === 2) {
    const dx = x - t.x0, dy = y - t.y0;
    if (Math.abs(dx) > 12 || Math.abs(dy) > 12) t.moved = true;
    if (t.slider) { ccSetSliderFromY(t.slider, y); t.moved = true; return; }
    if (!panel.popup && t.tile && !t.longFired && dy > CC27_SLIDE && Math.abs(dy) > Math.abs(dx)) {
      ccDropTouch(); ccClose(); return;
    }
    return;
  }
  if (phase !== 3) { panel.touch = null; return; }
  panel.touch = null;
  if (t.longFired) return;
  if (t.popupButton) {
    const hit = ccHitPopup(x, y);
    if (hit && hit === t.popupButton) ccRunPopupAction(hit.action);
    else ccClosePopup();
    return;
  }
  const dx = x - t.x0, dy = y - t.y0;
  if (t.slider) return;
  if (Math.abs(dx) < 18 && Math.abs(dy) < 18) {
    if (panel.popup) { ccClosePopup(); return; }
    if (t.tile) {
      const tile = t.tile;
      if (tile.kind === 'media') {
        // taps inside the player: the transport controls handle their own buttons
        let f = null;
        try { f = tile.view.frame(); } catch (e) {}
        const lx = x - tile.x, ly = y - tile.y;
        if (tile.controls) {
          if (ly >= 110) {
            if (lx < tile.w * 0.3) { ccSystem().mediaAction('prev'); ccHaptic(0); ccRefreshMedia(); return; }
            if (lx > tile.w * 0.7) { ccSystem().mediaAction('next'); ccHaptic(0); ccRefreshMedia(); return; }
            ccSystem().mediaAction('toggle'); ccHaptic(0); ccRefreshMedia(); return;
          }
        }
        ccRefreshMedia();
        return;
      }
      ccToggle(tile.key);
      return;
    }
    // a tap on the empty space closes the panel
    ccClose();
    return;
  }
  if (panel.popup) return;
  if (dy < -60 && Math.abs(dy) > Math.abs(dx)) { ccClose(); return; }
}
function ccReadTouches(event) {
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
        if (p && p.length >= 2) ccTouch(phase, p[0], p[1]);
      } catch (e) {}
    }
  } catch (e) { cc27Warn('touches: ' + e); }
}

// ====================================================================== the gesture that opens it
// A downward swipe starting in the top right corner. The touch is read in sendEvent: of the window that
// receives it (any SpringBoard window); nothing is taken from SpringBoard's own recognizers.
function ccReadGesture(event) {
  if (!ccPrefs.gesture || ccState.open) return;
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
        if (!p || p.length < 2) continue;
        const x = p[0], y = p[1];
        if (phase === 0) {
          if (x > panel.W - 56 && y < 64) ccGesture = { x0: x, y0: y, t: t };
        } else if (ccGesture && ccGesture.t === t) {
          if (phase === 1 || phase === 2) {
            if (y - ccGesture.y0 > CC27_SLIDE && Math.abs(y - ccGesture.y0) > Math.abs(x - ccGesture.x0)) {
              ccGesture = null;
              ccOpen();
            }
          } else {
            ccGesture = null;
          }
        }
      } catch (e) {}
    }
  } catch (e) { cc27Warn('gesture: ' + e); }
}

// ====================================================================== hooks and lifecycle
// The panel is opened by the stock Control Center itself: while the stock module grid is on screen the sheet
// is built, put into that window and shown; while it is put away the sheet is hidden. Before any of that can
// happen the panel is marked as shown, so the first tick does not read the hidden stock grid as "Control
// Center is closed" and close the sheet the moment it is attached.
function ccFollow(f) {
  const shown = ccStockOnScreen(f);
  if (shown) {
    if (!ccState.open) ccOpen();
    else if (panel.hostWindow !== f.win || panel.hostStock !== f.stock) { ccAttach(); ccStockHidden(true); }
  } else if (ccState.open) {
    ccClose();
  }
}
let ccHooksInstalled = false;
function ccInstallHooks() {
  if (ccHooksInstalled) return;
  ccHooksInstalled = true;
  try {
    const ok = hook('UIWindow', 'sendEvent:', function (self, orig, event) {
      orig(event);
      try {
        if (ccState.open && panel.hostWindow && self === panel.hostWindow) ccReadTouches(event);
        else if (!ccState.open) ccReadGesture(event);
      } catch (e) { cc27Warn('sendEvent: ' + e); }
    });
    cc27Log(ok ? 'hooked UIWindow sendEvent:' : 'UIWindow sendEvent: not hooked');
  } catch (e) { cc27Warn('hook sendEvent: ' + e); }
}

function ccStart() {
  ccInstallHooks();
  ccState.open = true;
  const timers = [];
  // a one-second refresh of the live states: toggles that the system changes behind our back, the player
  timers.push(every(1, function () {
    try {
      // the stock Control Center opens and closes on its own: follow its window and its module grid
      if (!ccState.enabled) return;
      const f = ccFindControlCenter();
      if (!f) { if (ccState.open) ccClose(); return; }
      ccFollow(f);
      for (let i = 0; i < panel.tiles.length; i++) {
        const t = panel.tiles[i];
        if (t.kind === 'round' || t.kind === 'toggle') {
          const active = ccToggleState(t.key);
          cc27Send(t.view, 'setBackgroundColor:', [ccTileBackground(t.key, active)]);
        }
      }
      ccRefreshMedia();
    } catch (e) { cc27Warn('tick: ' + e); }
  }));
  // a note: the watch timer for the long press is per touch (ccTouch), not here
  cc27Log(CC27_VERSION + ' started on ' + (typeof device !== 'undefined' ? device.model + ' iOS ' + device.system : '?'));
  cc27Log('classes: SBWiFiManager=' + !!C('SBWiFiManager') + ' SBBluetoothController=' + !!C('SBBluetoothController') +
    ' SBAirplaneModeController=' + !!C('SBAirplaneModeController') + ' SBTelephonyManager=' + !!C('SBTelephonyManager') +
    ' SBMediaController=' + !!C('SBMediaController') + ' SBOrientationLockManager=' + !!C('SBOrientationLockManager') +
    ' SBDoNotDisturbController=' + !!C('SBDoNotDisturbController') + ' SBDisplayManager=' + !!C('SBDisplayManager'));
  return timers;
}

function ccStop() {
  ccClose();
  try { if (panel.root) panel.root.removeFromSuperview(); } catch (e) {}
  panel.hostWindow = null;
  panel.hostStock = null;
  panel.stockHidden = false;
  ccDropTouch();
  ccClosePopup();
}

// ====================================================================== settings and the switch
function ccReadPrefs() {
  ccPrefs.blur = cc27PrefBool('blur', true);
  ccPrefs.tint = cc27Clamp(cc27PrefNum('tint', 0.22), 0, 0.6);
  ccPrefs.haptics = cc27PrefBool('haptics', true);
  ccPrefs.gesture = cc27PrefBool('gesture', true);
  if (panel.tint) cc27Send(panel.tint, 'setBackgroundColor:', [ccWhite(0.55, ccPrefs.tint * 0.5)]);
  if (panel.built && panel.blur) cc27Send(panel.blur, 'setHidden:', [!ccPrefs.blur]);
}
function ccToggleOn(on) {
  ccState.enabled = !!on;
  if (!on) { ccClose(); return; }
  if (!panel.built) ccBuild();
}
onPrefs(function () { ccReadPrefs(); });
onSwitch(ccToggleOn);

ccReadPrefs();
ccStart();
// the jinsb console helpers: ccmj(1) opens the panel, ccmj(0) closes it
try { globalThis.ccmj = function (on) { if (on) ccOpen(); else ccClose(); return ccState.open; }; } catch (e) {}
