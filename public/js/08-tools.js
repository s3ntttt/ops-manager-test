// ═══════════════════════════════════
function showDebug(){
  const d = S.debug;
  if(!d.totalRows){ alert('Load roster first, then click 🔍 DEBUG.'); return; }
  const colStr = d.cols ? Object.entries(d.cols).map(([k,v])=>`${k}=col[${v}]`).join('  ') : 'not detected';
  const sampleHTML = (d.sample||[]).map(s=>`
    <tr style="border-bottom:1px solid #1E2A38">
      <td style="padding:3px 8px;color:#60A5FA">${s.team}</td>
      <td style="padding:3px 8px;color:var(--txt);font-size:10px">${s.id}</td>
      <td style="padding:3px 8px;color:var(--txt);font-size:10px">${s.name.substring(0,22)}</td>
      <td style="padding:3px 8px;color:${s.shift==='C'?'#10B981':'#F87171'};font-weight:700">${s.shift||'(empty)'}</td>
      <td style="padding:3px 8px;color:var(--txt3);font-size:9px">read from col[${s.colShift}]</td>
    </tr>`).join('');

  document.body.insertAdjacentHTML('beforeend',`<div id="dbg-overlay" style="position:fixed;inset:0;background:rgba(0,0,0,.92);z-index:9999;overflow-y:auto;padding:24px;font-family:'Inter',sans-serif">
    <div style="max-width:820px;margin:0 auto">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:20px">
        <div style="color:#F59E0B;font-size:16px;font-weight:700;letter-spacing:2px">🔍 DEBUG PANEL</div>
        <button onclick="document.getElementById('dbg-overlay').remove()" style="background:var(--surf3);border:1px solid var(--b2);color:var(--txt);padding:6px 16px;border-radius:6px;cursor:pointer;font-family:inherit;font-size:12px">✕ CLOSE</button>
      </div>

      <div style="background:var(--surf);border:1px solid var(--b);border-radius:8px;padding:16px;margin-bottom:12px">
        <div style="color:#F59E0B;font-size:10px;letter-spacing:2px;margin-bottom:10px">SHEET FETCH RESULT</div>
        <div style="font-size:11px;color:var(--txt);line-height:2.2">
          Total rows received from API: <b style="color:#10B981">${d.totalRows}</b><br>
          Date column: <b style="color:${d.dateCol>=0?'#10B981':'#F87171'}">${d.dateCol>=0?`col[${d.dateCol}] found at row ${d.dateRow}`:'❌ NOT FOUND'}</b><br>
          Date cell value: <b style="color:#FBBF24">"${d.dateHeaderCell}"</b><br>
          Prev cell (col-1): <b style="color:var(--txt3)">"${d.dateAdjacentPrev}"</b><br>
          Next cell (col+1): <b style="color:var(--txt3)">"${d.dateAdjacentNext}"</b><br>
          Sample schedule values: <b style="color:#FBBF24">${(d.sampleSchedVals||[]).map(s=>`${s.name}="${s.schedVal}"`).join(', ')}</b><br>
          Column detection: <b style="color:${d.headerFound?'#10B981':'#FB923C'}">${d.headerFound?`✓ id=col[${d.cols?.id}] name=col[${d.cols?.name}]`:'⚠ fallback'}</b><br>
          Sections detected: <b style="color:${Object.keys(d.sections||{}).length>0?'#10B981':'#F87171'}">${Object.entries(d.sections||{}).map(([k,v])=>`${k}(${v.count} @ row ${v.startRow})`).join(' · ')||'NONE'}</b><br>
          Total Shift C staff loaded: <b style="color:${d.staffFound>0?'#10B981':'#F87171'}">${d.staffFound}</b><br>
          Cross-shift backups detected: <b style="color:${d.xsBkFound>0?'#10B981':'#FB923C'}">${d.xsBkFound||0}</b>
          ${d.xsBkSamples?.length?`<br><span style="font-size:9px;color:var(--txt3)">${d.xsBkSamples.map(s=>`${s.name} → ${s.team} (SHIFT ${s.fromShift}) val="${s.schedVal}"`).join(' · ')}</span>`:''}
        </div>
      </div>

      <div style="background:var(--surf);border:1px solid var(--b);border-radius:8px;padding:16px;margin-bottom:12px">
        <div style="color:#F59E0B;font-size:10px;letter-spacing:2px;margin-bottom:8px">ROW 5 — COLUMNS 38–55 (looking for end-of-month date cells)</div>
        <div style="font-size:10px;color:var(--txt3);line-height:2">
          ${(d.row5cols||[]).map(c=>`col[${c.col}]: <span style="color:#FBBF24">"${c.val}"</span>`).join(' &nbsp;|&nbsp; ')||'(no values found in this range)'}
        </div>
      </div>
        <div style="font-size:10px;color:var(--txt3);line-height:2;word-break:break-all">${colStr}</div>
      </div>

      <div style="background:var(--surf);border:1px solid var(--b);border-radius:8px;padding:16px;margin-bottom:12px">
        <div style="color:#F59E0B;font-size:10px;letter-spacing:2px;margin-bottom:8px">
          SAMPLE ROWS — LO/IRR/WO STAFF (ALL SHIFTS)
          <span style="color:var(--txt3);font-weight:400"> · Shift C shown in green · Others in red</span>
        </div>
        ${d.sample&&d.sample.length?`<table style="width:100%;border-collapse:collapse;font-size:11px">
          <thead><tr style="border-bottom:1px solid #28384A">
            <th style="padding:5px 8px;color:var(--txt3);text-align:left;font-weight:400">TEAM</th>
            <th style="padding:5px 8px;color:var(--txt3);text-align:left;font-weight:400">STAFF ID</th>
            <th style="padding:5px 8px;color:var(--txt3);text-align:left;font-weight:400">NAME</th>
            <th style="padding:5px 8px;color:var(--txt3);text-align:left;font-weight:400">SHIFT VALUE</th>
            <th style="padding:5px 8px;color:var(--txt3);text-align:left;font-weight:400">SOURCE</th>
          </tr></thead>
          <tbody>${sampleHTML}</tbody>
        </table>
        ${d.sample.filter(s=>s.shift==='C').length===0?
          `<div style="color:#F87171;font-size:11px;margin-top:12px;padding:10px;background:#1A0606;border-radius:4px">
            ⚠ No rows have Shift = "C". The SHIFT VALUE column above shows what values are actually in your sheet.<br>
            Screenshot this and share — I'll fix the parser to match.
          </div>`:''}`
        :`<div style="color:#FB923C;font-size:11px">No LO/IRR/WO rows found at all. The team column might be at the wrong index (currently col[${d.cols?.team}]).</div>`}
      </div>

      <div style="background:var(--surf);border:1px solid var(--b);border-radius:8px;padding:16px;margin-bottom:12px">
        <div style="color:#F59E0B;font-size:10px;letter-spacing:2px;margin-bottom:8px">OTHER SHIFT ROWS — SCHEDULE VALUES ON SELECTED DATE</div>
        ${d.otherShiftSamples?.length?`<table style="width:100%;border-collapse:collapse;font-size:10px">
          <thead><tr style="border-bottom:1px solid #28384A">
            <th style="padding:4px 8px;color:var(--txt3);text-align:left;font-weight:400">SHIFT</th>
            <th style="padding:4px 8px;color:var(--txt3);text-align:left;font-weight:400">STAFF ID</th>
            <th style="padding:4px 8px;color:var(--txt3);text-align:left;font-weight:400">NAME</th>
            <th style="padding:4px 8px;color:var(--txt3);text-align:left;font-weight:400">SCHEDULE VALUE</th>
          </tr></thead>
          <tbody>${(d.otherShiftSamples||[]).map(s=>`<tr style="border-bottom:1px solid #1E2A38">
            <td style="padding:3px 8px;color:#60A5FA">${s.shift}</td>
            <td style="padding:3px 8px;color:var(--txt3);font-size:9px">${s.id}</td>
            <td style="padding:3px 8px;color:var(--txt);font-size:9px">${s.name.substring(0,20)}</td>
            <td style="padding:3px 8px;color:#FBBF24;font-weight:700">${s.schedVal}</td>
          </tr>`).join('')}</tbody>
        </table>
        <div style="color:var(--txt3);font-size:10px;margin-top:8px">Share a screenshot of this — the SCHEDULE VALUE column shows the exact codes in your sheet so I can match them precisely.</div>`
        :`<div style="color:#FB923C;font-size:11px">No other-shift staff rows found. The section headers may not match "SHIFT A/B/D" pattern.</div>`}
      </div>
        <div style="font-size:11px;color:var(--txt3);line-height:2">
          1. Screenshot this panel and share it — I can fix the column detection from this info.<br>
          2. If SHIFT VALUE is blank or shows something other than A/B/C/D — the shift column is at the wrong index.<br>
          3. If no LO/IRR/WO rows appear — the team column is wrong.<br>
          4. If Date = NOT FOUND — check that the date exists in tab <b style="color:var(--txt)">"${S.cfg.tab}"</b> and month matches.
        </div>
      </div>
    </div>
  </div>`);
}


