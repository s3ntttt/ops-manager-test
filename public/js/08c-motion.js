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
    if(sig!==was.sig){ c.classList.add('card-changed'); setTimeout(()=>c.classList.remove('card-changed'),1500); }
  });
}
if(typeof renderAll==='function'){
  const _motionRenderAll=renderAll;
  renderAll=function(){ const before=motionSnapCards(); const out=_motionRenderAll.apply(this,arguments); motionAnimateCards(before); placeTabBar(); return out; };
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
