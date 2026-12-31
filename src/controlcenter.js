// ControlCenter27 — inspired by Ning. Never traverse SpringBoard during layout.
(() => {
  const targets = ['CCUIButtonModuleView','CCUIRoundButton','CCUILabeledRoundButtonView','CCUIContinuousSliderView','CCUIControlCenterButton','CCUIContentModuleContainerView','C27ButtonModuleView'];
  const pending = new Map(), records = new Map();
  let active = true, scheduled = false, radius, mode, hide, effect, revision = 0;
  function prefs() {
    const n = pref('corner');
    radius = n == null || !Number.isFinite(+n) ? 16 : Math.max(0, Math.min(60,+n));
    mode = String(pref('background') || 'Liquid Glass');
    hide = !!pref('hideLabels');
    effect = null;
  }
  function undo(r) {
    while (r.undo.length) { try { r.undo.pop()(); } catch (_) {} }
  }
  function change(r,obj,get,set,value) {
    const old = obj.call(get);
    if (old === value) return;
    obj.call(set,value);
    r.undo.push(() => obj.call(set,old));
  }
  function round(r,v,value) {
    change(r,v.layer(),'cornerRadius','setCornerRadius:',value);
    change(r,v,'clipsToBounds','setClipsToBounds:',true);
  }
  function apply(v) {
    const key = String(v.call('hash'));
    let r = records.get(key);
    if (!active || !v.call('window')) {
      if (r) { records.delete(key); undo(r); }
      return;
    }
    const b = v.bounds(), size = b[2]+'x'+b[3];
    if (!(b[2]>=16 && b[3]>=16)) return;
    const value = Math.min(radius,b[2]/2,b[3]/2);
    if (r && r.size === size && r.rev === revision) {
      const layer = v.layer();
      if (+layer.call('cornerRadius') !== value) layer.setCornerRadius_(value);
      return;
    }
    if (r) undo(r);
    r = {v,size,rev:revision,undo:[]};
    records.set(key,r);
    round(r,v,value);
    if (hide) for (const child of v.subviews() || []) {
      if (/Label/.test(String(child).split(':')[0])) change(r,child,'isHidden','setHidden:',true);
    }
    if (mode === 'Liquid Glass') return;
    const blur = mode === 'Блюр iOS 15';
    if (blur && !effect) effect = cls('UIBlurEffect').call('effectWithStyle:',16);
    if (blur && !effect) return;
    // Replace the native effect in place, retaining its contentView and hit testing.
    const visual = cls('UIVisualEffectView');
    const stack = [[v,0]];
    let remaining = 32, replaced = false;
    while (stack.length && remaining > 0) {
      const [parent,depth] = stack.pop();
      for (const child of parent.subviews() || []) {
        if (--remaining < 0) break;
        const name = String(child).split(':')[0];
        if (targets.some(t => name.includes(t))) continue;
        if (child.call('isKindOfClass:',visual)) {
          const old = child.call('effect');
          if (!old || /Vibrancy/.test(String(old))) continue;
          const frame = child.bounds();
          if (frame[2] < b[2]*0.8 || frame[3] < b[3]*0.8) continue;
          change(r,child,'effect','setEffect:',blur ? effect : null);
          replaced = true;
          round(r,child,value);
        } else if (/GlassHighlight|GlassRim|SpecularHighlight|GlassReflection/.test(name)) {
          change(r,child,'isHidden','setHidden:',true);
        } else if (depth < 3 && !/Label|ImageView/.test(name)) stack.push([child,depth+1]);
      }
    }
    if (blur && !replaced && !warned) {
      log('ControlCenter27: no matching blur surface in '+String(v).split(':')[0]);
      warned = true;
    }
    if (!blur) {
      const fill = cls('UIColor').call('colorWithWhite:alpha:',mode === 'Светлый' ? 1 : 0.16,0.75);
      change(r,v,'backgroundColor','setBackgroundColor:',fill);
    }
  }
  let warned = false;
  function drain() {
    scheduled = false;
    for (let i=0; i<3 && pending.size; i++) {
      const v = pending.keys().next().value;
      pending.delete(v);
      try { apply(v); } catch (e) { if (!warned) { log('ControlCenter27: '+e); warned=true; } }
    }
    if (pending.size && !scheduled) { scheduled=true; after(0.016,drain); }
  }
  function queue(v) {
    pending.set(v,true);
    if (!scheduled) { scheduled=true; after(0,drain); }
  }
  for (const name of targets) {
    for (const sel of ['layoutSubviews','didMoveToWindow']) {
      try { hook(name,sel,(v,orig) => { orig(); if (active) queue(v); }); } catch (_) {}
    }
  }
  function refresh() {
    revision++;
    prefs();
    for (const r of records.values()) queue(r.v);
    if (active) for (const name of targets) {
      try { for (const v of views(name) || []) queue(v); } catch (_) {}
    }
  }
  let ticket = 0;
  onPrefs(() => { const t=++ticket; after(0.12,() => { if (active && t===ticket) refresh(); }); });
  onSwitch(on => { active=!!on; refresh(); });
  refresh();
})();
