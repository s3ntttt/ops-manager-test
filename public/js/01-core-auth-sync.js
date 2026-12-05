// ═══════════════════════════════════
// BACKEND API, replaces hardcoded secrets
// All credentials now live in .env on the server
// ═══════════════════════════════════

// Session token stored after successful auth
let _sessionToken = sessionStorage.getItem('ops_token') || null;

// Firebase is initialised lazily after auth succeeds (config comes from server)
let fbAuth = null;
let fbDb   = null;
let fbReady = false;
const _myClientId = Math.random().toString(36).slice(2,10); // unique per browser tab, used to ignore own save echoes
let _fbLiveRef = null; // holds active Firebase .on('value') listener for real-time sync
let _loadedKey = null; // fbKey whose cloud state has been successfully loaded, saves are blocked until it matches (prevents blank state overwriting real data)
let _fbLoadRetries = 0;
let _applyingRemote = false; // true while merging a remote update in, blocks scheduleSave() from echoing it back
let _rolesSnapshot = null; // snapshot of S.roles taken when roles modal opens (for diff logging)
let _adpExpiry = {}; // { staffId: "YYYY-MM-DD" }, ADP expiry dates, loaded globally from Firebase
let _wcAuth   = {}; // { staffId: true }, techs authorized as WC Primary
let _adpDept = ''; // dept filter for ADP modal ('' = all)
let _adpWarnDays = 30; // ADP warning threshold in days (30 or 45), configurable, persisted to Firebase

// Who is logged in (set from the server's login/renewal response). mode "view" = can look, not change.
let _user = { name: '', mode: 'edit' };