// ═══════════════════════════════════════════════════════
// ROSTER SNAPSHOT
// ═══════════════════════════════════════════════════════
function openSnap(){
  document.getElementById('snap-ov').classList.add('show');
  loadSnapList();
}
function closeSnap(){ document.getElementById('snap-ov').classList.remove('show'); }

async function takeSnapshot(){
  if(!S.loaded){ showToast('Load a roster first','err'); return; }
  if(!fbReady){ showToast('Firebase not ready','err'); return; }
  const key=fbKey(); if(!key) return;
  const avail=S.staff.filter(s=>{ const a=effAvail(s); return a.st==='WORKING'||a.st==='BACKUP_SHIFT'; }).length;
  const total=S.staff.filter(s=>!s.isBackup).length;
  const ts=Date.now();
  const payload={
    _takenAt:ts,
    label:`${document.getElementById('dp').value} ${document.getElementById('shift-sel').value} ${document.getElementById('shift-group-sel').value}`,
    avail, total,
    overrides:JSON.parse(JSON.stringify(S.overrides)),
    roles:JSON.parse(JSON.stringify(S.roles||{})),
    ssTechs:JSON.parse(JSON.stringify(S.ssTechs||[]))
  };
  try{
    await fbDb.ref(`snapshots/${key}/${ts}`).set(payload);
    showToast('Snapshot saved 📸','ok'); loadSnapList();
  }catch(e){ showToast('Snapshot failed: '+e.code,'err'); }
}

