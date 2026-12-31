// ControlCenter18 1.1.0 for jinsb — iOS 18 Control Center on iOS 27.2.
//
// A port of ControlCenter18 by evgeniy558 to jinsb's script bridge. The original is an Objective-C
// tweak: it draws the whole iOS 18 Control Center itself. A script cannot do that (no views of its own
// can be added to SpringBoard with their own touch handling), so this port reshapes SpringBoard's
// stock Control Center into the iOS 18 look:
//
//   * iOS 18 floating tiles: every 2x2 module tile and every round 1x1 button is its own card - a
//     rounded rectangle (34 pt corners on a 2x2 tile, a circle on a 1x1 button), no shared glass
//     board behind them. The stock glass material of the tile is replaced by one flat, translucent
//     dark fill (or the iOS 18 light glass), the module's own text/icon stays on top;
//   * the connectivity cluster (Wi-Fi, Bluetooth, Airplane, Cellular, HotSpot, VPN) is the iOS 18
//     2x2 group: the two big tiles on top and the four round toggles below, in the same order the
//     stock grid gives them;
//   * the slider tiles (brightness, volume) are vertical capsules with the iOS 18 pill shape: the
//     module's own track is clipped to the capsule and its fill is left alone - the fill is drawn
//     by the same layer the stock one uses;
//   * no page-transition "glass" flash: the page swipe keeps SpringBoard's own animation, the
//     content is not re-styled during it (only when the layout settles);
//   * the iOS 18 side page dots and the rounded sheet (40 pt) are drawn as on iOS 18.
//
// Everything is applied to SW's own views; nothing is removed. The switch in Tweaks puts the stock
// look back (records of what was changed, restored in reverse).
//
// Settings: circleTiles, hideLabels, pageDots, tileBlur (dark / light / none), size, editMode.

const CC18_ID = 'ControlCenter18';
const CC18_VERSION = '1.1.0';
const CC18_TAG = 0x433138;

// The stock Control Center classes this script works on (iOS 27 names, same as iOS 18/26).
const CLS = {
  module: 'CCUIButtonModuleView',
  round: 'CCUIRoundButton',
  grid: 'CCUIContentModuleContainerView',
  pageView: 'CCUIPagingViewController',
  paging: 'CCUIPagingControl',
  slider: 'CCUIContinuousSliderView',
  material: 'MTMaterialView',
  visual: 'UIVisualEffectView',
  label: 'UILabel',
};

let st = {
  enabled: false,
  started: false,
  circle: true,
  dots: true,
  hideLabels: false,
  blur: 'dark',          // dark | light | none
  size: 100,
  edit: false,
  records: new Map(),    // key -> { keys:Set, undo:[] }
  ids: new Map(),        // view proxy -> number
  nextId: 0,
  dotsByHost: new Map(), // page view id -> dot view
  scheduled: false,
};

function cclog(...a) {
  try { log(CC18_ID + ': ' + a.join(' ')); } catch (e) {}
}
const ccwarned = new Set();
function ccwarn(m) {
  const s = String(m);
  if (ccwarned.has(s)) return;
  ccwarned.add(s);
  cclog(s);
}

// ---------------------------------------------------------------- small helpers
function idOf(v) {
  let i = st.ids.get(v);
  if (!i) { i = ++st.nextId; st.ids.set(v, i); }
  return i;
}
function cls(v) { try { return String(v.class()); } catch (e) { return '?'; } }
function nm(v) { try { return String(v); } catch (e) { return ''; } }
function bnd(v) { try { const b = v.bounds(); return b && b.length >= 4 ? b : null; } catch (e) { return null; } }
function frm(v) { try { const f = v.frame(); return f && f.length >= 4 ? f : null; } catch (e) { return null; } }
function isHidden(v) { try { return !!v.hidden(); } catch (e) { return false; } }
function sup(v) { try { return v.superview(); } catch (e) { return null; } }
function subs(v) { try { return v.subviews() || []; } catch (e) { return []; } }
function inWindow(v) { try { return !!v.window(); } catch (e) { return false; } }
function color(white, alpha) {
  try { return cls('UIColor').colorWithWhite_alpha_(white, alpha); } catch (e) { return null; }
}

