// ═══════════════════════════════════
// DEVICE MODE (phone / tablet / desktop) + INSTALL BUTTON
// Sets  <html class="mode-phone|mode-tablet|mode-desktop">  so the CSS can switch layout automatically.
// "Desktop view" can be forced from the header button (remembered per device); default is automatic.
// ═══════════════════════════════════
const VIEW_KEY = 'ops_view_mode';   // 'auto' | 'desktop'

// Pure rule (unit-tested): which layout for this screen?
//   forced desktop → desktop · width ≤ 640 → phone · touch device ≤ 1100 → tablet · otherwise desktop
function deviceModeFor(width, touch, pref){
  if(pref === 'desktop') return 'desktop';
  if(width <= 640) return 'phone';
  if(touch && width <= 1100) return 'tablet';
  return 'desktop';
}

function _viewPref(){ try{ return localStorage.getItem(VIEW_KEY) || 'auto'; }catch(_){ return 'auto'; } }
function _isTouch(){ try{ return !!(window.matchMedia && window.matchMedia('(pointer:coarse)').matches) || ('ontouchstart' in window); }catch(_){ return false; } }

function applyDeviceMode(){
  if(typeof document === 'undefined' || !document.documentElement || !document.documentElement.classList) return;
  const pref  = _viewPref();
  const touch = _isTouch();
  // Real screen width (a phone forced into desktop view keeps the full-width layout via the viewport tag below)
  const w = (typeof screen !== 'undefined' && touch && screen.width) ? Math.min(window.innerWidth || 9999, screen.width) : (window.innerWidth || 1200);
  const mode = deviceModeFor(pref === 'desktop' ? 99999 : w, touch, pref);
  const de = document.documentElement;
  ['phone','tablet','desktop'].forEach(m => de.classList.toggle('mode-'+m, m === mode));
  // Forced desktop on a small screen: tell the browser to lay the page out ~1100px wide (user can pinch-zoom).
  const vp = document.querySelector('meta[name=viewport]');
  if(vp) vp.setAttribute('content', (pref === 'desktop' && touch && w < 900)
    ? 'width=1100, initial-scale=' + (Math.round((w/1100)*100)/100) + ', viewport-fit=cover'
    : 'width=device-width, initial-scale=1.0, viewport-fit=cover');
  const btn = document.getElementById('viewModeBtn');
  if(btn){
    // Button only makes sense on touch devices / small screens
    btn.style.display = (touch || w <= 900) ? '' : 'none';
    btn.textContent = pref === 'desktop' ? '📱 PHONE VIEW' : '🖥 DESKTOP VIEW';
  }
}

function toggleViewMode(){
  const next = _viewPref() === 'desktop' ? 'auto' : 'desktop';
  try{ localStorage.setItem(VIEW_KEY, next); }catch(_){}
  applyDeviceMode();
  // Re-run after the browser applies the new viewport so widths are re-read correctly
  setTimeout(applyDeviceMode, 250);
}

// Phone: secondary toolbar buttons live behind a "⋯ MORE" button
function toggleCtrlMore(){
  const bar = document.getElementById('ctrlbar'); if(!bar) return;
  const open = bar.classList.toggle('more-open');
  const b = document.getElementById('ctrl-more-btn'); if(b) b.textContent = open ? '✕ LESS' : '⋯ MORE';
}

// ── "Install app" button (Android/Chrome shows a real prompt; iPhone/iPad need Share → Add to Home Screen) ──
let _deferredInstall = null;
function _isStandalone(){
  try{ return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true; }catch(_){ return false; }
}
function _isIOS(){ try{ return /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); }catch(_){ return false; } }
function _showInstallBtn(show){ const b = document.getElementById('installBtn'); if(b) b.style.display = show ? '' : 'none'; }

function installApp(){
  if(_deferredInstall){
    _deferredInstall.prompt();
    _deferredInstall.userChoice.finally(() => { _deferredInstall = null; _showInstallBtn(false); });
  } else if(_isIOS()){
    alert('To install on iPhone / iPad:\n\n1. Tap the Share button (square with an arrow) in Safari\n2. Tap "Add to Home Screen"\n3. Tap "Add"');
  } else {
    alert('To install: open the browser menu (⋮) and choose "Install app" or "Add to Home screen".');
  }
}

if(typeof window !== 'undefined' && window.addEventListener){
  window.addEventListener('resize', applyDeviceMode);
  window.addEventListener('orientationchange', () => setTimeout(applyDeviceMode, 200));
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); _deferredInstall = e; if(!_isStandalone()) _showInstallBtn(true); });
  window.addEventListener('appinstalled', () => _showInstallBtn(false));
}
if(typeof document !== 'undefined' && document.addEventListener){
  document.addEventListener('DOMContentLoaded', () => {
    applyDeviceMode();
    if(_isIOS() && !_isStandalone()) _showInstallBtn(true);   // iOS never fires beforeinstallprompt
  });
}
if(typeof document !== 'undefined' && document.readyState && document.readyState !== 'loading') applyDeviceMode();


// ── Side menu (3-line button at the top left): dark/light, config, KUL board, log out ──
function setMenu(open){
  const m=document.getElementById('side-menu'), bg=document.getElementById('side-bg'), b=document.getElementById('menuBtn');
  if(!m) return;
  if(open){ m.classList.add('open'); if(bg) bg.classList.add('show'); } else { m.classList.remove('open'); if(bg) bg.classList.remove('show'); }
  m.setAttribute('aria-hidden', open?'false':'true');
  if(b) b.setAttribute('aria-expanded', open?'true':'false');
}
function toggleMenu(){ const m=document.getElementById('side-menu'); setMenu(!(m && m.classList.contains('open'))); }
function closeMenu(){ setMenu(false); }
// tapping an item closes the menu; Esc closes it too
document.addEventListener('click', e=>{
  const m=document.getElementById('side-menu');
  if(m && m.classList.contains('open') && e.target && e.target.closest && e.target.closest('#side-menu .side-item, #side-menu #darkToggle')) closeMenu();
});
document.addEventListener('keydown', e=>{ if(e.key==='Escape') closeMenu(); });
