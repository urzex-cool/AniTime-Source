// ControlCenter27 — inspired by Ning. Never traverse SpringBoard during layout.
(() => {
  // Containers and sliders own separate masks for the track and live fill.
  const container = 'CCUIContentModuleContainerView';
  const targets = ['CCUIButtonModuleView','CCUIRoundButton','CCUIControlCenterButton','C27ButtonModuleView',container];
  const pending = new Map(), records = new Map();
  let active = true, scheduled = false, radius, mode, hide, effect, revision = 0;
  function prefs() {
    const n = pref('corner');
    radius = n == null || !Number.isFinite(+n) ? 16 : Math.max(0, Math.min(60,+n));
    mode = pref('ios18') === false || pref('ios18') === 0 ? String(pref('background') || 'Liquid Glass') : 'ios18';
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
    const classic = mode === 'ios18';
    const side = Math.min(b[2],b[3]);
    const value = classic ? (side < 100 ? side/2 : Math.min(34,side*0.23)) : Math.min(radius,side/2);
    if (r && r.size === size && r.rev === revision) return;
    if (r) undo(r);
    r = {v,size,rev:revision,undo:[]};
    records.set(key,r);
    if (hide) for (const child of v.subviews() || []) {
      if (/Label/.test(String(child).split(':')[0])) change(r,child,'isHidden','setHidden:',true);
    }
    const outer = String(v.class()).includes(container);
    // Leave compact wrappers and vertical slider masks entirely to UIKit.
    if (outer && (!classic || side < 100 || b[3] > b[2]*1.5)) return;
    const blur = classic || mode === 'Блюр iOS 15';
    const tint = mode === 'Тёмный' || mode === 'Светлый';
    if (blur && !effect) effect = cls('UIBlurEffect').call('effectWithStyle:',16);
    if (blur && !effect) return;
    // Only modify one existing button surface. Never paint an outer wrapper.
    const visual = cls('UIVisualEffectView');
    const stack = [[v,0]];
    let remaining = 20;
    while (stack.length && remaining > 0) {
      const [parent,depth] = stack.pop();
      for (const child of parent.subviews() || []) {
        if (--remaining < 0) break;
        const name = String(child).split(':')[0];
        if (targets.some(t => name.includes(t)) || /Slider|ContainerView|Progress|Fill|Label|ImageView/.test(name)) continue;
        if (!child.call('isKindOfClass:',visual)) {
          if (depth < 2) stack.push([child,depth+1]);
          continue;
        }
        const old = child.call('effect');
        if (!old || /Vibrancy/.test(String(old))) continue;
        const frame = child.bounds();
        if (Math.abs(frame[2]-b[2]) > 2 || Math.abs(frame[3]-b[3]) > 2) continue;
        try {
          if (blur || tint) change(r,child,'effect','setEffect:',blur ? effect : null);
          if (tint) {
            const fill = cls('UIColor').call('colorWithWhite:alpha:',mode === 'Светлый' ? 1 : 0.16,0.75);
            change(r,child,'backgroundColor','setBackgroundColor:',fill);
          }
          round(r,child,Math.min(value,frame[2]/2,frame[3]/2));
        } catch (e) { undo(r); throw e; }
        return;
      }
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
  // Reflow sibling modules together, preserving the original grid for reversal.
  const saved = new Map();
  let five = false, gridPending = false;
  function same(a,b) { return a.every((n,i) => Math.abs(n-b[i]) < 0.6); }
  function restoreGrid() {
    for (const {v,first,last} of saved.values()) {
      try { if (same(last,v.frame())) v.setFrame_(first); } catch (_) {}
    }
    saved.clear();
  }
  function pack(items) {
    if (items.length < 5) return;
    const left = Math.min(...items.map(i=>i.first[0]));
    const top = Math.min(...items.map(i=>i.first[1]));
    const width = Math.max(...items.map(i=>i.first[0]+i.first[2]))-left;
    const unit = Math.min(...items.map(i=>i.first[2]));
    const gap = (width-4*unit)/3, pitch = unit+gap;
    if (unit<40 || gap<0 || gap>unit*0.5) return;
    const step = pitch*0.8, used = new Set();
    for (const i of items) {
      const [x,y,w,h] = i.first;
      const coords = [x-left,y-top,w+gap,h+gap];
      const cells = coords.map(n=>Math.round(n/pitch));
      if (coords.some((n,k)=>Math.abs(n-cells[k]*pitch)>3)) return;
      [i.x,i.y,i.w,i.h] = cells;
      if (!i.w || !i.h || i.x+i.w>4) return;
    }
    items.sort((a,b)=>a.y-b.y || a.x-b.x);
    for (const i of items) {
      let p=0;
      for (;;p++) {
        if (p%5+i.w>5) continue;
        const slots=[];
        for (let r=0;r<i.h;r++) for (let c=0;c<i.w;c++) slots.push(p+5*r+c);
        if (slots.some(s=>used.has(s))) continue;
        slots.forEach(s=>used.add(s));
        break;
      }
      i.last=[left+p%5*step,top+Math.floor(p/5)*step,i.w*step-gap*0.8,i.h*step-gap*0.8];
      saved.set(i.id,i);
      if (!same(i.last,i.current)) i.v.setFrame_(i.last);
    }
  }
  function scheduleGrid() {
    if (!five || gridPending) return;
    gridPending=true;
    after(0.15,()=>{
      gridPending=false;
      if (!five) return;
      try {
        const groups=new Map();
        for (const v of views(container) || []) {
          if (!v.call('window') || v.call('isHidden')) continue;
          const parent=v.call('superview').call('hash'), id=v.call('hash');
          const current=v.frame(), prior=saved.get(id);
          const first=prior && same(prior.last,current) ? prior.first : current;
          if (!groups.has(parent)) groups.set(parent,[]);
          groups.get(parent).push({v,id,current,first});
        }
        for (const items of groups.values()) pack(items);
      } catch (e) { five=false; restoreGrid(); log('ControlCenter27 grid: '+e); }
    });
  }
  try { hook(container,'layoutSubviews',(v,orig)=>{ orig(); scheduleGrid(); }); } catch (_) {}
  function refresh() {
    five=active && !!pref('fiveColumns');
    if (five) scheduleGrid(); else restoreGrid();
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
