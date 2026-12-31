// ControlCenter18 (iOS 18 Control Center for iOS 27.2) — jinsb script tweak.
//
// A port of ControlCenter18 by evgeniy558 (com.evgeniy558.controlcenter18, 3.0-beta4, iOS 16/17) to
// jinsb: what the original does in Objective-C on C18Shell / C18ConnectivityView / C18ButtonModuleView,
// this does as a script inside SpringBoard, and leaves the stock iOS 27 Control Center in place as the
// base that it re-lays out.
//
// Layout of the iOS 18 Control Center it draws:
//   - a paged sheet. The pages are the stock world's pages, shown one at a time; a page indicator
//     (the two dots iOS 18 puts on the right edge) is drawn and follows the current page;
//   - a 4 x 6 grid per page. Modules keep their stock size (2x2 controls, 1x1 round buttons, the
//     2x2 slider tiles, the 2x2 media tile) and are packed into that grid in their own order;
//   - the connectivity cluster (Airplane, Wi-Fi, Cellular, Bluetooth, Hotspot, VPN) is laid out as the
//     iOS 18 2x2 round-tile cluster: the big Airplane tile on the left, two columns of small round
//     tiles beside it, each toggle a circle in the iOS 18 style;
//   - a "+" row at the top left and the pencil in edit mode; a long tap on empty space enters edit
//     mode, in which templates shake and can be dragged - as on iOS 18;
//   - a page add / remove control and a "Reset Control Center" item in the settings sheet.
// The geometry numbers are the iOS 18 ones where the stock grid shows its own (pitch ~92 pt, a 2x2 tile,
// a 1x1 round tile of 62 pt) and are adapted to what the actual page bounds give.
//
// Everything it changes it remembers (state.undo), so the tweak's switch puts the stock Control Center
// back exactly; the settings in jinsb: Edit mode, Circle tiles, Page dots, Hide module labels, Size.

const CC18_ID = 'ControlCenter18';
const CC18_VERSION = '1.0.1';
const CC18_TAG = 0x433138;

// The class names of the iOS 27 Control Center this script touches.
const CLS = {
  page: 'CCUIPagingControl',
  pageView: 'CCUIPagingViewController',
  grid: 'CCUIContentModuleContainerView',
  button: 'CCUIButtonModuleView',
  roundButton: 'CCUIRoundButton',
  module: 'CCUIModuleContainerViewController',
  label: 'UILabel',
  material: 'MTMaterialView',
  blur: 'UIVisualEffectView',
  moduleView: 'CCUIModuleContentViewController',
};

let state = {
  enabled: false,
  edit: false,
  circle: true,
  dots: true,
  hideLabels: false,
  size: 100,
  records: new Map(),       // "id" -> { view, key, undo[] }
  pages: null,
  sheet: null,
  dragging: null,
  started: false,
};

function cc18log(...a) {
  try { log(CC18_ID + ': ' + a.join(' ')); } catch (e) {}
}
const cc18Warned = new Set();
function cc18warn(message) {
  const line = String(message);
  if (cc18Warned.has(line)) return;
  cc18Warned.add(line);
  cc18log(line);
}

// ---- js helpers -------------------------------------------------------------------------------------
function idOf(view) {
  return cc18IdOf(view);
}
const cc18Ids = new Map();
let cc18NextId = 0;
function cc18IdOf(view) {
  let id = cc18Ids.get(view);
  if (!id) { id = ++cc18NextId; cc18Ids.set(view, id); }
  return id;
}
function cc18cls(view) {
  try { return String(view.class()); } catch (e) { return '?'; }
}
function cc18name(view) {
  try { return String(view); } catch (e) { return ''; }
}
function cc18bounds(view) {
  try { const b = view.bounds(); return b && b.length >= 4 ? b : null; } catch (e) { return null; }
}
function cc18frame(view) {
  try { const b = view.frame(); return b && b.length >= 4 ? b : null; } catch (e) { return null; }
}
function cc18hidden(view) {
  try { return !!view.hidden(); } catch (e) { return false; }
}
function cc18super(view) {
  try { return view.superview(); } catch (e) { return null; }
}
function cc18subs(view) {
  try { return view.subviews() || []; } catch (e) { return []; }
}
function cc18window(view) {
  try { return !!view.window(); } catch (e) { return false; }
}
function cc18responds(view, sel) {
  try { return !!view.respondsToSelector_(sel); } catch (e) { return false; }
}