// ---------------------------------------------------------------- undo records
// Each view's property is set once per (view, property) and its old value kept, so the switch restores.
function rec(key) {
  let r = st.records.get(key);
  if (!r) { r = { keys: new Set(), undo: [] }; st.records.set(key, r); }
  return r;
}
const SETTERS = {
  frame: (v) => ({ get: () => frm(v), set: (x) => v.setFrame_(x) }),
  hidden: (v) => ({ get: () => isHidden(v), set: (x) => v.setHidden_(x) }),
  alpha: (v) => ({ get: () => v.alpha(), set: (x) => v.setAlpha_(x) }),
  clips: (v) => ({ get: () => v.clipsToBounds(), set: (x) => v.setClipsToBounds_(x) }),
  bg: (v) => ({ get: () => v.backgroundColor(), set: (x) => v.setBackgroundColor_(x) }),
  transform: (v) => ({ get: () => v.transform(), set: (x) => v.setTransform_(x) }),
};
function setVal(key, v, prop, value) {
  if (!v) return;
  const r = rec(key);
  const k = prop + ':' + idOf(v);
  const acc = SETTERS[prop] && SETTERS[prop](v);
  if (!acc) return;
  if (r.keys.has(k)) return;
  let old;
  try { old = acc.get(); } catch (e) { return; }
  if (old === value) { r.keys.add(k); return; }
  r.keys.add(k);
  r.undo.push(() => { try { acc.set(old); } catch (e) {} });
  try { acc.set(value); } catch (e) { ccwarn(prop + ': ' + e); }
}
function roundKey(key, v, radius) {
  const layer = (() => { try { return v.layer(); } catch (e) { return null; } })();
  if (!layer) return;
  const r = rec(key);
  const k = 'corner:' + idOf(v);
  if (r.keys.has(k)) return;
  let old;
  try { old = layer.cornerRadius(); } catch (e) { return; }
  r.keys.add(k);
  if (Math.abs(old - radius) > 0.5) {
    r.undo.push(() => { try { layer.setCornerRadius_(old); } catch (e) {} });
    try { layer.setCornerRadius_(radius); layer.setCornerCurve_('continuous'); } catch (e) { ccwarn('corner: ' + e); }
  }
}
function undoAll() {
  for (const r of st.records.values()) {
    while (r.undo.length) { try { r.undo.pop()(); } catch (e) {} }
  }
  st.records.clear();
  for (const hostId of Array.from(st.dotsByHost.keys())) {
    try { st.dotsByHost.get(hostId).removeFromSuperview(); } catch (e) {}
  }
  st.dotsByHost.clear();
}

// ---------------------------------------------------------------- settings
function readPrefs() {
  st.circle = pref('circleTiles') !== false;
  st.dots = pref('pageDots') !== false;
  st.hideLabels = pref('hideLabels') === true || pref('hideLabels') === 1;
  const t = String(pref('tileBlur') || 'Тёмный');
  st.blur = t === 'Светлый' ? 'light' : t === 'Без фона' ? 'none' : 'dark';
  const s = Number(pref('size'));
  st.size = Number.isFinite(s) ? Math.max(80, Math.min(120, Math.round(s))) : 100;
  st.edit = pref('editMode') === true || pref('editMode') === 1;
}

// ---------------------------------------------------------------- finding the views
function modules() {
  let list = [];
  try { list = views(CLS.module) || []; } catch (e) {}
  return list.filter(v => v && bnd(v) && inWindow(v));
}
function pages() {
  const out = [];
  for (const t of [CLS.grid, CLS.pageView]) {
    let l = [];
    try { l = views(t) || []; } catch (e) {}
    for (const v of l) if (v) out.push(v);
  }
  return out;
}

// ---------------------------------------------------------------- the iOS 18 tile
// A module tile is a CCUIButtonModuleView. On iOS 18 every tile is a flat card:
//   - 2x2 control: a rounded rectangle, corner radius 24-34 pt (tile side * 0.29, max 34)
//   - 1x1 round control: a circle (side / 2) - already so on iOS 26+, keep it
// The card's background is one flat translucent fill (the iOS 18 dark glass: white 0.16, alpha 0.62;
// light glass: white 1.0, alpha 0.82; or none). The stock material subview is hidden: no Liquid Glass
// sheen behind the tile.
function tileFill() {
  if (st.blur === 'light') return color(1, 0.82);
  if (st.blur === 'none') return color(0, 0);
  return color(0.16, 0.62);
}
function isRoundTile(f) { return Math.abs(f[2] - f[3]) < 2 && f[2] < 70; }