async function loadSnapList(){
  const key=fbKey(); if(!key||!fbReady) return;
  const el=document.getElementById('snap-list'); if(!el) return;
  el.innerHTML='<div style="color:var(--txt3);font-size:11px;padding:10px">Loading…</div>';
  try{
    const snap=await fbDb.ref(`snapshots/${key}`).get();
    if(!snap.exists()){ el.innerHTML='<div style="color:var(--txt3);font-size:12px;padding:20px 0;text-align:center">No snapshots yet.</div>'; return; }
    const sorted=Object.entries(cleanDeep(snap.val())).filter(([ts])=>/^\d+$/.test(ts)).sort((a,b)=>b[0]-a[0]); // the key is a time; it goes into onclick
    el.innerHTML=sorted.map(([ts,d])=>{
      const dt=new Date(parseInt(ts));
      const tStr=dt.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'});
      const dStr=dt.toLocaleDateString([],{day:'2-digit',month:'short'});
      return `<div class="snap-row" onclick="viewSnapshot('${key}','${ts}')">
        <div>
          <div class="snap-ts">${dStr} ${tStr}</div>
          <div class="snap-meta">Avail: ${d.avail??'?'}/${d.total??'?'} &nbsp;·&nbsp; ${Object.keys(d.overrides||{}).length} overrides</div>
        </div>
        <button class="btn btn-ghost btn-sm" onclick="event.stopPropagation();deleteSnapshot('${key}','${ts}')" style="color:var(--red);border-color:var(--red);font-size:9px;padding:2px 5px">🗑</button>
      </div>`;
    }).join('');
  }catch(e){ el.innerHTML='<div style="color:var(--red);font-size:11px;padding:10px">Error: '+e.message+'</div>'; }
}

