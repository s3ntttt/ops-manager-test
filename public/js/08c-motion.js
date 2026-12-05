// Motion (Wilsent picked these from the demo, Dec 2026): small movements that show what just happened.
//   - cards that react: a card whose status changes flashes amber, and cards glide to their new place instead of jumping
//   - touch feedback for the Roster's own cards and tabs (the ripple itself is shared: /shared/motion.js)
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
  cards.forEach(c=>{ const id=_cardId(c); if(!id) return; const b=c.querySelector('.badge'); let bc=null; try{ if(b){ const cs=getComputedStyle(b); bc={bg:cs.backgroundColor,fg:cs.color,bd:cs.borderColor}; } }catch(e){ /* no colours: the badge just fades in */ } snap.at[id]={ r:c.getBoundingClientRect(), sig:c.className.replace(/\s*card-changed/g,'')+'|'+(b?b.textContent:''), bc }; });
  return snap;
}
// A fresh page of cards (new date, shift or a roster just loaded): they rise in one after another, quickly (well under
// half a second for the whole page, so nobody waits for it). Wilsent picked "page entrance" from the preview, 6 Dec 2026.
function motionEnterCards(){
  if(!MOTION_OK) return;
  const cards=[...document.querySelectorAll('#content .panel.active .card')].slice(0,30);
  cards.forEach((c,i)=>{ if(c.animate) c.animate([{opacity:0,transform:'translateY(10px)'},{opacity:1,transform:'none'}],{duration:300,delay:Math.min(i,14)*22,easing:'cubic-bezier(.2,.8,.2,1)',fill:'backwards'}); });
}
function motionAnimateCards(before){
  if(!MOTION_OK) return;
  if(!before||before.key!==(S._fbKey||(typeof fbKey==='function'?fbKey():''))){ motionEnterCards(); return; }
  document.querySelectorAll('#content .panel.active .card').forEach(c=>{
    const id=_cardId(c), was=id&&before.at[id]; if(!was) return;
    const r=c.getBoundingClientRect(), dx=was.r.left-r.left, dy=was.r.top-r.top;
    if((dx||dy)&&Math.abs(dx)+Math.abs(dy)<2000&&c.animate) c.animate([{transform:`translate(${dx}px,${dy}px)`},{transform:'none'}],{duration:380,easing:'cubic-bezier(.3,.8,.3,1)'});
    const b=c.querySelector('.badge'), sig=c.className.replace(/\s*card-changed/g,'')+'|'+(b?b.textContent:'');
    if(sig!==was.sig){
      c.classList.add('card-changed'); setTimeout(()=>c.classList.remove('card-changed'),1500);
      // status change (picked from the preview, 6 Dec 2026): the badge fades from its old colour to the new one,
      // and a card that just went off duty eases aside for a moment
      if(b&&b.animate&&was.bc){ try{ const cs=getComputedStyle(b); b.animate([{backgroundColor:was.bc.bg,color:was.bc.fg,borderColor:was.bc.bd},{backgroundColor:cs.backgroundColor,color:cs.color,borderColor:cs.borderColor}],{duration:450,easing:'ease'}); }catch(e){ b.classList.add('badge-in'); } }
      else if(b) b.classList.add('badge-in');
      if(!dx&&!dy&&c.animate&&/\b(off|absent|leave|course|flying|xfer)\b/.test(c.className)) c.animate([{transform:'translateX(10px)',opacity:.6},{transform:'none',opacity:1}],{duration:420,easing:'cubic-bezier(.2,.8,.2,1)'});
    }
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

// The tap ripple used to live here. It is in /shared/motion.js now, so every page has the same touch feedback.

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
      Promise.resolve(loadRoster()).catch(()=>{ /* loadRoster shows its own error on the page */ }).then(()=>{ el.classList.remove('spin','show','ready'); el.style.transform=''; });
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

// ── living numbers on the Summary (picked from the preview, 6 Dec 2026): a headcount that changes rolls to its new
// value and glows, on the same date and shift only (a new date is a fresh page). See opsRollApply in /shared/motion.js.
if(typeof renderSummary==='function'){
  const _rollSummary=renderSummary;
  renderSummary=function(){
    const root=document.getElementById('panel-summary')||document.getElementById('cs');
    const key=(S._fbKey||(typeof fbKey==='function'?fbKey():''));
    const snap=(MOTION_OK&&root&&window.opsRollSnap)?window.opsRollSnap(root):null;
    const out=_rollSummary.apply(this,arguments);
    if(snap&&key===_rollKey&&window.opsRollApply) window.opsRollApply(root,snap);
    _rollKey=key;
    return out;
  };
}
let _rollKey=null;