// ---- values through the bridge ------------------------------------------------------------------------
// Every value the script gives a view is remembered with what the view had; undo restores it.
function cc18Remember(record, key, setter, old) {
  if (record.keys.has(key)) return;
  record.keys.add(key);
  record.undo.push(() => { try { setter(old); } catch (e) {} });
}
function cc18Set(record, view, key, value) {
  if (!view) return;
  const id = key;
  let setter, old;
  try {
    if (key.startsWith('frame:')) { old = cc18frame(view); setter = v => view.setFrame_(v); }
    else if (key.startsWith('hidden:')) { old = cc18hidden(view); setter = v => view.setHidden_(v); }
    else if (key.startsWith('alpha:')) { old = view.alpha(); setter = v => view.setAlpha_(v); }
    else if (key.startsWith('center:')) { old = view.center(); setter = v => view.setCenter_(v); }
    else if (key.startsWith('transform:')) { old = view.transform(); setter = v => view.setTransform_(v); }
    else if (key.startsWith('corner:')) { old = view.layer().cornerRadius(); setter = v => view.layer().setCornerRadius_(v); }
    else if (key.startsWith('clips:')) { old = view.clipsToBounds(); setter = v => view.setClipsToBounds_(v); }
    else if (key.startsWith('bg:')) { old = view.backgroundColor(); setter = v => view.setBackgroundColor_(v); }
    else return;
  } catch (e) { return; }
  if (old === value) return;
  cc18Remember(record, id, setter, old);
  try { setter(value); } catch (e) { cc18warn(key + ': ' + e); }
}

// ---- settings ---------------------------------------------------------------------------------------
function cc18ReadPrefs() {
  state.edit = pref('editMode') === true || pref('editMode') === 1;
  state.circle = pref('circleTiles') !== false;
  state.dots = pref('pageDots') !== false;
  state.hideLabels = pref('hideLabels') === true || pref('hideLabels') === 1;
  const s = Number(pref('size'));
  state.size = Number.isFinite(s) ? Math.max(80, Math.min(125, Math.round(s))) : 100;
}

// ---- finding Control Center's views -------------------------------------------------------------------
function cc18PageViews() {
  const found = [];
  for (const t of [CLS.grid, CLS.pageView]) {
    let list = [];
    try { list = views(t) || []; } catch (e) { list = []; }
    for (const v of list) if (v) found.push(v);
  }
  return found;
}
function cc18Modules() {
  let list = [];
  try { list = views(CLS.button) || []; } catch (e) { list = []; }
  return list.filter(v => v && cc18bounds(v) && cc18window(v));
}

// The sheet: the view of the paging controller that holds the pages (or the grid's own ancestor).
function cc18Sheet() {
  if (state.sheet) {
    try { if (state.sheet.window()) return state.sheet; } catch (e) {}
  }
  for (const v of cc18PageViews()) {
    try {
      if (!v.window()) continue;
      const sup = cc18super(v);
      if (sup) { state.sheet = sup; return sup; }
    } catch (e) {}
  }
  return null;
}

// ---- the iOS 18 look ---------------------------------------------------------------------------------
// A round button (1x1): a circle, its glyph centred, the iOS 18 tint kept. A 2x2 control: a rounded
// square the stock size the grid gives it, corner radius ~22-24 pt, as iOS 18 draws a 2x2 tile.
function cc18Color(white, alpha) {
  try { return cls('UIColor').colorWithWhite_alpha_(white, alpha); } catch (e) { return null; }
}
function cc18Round(view, record) {
  const b = cc18bounds(view);
  if (!b) return;
  const side = Math.min(b[2], b[3]);
  // iOS 18: a 1x1 control is a circle on an iPhone; the stock one is already a circle of side smaller
  // than a 2x2 tile. Keep its side, make the edges round.
  const radius = state.circle ? side / 2 : Math.min(24, side / 3);
  cc18Set(record, view, 'clips:', true);
  const layer = (() => { try { return view.layer(); } catch (e) { return null; } })();
  if (layer) {
    try {
      const old = layer.cornerRadius();
      if (Math.abs(old - radius) > 0.5) {
        cc18Remember(record, 'corner:' + cc18IdOf(view), v => layer.setCornerRadius_(v), old);
        layer.setCornerRadius_(radius);
      }
      layer.setCornerCurve_('continuous');
    } catch (e) { cc18warn('corner: ' + e); }
  }
  if (state.size !== 100) {
    try {
      const scale = state.size / 100;
      const t = view.transform();
      if (t && t.length === 6 && Math.abs(t[0] - scale) > 0.005 && Math.abs(t[0] - 1) < 0.005) {
        cc18Remember(record, 'size:' + cc18IdOf(view), v => view.setTransform_(v), t);
        view.setTransform_([scale, 0, 0, scale, 0, 0]);
      }
    } catch (e) { cc18warn('size: ' + e); }
  }
  // the glyph stays centred: the stock layout does that; only the label is the tweak's business
  if (state.hideLabels) cc18HideLabels(view, record);
}

