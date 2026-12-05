// Motion (Wilsent picked these from the demo, Dec 2026): small movements that show what just happened.
//   - cards that react: a card whose status changes flashes amber, and cards glide to their new place instead of jumping
//   - touch feedback: a ripple where you tap a button, card or tab (the deeper press is in style.css)
//   - tabs: an amber bar glides to the chosen tab, and the new tab's content slides in from that side
// The saving spinner/tick (01-core-auth-sync.js), the online dot (08-tools.js) and the loading placeholders
// (06-actions-modals.js) live next to the code they belong to. Everything is skipped when the phone or PC
// asks for reduced motion.
const MOTION_OK = !(typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

// ── cards that react ──
function _cardId(c){ const m=(c.getAttribute&&c.getAttribute('onclick')||'').match(/cycleOvr\('([^']+)'\)/); return m?m[1]:null; }
function motionSnapCards(){
  if(!MOTION_OK||typeof document.querySelectorAll!=='function') return null;
  const cards=document.querySelectorAll('#content .panel.active .card');
  if(!cards.length||cards.length>250) return null;
  const snap={ key:(S._fbKey||(typeof fbKey==='function'?fbKey():'')), at:{} };
  cards.forEach(c=>{ const id=_cardId(c); if(!id) return; const b=c.querySelector('.badge'); snap.at[id]={ r:c.getBoundingClientRect(), sig:c.className.replace(/\s*card-changed/g,'')+'|'+(b?b.textContent:'') }; });
  return snap;
}
function motionAnimateCards(before){
  if(!before||!MOTION_OK) return;
  if(before.key!==(S._fbKey||(typeof fbKey==='function'?fbKey():''))) return;      // another date or shift: a fresh page, no gliding
  document.querySelectorAll('#content .panel.active .card').forEach(c=>{
    const id=_cardId(c), was=id&&before.at[id]; if(!was) return;
    const r=c.getBoundingClientRect(), dx=was.r.left-r.left, dy=was.r.top-r.top;
    if((dx||dy)&&Math.abs(dx)+Math.abs(dy)<2000&&c.animate) c.animate([{transform:`translate(${dx}px,${dy}px)`},{transform:'none'}],{duration:380,easing:'cubic-bezier(.3,.8,.3,1)'});
    const b=c.querySelector('.badge'), sig=c.className.replace(/\s*card-changed/g,'')+'|'+(b?b.textContent:'');
    if(sig!==was.sig){ c.classList.add('card-changed'); setTimeout(()=>c.classList.remove('card-changed'),1500); if(b) b.classList.add('badge-in'); }   // the new status badge flips in
  });
}
if(typeof renderAll==='function'){
  const _motionRenderAll=renderAll;
  renderAll=function(){ const before=motionSnapCards(), cnts=motionSnapCounts(); const out=_motionRenderAll.apply(this,arguments); motionAnimateCards(before); motionBumpCounts(cnts); placeTabBar(); return out; };
}

// ── tab numbers bump when a group's count changes (same date and shift only) ──
function motionSnapCounts(){
  if(!MOTION_OK||typeof document.querySelectorAll!=='function') return null;
  const m={ key:(S._fbKey||(typeof fbKey==='function'?fbKey():'')), v:{} };
  document.querySelectorAll('#tabs .cnt').forEach(c=>{ m.v[c.id]=c.textContent; });
  return m;
}
function motionBumpCounts(before){
  if(!before||before.key!==(S._fbKey||(typeof fbKey==='function'?fbKey():''))) return;
  document.querySelectorAll('#tabs .cnt').forEach(c=>{
    const was=before.v[c.id];
    if(was!==undefined&&was!=='—'&&was!==c.textContent){ c.classList.remove('cnt-bump'); void c.offsetWidth; c.classList.add('cnt-bump'); }
  });
}

// ── touch feedback: ripple ──
function motionRipple(e){
  if(!MOTION_OK||!e.target||!e.target.closest) return;
  const host=e.target.closest('.btn,.card,.tab,#side-menu .side-item');
  if(!host||host.disabled) return;
  if(getComputedStyle(host).position==='static') host.style.position='relative';
  const r=host.getBoundingClientRect(), s=Math.max(r.width,r.height);
  const wrap=document.createElement('span'); wrap.className='rip-wrap';
  const d=document.createElement('span'); d.className='rip';
  d.style.width=d.style.height=s+'px'; d.style.left=(e.clientX-r.left-s/2)+'px'; d.style.top=(e.clientY-r.top-s/2)+'px';
  wrap.appendChild(d); host.appendChild(wrap);
  setTimeout(()=>wrap.remove(),550);
}
if(typeof document.addEventListener==='function') document.addEventListener('pointerdown',motionRipple,{passive:true});

// ── tabs: gliding bar + content from the side you move to ──
const TAB_ORDER=['lo','irreg','wo','cim','summary'];
function placeTabBar(){
  const tabs=document.getElementById('tabs'); if(!tabs||!tabs.querySelector) return;
  let bar=document.getElementById('tab-bar');
  if(!bar){ if(typeof document.createElement!=='function') return; bar=document.createElement('div'); bar.id='tab-bar'; tabs.appendChild(bar); tabs.classList.add('glide'); }
  const a=tabs.querySelector('.tab.active'); if(!a) return;
  bar.style.left=a.offsetLeft+'px'; bar.style.width=a.offsetWidth+'px';
}
if(typeof switchTab==='function'){
  const _motionSwitchTab=switchTab;
  switchTab=function(t){
    const from=TAB_ORDER.indexOf(S.tab), to=TAB_ORDER.indexOf(t);
    const out=_motionSwitchTab.apply(this,arguments);
    const p=document.getElementById(`panel-${t}`);
    if(p&&p.classList&&MOTION_OK&&from>=0&&to>=0&&from!==to){ p.classList.remove('from-r','from-l'); void p.offsetWidth; p.classList.add(to>from?'from-r':'from-l'); }
    placeTabBar();
    return out;
  };
}
if(typeof window!=='undefined'&&window.addEventListener){ window.addEventListener('resize',placeTabBar); window.addEventListener('load',placeTabBar); }

// ── phone: swipe left/right on the page to go to the next / previous tab ──
// Not on things that scroll sideways themselves (tables, the tab bar, name strips) or while typing.
function _scrollsSideways(el){
  for(let e=el;e&&e!==document.body;e=e.parentElement){
    if(e.id==='tabs') return true;
    if(e.scrollWidth>e.clientWidth+4){ const ox=getComputedStyle(e).overflowX; if(ox==='auto'||ox==='scroll') return true; }
  }
  return false;
}
let _sw=null;
function _isPhone(){ return document.documentElement&&document.documentElement.classList&&(document.documentElement.classList.contains('mode-phone')||document.documentElement.classList.contains('mode-tablet')); }
if(typeof document.addEventListener==='function'){
  document.addEventListener('touchstart',e=>{
    if(!_isPhone()||e.touches.length!==1) { _sw=null; return; }
    const t=e.target, c=document.getElementById('content');
    if(!c||!c.contains(t)||(t.closest&&t.closest('input,textarea,select,.overlay,.modal'))||_scrollsSideways(t)){ _sw=null; return; }
    _sw={x:e.touches[0].clientX,y:e.touches[0].clientY,t:Date.now()};
  },{passive:true});
  document.addEventListener('touchend',e=>{
    if(!_sw) return;
    const p=e.changedTouches[0], dx=p.clientX-_sw.x, dy=p.clientY-_sw.y, quick=Date.now()-_sw.t<700; _sw=null;
    if(!quick||Math.abs(dx)<70||Math.abs(dx)<Math.abs(dy)*1.6) return;
    const i=TAB_ORDER.indexOf(S.tab), j=i+(dx<0?1:-1);
    if(i>=0&&j>=0&&j<TAB_ORDER.length&&typeof switchTab==='function') switchTab(TAB_ORDER[j]);
  },{passive:true});
}

// ── phone: pull down at the top of the page to reload the roster from the sheet ──
let _pull=null, _pullInd=null;
function _pullEl(){
  if(_pullInd) return _pullInd;
  _pullInd=document.createElement('div'); _pullInd.id='pull-ind'; _pullInd.innerHTML='<span>⟳</span>'; document.body.appendChild(_pullInd); return _pullInd;
}
if(typeof document.addEventListener==='function'){
  document.addEventListener('touchstart',e=>{
    _pull=null;
    if(!_isPhone()||e.touches.length!==1||(window.scrollY||0)>0) return;
    const t=e.target; if(t.closest&&t.closest('.overlay,.modal,#side-menu,input,textarea,select')) return;
    _pull={y:e.touches[0].clientY,d:0};
  },{passive:true});
  document.addEventListener('touchmove',e=>{
    if(!_pull) return;
    if((window.scrollY||0)>0){ _pull=null; return; }
    _pull.d=Math.max(0,Math.min(120,(e.touches[0].clientY-_pull.y)*.55));
    if(_pull.d>6){ const el=_pullEl(); el.classList.add('show'); el.classList.toggle('ready',_pull.d>70); el.style.transform=`translate(-50%,${_pull.d-40}px) rotate(${_pull.d*3}deg)`; }
  },{passive:true});
  document.addEventListener('touchend',()=>{
    if(!_pull) return;
    const go=_pull.d>70; _pull=null; const el=_pullInd; if(!el) return;
    if(go&&typeof loadRoster==='function'){
      el.classList.add('spin'); el.style.transform='translate(-50%,24px)';
      Promise.resolve(loadRoster()).catch(()=>{}).then(()=>{ el.classList.remove('spin','show','ready'); el.style.transform=''; });
    } else { el.classList.remove('show','ready'); el.style.transform=''; }
  },{passive:true});
}

// ── Summary: when you open it, its panels rise in, and the ones further down as you scroll to them ──
let _revealIO=null;
function motionRevealSummary(){
  if(!MOTION_OK||typeof IntersectionObserver==='undefined') return;
  const cs=document.getElementById('cs'); if(!cs) return;
  const items=[...cs.children].filter(e=>!e.classList.contains('np'));
  const grid=items.find(e=>/grid-template-columns/.test(e.getAttribute('style')||''));
  const targets=items.filter(e=>e!==grid).concat(grid?[...grid.children]:[]);
  if(_revealIO) _revealIO.disconnect();
  _revealIO=new IntersectionObserver(es=>es.forEach(en=>{ if(en.isIntersecting){ en.target.classList.add('rv-seen'); _revealIO.unobserve(en.target); } }),{threshold:.08});
  targets.forEach((t,i)=>{ t.classList.remove('rv-seen'); t.classList.add('rv'); t.style.transitionDelay=Math.min(i,6)*50+'ms'; _revealIO.observe(t); });
}
if(typeof switchTab==='function'){
  const _revealSwitch=switchTab;
  switchTab=function(t){ const was=S.tab; const out=_revealSwitch.apply(this,arguments); if(t==='summary'&&was!=='summary') motionRevealSummary(); return out; };
}