async function viewSnapshot(key,ts){
  if(!fbReady) return;
  try{
    const snap=await fbDb.ref(`snapshots/${key}/${ts}`).get();
    if(!snap.exists()) return;
    const d=cleanDeep(snap.val());
    const dt=new Date(parseInt(ts));
    const overList=Object.entries(d.overrides||{}).map(([id,v])=>`  ${id}: ${v}`).join('\n')||'  None';
    alert(`📸 Snapshot — ${dt.toLocaleString()}\n\nAvail: ${d.avail}/${d.total}\nOverrides:\n${overList}`);
  }catch(e){ showToast('Load failed','err'); }
}

async function deleteSnapshot(key,ts){
  if(!confirm('Delete this snapshot?')) return;
  try{ await fbDb.ref(`snapshots/${key}/${ts}`).remove(); showToast('Deleted','ok',1500); loadSnapList(); }
  catch(e){ showToast('Delete failed','err'); }
}

// ═══════════════════════════════════════════════════════
// DUPLICATE NAME WARNING
// ═══════════════════════════════════════════════════════
function checkDuplicateNames(){
  if(!S.staff||!S.staff.length) return;
  const seen={};
  S.staff.forEach(s=>{
    if(s.isBackup) return;
    const nm=(displayName(s)||'').toUpperCase().trim();
    if(!nm) return;
    if(!seen[nm]) seen[nm]=[];
    seen[nm].push(s);
  });
  const dups=Object.entries(seen).filter(([,arr])=>arr.length>1);
  dups.forEach(([nm,arr])=>{
    showToast(`⚠ Duplicate name: ${nm} (${arr.length} staff)`, 'err', 5000);
  });
}

// ═══════════════════════════════════════════════════════
// ACTIVITY LOG
// ═══════════════════════════════════════════════════════
const _actLog=[];
let _actLogOpen=false;

function logActivity(staffId, action){
  const s=S.staff.find(x=>x.id===staffId);
  const name=s?displayName(s):staffId;
  const entry={ts:Date.now(), name, action, by:_user.name||''};
  _actLog.unshift(entry);
  if(_actLog.length>200) _actLog.length=200;
  if(fbReady){ const key=fbKey(); if(key) fbDb.ref(`activityLog/${key}`).push(entry).catch(quiet("An activity log entry was not saved")); }
  _renderActLog();
}

function logEvent(category, detail){
  const entry={ts:Date.now(), name:'['+category+']', action:detail, _evt:true, by:_user.name||''};
  _actLog.unshift(entry);
  if(_actLog.length>200) _actLog.length=200;
  if(fbReady){ const key=S._fbKey||fbKey(); if(key) fbDb.ref(`activityLog/${key}`).push(entry).catch(quiet("An activity log entry was not saved")); }
  _renderActLog();
}

// ── SOC / PDSC / FGS change log ──
// Keeps a plain-text copy of the three tables from the last time they were loaded/logged. After edits go quiet
// (3 s), or straight away for removals, cut, paste and drag, the differences are written to the activity log with
// the old content, so an accidental delete can be traced and typed back in.
const SEC_DEFS=[
  { key:'soc',  label:'SOC',  cols:['flight','name','time','remark'], tick:true },
  { key:'pdsc', label:'PDSC', cols:['reg','certifier'] },
  { key:'fgs',  label:'FGS',  cols:['reg','remark'] },
];
let _secBase=null, _secTimer=null;