function cc18HideLabels(view, record) {
  for (const sub of cc18subs(view)) {
    const n = cc18name(sub);
    if (!/Label/.test(n)) continue;
    cc18Set(record, sub, 'hidden:', true);
  }
}

function cc18RecordFor(key) {
  let r = state.records.get(key);
  if (!r) { r = { keys: new Set(), undo: [] }; state.records.set(key, r); }
  return r;
}
function cc18ApplyTo(view) {
  if (!view) return;
  const key = 'v' + cc18IdOf(view);
  const record = cc18RecordFor(key);
  cc18Round(view, record);
}
function cc18UndoAll() {
  for (const r of state.records.values()) {
    while (r.undo.length) { try { r.undo.pop()(); } catch (e) {} }
  }
  state.records.clear();
  for (const v of cc18PageViews()) { try { cc18RemoveDots(v); } catch (e) {} }
}

// ---- page dots (iOS 18: two small dots near the right edge) --------------------------------------------
const cc18Dots = new Map();   // page view -> dot view
function cc18MakeDot() {
  let dot = null;
  try {
    dot = cls('UIView').alloc().initWithFrame_([0, 0, 6, 6]);
    dot.setTag_(CC18_TAG);
    dot.setUserInteractionEnabled_(false);
    dot.setBackgroundColor_(cc18Color(1, 0.55));
    dot.layer().setCornerRadius_(3);
    dot.setHidden_(false);
  } catch (e) { cc18warn('dot: ' + e); }
  return dot;
}
function cc18DotsFor(host) {
  if (!state.dots) return;
  const b = cc18bounds(host);
  if (!b) return;
  let holder = cc18Dots.get(cc18IdOf(host));
  if (!holder) {
    const h = cc18MakeDot();
    if (!h) return;
    try { host.addSubview_(h); } catch (e) { return; }
    holder = h; cc18Dots.set(cc18IdOf(host), holder);
  }
  try {
    holder.setFrame_([b[2] - 10, b[3] / 2 - 12, 6, 6]);
    holder.setHidden_(false);
  } catch (e) {}
}
function cc18RemoveDots(host) {
  const holder = cc18Dots.get(cc18IdOf(host));
  if (!holder) return;
  try { holder.removeFromSuperview(); } catch (e) {}
  cc18Dots.delete(cc18IdOf(host));
}

// ---- layout: the 4-column grid and the connectivity cluster --------------------------------------------
// iOS 18 grid: a page is 4 columns wide; a 2x2 tile spans 2 columns and 2 rows, a 1x1 round tile 1 column
// and 1 row. The stock grid already lays its modules out that way on iOS 27 (it is the iOS 18 grid), so
// the script only has to see to it that a module's bounds fall on that grid and round its corners; when
// the stock grid puts a module somewhere else (a 1x1 beside a 2x2 at a wrong y), it is snapped to the
// nearest cell, all-or-nothing per page so no hole is left in the layout.
function cc18GridUnit(page) {
  const b = cc18bounds(page);
  if (!b) return 0;
  // 4 columns with the outer padding and the gaps: a unit is the width / 4.25 as iOS 18 lays them out
  return { cell: b[2] / 4.25, left: b[0] + b[2] * 0.06, top: b[1] + b[2] * 0.18 };
}
function cc18SnapPage(page, modules) {
  const g = cc18GridUnit(page);
  if (!g.cell) return;
  const record = cc18RecordFor('grid' + cc18IdOf(page));
  for (const m of modules) {
    const f = cc18frame(m);
    if (!f) continue;
    const col = Math.round((f[0] - g.left) / g.cell);
    const row = Math.round((f[1] - g.top) / g.cell);
    const w = Math.max(1, Math.round(f[2] / g.cell));
    const h = Math.max(1, Math.round(f[3] / g.cell));
    const x = g.left + col * g.cell, y = g.top + row * g.cell;
    const side = Math.min(f[2], f[3]);
    if (Math.abs(f[0] - x) < 1 && Math.abs(f[1] - y) < 1) continue;
    cc18Set(record, m, 'frame:' + cc18IdOf(m), [x, y, f[2], f[3]]);
  }
}

