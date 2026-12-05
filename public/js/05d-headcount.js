// Headcount maths: category normalising, fractional (part-shift) counting. Pure functions, covered by tests/logic.test.js.
// Split out of 05-render.js.

function normCat(pos){
  const p=pos.toUpperCase();
  if(p.includes('LAE B1')||p==='TECH B1') return 'LAE B1';
  if(p.includes('LAE B2')||p==='TECH B2') return 'LAE B2';
  if(p==='LAT') return 'LAT';
  if(p==='GL') return 'GL';
  return 'TECH';
}
// Slip shift (SS, 0600-1800 / 1800-0600) was dropped from 4 Dec 2026: from that date everyone works 0700-1900 / 1900-0700.
// Older dates keep the old times so past rosters still count the same. `iso` = 'YYYY-MM-DD'.
const SS_LAST_DATE='2026-12-03';
function slipShiftOn(iso){ return !iso || iso<=SS_LAST_DATE; }
function curRosterDate(){ return (document.getElementById('dp')||{}).value||''; }
function shiftStartHour(shType, iso){ const ss=slipShiftOn(iso); return shType==='NIGHT'?(ss?18:19):(ss?6:7); }

// Returns the fraction of the 12-hour shift a manual backup covers based on their RPT time.
// DAY shift = 0600-1800, NIGHT shift = 1800-0600. Returns 1 if no time set or time is invalid.
// Who counts for one team and category on this shift: own staff on shift, cross-shift backups and manual backups, each with
// _fraction set for a partial shift. Used by the summary page and by the server's manpower watch (lib/manpower.js), so both agree.
function staffOnShiftByCat(teamKey, cat, manualBk, shift){
  const xsBk = S.staff.filter(s=>s.isBackup&&isActive(effAvail(s)));
  const isOnShift = s => { const a=effAvail(s); if(a.st==='WORKING'||a.st==='BACKUP_SHIFT') return true; if(S.overrides[s.id]) return false; const raw=(s.schedVal||'').toUpperCase().trim(); return raw.startsWith(String(shift).toUpperCase()); };
  const own = S.staff.filter(s=>!s.isBackup&&effectiveDept(s)===teamKey&&s.category===cat&&isOnShift(s));
  const xs  = xsBk.filter(s=>effectiveDept(s)===teamKey&&s.category===cat);
  // A bounded window in the schedule cell (e.g. "(0000-0700)") counts as partial
  // headcount too, same as a manual backup's RPT range, not a full 1.
  own.forEach(s=>{ s._fraction=schedValFraction(s.schedVal); });
  xs.forEach(s=>{ s._fraction=schedValFraction(s.schedVal); });
  const mb  = (manualBk||[]).filter(b=>normCat(b.pos)===cat&&!b.mcEl);
  return [...own, ...xs, ...mb.map(b=>({id:'mb_'+b.name, shortName:b.name, fullName:b.name, desigCode:b.pos, acType:b.type||'', fleet:'', isManualBk:true, _bkTime:b.time||null, _fraction:bkFraction(b)}))];
}
// The Summary tab's HEADCOUNT table: each person 1, half-shift and flying-on-duty 0.5, a flight with a time window counts the
// part of the shift outside it. Acting GLs are left out (withoutActingGL).
function _isFlyDuty(s){ return s&&!s._manual&&/\(F\d\)/.test((s.schedVal||'').toUpperCase()); }
function summaryHeadcount(arr){
  return arr.reduce((t,st)=>{
    if(!st) return t+1;
    if(_isFlyDuty(st)&&/\(\d{4}-\d{4}\)/.test(st.schedVal||'')) return t+schedValFraction(st.schedVal); // flight with a time window: at work outside it
    return t+((effAvail(st)?.half||_isFlyDuty(st))?0.5:1);
  },0);
}
function withoutActingGL(arr){
  const gl=new Set(Object.values(S.actingGL||{}).filter(n=>n).map(n=>String(n).toUpperCase()));
  return arr.filter(s=>!gl.has((displayName(s)||'').toUpperCase()));
}
// Line Ops technicians: the TECH / L/O figure of the Summary tab's HEADCOUNT table (transfers to IRR etc. already taken off).
function loTechCount(shift){
  return Math.round(summaryHeadcount(withoutActingGL(staffOnShiftByCat('LO','TECH',(S.backups&&S.backups.lo)||[],shift)))*100)/100;
}
// Line Ops technicians moved to another team in this shift's plan: ["AMIR → IRR", ...] (for the manpower alert's reason).
function loTechTransfersOut(){
  return (S.transfers||[]).map(t=>{ const s=S.staff.find(x=>x.id===t.id); return s&&s.team==='LO'&&s.category==='TECH'&&t.toDept&&t.toDept!=='LO' ? displayName(s)+' → '+t.toDept : null; }).filter(Boolean);
}
// Where each person is allocated in the saved plan: display name -> ["MOJO", "SOC 9M-LRM", ...].
function allocationOf(){
  const m=new Map(), add=(n,what)=>{ n=String(n||'').trim(); if(!n) return; if(!m.has(n)) m.set(n,[]); m.get(n).push(what); };
  const r=S.roles||{};
  add(r.mocChaser,'MOC chaser');
  (r.mojo||[]).forEach(n=>add(n,'MOJO'));
  (r.wc||[]).forEach((w,i)=>{ add(w&&w.primary,'WC '+(i+1)); add(w&&w.asst,'WC '+(i+1)+' asst'); });
  (r.runners||[]).forEach(x=>add(x&&x.name,'Runner '+((x&&x.timing)||'')));
  (r.towerSlots||[]).forEach((t,i)=>{ add(t&&t.a,'Tower '+(i+1)); add(t&&t.b,'Tower '+(i+1)); add(t&&t.backup,'Tower '+(i+1)+' backup'); });
  Object.entries(S.actingGL||{}).forEach(([k,n])=>add(n,'Acting GL '+k.toUpperCase()));
  (S.soc||[]).forEach(x=>add(x&&x.name,'SOC '+((x&&x.flight)||'').trim()));
  (S.pdsc||[]).forEach(x=>add(x&&x.certifier,'PDSC '+((x&&x.reg)||'').trim()));
  // swaps and transfers made in the app are part of the plan too (Wilsent, 6 Dec 2026: TINA LO swapped with ROY IRR, then one goes MC)
  const byId=id=>(S.staff||[]).find(x=>x.id===id), nm=s=>s?displayName(s):'';
  (S.swaps||[]).forEach(w=>{ const a=byId(w&&w.id1), b=byId(w&&w.id2); if(!a||!b) return;
    add(nm(a),'swap with '+nm(b)+' ('+(a.team||'?')+'→'+(b.team||'?')+')'); add(nm(b),'swap with '+nm(a)+' ('+(b.team||'?')+'→'+(a.team||'?')+')'); });
  (S.transfers||[]).forEach(t=>{ const a=byId(t&&t.id); if(a&&t.toDept) add(nm(a),'transfer '+(a.team||'?')+'→'+t.toDept); });
  return m;
}