function secRowText(d, r){
  const cells=d.cols.map(k=>String((r&&r[k])||'').trim());
  const tick=!!(d.tick && r && r.done);
  if(!cells.some(Boolean) && !tick) return '';          // blank rows are not worth logging
  return cells.map(c=>c||'–').join(' | ')+(tick?' ✓':'');
}
// before / after = arrays of row texts. Returns human-readable change lines.
function diffSectionRows(before, after){
  const out=[];
  if(before.length===after.length){
    if(before.join('\n')===after.join('\n')) return out;
    if([...before].sort().join('\n')===[...after].sort().join('\n')) return ['rows re-ordered'];
    after.forEach((a,i)=>{
      const b=before[i]; if(a===b) return;
      if(!b) out.push(`row ${i+1} added: ${a}`);
      else if(!a) out.push(`row ${i+1} cleared: ${b}`);
      else out.push(`row ${i+1}: ${b} → ${a}`);
    });
    return out;
  }
  // number of rows changed: match rows by content so one deleted row is not reported as many edits
  const rest=after.slice(), removed=[];
  before.forEach(b=>{ const k=rest.indexOf(b); if(k>=0) rest.splice(k,1); else removed.push(b); });
  removed.filter(Boolean).forEach(b=>out.push(`row removed: ${b}`));
  rest.filter(Boolean).forEach(a=>out.push(`row added: ${a}`));
  return out;
}
function _secSnapshot(){ const o={}; SEC_DEFS.forEach(d=>{ o[d.key]=(S[d.key]||[]).map(r=>secRowText(d,r)); }); return o; }
function secBaselineReset(){ _secBase=_secSnapshot(); }
function scheduleSecLog(){ clearTimeout(_secTimer); _secTimer=setTimeout(logSectionChanges,3000); }
function logSectionChanges(){
  clearTimeout(_secTimer); _secTimer=null;
  if(!S.loaded || !_secBase) return;
  const now=_secSnapshot();
  SEC_DEFS.forEach(d=>{
    const lines=diffSectionRows(_secBase[d.key]||[], now[d.key]);
    lines.slice(0,10).forEach(t=>logEvent(d.label,t));
    if(lines.length>10) logEvent(d.label,`…and ${lines.length-10} more changes`);
  });
  _secBase=now;
}
document.addEventListener('visibilitychange',()=>{ if(document.visibilityState==='hidden') logSectionChanges(); });
window.addEventListener('beforeunload',()=>{ logSectionChanges(); });

function _actCls(action){
  const a=(action||'').toUpperCase();
  if(a.includes('MC')) return 'mc';
  if(a.includes('AL/OFF')) return 'al';
  if(a.includes('WORKING')) return 'wk';
  if(a.includes('FLYING')) return 'fly';
  if(a.includes('RESTORED')) return 'rst';
  if(a.includes('↔')) return 'sw';
  if(a.includes('TRANSFER')||a.includes('→')) return 'tr';
  return '';
}
function _evtCls(cat){
  const c=(cat||'').toUpperCase();
  if(c.includes('SWAP')) return 'sw';
  if(c.includes('TRANSFER')) return 'tr';
  if(c.includes('BACKUP')||c.includes('ROSTER')||c.includes('SOC')||c.includes('PDSC')||c.includes('FGS')||c.includes('RESET')) return 'bk';
  if(c.includes('SS')) return 'ss';
  if(c.includes('GL')) return 'gl';
  if(c.includes('ROLE')) return 'rl';
  return '';
}

function _renderActLog(){
  const el=document.getElementById('actlog-list'); if(!el) return;
  if(!_actLog.length){ el.innerHTML='<div style="padding:20px;color:var(--txt3);font-size:12px;text-align:center">No activity yet this session.</div>'; return; }
  el.innerHTML=_actLog.map(e=>{
    const t=new Date(e.ts).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'});
    const cls=e._evt?_evtCls(e.name):_actCls(e.action);
    return `<div class="alog-row"><span class="alog-t">${t}</span><span><span class="alog-nm">${e.name}</span> <span class="alog-ac ${cls}">→ ${e.action}</span>${e.by?` <span class="alog-by">· ${String(e.by).replace(/[<>&]/g,'')}</span>`:''}</span></div>`;
  }).join('');
}