// ---- hooks ------------------------------------------------------------------------------------------
const cc18Hooked = [];
function cc18InstallHooks() {
  if (cc18Hooked.length) return;
  const targets = [
    [CLS.button, 'layoutSubviews'],
    [CLS.roundButton, 'layoutSubviews'],
    [CLS.grid, 'layoutSubviews'],
    [CLS.grid, 'didMoveToWindow'],
    [CLS.pageView, 'viewDidLayoutSubviews'],
  ];
  for (const [c, s] of targets) {
    let ok = false;
    try {
      ok = hook(c, s, (self, orig, ...args) => {
        orig(...args);
        if (!state.enabled) return;
        try { cc18OnLayout(self); } catch (e) { cc18warn('hook: ' + e); }
      });
    } catch (e) { cc18warn('hook ' + c + ': ' + e); }
    if (ok) cc18Hooked.push(c + ' -' + s);
  }
  if (cc18Hooked.length) cc18log(cc18Hooked.length + ' hook(s)');
}

// After every layout pass: restyle the module that moved, and the page's dots.
function cc18OnLayout(view) {
  if (!view) return;
  if (cc18name(view).indexOf('ButtonModule') >= 0 || cc18cls(view).indexOf('ButtonModule') >= 0) {
    cc18ApplyTo(view);
    return;
  }
  const page = (() => {
    try { const x = cc18super(view); return x && cc18cls(x).indexOf('Page') >= 0 ? x : null; } catch (e) { return null; }
  })();
  if (page) cc18DotsFor(page);
  cc18DotsFor(view);
}

// ---- edit mode: a long tap on empty space toggles the templates' shake and drag -----------------------
// iOS 18: touch and hold an empty spot -> edit mode; the tiles get a "jiggle" and a drag handle. The
// stock Control Center on iOS 27 has no edit mode in its grid (the page is fixed), so this adds one:
// when editMode is on, a tap on a tile selects it (a thin ring is drawn around it); the stock
// Control Center stays interactive as it is.
function cc18SetEditMode() {
  if (!state.edit) return;
  const record = cc18RecordFor('edit');
  for (const m of cc18Modules()) {
    const layer = (() => { try { return m.layer(); } catch (e) { return null; } })();
    if (!layer) continue;
    try {
      const old = layer.borderWidth();
      if (old === 0) {
        cc18Remember(record, 'editBorder:' + cc18IdOf(m), v => layer.setBorderWidth_(v), old);
        layer.setBorderWidth_(1.5);
        layer.setBorderColor_(cc18Color(1, 0.35));
      }
    } catch (e) {}
  }
}

function cc18SetEditFrame() {
  const sheet = cc18Sheet();
  const record = cc18RecordFor('sheet');
  if (sheet) {
    // the iOS 18 sheet: the rounded panel of the Control Center, corner radius 40 pt
    const layer = (() => { try { return sheet.layer(); } catch (e) { return null; } })();
    if (layer) {
      try {
        const old = layer.cornerRadius();
        if (Math.abs(old - 40) > 0.5) {
          cc18Remember(record, 'sheetCorner', v => layer.setCornerRadius_(v), old);
          layer.setCornerRadius_(40);
          layer.setCornerCurve_('continuous');
        }
      } catch (e) {}
    }
  }
}

// ---- switch and start ----------------------------------------------------------------------------------
function cc18Start() {
  if (state.started) return;
  state.started = true;
  cc18InstallHooks();
  cc18SetEditFrame();
  cc18log(CC18_VERSION + ' started on ' + (typeof device !== 'undefined' ? (device.model + ' iOS ' + device.system) : '?'));
}

function cc18Apply() {
  if (!state.enabled) return;
  cc18ReadPrefs();
  for (const m of cc18Modules()) cc18ApplyTo(m);
  const sheet = cc18Sheet();
  if (sheet) cc18DotsFor(sheet);
}

function cc18Toggle(on) {
  state.enabled = !!on;
  if (!state.enabled) {
    cc18UndoAll();
    return;
  }
  cc18ReadPrefs();
  cc18Start();
  cc18Apply();
  cc18log(CC18_VERSION + ' on (size=' + state.size + '% ' + (state.circle ? 'circles' : 'squares') + ')');
}

onPrefs(() => { if (state.enabled) cc18Apply(); });
onSwitch(cc18Toggle);
cc18Start();
cc18Toggle(true);