// The roster page puts names, remarks and other text into the page as HTML. Text from the sheet or the database is
// cleaned as it comes in, so a nickname or remark can never add code to the page (that code would run for everyone,
// the admin included): < > " become the look-alikes ‹ › ”. Staff IDs, which go inside onclick="…", keep only
// letters, digits, space and - _ . /
const _HTML_SWAP={'<':'‹','>':'›','"':'”'};
function cleanText(v){ return typeof v==='string' ? v.replace(/[<>"]/g,c=>_HTML_SWAP[c]) : v; }
function cleanId(v){ return typeof v==='string' ? v.replace(/[^A-Za-z0-9 _.\/-]/g,'') : v; }
function cleanDeep(v,depth=0){
  if(typeof v==='string') return cleanText(v);
  if(!v||typeof v!=='object'||depth>8) return v;
  if(Array.isArray(v)) return v.map(x=>cleanDeep(x,depth+1));
  const o={}; Object.keys(v).forEach(k=>{ o[cleanText(k)]=cleanDeep(v[k],depth+1); }); return o;
}
let _writesLocked = false;
let _lastBlockedToast = 0;
function isViewOnly(){ return _user.mode==='view'; }
// The admin (server setting ADMIN_USERS, default WILSENT) is the only one who may change the CONFIG (month sheets).
function isAdminUser(){ return !!_user.admin; }

// View-only: every Firebase write (except the "who is viewing" presence marker) becomes a no-op,
// so a view-only login can never change saved data from the app.
function lockFirebaseWrites(){
  if(_writesLocked || !fbDb) return;
  _writesLocked = true;
  const origRef = fbDb.ref.bind(fbDb);
  fbDb.ref = (path) => {
    const r = origRef(path);
    if(/^presence\//.test(String(path||''))) return r;
    ['set','update','remove','push','transaction'].forEach(m=>{
      r[m] = () => {
        if(Date.now()-_lastBlockedToast>4000){ _lastBlockedToast=Date.now(); if(typeof showToast==='function') showToast('View-only login — changes are not saved','err',3000); }
        return Promise.resolve();
      };
    });
    return r;
  };
}

function applyUser(u){
  if(u && u.name) _user = { name: String(u.name), mode: u.mode==='view' ? 'view' : 'edit', admin: u.admin===true };
  document.body.classList.toggle('viewonly', isViewOnly());
  const chip=document.getElementById('user-chip');
  if(chip && _user.name){ chip.style.display='inline-block'; chip.textContent='👤 '+_user.name+(isViewOnly()?' · VIEW ONLY':''); chip.classList.toggle('vo',isViewOnly()); }
  if(typeof window!=='undefined' && typeof window.opsMenuRefresh==='function') window.opsMenuRefresh(); // admin items (SELF-CHECK, CONFIG) for the new login
  const lo=document.getElementById('logout-btn'); if(lo) lo.style.display=_user.name?'block':'none';
  if(isViewOnly()) lockFirebaseWrites();
  if(typeof applyViewOnlyDom==='function') applyViewOnlyDom();
}

// Log out: save anything pending, leave the live session, forget the token, and return to the code screen.
async function logout(){
  if(!confirm('Log out'+(_user.name?' '+_user.name:'')+'?')) return;
  try{ if(pendingSave && fbReady && !isViewOnly()){ clearTimeout(saveTimer); fbSave(); } }catch(e){ /* saving on sign-out is best effort: the page may already be closing */ }
  try{ if(_fbLiveRef){ _fbLiveRef.off('value'); _fbLiveRef=null; } }catch(e){ /* the live link may already be closed */ }
  try{ if(typeof _presRef!=='undefined' && _presRef) await _presRef.remove(); }catch(e){ /* the online name clears itself when the connection drops */ }
  try{ if(fbAuth) await fbAuth.signOut(); }catch(e){ /* signed out anyway: the token is dropped below */ }
  sessionStorage.removeItem('ops_token'); sessionStorage.removeItem('ops_access');
  location.reload();   // fresh start: shows the access-code screen with no data left on screen
}

/**
 * Authenticate against the backend.
 * On success: receives JWT + Firebase config, then initialises Firebase.
 */
async function checkAccess(){
  const val = (document.getElementById('access-input').value||'').trim();
  const errEl = document.getElementById('access-err');
  errEl.textContent = '';

  try {
    const res  = await fetch('/api/auth', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ code: val })
    });
    const data = await res.json();

    if (!res.ok) {
      errEl.textContent = data.error || 'Incorrect code. Try again.';
      document.getElementById('access-input').value = '';
      document.getElementById('access-input').focus();
      return;
    }

    // Store token for API calls
    _sessionToken = data.token;
    sessionStorage.setItem('ops_token', _sessionToken);
    sessionStorage.setItem('ops_access', 'OK'); // backward compat flag

    // Initialise Firebase with config returned by server
    if (!firebase.apps.length) {
      firebase.initializeApp(data.firebaseConfig);
    }
    fbAuth = firebase.auth();
    fbDb   = firebase.database();
    applyUser(data.user);

    document.getElementById('access-ov').style.display = 'none';
    fbSignIn(data.firebaseToken);

  } catch(e) {
    errEl.textContent = 'Could not reach server. Is it running?';
  }
}

// ── Session renewal ──
// The server swaps a still-valid token for a fresh 12h one, so a page that stays open
// (e.g. all through a night shift) never hits the expiry. Runs every 30 min + when the tab wakes up.
let _lastTokenRefresh = Date.now();
async function refreshSession(){
  if(!_sessionToken) return false;
  try{
    const res = await fetch('/api/auth', {
      method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({ token: _sessionToken })
    });
    if(res.status===401){ showSessionExpired(); return false; }
    if(!res.ok) return false;            // server hiccup, keep the current token, try again later
    const data = await res.json();
    if(data.token){
      _sessionToken = data.token;
      sessionStorage.setItem('ops_token', _sessionToken);
      _lastTokenRefresh = Date.now();
      if(data.user) applyUser(data.user);
    }
    return true;
  }catch(e){ console.warn('refreshSession:', e); return false; } // offline, try again later
}
function showSessionExpired(){
  sessionStorage.removeItem('ops_token'); sessionStorage.removeItem('ops_access');
  _sessionToken = null; _user={name:'',mode:'edit'};
  { const lo=document.getElementById('logout-btn'); if(lo) lo.style.display='none'; }
  const ov=document.getElementById('access-ov'); if(ov) ov.style.display='flex';
  const err=document.getElementById('access-err'); if(err) err.textContent='Session expired — enter the access code to continue. Your unsaved changes are kept.';
}
setInterval(refreshSession, 30*60*1000);
document.addEventListener('visibilitychange', ()=>{
  if(document.visibilityState==='visible' && Date.now()-_lastTokenRefresh > 10*60*1000) refreshSession();
});

// customToken (from the server) lets the database know whether this is an "edit" or a "view" login.
// Without one (server not configured yet) or if it is refused, fall back to the old anonymous sign-in.
function fbSignIn(customToken){
  const el=document.getElementById('save-ts');
  if(el) el.textContent='☁ Connecting…';
  // Every page load signs in again with a fresh token from the server, so the sign-in is kept in memory only (NONE).
  // The default keeps it in IndexedDB, and iPhone Safari breaks that connection when the app sleeps:
  // "Attempt to get records from database without an in-progress transaction" (Self-check, 5 Dec 2026).
  const keepInMemory=(fbAuth.setPersistence && firebase.auth.Auth && firebase.auth.Auth.Persistence)
    ? fbAuth.setPersistence(firebase.auth.Auth.Persistence.NONE).catch(()=>{ /* keeping the sign-in in memory is a preference: signing in works without it */ }) : Promise.resolve();
  keepInMemory.then(()=>customToken
      ? fbAuth.signInWithCustomToken(customToken).catch(e=>{ console.warn('Custom sign-in failed, using anonymous:',e.code||e); return fbAuth.signInAnonymously(); })
      : fbAuth.signInAnonymously())
    .then(()=>{
      fbReady=true;
      if(el) el.textContent='☁ Connected';
      setupPresence();
      // Load nicknames first, then shift data so nicknames are ready when rendering
      loadNicknames().then(async ()=>{
        loadEngSpecialists();
        await loadExclusions();
        await loadAdpExpiry();
        await loadWcAuth();
        await loadAdpWarnDays();
        await loadSheetConfigs();
        const oldDate=document.getElementById('dp')?.value;
        const oldShift=document.getElementById('shift-sel')?.value;
        const oldGroup=document.getElementById('shift-group-sel')?.value;
        await loadLastDate(); // sets correct shift group FIRST
        await loadTowers();   // now loads the correct shift's towers
        await loadTrainees(); // now loads the correct shift's trainees
        loadFgsList();        // the FGS list is the same for every date and shift
        const newDate=document.getElementById('dp')?.value;
        const newShift=document.getElementById('shift-sel')?.value;
        const newGroup=document.getElementById('shift-group-sel')?.value;
        if(S.loaded && newDate===oldDate && newShift===oldShift && newGroup===oldGroup){
          // Roster already loaded for the same date/shift, just refresh from Firebase
          await fbLoad();
        } else {
          // Date/shift changed or roster not yet loaded, fetch roster first;
          // loadRoster() will call fbLoad() when done
          loadRoster();
        }
        flushPendingSave();
      });
    })
    .catch(e=>{ 
      if(el) el.textContent='⚠ Offline mode'; 
      console.warn('Firebase auth error:',e); 
    });
}

// ── Save / Load key ──
// Report a background step that failed quietly (see /shared/errlog.js). Safe when errlog.js is not on the page.
function quiet(what){ return function(e){ try{ if(window.opsQuiet) window.opsQuiet(what)(e); }catch(_){ /* reporting must never break the page */ } }; }
function fbKey(){
  const date  = document.getElementById('dp')?.value||'';
  const group = document.getElementById('shift-group-sel')?.value||'';
  const shift = document.getElementById('shift-sel')?.value||'';
  if(!date||!shift) return '';
  return `shifts/${date}_${group}_${shift}`;
}

// Each edited shift also leaves a copy in this browser ('ops_ls_shifts/<date>_<group>_<shift>'), so the page can show it
// at once on the next visit while Firebase loads. Nothing ever removed them, and the browser only gives the site about
// 5 MB, shared with the view-mode choice and the Plot Board names. At startup, copies for dates more than keepDays
// before today (local clock) are deleted. Firebase still holds those shifts; only the instant first paint is lost.
function cleanOldLocalCopies(store=localStorage, now=new Date(), keepDays=14){
  const c=new Date(now.getFullYear(), now.getMonth(), now.getDate()-keepDays);
  const cutoff=c.getFullYear()+'-'+String(c.getMonth()+1).padStart(2,'0')+'-'+String(c.getDate()).padStart(2,'0');
  const old=[];
  try{
    for(let i=0;i<store.length;i++){
      const k=store.key(i); const m=/^ops_ls_shifts\/(\d{4}-\d{2}-\d{2})_/.exec(k||'');
      if(m && m[1]<cutoff) old.push(k);
    }
    old.forEach(k=>store.removeItem(k));
  }catch(e){ /* storage blocked: old local copies stay until the next visit */ }
  return old.length;
}

// FGS is left out: it is a single list kept across dates (settings/fgs, see 03-sheets-history.js).
const SAVE_FIELDS=['overrides','swaps','transfers','backups','ssTechs',
  'soc','pdsc','ops','roles','actingGL','exclusions'];

// ── Live merge (Dec 2026) ─────────────────────────────────────────────────────────────────────
// Each saved section (roles, SOC, backups, ...) is saved and received on its own, so two people editing different sections
// never overwrite each other. _syncBase remembers, per section, what the cloud held when we last read or wrote it
// (as text, in the same cleaned form a load produces); a section is "ours to save" when it differs from that.
let _syncBase={};
const FIELD_LABEL={overrides:'status changes',swaps:'swaps',transfers:'transfers',backups:'backups',ssTechs:'SS',soc:'SOC',pdsc:'PDSC',ops:'OPS',roles:'roles',actingGL:'acting GL',exclusions:'hidden staff'};
function fieldJsonMap(src){
  const o={};
  SAVE_FIELDS.forEach(f=>{ if(src[f]!==undefined) try{ o[f]=JSON.parse(JSON.stringify(src[f])); }catch(e){ /* a value that cannot be copied is left out of the backup */ } });
  const d=sanitizeState(o), m={};
  SAVE_FIELDS.forEach(f=>{ if(d[f]!==undefined) m[f]=JSON.stringify(d[f]); });
  return m;
}
function fieldLabels(fields){ return fields.map(f=>FIELD_LABEL[f]||f).join(', '); }

// Force save when tab goes to background or closes, works on mobile too
window.addEventListener('beforeunload', ()=>{ if(fbReady&&S.loaded){ fbSave(); } });
document.addEventListener('visibilitychange', ()=>{
  if(document.visibilityState==='hidden'&&fbReady&&S.loaded){ fbSave(); }
});



// Each person's own place is kept in the cloud under settings/userPrefs/<NAME> (date, shift, group), so it follows the
// person to any device. (The shared TEAM login shares one entry.) A browser copy is the fallback for view-only logins / offline.
const userPrefKey=()=>String((_user&&_user.name)||'GUEST').replace(/[.#$\[\]\/]/g,'_');
function saveUserPage(){
  const date=document.getElementById('dp')?.value, shift=document.getElementById('shift-sel')?.value, shiftGroup=document.getElementById('shift-group-sel')?.value;
  if(!date||!shift||!shiftGroup) return;
  const pref={date,shift,shiftGroup};
  try{ localStorage.setItem('ops_last_page_'+userPrefKey(),JSON.stringify(pref)); }catch(e){ /* storage blocked: the cloud copy on the next line still works */ }
  if(fbReady) fbDb.ref('settings/userPrefs/'+userPrefKey()).set(pref).catch(quiet("Your last page was not saved to the cloud"));
}
const saveGroupPref=saveUserPage;   // (the Group dropdown calls this)

// Where should this person land? Their own last date/shift/group, unless that date is already in the past,
// in which case they go to the current date/shift (keeping their group). pref may be null/partial.
function pickStartPage(pref, now=dutyPageNow()){
  pref=pref||{};
  const keep=pref.date && pref.date>=now.date;       // ISO dates compare correctly as text
  return { date: keep?pref.date:now.date, shift: keep?(pref.shift||now.shift):now.shift, group: pref.shiftGroup||'' };
}

function saveLastDate(){
  if(!fbReady) return;
  const d =document.getElementById('dp')?.value;
  const sh=document.getElementById('shift-sel')?.value;
  const sg=document.getElementById('shift-group-sel')?.value;
  if(d&&sh) fbDb.ref('settings/lastDate').set({date:d,shift:sh,shiftGroup:sg||'C'}).catch(quiet("The last date and shift were not saved to the cloud"));
}

function fbSave(){
  if(!fbReady||!S.loaded||isViewOnly()){ return; }
  saveFgsIfChanged(); // the shared FGS list (its own place, not this shift's record)
  const key=S._fbKey||fbKey(); // use stored key so mid-switch saves don't write to wrong date
  if(!key){ return; }
  // Never write until we've actually read this date's cloud state, otherwise a failed/slow
  // load (e.g. after the page sat idle and the connection dropped) would overwrite real data with blank.
  if(_loadedKey!==key){ pendingSave=true; return; }
  const payload={_savedAt:Date.now(),_key:key,_clientId:_myClientId};
  SAVE_FIELDS.forEach(f=>{
    try{ payload[f]=JSON.parse(JSON.stringify(S[f])); }catch(e){ /* a value that cannot be copied is left out of the local copy */ }
  });
  // Synchronous localStorage backup, survives async Firebase timing issues
  try{ localStorage.setItem('ops_ls_'+key, JSON.stringify(payload)); }catch(e){ /* storage full or blocked: the cloud copy is what counts */ }
  // Only the sections that changed since the cloud copy we know are sent (a stale screen can no longer wipe someone else's change)
  const loc=fieldJsonMap(S), fields=SAVE_FIELDS.filter(f=>payload[f]!==undefined && loc[f]!==undefined && loc[f]!==_syncBase[f]);
  if(!fields.length) return;
  const who=(_user&&_user.name)||'?', now=Date.now(), upd={_savedAt:now,_key:key,_clientId:_myClientId}, prev={};
  fields.forEach(f=>{ upd[f]=payload[f]; upd['_by/'+f]={n:who,c:_myClientId,at:now}; prev[f]=_syncBase[f]; _syncBase[f]=loc[f]; });
  const el=document.getElementById('save-ts');
  if(el) el.innerHTML='<span class="sv-spin"></span>Saving…';      // spinner while it goes, then a tick
  fbDb.ref(key).update(upd)
    .then(()=>{ if(el) el.innerHTML='<span class="sv-tick">✓</span>Saved '+new Date().toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}); saveLastDate(); showToast('Saved','ok',1500); presenceEditing(fields); })
    .catch(e=>{ fields.forEach(f=>{ if(prev[f]===undefined) delete _syncBase[f]; else _syncBase[f]=prev[f]; }); pendingSave=true; if(el) el.textContent='⚠ Save failed: '+e.code; console.error('fbSave:',e); showToast('Save failed: '+e.code,'err'); });
}

async function fbLoad(){
  if(!fbReady){ _restoringFromFb=false; return; }
  const key=fbKey();
  if(!key){ _restoringFromFb=false; return; }
  const el=document.getElementById('save-ts');
  if(el) el.textContent='☁ Loading…';
  let stale=false, failed=false;
  try{
    const snap=await fbDb.ref(key).get();
    // Date/shift changed while we were waiting, a newer load owns the state now; discard this result
    if(key!==(S._fbKey||fbKey())){ stale=true; return; }
    if(snap.exists()){
      const raw=snap.val();
      const d=sanitizeState(raw);
      SAVE_FIELDS.forEach(f=>{ if(d[f]!=null) try{ S[f]=JSON.parse(JSON.stringify(d[f])); }catch(e){ /* a value that cannot be copied keeps what is on screen */ } });
      adoptLegacyFgs(raw);
      if(el) el.textContent='☁ Synced '+new Date(d._savedAt||Date.now()).toLocaleTimeString(); showToast('Synced from cloud','ok',1800);
    } else {
      if(el) el.textContent='☁ No saved data';
    }
    _syncBase=snap.exists()?fieldJsonMap(snap.val()):{}; // what the cloud holds right now, per section
    _loadedKey=key; _fbLoadRetries=0; // cloud state confirmed, saving is now safe
    secBaselineReset(); // SOC/PDSC/FGS change-log compares against what was just loaded
    renderAll();
  }catch(e){
    failed=true;
    if(el) el.textContent='⚠ Cloud load failed — retrying… (saving paused)';
    console.error('fbLoad:',e);
  } finally {
    if(!stale){
      _restoringFromFb=false;
      if(failed){
        if(_fbLoadRetries++<8) setTimeout(()=>{ if(key===(S._fbKey||fbKey())){ _restoringFromFb=true; fbLoad(); } }, Math.min(2000*_fbLoadRetries,15000));
      } else {
        setupFbLiveSync(); // start live listener after initial snapshot load
        if(pendingSave) flushPendingSave();
      }
    }
  }
}

// Identify the currently focused field by its oninput/onchange/onclick attribute
// string, these are generated per-row with the row's own closure (dk, i, id, …
// baked in), so each rendered input/select already has a naturally unique
// signature we can use to re-find "the same logical field" after a re-render,
// without having to add id/data attributes everywhere.
function fieldSig(el){
  return el.getAttribute('oninput')||el.getAttribute('onchange')||el.getAttribute('onclick')||(el.id?('#id:'+el.id):null);
}

// Snapshot the focused field (identity, live value/checked, cursor position,
// scroll position) so a re-render triggered by someone else's change can put
// it all back exactly as it was, the user never sees their field move,
// blank out, or lose their place mid-keystroke.
function captureFocusSnapshot(){
  const a=document.activeElement;
  const snap={ scrollX:window.scrollX, scrollY:window.scrollY };
  if(a && a.matches && a.matches('input,textarea,select')){
    const sig=fieldSig(a);
    if(sig){
      snap.sig=sig;
      if(a.type==='checkbox'||a.type==='radio') snap.checked=a.checked;
      else { snap.value=a.value; try{ snap.selStart=a.selectionStart; snap.selEnd=a.selectionEnd; }catch(e){ /* some inputs have no cursor position */ } }
    }
  }
  return snap;
}

function restoreFocusSnapshot(snap){
  if(!snap) return;
  window.scrollTo(snap.scrollX, snap.scrollY);
  if(!snap.sig) return;
  let el=null;
  for(const c of document.querySelectorAll('input,textarea,select')){
    if(fieldSig(c)===snap.sig){ el=c; break; }
  }
  if(!el) return; // the row/field no longer exists after the merge, nothing to restore
  const hasOninput=!!el.getAttribute('oninput'), hasOnchange=!!el.getAttribute('onchange');
  if(snap.checked!==undefined){
    el.checked=snap.checked;
    if(hasOnchange) el.dispatchEvent(new Event('change',{bubbles:true}));
    else if(hasOninput) el.dispatchEvent(new Event('input',{bubbles:true}));
  } else if(snap.value!==undefined){
    el.value=snap.value;
    // Re-fire the field's own handler so S (and the debounced save) picks up
    // whatever the user had typed, not just the DOM text.
    if(hasOninput) el.dispatchEvent(new Event('input',{bubbles:true}));
    else if(hasOnchange) el.dispatchEvent(new Event('change',{bubbles:true}));
  }
  el.focus();
  if(snap.selStart!=null && el.setSelectionRange){ try{ el.setSelectionRange(snap.selStart, snap.selEnd); }catch(e){ /* some inputs have no cursor position */ } }
}

// Merge a remote payload into local state and re-render, live, immediately -
// while preserving exactly what the user was doing (focus, cursor, in-progress
// text, scroll position). _applyingRemote guards scheduleSave() so re-rendering
// someone else's change doesn't immediately echo a save straight back; it's
// cleared before restoreFocusSnapshot() so the user's own resumed edit still
// saves normally afterward.
function applyRemoteData(raw){
  const d=sanitizeState(raw);
  const rem=fieldJsonMap(raw), by=(raw&&raw._by)||{}, loc=fieldJsonMap(S);
  const took=[], kept=[], who={};
  SAVE_FIELDS.forEach(f=>{
    if(rem[f]===undefined || rem[f]===_syncBase[f]) return;           // nothing new in the cloud for this section
    const b=by[f]||{};
    if(b.c===_myClientId){ _syncBase[f]=rem[f]; return; }             // our own save coming back
    if(loc[f]!==undefined && loc[f]!==_syncBase[f]){ _syncBase[f]=rem[f]; kept.push(f); who[f]=b.n; return; }   // we have an unsaved edit here: ours is kept and saved over theirs
    took.push(f); who[f]=b.n;
  });
  if(took.length){
    const focusSnap=captureFocusSnapshot();
    logSectionChanges(); // log our own pending SOC/PDSC/FGS edits before the other user's version replaces them
    _applyingRemote=true;
    took.forEach(f=>{ try{ S[f]=JSON.parse(JSON.stringify(d[f])); }catch(e){ /* a value that cannot be copied keeps what is on screen */ } _syncBase[f]=rem[f]; });
    secBaselineReset(); // their changes are logged by them, not by us
    renderAll();
    _applyingRemote=false;
    restoreFocusSnapshot(focusSnap);
  }
  return {took,kept,who};
}
// Who changed what, for the little notice and the flash
function liveNotice(r){
  if(!r) return;
  const names=fs=>[...new Set(fs.map(f=>cleanText(r.who[f]||'Someone')))].join(', ');
  if(r.took.length){ showToast('🔄 '+names(r.took)+' changed '+fieldLabels(r.took),'ok',3000); liveFlash(); }
  if(r.kept.length) showToast('⚠ '+names(r.kept)+' changed '+fieldLabels(r.kept)+' at the same time. Your change was kept.','err',4500);
}
function liveFlash(){
  const el=document.getElementById('cs'); if(!el||!el.classList) return;
  el.classList.remove('live-flash'); void el.offsetWidth; el.classList.add('live-flash');
  setTimeout(()=>el.classList.remove('live-flash'),1600);
}

function setupFbLiveSync(){
  // Detach previous listener if any
  if(_fbLiveRef){ _fbLiveRef.off('value'); _fbLiveRef=null; }
  const key=S._fbKey||fbKey();
  if(!key||!fbReady||!S.loaded) return;
  _fbLiveRef=fbDb.ref(key);
  _fbLiveRef.on('value', snap=>{
    if(_restoringFromFb||!S.loaded) return; // mid-load, skip
    if(!snap.exists()) return;
    const raw=snap.val();
    liveNotice(applyRemoteData(raw)); // our own saves come back too; they change nothing here
  }, err=>console.error('FB live sync error:',err));
}

async function clearDateData(){
  if(!S.loaded){ alert('Load a roster first before resetting.'); return; }
  const key = fbKey();
  if(!key){ alert('No date/shift selected.'); return; }
  const label = key.replace('shifts/','');
  if(!confirm(`RESET all saved data for ${label}?\n\nThis clears:\n• SS techs\n• Roles (WC, MOJO, RUNNERS, TOWERS)\n• Swaps & transfers\n• Backups\n• SOC / PDSC / OPS\n(The FGS list is kept: it is the same for every date.)\n\nThe roster staff list stays. This cannot be undone.`)) return;
  logEvent('RESET','All saved data for this date/shift was reset (SOC / PDSC had '+S.soc.length+' / '+S.pdsc.length+' rows; FGS list kept)');
  // 1. Wipe Firebase
  if(fbReady){
    try{ await fbDb.ref(key).remove(); }catch(e){ console.warn('FB delete error:',e); }
  }
  // 2. Wipe localStorage backup
  try{ localStorage.removeItem('ops_ls_'+key); }catch(e){ /* storage blocked: nothing to remove */ }
  // 3. Reset state fields to defaults
  S.overrides  = {};
  S.swaps      = [];
  S.transfers  = [];
  S.backups    = { lo:[], irreg:[], wo:[], cim:[], moc:[] };
  S.ssTechs    = [];
  S.soc        = [{ flight:'', name:'', time:'', remark:'' }];
  S.pdsc       = [{ reg:'', certifier:'' }];
  S.ops        = { ARR:'', DEP:'', TOW:'' };
  S.actingGL   = { lo:'', irreg:'', wo:'', cim:'' };
  S.roles      = {
    mocChaser: '',
    mojo: ['','',''],
    wc: [{ primary:'', asst:'' },{ primary:'', asst:'' }],
    runners: [
      { name:'', timing:'0700-1300' },
      { name:'', timing:'0700-1300' },
      { name:'', timing:'1300-1900' },
      { name:'', timing:'1300-1900' }
    ],
    towerSlots: [
      { a:'', b:'', backup:'' },
      { a:'', b:'', backup:'' },
      { a:'', b:'', backup:'' },
      { a:'', b:'', backup:'' }
    ]
  };
  // 4. Re-render & update status bar
  _syncBase={}; // the cloud copy is gone: everything is ours to save again
  secBaselineReset();
  renderAll();
  const el = document.getElementById('save-ts');
  if(el) el.textContent = '🗑 Reset — ' + label;
}

// Which roster page is "now"? Uses the local clock: 0600-1800 (0700-1900 from 4 Dec 2026) → today's DAY, then today's NIGHT,
// before the day shift starts → yesterday's NIGHT (that night shift started yesterday evening).
function dutyPageNow(now=new Date()){
  const h=now.getHours();
  const todayIso=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
  const dayStart=shiftStartHour('DAY',todayIso), nightStart=shiftStartHour('NIGHT',todayIso); // 6/18 up to 3 Dec 2026, 7/19 from 4 Dec
  const d=new Date(now.getFullYear(), now.getMonth(), now.getDate()-(h<dayStart?1:0));
  const iso=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  return { date: iso, shift: (h>=dayStart && h<nightStart) ? 'DAY' : 'NIGHT' };
}

// Login opens where this person last was (date + shift + group). If that date is already behind today, it opens on the
// current date/shift instead.
async function loadLastDate(){
  if(!fbReady) return;
  try {
    const dp=document.getElementById('dp');
    const ss=document.getElementById('shift-sel');
    const sg=document.getElementById('shift-group-sel');
    let pref=null;
    try{ const s1=await fbDb.ref('settings/userPrefs/'+userPrefKey()).get(); if(s1.exists()) pref=cleanDeep(s1.val()); }catch(e){ quiet("Could not read your last page from the cloud")(e); }
    if(!pref || !pref.date){ try{ pref=JSON.parse(localStorage.getItem('ops_last_page_'+userPrefKey())||'null'); }catch(e){ /* storage blocked: it opens on today instead */ } }
    if(!pref || !pref.shiftGroup){                   // nothing saved for this person yet → group last used by anyone
      try{ const snap=await fbDb.ref('settings/lastDate').get(); if(snap.exists()) pref={...(pref||{}), shiftGroup:cleanText((snap.val()||{}).shiftGroup||'')}; }catch(e){ /* the last group is only a starting choice */ }
    }
    const start=pickStartPage(pref);
    if(dp) dp.value=start.date;
    if(ss) ss.value=start.shift;
    if(sg&&start.group){ sg.value=start.group; updateLogoShift(); loadEngSpecialists(); }
  } catch(e){ quiet("Could not open your last page")(e); /* it opens on today instead */ }
}


let saveTimer=null, pendingSave=false;
// ── DARK MODE ──
function toggleDark(){
  if(typeof opsToggleDark==='function'){ opsToggleDark(); return; }   // shared side-menu.js does it (same on the KUL page)
  const dark=document.body.classList.toggle('dark');
  localStorage.setItem('opsDark',dark?'1':'0');
  document.getElementById('darkToggle').textContent=dark?'☀ LIGHT':'🌙 DARK';
}
(function(){
  if(localStorage.getItem('opsDark')==='1'){
    document.body.classList.add('dark');
    const btn=document.getElementById('darkToggle');
    if(btn)btn.textContent='☀ LIGHT';
  }
})();
// ── STAFF SEARCH ──
function filterStaff(q){
  const query=q.toLowerCase().trim();
  const clr=document.getElementById('search-clr');
  const info=document.getElementById('search-info');
  if(clr)clr.style.display=query?'':'none';
  let shown=0,total=0;
  document.querySelectorAll('.card').forEach(card=>{
    const name=(card.querySelector('.cname')?.textContent||'').toLowerCase();
    const match=!query||name.includes(query);
    card.style.display=match?'':'none';
    total++; if(match)shown++;
  });
  if(info)info.textContent=query?`${shown}/${total} staff`:''
}
function clearSearch(){
  const inp=document.getElementById('staff-search');
  if(inp){inp.value='';filterStaff('');}
}
function staggerCards(){
  requestAnimationFrame(()=>{
    const cards=document.querySelectorAll('.card');
    cards.forEach((card,i)=>{
      card.style.opacity='0';
      card.style.animation='none';
      const delay=Math.min(i*28,700);
      setTimeout(()=>{
        card.style.opacity='';
        card.style.animation=`cardIn .3s ease ${delay}ms both`;
      },0);
    });
  });
}
function showToast(msg,type='info',ms=2500){
  const w=document.getElementById('toast-wrap'); if(!w) return;
  const t=document.createElement('div');
  t.className='toast'+(type==='ok'?' ok':type==='err'?' err':'');
  t.innerHTML='<span class="t-ic">'+(type==='ok'?'✓':type==='err'?'✕':'ℹ')+'</span> <span>'+msg+'</span><span class="t-prog" style="animation-duration:'+ms+'ms"></span>';   // icon pops, bar shows how long it stays
  w.appendChild(t);
  setTimeout(()=>{t.classList.add('out');setTimeout(()=>t.remove(),250);},ms);
}
let _restoringFromFb=false; // true while fbLoad() is running, blocks scheduleSave from overwriting Firebase with blank state



function scheduleSave(){
  if(!S.loaded || _restoringFromFb || _applyingRemote || isViewOnly()) return;
  pendingSave=true;
  scheduleSecLog(); // SOC/PDSC/FGS edits → activity log (after a short quiet period)
  if(!fbReady) return; // will flush when fbReady
  clearTimeout(saveTimer);
  saveTimer=setTimeout(fbSave, 500);
}

function flushPendingSave(){
  if(pendingSave && fbReady){ pendingSave=false; fbSave(); }
}

function sanitizeState(data){
  if(!data||typeof data!=='object') return data||{};
  data=cleanDeep(data); // text saved by anyone is cleaned before it reaches the page (see cleanText)

  // Arrays that must always be arrays
  const mustBeArr = ['swaps','transfers','ssTechs'];
  mustBeArr.forEach(f=>{ if(!Array.isArray(data[f])) data[f]=[]; });

  // backups object
  if(!data.backups||typeof data.backups!=='object') data.backups={};
  ['lo','irreg','wo','cim','moc'].forEach(k=>{ if(!Array.isArray(data.backups[k])) data.backups[k]=[]; else data.backups[k].forEach(b=>{ if(b.time===undefined) b.time=null; }); });

  // towers
  if(!data.towers||typeof data.towers!=='object') data.towers={permanent:[],backups:[]};
  if(!Array.isArray(data.towers.permanent)) data.towers.permanent=[];
  if(!Array.isArray(data.towers.backups))   data.towers.backups=[];
  data.towers.permanent.forEach((t,i)=>{ if(!t||typeof t!=='object') data.towers.permanent[i]={name:'',status:'AVAIL'}; });

  // trainees
  if(!data.trainees||typeof data.trainees!=='object') data.trainees={permanent:[],backups:[]};
  if(!Array.isArray(data.trainees.permanent)) data.trainees.permanent=[];
  if(!Array.isArray(data.trainees.backups))   data.trainees.backups=[];

  // soc/pdsc/fgs
  if(!Array.isArray(data.soc)||!data.soc.length)   data.soc=[{flight:'',name:'',time:'',remark:''}];
  if(!Array.isArray(data.pdsc)||!data.pdsc.length)  data.pdsc=[{reg:'',certifier:''}];
  if(!Array.isArray(data.fgs)||!data.fgs.length)    data.fgs=[{reg:'',remark:''}];

  // ops
  if(!data.ops||typeof data.ops!=='object') data.ops={ARR:'',DEP:'',TOW:''};

  if(!data.actingGL||typeof data.actingGL!=='object') data.actingGL={lo:'',irreg:'',wo:'',cim:''};
  ['lo','irreg','wo','cim'].forEach(k=>{ if(typeof data.actingGL[k]!=='string') data.actingGL[k]=''; });

  // nicknames/overrides
  if(!data.nicknames||typeof data.nicknames!=='object') data.nicknames={};
  if(!data.overrides||typeof data.overrides!=='object') data.overrides={};

  // ssTechs
  if(!Array.isArray(data.ssTechs)) data.ssTechs=[];

  // roles, full deep sanitize
  const defRoles = {
    mocChaser:'', mojo:['','',''],
    wc:[{primary:'',asst:''},{primary:'',asst:''}],
    runners:[
      {name:'',timing:'0700-1300'},{name:'',timing:'0700-1300'},
      {name:'',timing:'1300-1900'},{name:'',timing:'1300-1900'}
    ],
    towerSlots:[{a:'',b:'',backup:''},{a:'',b:'',backup:''},{a:'',b:'',backup:''},{a:'',b:'',backup:''}]
  };
  if(!data.roles||typeof data.roles!=='object'){ data.roles=defRoles; return data; }
  const r=data.roles;
  if(!Array.isArray(r.mojo)||r.mojo.length<3)       r.mojo=[0,1,2].map(i=>r.mojo?.[i]||'');
  if(!Array.isArray(r.wc)||r.wc.length<2)
    r.wc=[0,1].map(i=>({primary:r.wc?.[i]?.primary||'',asst:r.wc?.[i]?.asst||''}));
  if(!Array.isArray(r.runners)||r.runners.length<4)
    r.runners=defRoles.runners.map((d,i)=>({name:r.runners?.[i]?.name||'',timing:r.runners?.[i]?.timing||d.timing}));
  // Aug 2026: update old slash-format runner timings to new flat schedule
  { const nt=['0700-1300','0700-1300','1300-1900','1300-1900'];
    r.runners.forEach((rn,i)=>{ if(rn.timing&&rn.timing.includes('/')) rn.timing=nt[i]||rn.timing; }); }
  // Aug 2026: migrate old SS night-runner timings to new schedule
  { const nm={'1800-0000':'1900-0100','1800-2400':'1900-0100','0000-0600':'0100-0700','0000-0700':'0100-0700'};
    r.runners.forEach(rn=>{ const t=(rn.timing||'').trim(); if(nm[t]) rn.timing=nm[t]; }); }
  if(!Array.isArray(r.towerSlots)||r.towerSlots.length<4)
    r.towerSlots=[0,1,2,3].map(i=>({a:r.towerSlots?.[i]?.a||'',b:r.towerSlots?.[i]?.b||'',backup:r.towerSlots?.[i]?.backup||''}));
  if(typeof r.mocChaser!=='string') r.mocChaser='';

  return data;
}

// Auto-save hook, patch renderAll