async function loadActLogFromFb(){
  if(!fbReady) return;
  const key=S._fbKey||fbKey(); if(!key) return;
  _actLog.length=0; // clear previous date's entries before loading new date
  _renderActLog();
  try{
    const snap=await fbDb.ref(`activityLog/${key}`).limitToLast(80).get();
    if(snap.exists()){
      const entries=Object.values(cleanDeep(snap.val())).sort((a,b)=>b.ts-a.ts);
      entries.forEach(e=>{ _actLog.push(e); });
      _actLog.sort((a,b)=>b.ts-a.ts);
      _renderActLog();
    }
  }catch(e){ console.warn('actlog:',e); }
}

function toggleActLog(){
  _actLogOpen=!_actLogOpen;
  document.getElementById('actlog-panel').classList.toggle('open',_actLogOpen);
  if(_actLogOpen) _renderActLog();
}

// ── Live-sheet watcher ──
// Re-reads the Google Sheet every few minutes (and when the tab comes back to the foreground). If someone's
// duty status changed in the sheet (MC, AL, shift swap, added as backup...), the roster is refreshed in place -
// saved allocations are kept, and the change is written to the activity log with the new on-duty headcount.
const ROSTER_POLL_MS=3*60*1000;
let _rosterPolling=false, _lastRosterPoll=Date.now();

function logRosterChanges(d){
  const key=S._fbKey||fbKey();
  rosterChangeEntries(d).forEach(e=>_logRosterEntry(key, e.detail, e.sig));
}

// Several people (and the server watcher) may all notice the same sheet edit, a transaction on a content-derived
// key keeps it to one shared log line (a repeat of the identical change within 60 min is skipped).
function _logRosterEntry(key, detail, sig){
  const entry={ts:Date.now(), name:'[ROSTER]', action:detail, _evt:true, by:'SHEET'};
  _actLog.unshift(entry); if(_actLog.length>200) _actLog.length=200;
  _renderActLog();
  if(!fbReady||!key) return;
  fbDb.ref(`activityLog/${key}/${rosterLogKey(sig)}`).transaction(cur=>{
    if(cur && Date.now()-cur.ts<60*60*1000) return; // someone else just logged it
    return entry;
  }).catch(quiet("A roster change was not written to the activity log"));
}

async function pollRoster(){
  if(_rosterPolling||!S.loaded||_restoringFromFb||!_sessionToken||document.visibilityState==='hidden') return;
  _rosterPolling=true; _lastRosterPoll=Date.now();
  const gen=_rosterGen;
  try{
    const dateStr=fmtDate(document.getElementById('dp').value);
    const shift=document.getElementById('shift-sel').value;
    const group=document.getElementById('shift-group-sel')?.value||'C';
    const rows=await fetchSheet();
    if(gen!==_rosterGen||!S.loaded) return; // user switched date meanwhile
    const fresh=buildStaff(rows, dateStr, shift, group);
    if(!fresh.length) return; // sheet momentarily empty/broken, keep what we have
    const d=diffRoster(S.staff, fresh);
    if(!d.changes.length) return;
    const snap=captureFocusSnapshot();
    _applyingRemote=true;
    S.staff=fresh;
    renderAll();
    _applyingRemote=false;
    restoreFocusSnapshot(snap);
    logRosterChanges(d); // view-only logins just see it locally (their Firebase writes are blocked)
    showToast(`📋 Sheet updated — on duty ${_fmtHc(d.before)} → ${_fmtHc(d.after)}`,'ok',4000);
  }catch(e){ console.warn('pollRoster:',e.message); }
  finally{ _applyingRemote=false; _rosterPolling=false; }
}
setInterval(pollRoster, ROSTER_POLL_MS);
document.addEventListener('visibilitychange', ()=>{
  if(document.visibilityState==='visible' && Date.now()-_lastRosterPoll>60*1000) pollRoster();
});