// Sum headcount for a staff list: each person counts 1, or their _fraction when they only cover
// part of the shift (manual backup RPT / bounded window / half-shift). People already assigned
// to a role (their displayName is in `assigned`) are excluded. Returns a tidy string: "6", "5.5", "5.42".
function sumHeadcount(list, assigned){
  let t=0;
  list.filter(s=>!assigned.has(displayName(s))).forEach(s=>{ t+=(s._fraction!==undefined)?s._fraction:1; });
  const r=Math.round(t*100)/100;
  return Number.isInteger(r)?String(r):r.toFixed(2).replace(/\.?0+$/,'');
}

// A manual backup's time field can be either:
//   "0800", single report time: reports late, stays till shift end
//   "1900-0100", bounded window: only present for this exact span
//                   (e.g. reports late AND leaves early), regardless of shift end
function isBkRange(time){ return /^\d{3,4}\s*-\s*\d{3,4}$/.test((time||'').trim()); }

function bkFraction(b){
  if(!b.time||b.mcEl) return 1;
  const shType=(document.getElementById('shift-sel')?.value||'DAY').toUpperCase();
  const startMin=shiftStartHour(shType,curRosterDate())*60;
  const endMin=startMin+720; // 12h shift window, in minutes-of-day (extends past 1440 for NIGHT)

  const rangeMatch=b.time.trim().match(/^(\d{3,4})\s*-\s*(\d{3,4})$/);
  if(rangeMatch){
    const toMin=t=>{ const s=t.padStart(4,'0'); return parseInt(s.slice(0,2),10)*60+parseInt(s.slice(2,4),10); };
    let from=toMin(rangeMatch[1]), to=toMin(rangeMatch[2]);
    if(shType==='NIGHT'){
      if(from<12*60) from+=24*60;   // after-midnight side of a night shift
      if(to<=12*60)  to+=24*60;
    }
    if(to<=from) to+=24*60; // window rolls past midnight (e.g. 1900-0100)
    const dur=Math.min(to,endMin)-Math.max(from,startMin);
    if(dur<=0) return 0;
    if(dur>=720) return 1;
    return Math.round(dur/720*100)/100;
  }

  // Single report time, reports late, stays till shift end
  const tStr=b.time.replace(/[^0-9]/g,'').padStart(4,'0');
  const rptH=parseInt(tStr.slice(0,2),10), rptM=parseInt(tStr.slice(2,4),10);
  if(isNaN(rptH)||isNaN(rptM)||rptH>23||rptM>59) return 1;
  let rptMin=rptH*60+rptM;
  if(shType==='NIGHT'&&rptMin<12*60) rptMin+=24*60; // after-midnight RPT on night shift
  const remaining=endMin-rptMin;
  if(remaining<=0) return 0;
  if(remaining>=720) return 1;
  return Math.round(remaining/720*100)/100;
}

// Own/cross-shift roster staff can also carry a bounded working window right in their
// schedule cell, e.g. "NIGHT (0000-0700)", meaning they're only actually present for
// that window, not the full 12h shift. Reuse bkFraction's range math by building the
// same synthetic {time:"HHMM-HHMM"} shape it already knows how to weigh.
function schedValFraction(schedVal){
  const raw=(schedVal||'').toUpperCase();
  if(/\(1\/2\)/.test(raw)) return 0.5;
  const m=raw.match(/\((\d{4})-(\d{4})\)/);
  if(!m) return 1;
  const f=bkFraction({time:`${m[1]}-${m[2]}`, mcEl:false});
  // A flight code with a window, e.g. "(F5) 805/806 SIN (1930-2230)": the window is when he is AWAY flying,
  // so he is at work for the rest of the shift (3h flight in a 12h shift = 0.75), not just for the window.
  if(/\(F\d\)/.test(raw)) return Math.round((1-f)*100)/100;
  return f;
}