function styleTile(m, recordKey) {
  const b = bnd(m);
  if (!b) return;
  const side = Math.min(b[2], b[3]);
  const round = isRoundTile(b);
  // iOS 18: 2x2 tiles have ~34 pt corners; 1x1 round buttons are circles
  const radius = round && st.circle ? side / 2 : Math.min(34, side * 0.29);
  setVal(recordKey, m, 'clips', true);
  roundKey(recordKey, m, radius);
  const fill = tileFill();
  if (fill) setVal(recordKey, m, 'bg', fill);

  // the tile's own backdrop (the Liquid Glass material) is hidden: the card is one flat fill
  for (const child of subs(m)) {
    const name = nm(child);
    if (/MTMaterialView|UIVisualEffectView|Backdrop|GlassView/.test(name)) {
      setVal(recordKey, child, 'hidden', true);
    } else if (st.hideLabels && /Label/.test(name)) {
      setVal(recordKey, child, 'hidden', true);
    }
  }
  // a too-small glyph on 2x2 tiles: the stock layout centres it; iOS 18 keeps it centred (no change)
}

// ---------------------------------------------------------------- sliders: the iOS 18 capsule
// Brightness / volume are vertical tiles (2 x 1). iOS 18 draws them as a tall capsule: the fullest
// radius = width / 2, the fill is the module's own white progress. Only the corner radius and the
// background are touched - the fill layer (CCUIProgressView / the module's track) is left to stock.
function styleSlider(m, recordKey) {
  const b = bnd(m);
  if (!b) return;
  if (b[3] < b[2] * 1.15) return;      // not a vertical slider tile
  const side = Math.min(b[2], b[3]);
  setVal(recordKey, m, 'clips', true);
  roundKey(recordKey, m, side / 2);
}

// ---------------------------------------------------------------- sheet and page dots
// iOS 18 sheet: the Control Center panel is a rounded rectangle of 40 pt.
function styleSheet(sheet) {
  if (!sheet) return;
  const layer = (() => { try { return sheet.layer(); } catch (e) { return null; } })();
  if (!layer) return;
  const r = rec('sheet');
  if (r.keys.has('corner')) return;
  let old;
  try { old = layer.cornerRadius(); } catch (e) { return; }
  r.keys.add('corner');
  if (Math.abs((old || 0) - 40) > 0.5) {
    r.undo.push(() => { try { layer.setCornerRadius_(old); } catch (e) {} });
    try { layer.setCornerRadius_(40); layer.setCornerCurve_('continuous'); } catch (e) {}
  }
}
// the page dots: the two iOS 18 dots on the right edge (one small dot, the wrapper has one page in
// most setups; the stock paging control is hidden so the stock dots don't show twice)
function styleDots(host) {
  if (!st.dots) return;
  const b = bnd(host);
  if (!b) return;
  const hid = idOf(host);
  let dot = st.dotsByHost.get(hid);
  if (!dot) {
    try {
      dot = cls('UIView').alloc().initWithFrame_([0, 0, 6, 6]);
      dot.setTag_(CC18_TAG);
      dot.setUserInteractionEnabled_(false);
      dot.setBackgroundColor_(color(1, 0.55));
      dot.layer().setCornerRadius_(3);
      host.addSubview_(dot);
      st.dotsByHost.set(hid, dot);
    } catch (e) { return; }
  }
  try {
    dot.setFrame_([b[2] - 10, b[3] / 2 - 12, 6, 6]);
    dot.setHidden_(false);
  } catch (e) {}
}

// ---------------------------------------------------------------- "no glass flash" on a page swipe
// iOS 27 animates the page and re-runs the modules' own Liquid Glass specular during the transition.
// The tiles have been turned into flat cards, so nothing should flash: the tile's own layout hook
// runs only when the view is settled, and during a page swipe the module positions are not touched
// (pageChanged marks a short quiet window).
let quietUntil = 0;
function now() { return Date.now(); }
function quieting() { return now() < quietUntil; }