// ═══════════════════════════════════════════════════════
// MULTI-USER PRESENCE
// ═══════════════════════════════════════════════════════
const _presId=Math.random().toString(36).slice(2,10);
let _presRef=null, _presKey=null, _presListener=null, _presData={};
// This person's entry: always written whole (name and mode included), and re-armed to vanish when the connection drops.
// (An entry that only had the "✎ section" part showed up as "?" after a phone lost and regained its connection, 5 Dec 2026.)
let _presSec='', _presSecAt=0, _presConnWatch=false;
function presenceWrite(){
  if(!_presRef) return;
  _presRef.onDisconnect().remove();
  const me={at:firebase.database.ServerValue.TIMESTAMP,name:(typeof _user!=='undefined'&&_user&&_user.name)||'?',mode:(typeof _user!=='undefined'&&_user&&_user.mode)||'edit'};
  if(_presSec){ me.sec=_presSec; me.secAt=_presSecAt; }
  _presRef.set(me).catch(()=>{ /* the online names are cosmetic: the next heartbeat tries again */ });
}
// After a save, tell the others which sections this person just changed ("NAME ✎ SOC" next to the name for 20 seconds)
function presenceEditing(fields){
  if(!_presRef||!fields||!fields.length) return;
  _presSec=fieldLabels(fields); _presSecAt=firebase.database.ServerValue.TIMESTAMP;
  presenceWrite();
}

function setupPresence(){
  if(!fbReady) return;
  const key=fbKey(); if(!key||key===_presKey) return;
  // Stop listening to the old page's list and take this device off it
  if(_presListener&&_presKey){ fbDb.ref(`presence/${_presKey}`).off('value',_presListener); }
  if(_presRef){ _presRef.onDisconnect().cancel(); _presRef.remove().catch(()=>{ /* the online name clears itself when the connection drops */ }); }
  _presKey=key; _presSec=''; _presSecAt=0;
  _presRef=fbDb.ref(`presence/${key}/${_presId}`);
  presenceWrite();
  if(!_presConnWatch){    // back online after a drop: the server already removed this entry, so write it again
    _presConnWatch=true;
    fbDb.ref('.info/connected').on('value',s=>{ if(s.val()===true&&_presRef) presenceWrite(); });
  }
  _presListener=fbDb.ref(`presence/${key}`).on('value',snap=>{ _presData=snap.exists()?snap.val():{}; renderPresence(); });
}
function renderPresence(){
  const v=_presData||{}, now=Date.now();
  const list=[];
  Object.keys(v).forEach(id=>{
    const e=v[id]||{};
    if(!e.name){   // a broken entry with no name (left by an older version): never shown, and tidied away
      if(id!==_presId&&_presKey&&fbReady) fbDb.ref(`presence/${_presKey}/${id}`).remove().catch(()=>{ /* a stale online name is cleared by its owner or the next sweep */ });
      return;
    }
    list.push({id,name:cleanText(String(e.name)),mode:e.mode,sec:e.sec||'',secAt:e.secAt||0});
  });
  // names sorted alphabetically; the same person on 2 devices shown once; someone who saved a section in the last 20 s shows what it was
  const editing=l=>(l.id!==_presId && l.sec && now-l.secAt<20000) ? ' ✎ '+cleanText(String(l.sec)) : '';
  const label=l=>l.name+(l.mode==='view'?' (view)':'')+editing(l);
  const uniq=[...new Set(list.map(label))].sort();
  const people=new Set(list.map(l=>l.name)).size;              // how many different people, not devices
  const multi=people>1;
  const chip=document.getElementById('presence-chip');
  if(chip){
    chip.style.display='inline-block';
    const shown=uniq.slice(0,3).join(', ')+(uniq.length>3?` +${uniq.length-3}`:'');
    chip.textContent=multi?shown:'👁 Only you';
    if(multi && typeof document.createElement==='function'){ const d=document.createElement('span'); d.className='pres-dot'; chip.insertBefore(d,chip.firstChild); }   // a soft pulsing dot: others are here
    chip.classList.toggle('multi',multi);
    chip.title=multi?`Online now (${people}): ${uniq.join(', ')}`:'Only you are viewing';
  }
}
setInterval(()=>{ try{ renderPresence(); }catch(e){ /* the online names are cosmetic: the next tick redraws them */ } },5000);   // the "✎ section" note fades after 20 s

window.addEventListener('beforeunload',()=>{ if(_presRef) _presRef.remove().catch(()=>{ /* the page is closing: the dropped connection clears it anyway */ }); });