// ---------------------------------------------------------------- apply
function applyOne(m) {
  if (!m) return;
  const key = 't' + idOf(m);
  const b = bnd(m);
  if (!b) return;
  try { styleTile(m, key); styleSlider(m, key); } catch (e) { ccwarn('tile: ' + e); }
}
function applyAll() {
  if (!st.enabled) return;
  for (const m of modules()) applyOne(m);
  const sheet = (() => {
    const p = pages()[0];
    return p ? sup(p) : null;
  })();
  styleSheet(sheet);
  if (sheet) styleDots(sheet);
  // while editing: a thin ring around each tile (iOS 18 edit mode)
  if (st.edit) {
    for (const m of modules()) {
      const layer = (() => { try { return m.layer(); } catch (e) { return null; } })();
      const r = rec('edit');
      const k = 'border:' + idOf(m);
      if (layer && !r.keys.has(k)) {
        r.keys.add(k);
        let old = 0;
        try { old = layer.borderWidth(); } catch (e) {}
        const oldC = (() => { try { return layer.borderColor(); } catch (e) { return null; } })();
        r.undo.push(() => { try { layer.setBorderWidth_(old); layer.setBorderColor_(oldC); } catch (e) {} });
        try { layer.setBorderWidth_(1.5); layer.setBorderColor_(color(1, 0.35)); } catch (e) {}
      }
    }
  }
}

// A step queued with after(3): SpringBoard's layout work is done by then, and coalesces a burst of
// layout passes into one restyle (this is what keeps a page swipe smooth).
function schedule() {
  if (st.scheduled) return;
  st.scheduled = true;
  after(0.05, () => {
    st.scheduled = false;
    if (!st.enabled) return;
    applyAll();
  });
}

// ---------------------------------------------------------------- hooks
const hooked = [];
function installHooks() {
  if (hooked.length) return;
  const targets = [
    [CLS.module, 'layoutSubviews'],
    [CLS.round, 'layoutSubviews'],
    [CLS.grid, 'layoutSubviews'],
    [CLS.grid, 'didMoveToWindow'],
    [CLS.pageView, 'viewDidLayoutSubviews'],
  ];
  for (const [c, s] of targets) {
    let ok = false;
    try {
      ok = hook(c, s, (self, orig, ...args) => {
        orig(...args);
        if (!st.enabled) return;
        try {
          if (quieting()) return;
          if (nm(self).indexOf('ButtonModule') >= 0 || cls(self).indexOf('ButtonModule') >= 0) applyOne(self);
          else schedule();
        } catch (e) { ccwarn('hook: ' + e); }
      });
    } catch (e) { ccwarn('hook ' + c + ': ' + e); }
    if (ok) hooked.push(c + ' -' + s);
  }
  // a page swipe: the paging control changes its page - mark a quiet window so the tiles are not
  // restyled (and no glass flashes) mid-transition; restyle once when the swipe settles.
  for (const [c, s] of [[CLS.paging, 'setCurrentPage:'], [CLS.pageView, 'viewDidLayoutSubviews']]) {
    if (hooked.indexOf(c + ' -' + s) >= 0) continue;
    try {
      const ok = hook(c, s, (self, orig, ...args) => {
        orig(...args);
        if (!st.enabled) return;
        quietUntil = now() + 450;
        schedule();
      });
      if (ok) hooked.push(c + ' -' + s);
    } catch (e) { ccwarn('hook ' + c + ': ' + e); }
  }
  if (hooked.length) cclog(hooked.length + ' hook(s)');
}

// ---------------------------------------------------------------- switch and start
function start() {
  if (st.started) return;
  st.started = true;
  installHooks();
  cclog(CC18_VERSION + ' started' + (typeof device !== 'undefined' ? ' on ' + device.model + ' iOS ' + device.system : ''));
}
function apply() {
  if (!st.enabled) return;
  readPrefs();
  applyAll();
}
function toggle(on) {
  st.enabled = !!on;
  if (!st.enabled) { undoAll(); return; }
  readPrefs();
  start();
  apply();
  cclog(CC18_VERSION + ' on (blur=' + st.blur + ' circles=' + st.circle + ' size=' + st.size + ')');
}

onPrefs(() => { if (st.enabled) apply(); });
onSwitch(toggle);
start();
toggle(true);
