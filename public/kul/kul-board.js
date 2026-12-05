/* =========================================================================
   KUL Daily Movement & Bay Board, client-side pipeline
   Ported step-for-step from the Python reference implementation
   (kul_board.py), which itself follows Batik_KUL_Movement_System_Spec.md.
   Runs entirely in the browser: PDF text extraction via pdf.js, xlsx
   export via SheetJS. No data leaves the page.
   ========================================================================= */

const KUL = "KUL";

/* ---------------- regexes ---------------- */

const DASH_RULE_RE = /^-{5,}\s*$/;
const LEG_ANCHOR_RE = /(?=\d{2}\.\d{2}\s+[A-Z]{1,2}\d{1,4}[A-Z]?\b)/;
const LEG_LINE_RE = /(?<date>\d{2}\.\d{2})\s+(?<flight>[A-Z]{1,2}\d{1,4}[A-Z]?)\s+(?<dep>[A-Z]{3})\s+(?<arr>[A-Z]{3})\s+(?<etd>\d{4})\s+(?<eta>\d{4})\s+(?<reg>\d?[A-Z]{1,2}-[A-Z0-9]{2,5})\s*(?<ac>[A-Z0-9]{2,4})?\s*(?<pax>\d{1,3})?\s*(?<remarks>[A-Z][A-Z/ ]*)?/;
const LEG_LINE_RE_G = new RegExp(LEG_LINE_RE.source, "g");

const CHARTER_HEADER_RE = /^(?<reg>\d?[A-Z]{1,2}-[A-Z0-9]{2,5})\s*\//;
// Real charter flight numbers are printed with a space between the carrier
// code and the number ("ID 7282", "JT 160"), tolerate it, normalized out below.
const CHARTER_LEG_RE = /(?<flight>[A-Z]{2}\s?\d{2,4})\s+(?<orig>[A-Z]{3})\s+(?<orig_ts>\d{6})[A-Z]?\s+(?<dest>[A-Z]{3})\s+(?<dest_ts>\d{6})[A-Z]?/;

const BAY_TURN_RE = /ARR\s+(?<arr_flt>[A-Z]{1,2}\d{2,4})\s+DEP\s+(?<dep_flt>[A-Z]{1,2}\d{2,4})\s*-\s*(?<bay>.*?)\s*$/;
const BAY_ARR_NS_RE = /ARR\s+(?<arr_flt>[A-Z]{1,2}\d{2,4})\s+N\/S\s+KUL\s*-\s*(?<bay>.*?)\s*$/;
const BAY_DEP_NS_RE = /DEP\s+(?<flt>[A-Z]{1,2}\d{2,4})\s+N\/S\s+KUL\s*-\s*(?<bay>.*?)\s*$/;
const BAY_DEP_ONLY_RE = /^DEP\s+(?<flt>[A-Z]{1,2}\d{2,4})\s*-\s*(?<bay>.*?)\s*$/;
// Real headers vary: "9M-LFC", "9M - LRG", "9M, LRF", "PK- LUK (320) (FGS)", "9M-LCV (AIR BORNEO)".
const BAY_REG_HEADER_RE = /^(?<p>\d?[A-Z]{1,2})\s*[-–—]\s*(?<s>[A-Z0-9]{2,5})\s*(?:\([^)]*\)\s*)*$/;

/* ---------------- date helpers (UTC-based, DST-safe) ---------------- */

function toUTCDate(y, m, d) { return new Date(Date.UTC(y, m - 1, d)); }
function daysBetween(a, b) { return Math.round((b - a) / 86400000); }

function nearestYearFor(dd, mm, anchor) {
  const anchorDate = toUTCDate(anchor.y, anchor.m, anchor.d);
  let best = null, bestDiff = Infinity;
  for (const offset of [-1, 0, 1]) {
    const y = anchor.y + offset;
    const dt = toUTCDate(y, mm, dd);
    if (dt.getUTCMonth() + 1 !== mm || dt.getUTCDate() !== dd) continue;
    const diff = Math.abs(daysBetween(anchorDate, dt));
    if (diff <= 210 && diff < bestDiff) { best = { y, m: mm, d: dd }; bestDiff = diff; }
  }
  return best || { y: anchor.y, m: mm, d: dd };
}

function addDays(dateObj, n) {
  const dt = toUTCDate(dateObj.y, dateObj.m, dateObj.d);
  dt.setUTCDate(dt.getUTCDate() + n);
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
}

function dateISO(d) {
  if (!d) return "";
  return `${d.y}-${String(d.m).padStart(2, "0")}-${String(d.d).padStart(2, "0")}`;
}

function utcToMyt(hhmm, dateObj) {
  const total = parseInt(hhmm.slice(0, 2), 10) * 60 + parseInt(hhmm.slice(2), 10) + 8 * 60;
  const carry = Math.floor(total / 1440);
  const minOfDay = ((total % 1440) + 1440) % 1440;
  const hh = String(Math.floor(minOfDay / 60)).padStart(2, "0");
  const mm = String(minOfDay % 60).padStart(2, "0");
  return [hh + mm, addDays(dateObj, carry)];
}

/* ---------------- step 1, parse movement plan ---------------- */

function legFromMatch(g, rawLine, baseDate, source) {
  const dd = parseInt(g.date.slice(0, 2), 10);
  const mm = parseInt(g.date.slice(3, 5), 10);
  const depDate = nearestYearFor(dd, mm, baseDate);
  const etd = g.etd, eta = g.eta;
  let arrDate = depDate;
  if (parseInt(eta, 10) < parseInt(etd, 10)) arrDate = addDays(depDate, 1);
  return {
    reg: g.reg, flight: g.flight, dep: g.dep, arr: g.arr, ac: g.ac || "",
    etd, eta, depDate, arrDate,
    remarks: (g.remarks || "").trim(), source, rawLine,
  };
}

/* ---------------- per-tail sequence sanity check (mirrors check_sequence_anomalies) ---------------- */

const MIN_KUL_TURN_MIN = 30;
const MAX_FLIGHT_MIN = 20 * 60;

function legDtMs(d, hhmm) {
  return Date.UTC(d.y, d.m - 1, d.d) + (parseInt(hhmm.slice(0, 2), 10) * 60 + parseInt(hhmm.slice(2), 10)) * 60000;
}

function checkSequenceAnomalies(legs) {
  const out = [];
  const byReg = new Map();
  for (const l of legs) { if (!byReg.has(l.reg)) byReg.set(l.reg, []); byReg.get(l.reg).push(l); }
  for (const [reg, seq] of byReg) {
    const seen = new Map();
    seq.forEach((leg, i) => {
      const depMs = legDtMs(leg.depDate, leg.etd), arrMs = legDtMs(leg.arrDate, leg.eta);
      const mins = (arrMs - depMs) / 60000;
      const tag = `${reg} ${leg.flight} ${leg.dep}-${leg.arr}`;
      const raw = (leg.rawLine || "").trim();
      if (mins <= 0) out.push(`CHECK ${tag}: arrival is not after departure (ETD ${leg.etd} ETA ${leg.eta}) — [${raw}]`);
      else if (mins > MAX_FLIGHT_MIN) out.push(`CHECK ${tag}: flight time ${(mins / 60).toFixed(1)} h looks too long (ETD ${leg.etd} ETA ${leg.eta}) — [${raw}]`);
      const key = [leg.flight, leg.dep, leg.arr, dateISO(leg.depDate)].join("|");
      if (seen.has(key)) out.push(`CHECK ${reg}: flight ${leg.flight} on ${dateISO(leg.depDate)} is listed twice for the same sector — [${seen.get(key)}] / [${raw}]`);
      else seen.set(key, raw);
      if (i === 0) return;
      const prev = seq[i - 1];
      const prevArr = legDtMs(prev.arrDate, prev.eta);
      const pair = `[${(prev.rawLine || "").trim()}] then [${raw}]`;
      if (prev.arr !== leg.dep) out.push(`CHECK ${reg}: location break — ${prev.flight} arrives ${prev.arr} but ${leg.flight} departs ${leg.dep} — ${pair}`);
      else if (leg.dep === KUL) {
        const g = (depMs - prevArr) / 60000;
        if (g >= 0 && g < MIN_KUL_TURN_MIN) out.push(`CHECK ${reg}: only ${Math.round(g)} min on ground at KUL between ${prev.flight} and ${leg.flight} — ${pair}`);
      }
    });
  }
  return out;
}

function findNegativeTurnarounds(legs) {
  const byReg = new Map();
  for (const l of legs) { if (!byReg.has(l.reg)) byReg.set(l.reg, []); byReg.get(l.reg).push(l); }
  const found = [];
  for (const seq of byReg.values()) {
    for (let i = 1; i < seq.length; i++) {
      const prev = seq[i - 1], leg = seq[i];
      if (prev.arr !== leg.dep) continue;
      const depMs = legDtMs(leg.depDate, leg.etd);
      if (depMs < legDtMs(prev.arrDate, prev.eta)) found.push([depMs, leg.flight]);
    }
  }
  return found.sort((a, b) => a[0] - b[0]).map(x => x[1]);
}

function splitMergedLines(line) {
  const parts = line.split(LEG_ANCHOR_RE).map(s => s.trim()).filter(Boolean);
  return parts.length > 1 ? parts : [line];
}

// The charter section is never literally labelled "charter" in the real
// document, it's a series of dashed banners ("BATIK AIR(ID)", "SUPER AIR
// JET(IU)", "LION AIR JET(JT)") followed by "PK-XXX/CARRIER-TYPE/..." blocks.
// Detecting the boundary via the first PK-style header line is far more
// robust than matching any particular banner wording.
function findCharterStart(lines) {
  for (let i = 0; i < lines.length; i++) {
    if (CHARTER_HEADER_RE.test(lines[i].trim())) return i;
  }
  return -1;
}

function parseMovementPlan(text, baseDate) {
  const warnings = [];
  const lines = text.split(/\r?\n/).map(l => l.replace(/\s+$/, ""));
  const charterStart = findCharterStart(lines);
  const movementLines = charterStart >= 0 ? lines.slice(0, charterStart) : lines;

  const legs = [];
  const independentLegs = [];

  for (const rawLine of movementLines) {
    const trimmed = rawLine.trim();
    if (!trimmed || DASH_RULE_RE.test(trimmed)) continue;

    for (const m of rawLine.matchAll(LEG_LINE_RE_G)) {
      independentLegs.push(legFromMatch(m.groups, rawLine, baseDate, "movement"));
    }

    for (const subLine of splitMergedLines(rawLine)) {
      const m = subLine.match(LEG_LINE_RE);
      if (!m) continue;
      legs.push(legFromMatch(m.groups, subLine, baseDate, "movement"));
    }
  }

  const lastIdxByReg = new Map();
  legs.forEach((leg, idx) => {
    if (lastIdxByReg.has(leg.reg)) {
      const lastIdx = lastIdxByReg.get(leg.reg);
      if (idx !== lastIdx + 1) {
        warnings.push(`Registration ${leg.reg} reappears non-contiguously (leg index ${idx} after ${lastIdx}) — verify grouping is still correct.`);
      }
    }
    lastIdxByReg.set(leg.reg, idx);
  });

  return { legs, independentLegs, warnings };
}

/* ---------------- step 4, parse charter section ---------------- */

/* Charter aircraft that need FGS say so in the movement plan, as "REQ FGS" or "FGS": on the aircraft's header line
   ("PK-LAJ/ID-A320/C12/Y144 UPDATED REQ FGS"), or on a line of its own just under it, before its first flight
   (a PDF can break the line there). Returns those regs, e.g. ["PK-LAJ"]. */
const FGS_ONLY_LINE_RE = /^(?:(?:UPDATED|REQ)\s+)*FGS\.?$/;
function charterFgsRegs(text) {
  const lines = String(text || "").split(/\r?\n/).map(l => l.trim());
  const start = findCharterStart(lines), out = [];
  if (start < 0) return out;
  const add = reg => { if (reg && !out.includes(reg)) out.push(reg); };
  let cur = null, beforeFirstFlight = false;
  for (const line of lines.slice(start)) {
    if (!line) continue;
    const h = line.match(CHARTER_HEADER_RE);
    if (h) {
      cur = h.groups.reg; beforeFirstFlight = true;
      if (/\bFGS\b/.test(line.slice(h[0].length))) add(cur);
      continue;
    }
    if (cur && beforeFirstFlight && FGS_ONLY_LINE_RE.test(line.toUpperCase())) { add(cur); continue; }
    beforeFirstFlight = false;                                      // a flight line (or anything else) ends the header part
  }
  return out;
}

function parseCharterSection(text, baseDate) {
  const lines = text.split(/\r?\n/).map(l => l.replace(/\s+$/, ""));
  const charterStart = findCharterStart(lines);
  if (charterStart < 0) return [];

  const legs = [];
  let currentReg = null;

  for (const rawLine of lines.slice(charterStart)) {
    const stripped = rawLine.trim();
    if (!stripped || DASH_RULE_RE.test(stripped)) continue;

    const header = stripped.match(CHARTER_HEADER_RE);
    if (header) { currentReg = header.groups.reg; continue; }

    const m = stripped.match(CHARTER_LEG_RE);
    if (!m || currentReg === null) continue;

    const { orig, dest, orig_ts, dest_ts, flight } = m.groups;
    const oDD = parseInt(orig_ts.slice(0, 2), 10);
    const dDD = parseInt(dest_ts.slice(0, 2), 10);
    const oDate = nearestYearFor(oDD, baseDate.m, baseDate);
    const dDate = nearestYearFor(dDD, baseDate.m, baseDate);

    legs.push({
      reg: currentReg, flight: flight.replace(/\s+/g, ""),
      dep: orig, arr: dest,
      etd: orig_ts.slice(2, 6), eta: dest_ts.slice(2, 6),
      depDate: oDate, arrDate: dDate,
      remarks: "", source: "charter", rawLine: stripped,
    });
  }
  return legs;
}

/* ---------------- step 2, build KUL turnarounds ---------------- */

function groupByRegPreservingOrder(legs) {
  const order = [];
  const groups = new Map();
  for (const leg of legs) {
    if (!groups.has(leg.reg)) { groups.set(leg.reg, []); order.push(leg.reg); }
    groups.get(leg.reg).push(leg);
  }
  return { order, groups };
}

// Departure flights whose plan remarks carry EDTO are remarked PDSC on the board.
function pdscRemark(depLeg) { return /\bEDTO\b/i.test(depLeg.remarks || "") ? "PDSC" : null; }

function buildKulRows(legs) {
  const { order, groups } = groupByRegPreservingOrder(legs);
  const rows = [];
  for (const reg of order) {
    const tailLegs = groups.get(reg);
    const n = tailLegs.length;
    let i = 0;
    while (i < n) {
      const leg = tailLegs[i];
      if (leg.arr === KUL) {
        const nxt = (i + 1 < n) ? tailLegs[i + 1] : null;
        if (nxt && nxt.dep === KUL) {
          const [sta, arrDateMyt] = utcToMyt(leg.eta, leg.arrDate);
          const [std, depDateMyt] = utcToMyt(nxt.etd, nxt.depDate);
          rows.push({ reg, arrFlt: leg.flight, arrFrom: leg.dep, depTo: nxt.arr, depFlt: nxt.flight, sta, std, arrDate: arrDateMyt, depDate: depDateMyt, rowKind: "turnaround", bay: null, remark: pdscRemark(nxt) });
          i += 2; continue;
        } else {
          const [sta, arrDateMyt] = utcToMyt(leg.eta, leg.arrDate);
          rows.push({ reg, arrFlt: leg.flight, arrFrom: leg.dep, depTo: null, depFlt: null, sta, std: null, arrDate: arrDateMyt, depDate: null, rowKind: "arrival_only", bay: null });
          i += 1; continue;
        }
      } else if (leg.dep === KUL && (i === 0 || tailLegs[i - 1].arr !== KUL)) {
        const [std, depDateMyt] = utcToMyt(leg.etd, leg.depDate);
        rows.push({ reg, arrFlt: null, arrFrom: null, depTo: leg.arr, depFlt: leg.flight, sta: null, std, arrDate: null, depDate: depDateMyt, rowKind: "departure_only", bay: null, remark: pdscRemark(leg) });
        i += 1; continue;
      } else {
        i += 1;
      }
    }
  }
  return rows;
}

/* ---------------- day/night summary ----------------
   layover   = turnaround with (STD - STA) >  120 min
   transit   = turnaround with (STD - STA) <= 120 min
   nightstop = last location of the flight plan is KUL, i.e. an
               arrival_only row (arrival) or a departure_only row
               (departure that follows a stay from the previous night)
   Day window = 07:00-18:59 MYT, Night window = 19:00-06:59 MYT. */

function timeWindow(hhmm) {
  const h = parseInt(hhmm.slice(0, 2), 10);
  return (h >= 7 && h < 19) ? "day" : "night";
}

function toDateObj(d, hhmm) {
  return toUTCDate(d.y, d.m, d.d).getTime() + parseInt(hhmm.slice(0, 2), 10) * 3600000 + parseInt(hhmm.slice(2), 10) * 60000;
}

function computeSummary(rows) {
  const totalArr = rows.filter(r => r.arrFlt).length;
  const totalDep = rows.filter(r => r.depFlt).length;

  const layoverArr = { day: 0, night: 0 };
  const layoverDep = { day: 0, night: 0 };
  const nightstopArr = { day: 0, night: 0 };
  const nightstopDep = { day: 0, night: 0 };
  // Transit turnarounds get tallied on BOTH sides, by STA (so arrivals +
  // transit-by-arrival reconciles to totalArr per window) and by STD (so
  // departures + transit-by-departure reconciles to totalDep per window).
  // A handful straddle the 07:00/19:00 boundary (e.g. arrive 17:35, depart
  // 19:00), landing in different windows on each side, that's correct,
  // not a bug, and it's why the two numbers can differ.
  const transitByArr = { day: 0, night: 0 };
  const transitByDep = { day: 0, night: 0 };
  const boundaryCrossers = [];

  for (const r of rows) {
    if (r.rowKind === "turnaround") {
      const gapMin = (toDateObj(r.depDate, r.std) - toDateObj(r.arrDate, r.sta)) / 60000;
      if (gapMin > 120) {
        layoverArr[timeWindow(r.sta)]++;
        layoverDep[timeWindow(r.std)]++;
      } else {
        transitByArr[timeWindow(r.sta)]++;
        transitByDep[timeWindow(r.std)]++;
        if (timeWindow(r.sta) !== timeWindow(r.std)) boundaryCrossers.push(r);
      }
    } else if (r.rowKind === "arrival_only") {
      nightstopArr[timeWindow(r.sta)]++;
    } else if (r.rowKind === "departure_only") {
      nightstopDep[timeWindow(r.std)]++;
    }
  }

  const arrLayoverOrNightstop = { day: layoverArr.day + nightstopArr.day, night: layoverArr.night + nightstopArr.night };
  const depLayoverOrNightstop = { day: layoverDep.day + nightstopDep.day, night: layoverDep.night + nightstopDep.night };

  return {
    totalArr, totalDep, layoverArr, layoverDep, nightstopArr, nightstopDep,
    transitByArr, transitByDep, boundaryCrossers,
    arrLayoverOrNightstop, depLayoverOrNightstop,
    // Total arrivals/departures per 12-hour window = layover-or-nightstop +
    // transit (each side using its own arrival/departure time so totals
    // reconcile even across boundary-straddling transits).
    totalArrWindow: { day: arrLayoverOrNightstop.day + transitByArr.day, night: arrLayoverOrNightstop.night + transitByArr.night },
    totalDepWindow: { day: depLayoverOrNightstop.day + transitByDep.day, night: depLayoverOrNightstop.night + transitByDep.night },
  };
}

/* ---------------- step 5, parse bay allotment ---------------- */

const BAY_SIGNOFF_RE = /^(best|kind|warm|warmest)?\s*regards\b|^thanks?\b|^thank you\b|^cheers\b|^sent from my\b/i;
const BAY_CONTACT_RE = /@|www\.|https?:\/\/|\b(tel|fax|h\/p|hp|mobile|phone)\b\s*[:.]|\+\d{2,3}[\s-]?\d|\b\d{5}\s+[A-Za-z]|international airport|terminal building|previously operated as/i;
function parseBayAllotment(text, legs) {
  const legIndex = new Map();
  for (const leg of legs) {
    const key = leg.reg + "|" + leg.flight;
    if (!legIndex.has(key)) legIndex.set(key, leg);
  }

  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const records = [];
  let currentReg = null;

  for (const rawLine of lines) {
    if (DASH_RULE_RE.test(rawLine)) continue;
    // the email's sign-off ends the allotment: everything after it (name, phone, address) is the signature. On 5 Dec
    // 2026 a pasted email gave PK-LHY nineteen status lines like "Best Regards" and "Malaysia".
    if (BAY_SIGNOFF_RE.test(rawLine)) break;
    if (BAY_CONTACT_RE.test(rawLine)) continue;                 // a phone, fax, email, web or address line on its own

    const header = rawLine.match(BAY_REG_HEADER_RE);
    if (header) { currentReg = header.groups.p + "-" + header.groups.s; continue; }
    if (currentReg === null) continue;

    let m = rawLine.match(BAY_TURN_RE);
    if (m) {
      records.push({ reg: currentReg, arrFlt: m.groups.arr_flt, depFlt: m.groups.dep_flt, bay: m.groups.bay, status: null, rawLine, corrected: false });
      continue;
    }

    m = rawLine.match(BAY_ARR_NS_RE);
    if (m) {
      records.push({ reg: currentReg, arrFlt: m.groups.arr_flt, depFlt: null, bay: m.groups.bay, status: null, rawLine, corrected: false });
      continue;
    }

    m = rawLine.match(BAY_DEP_NS_RE);
    if (m) {
      const flt = m.groups.flt, bay = m.groups.bay;
      const leg = legIndex.get(currentReg + "|" + flt);
      if (leg && leg.arr === KUL && leg.dep !== KUL) {
        records.push({ reg: currentReg, arrFlt: flt, depFlt: null, bay, status: null, rawLine, corrected: true });
      } else {
        records.push({ reg: currentReg, arrFlt: null, depFlt: flt, bay, status: null, rawLine, corrected: false });
      }
      continue;
    }

    m = rawLine.match(BAY_DEP_ONLY_RE);
    if (m) {
      records.push({ reg: currentReg, arrFlt: null, depFlt: m.groups.flt, bay: m.groups.bay, status: null, rawLine, corrected: false });
      continue;
    }

    records.push({ reg: currentReg, arrFlt: null, depFlt: null, bay: null, status: rawLine, rawLine, corrected: false });
  }
  return records;
}

/* ---------------- step 6, merge bay into board ---------------- */

function mergeBayIntoBoard(rows, bayRecords) {
  const byDep = new Map();
  const byArr = new Map();
  for (const rec of bayRecords) {
    if (rec.depFlt) byDep.set(rec.reg + "|" + rec.depFlt, rec);
    if (rec.arrFlt) byArr.set(rec.reg + "|" + rec.arrFlt, rec);
  }

  const matched = new Set();
  for (const row of rows) {
    let rec = null;
    if (row.depFlt && byDep.has(row.reg + "|" + row.depFlt)) rec = byDep.get(row.reg + "|" + row.depFlt);
    else if (row.arrFlt && byArr.has(row.reg + "|" + row.arrFlt)) rec = byArr.get(row.reg + "|" + row.arrFlt);
    if (rec) { row.bay = rec.bay; matched.add(rec); }
  }

  // "AB OPS" / "SZB OPS" = tail is not in the KUL rotation: no bay expected.
  const notInKul = new Set(bayRecords.filter(r => r.status && /\b(AB|SZB)\s+OPS\b/.test(r.status)).map(r => r.reg));
  const unmatchedBoardRows = rows.filter(r => r.bay === null && !notInKul.has(r.reg));
  const unmatchedBayRecords = bayRecords.filter(r => !matched.has(r) && r.status === null);
  const statusRecords = bayRecords.filter(r => r.status !== null);

  return { unmatchedBoardRows, unmatchedBayRecords, statusRecords };
}

/* ---------------- EOB allocation (mirrors parse_eob_list / merge_eob_into_board) ---------------- */

const EOB_LINE_RE = /^(?<day>\d{1,2})[ -](?<mon>[A-Za-z]{3})[ -](?<year>\d{4})\s+(?:(?<reg>[A-Z]{3})\s+)?(?<flt>[A-Z]{1,2}\d{2,4})\s+(?<frm>[A-Z]{3})-(?<to>[A-Z]{3})\s+(?<t1>\d{4})-(?<t2>\d{4})\s*(?<rest>.*)$/;
const EOB_STAFF_RE = /^(?<id>[A-Z]\d{4,6})\s+(?<name>.+?)\s+(?:LAE|CRS|B1|B2)\b/;
const MONTHS_EOB = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 };

/* EOB names follow the roster, matched by the staff ID at the start of each EOB line:
     1. a nickname set on the roster (Firebase settings/nicknames, keyed by Staff ID; a backup card's key ends in _BK)
     2. else the short name the roster shows for that ID (the watcher's copy of the day's roster, settings/rosterSnap)
     3. else NOT FOUND: the PDF name stays, the row is flagged, and edit logins get a box to type a nickname for them.
        That nickname is saved to settings/nicknames, so the roster shows it too and the next build finds them. */
function normStaffId(id) { return String(id || "").toUpperCase().replace(/[^A-Z0-9]/g, ""); }
function nickIndex(nicks) {
  const idx = new Map();
  for (const [key, val] of Object.entries(nicks || {})) {
    const nick = String(val == null ? "" : val).trim();
    const bk = /_BK$/i.test(key), id = normStaffId(String(key).replace(/_BK$/i, ""));
    if (!nick || !id) continue;
    if (!bk || !idx.has(id)) idx.set(id, nick);          // the person's own nickname wins over one set on a backup card
  }
  return idx;
}

/* The roster's own rule for a short name (public/js/04-roster-parse.js shortify): drop MOHD/MUHAMMAD/NUR…, stop at
   BIN/BINTI/A/L…  "MOHD AMIR SYAMIM BIN ALI" → "AMIR SYAMIM". Used as the suggestion in the "add a nickname" box.
   tests/kul.test.js checks it gives the same answer as the roster's copy. */
function kulShortName(name) {
  const pre = new Set(["MOHD", "MUHAMMAD", "MUHAMAD", "MOHAMAD", "NUR", "WAN", "TENGKU", "SITI", "NURUL", "MOHD."]);
  const con = new Set(["BIN", "BINTI", "A/L", "A/P", "@"]);
  const words = String(name || "").split(/\s+/);
  const given = [];
  for (let i = 0; i < words.length; i++) {
    if (con.has(words[i])) break;
    if (!pre.has(words[i])) given.push(words[i]);
  }
  if (!given.length) return words[0] || name;
  return given.join(" ");
}

function parseEobList(text) {
  const records = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const m = line.match(EOB_LINE_RE);
    if (!m || !(m.groups.mon.toUpperCase() in MONTHS_EOB)) continue;
    const rest = m.groups.rest.trim();
    let name, staffId = null;
    if (rest.toUpperCase().startsWith("TBA")) name = "TBA";
    else {
      const sm = rest.match(EOB_STAFF_RE);
      name = sm ? sm.groups.name.trim() : rest.replace(/^[A-Z]\d{4,6}\s+/, "").trim();
      const idm = sm ? sm.groups.id : (rest.match(/^([A-Z]\d{4,6})\s+/) || [])[1];
      staffId = idm ? normStaffId(idm) : null;
    }
    records.push({
      date: { y: parseInt(m.groups.year, 10), m: MONTHS_EOB[m.groups.mon.toUpperCase()], d: parseInt(m.groups.day, 10) },
      reg: m.groups.reg ? "9M-" + m.groups.reg : null,
      flight: m.groups.flt, dep: m.groups.frm, arr: m.groups.to, timeDep: m.groups.t1, name, staffId, rawLine: line,
    });
  }
  return records;
}

/* ---------------- plan date from the PDF header (mirror detect_plan_date / date_box_note) ---------------- */
const PLAN_MON = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 };
function detectPlanDate(text) {
  const head = text.split(/\r?\n/).slice(0, 12).join(" ").toUpperCase();
  const m = head.match(/\b(\d{1,2})\s+(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z]*\s+(\d{4})\b/);
  if (!m) return null;
  const y = parseInt(m[3], 10), mo = PLAN_MON[m[2]], d = parseInt(m[1], 10);
  const t = toUTCDate(y, mo, d);
  if (t.getUTCMonth() + 1 !== mo || t.getUTCDate() !== d) return null;
  return { y, m: mo, d };
}
function dateBoxNote(text, baseDate) {
  const d = detectPlanDate(text);
  if (!d || dateISO(d) === dateISO(baseDate)) return null;
  const fmt = x => `${x.d} ${MON3[x.m - 1]} ${x.y}`;
  return `The date box says ${fmt(baseDate)} but the plan header says ${fmt(d)}: check the date.`;
}

/* ---------------- keep the base revision's order (mirror order_like_base) ---------------- */
function orderLikeBase(rows, baseRows) {
  const used = new Set(), pos = new Map();
  const tiers = [
    r => [r.reg, r.arrFlt, r.depFlt].join("|"),
    r => r.depFlt ? "dep|" + r.depFlt : null,
    r => r.arrFlt ? "arr|" + r.arrFlt : null,
  ];
  for (const tier of tiers) {
    const byKey = new Map();
    baseRows.forEach((b, i) => { const k = tier(b); if (!used.has(i) && k !== null) { if (!byKey.has(k)) byKey.set(k, []); byKey.get(k).push(i); } });
    rows.forEach((r, ri) => {
      const k = tier(r);
      if (pos.has(ri) || k === null) return;
      const cands = (byKey.get(k) || []).filter(i => !used.has(i));
      if (!cands.length) return;
      let best = cands[0];
      for (const i of cands) if (Math.abs(ri - i) < Math.abs(ri - best)) best = i;
      used.add(best); pos.set(ri, best);
    });
  }
  const baseKeys = baseRows.map(sortKeyStr);
  const retimed = [], newRows = [];
  const dd = d => d ? dateISO(d) : "";
  rows.forEach((r, ri) => {
    if (pos.has(ri)) {
      const b = baseRows[pos.get(ri)];
      if ([b.sta, b.std, dd(b.arrDate), dd(b.depDate)].join("|") !== [r.sta, r.std, dd(r.arrDate), dd(r.depDate)].join("|")) {
        const tm = x => `${x.sta || "-"}/${x.std || "-"}`;
        const sameTimes = b.sta === r.sta && b.std === r.std;
        retimed.push(`${r.depFlt || r.arrFlt} ${tm(b)} -> ${tm(r)}` + (sameTimes ? " (date changed)" : ""));
      }
    } else {
      const k = sortKeyStr(r);
      pos.set(ri, baseKeys.filter(bk => bk <= k).length - 0.5);
      newRows.push(r.depFlt || r.arrFlt);
    }
  });
  const order = rows.map((r, ri) => ri).sort((a, b) => (pos.get(a) - pos.get(b)) || sortKeyStr(rows[a]).localeCompare(sortKeyStr(rows[b])) || (a - b));
  const dropped = baseRows.map((b, i) => used.has(i) ? null : (b.depFlt || b.arrFlt)).filter(x => x !== null);
  // Display rows: the same rows plus a greyed CANCELLED copy of every base row that is gone, at its base position.
  const items = rows.map((r, ri) => ({ p: pos.get(ri), t: 0, i: ri, row: r }));
  baseRows.forEach((b, i) => { if (!used.has(i)) items.push({ p: i, t: 1, i, row: { ...b, cancelled: true, remark: "CANCELLED", bay: null, eob: null, arrCarried: false } }); });
  items.sort((a, b) => (a.p - b.p) || (a.t - b.t) || (a.i - b.i));
  return { rows: order.map(i => rows[i]), display: items.map(x => x.row), notes: { kept: used.size, retimed, new: newRows, dropped } };
}

/* ---------------- SOC list (mirror parse_soc_list / merge_soc_into_board) ---------------- */

// Station read in "(PEN)": a misread digit is put back to its letter (5ZB -> SZB, K0L -> KOL), and a near-KUL read
// (KUI, KOL) is KUL. Anything else 3 long is an outstation. On 5 Dec 2026 "(5ZB)" fell through as KUL and an SZB SOC
// was offered a place on the KUL board.
function socStation(s) {
  if (!s) return null;
  const t = s.toUpperCase().replace(/5/g, "S").replace(/0/g, "O").replace(/1/g, "I").replace(/8/g, "B").replace(/2/g, "Z");   // S2B -> SZB (6 Dec 2026)
  return /^(K[UVO][LI]|K.L|KU.|.UL)$/.test(t) ? KUL : t;
}

function parseSocList(text) {
  const out = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim().toUpperCase();
    if (!line || !/\bSOC\b/.test(line)) continue;
    const rm = line.match(/\b(9M|PK)-?([A-Z]{3})\b/);
    if (!rm) continue;
    const sm = line.match(/\(([A-Z0-9]{3})\)/);
    const tm = line.match(/\b(\d{2}):?(\d{2})\s*[-\u2013\u2014]\s*(\d{2}):?(\d{2})\b/);
    let start = null, end = null;
    if (tm) {
      const [h1, m1, h2, m2] = tm.slice(1, 5).map(Number);
      if (h1 < 24 && h2 <= 24 && m1 < 60 && m2 < 60) {
        start = h1 * 60 + m1; end = h2 * 60 + m2;
        if (end <= start) end += 1440;
      }
    }
    const dm = tm ? line.slice(tm.index + tm[0].length).match(/\bD([0-2])\b/) : null;
    const am = line.match(/\bAFTER\s+([A-Z]{2}\d{2,4})\b/);
    out.push({ reg: rm[1] + "-" + rm[2], station: sm ? socStation(sm[1]) : KUL, start, end, day: dm ? parseInt(dm[1], 10) : null, after: am ? am[1] : null, raw: raw.trim() });
  }
  return out;
}

function socDayMin(d) { return Date.UTC(d.y, d.m - 1, d.d) / 60000; }
function socHm(m) { return String(Math.floor(m / 60) % 24).padStart(2, "0") + String(m % 60).padStart(2, "0"); }

const SOC_GROUND_MIN = 160; // an SOC needs 2 h 40 min on the ground at KUL (Wilsent, 5 Dec 2026)

// Where an SOC could go when the rules could not place it, or it does not fit where it went: each KUL ground stop of
// that aircraft on the board (arrival to the next departure, before its first departure, after its last arrival).
// The charted time is kept when it fits the stop; otherwise the SOC starts at the arrival (or ends at the departure
// when there is no arrival) and lasts 2 h 40. Stops of at least 2 h 40 come first, nearest the charted time.
// Each option is a ready line for the SOC list box: picking it replaces the old line and builds again.
function socSuggestions(rec, rows, base) {
  const hhmm = s => parseInt(s.slice(0, 2), 10) * 60 + parseInt(s.slice(2, 4), 10);
  const at = (d, t) => (d && t ? socDayMin(d) - base + hhmm(t) : null);
  const s0 = (rec.day || 0) * 1440 + rec.start, dur = rec.end - rec.start;
  const hm = m => `${socHm(m)}${m >= 1440 ? " (+1)" : ""}`;
  const len = m => `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}`;
  const opts = [];
  for (const r of rows.filter(x => x.reg === rec.reg && !x.cancelled)) {
    const a = r.arrCarried ? at(r.carriedArrDate, r.carriedSta) : at(r.arrDate, r.sta), d = at(r.depDate, r.std);
    const arrFlt = r.arrCarried ? r.carriedArrFlt : r.arrFlt; // an arrival carried over from yesterday (*) counts as landed
    if (a === null && d === null) continue;
    if (a !== null && d !== null && d <= a) continue; // departs before it lands: no stop
    const from = a === null ? -Infinity : a, to = d === null ? Infinity : d;
    let st, en;
    if (s0 >= from && s0 + dur <= to) { st = s0; en = s0 + dur; }
    else { st = a !== null ? Math.max(from, Math.min(s0, to - SOC_GROUND_MIN)) : to - SOC_GROUND_MIN; en = st + SOC_GROUND_MIN; }
    const day = Math.floor(st / 1440);
    if (day < 0 || day > 2) continue;
    const ground = to - from, fits = ground >= SOC_GROUND_MIN && en <= to;
    const where = a === null ? `before ${r.depFlt} departs ${hm(d)}` : d === null ? `after ${arrFlt} lands ${hm(a)}, no departure after it` : `after ${arrFlt} lands ${hm(a)}, ${r.depFlt} departs ${hm(d)}`;
    opts.push({
      line: `${rec.reg} SOC ${socHm(st)}-${socHm(en)} D${day}${a !== null && r.arrFlt ? " AFTER " + r.arrFlt : ""}`, // a carried (*) arrival is not on the row, so no AFTER: placed by time
      label: `SOC ${hm(st)}-${hm(en)}, ${where}` + (Number.isFinite(ground) ? ` (${len(ground)} on ground${ground < SOC_GROUND_MIN ? ", less than 2h40" : ""})` : ""),
      fits, gap: Math.abs(st - s0),
    });
  }
  opts.sort((x, y) => (y.fits - x.fits) || x.gap - y.gap);
  return opts.slice(0, 4).map(({ line, label, fits }) => ({ line, label, fits }));
}

function mergeSocIntoBoard(rows, socRecords, baseDate) {
  const notes = { attached: 0, kulTotal: 0, otherStation: 0, unmatched: [], offGround: [], notWritten: [], noTime: [], fltMissing: [], pick: [] };
  const base = socDayMin(baseDate);
  const hhmm = s => parseInt(s.slice(0, 2), 10) * 60 + parseInt(s.slice(2, 4), 10);
  for (const rec of socRecords) {
    if (rec.station !== KUL) { notes.otherStation++; continue; }
    notes.kulTotal++;
    const cands = rows.filter(r => r.reg === rec.reg);
    if (!cands.length) { notes.unmatched.push(rec.reg); notes.pick.push({ reg: rec.reg, raw: rec.raw, why: "this aircraft is not on today's KUL board", options: [] }); continue; }
    let target, text;
    if (rec.start === null) {
      if (cands.length === 1) { target = cands[0]; text = "SOC"; }
      else { notes.noTime.push(rec.reg); continue; }
    } else {
      text = `SOC ${socHm(rec.start)}-${socHm(rec.end)}`;
      // The SOC belongs to the arrival it is plotted after: the latest arrival at or just before the SOC start,
      // on an aircraft that has not left again before the SOC begins. An aircraft already at KUL when the board
      // starts (departure-only row) takes the SOC on its next departure.
      let best = null;
      const byFlt = rec.after ? cands.filter(r => r.arrFlt === rec.after) : [];
      if (rec.after && !byFlt.length) notes.fltMissing.push(`${rec.reg} after ${rec.after}`);
      for (const r of (byFlt.length ? byFlt : cands)) {
        const aMin = (r.arrDate && r.sta) ? socDayMin(r.arrDate) - base + hhmm(r.sta) : null;
        const dMin = (r.depDate && r.std) ? socDayMin(r.depDate) - base + hhmm(r.std) : null;
        for (const k of (rec.day !== null && rec.day !== undefined ? [rec.day] : [0, 1])) {
          const s0 = k * 1440 + rec.start, s1 = k * 1440 + rec.end;
          let key;
          if (byFlt.length && aMin !== null) key = [0, Math.abs(s0 - aMin), k]; // the chart names the arrival: flight number decides
          else if (aMin !== null && aMin <= s0 + 30 && (dMin === null || dMin >= s0 || dMin < aMin)) key = [0, s0 - aMin, k];
          else if (aMin === null && dMin !== null && dMin >= s0) key = [1, dMin - s0, k];
          else continue;
          if (!best || key[0] < best.key[0] || (key[0] === best.key[0] && (key[1] < best.key[1] || (key[1] === best.key[1] && key[2] < best.key[2])))) best = { key, r, dMin, s1, aMin, s0 };
        }
      }
      if (!best) {
        notes.notWritten.push(`${rec.reg} ${socHm(rec.start)}-${socHm(rec.end)}`);
        notes.pick.push({ reg: rec.reg, raw: rec.raw, why: "no arrival on the board for it to follow", options: socSuggestions(rec, rows, base) });
        continue;
      }
      target = best.r;
      const before = notes.offGround.length;
      if (byFlt.length && best.aMin !== null && Math.abs(best.s0 - best.aMin) > 180) notes.offGround.push(`${rec.reg} ${socHm(rec.start)}-${socHm(rec.end)} (after ${rec.after}, but its arrival time on the board is ${Math.abs(best.s0 - best.aMin)} min away from the SOC start)`);
      else if (best.aMin !== null && best.s0 < best.aMin) notes.offGround.push(`${rec.reg} ${socHm(rec.start)}-${socHm(rec.end)} (starts ${best.aMin - best.s0} min before the arrival time on the board)`);
      if (best.dMin !== null && (best.aMin === null || best.dMin >= best.aMin) && best.s1 > best.dMin + 5) notes.offGround.push(`${rec.reg} ${socHm(rec.start)}-${socHm(rec.end)} (runs past the departure)`);
      else if (best.dMin !== null && best.aMin !== null && best.dMin > best.aMin && best.dMin - best.aMin < SOC_GROUND_MIN) notes.offGround.push(`${rec.reg} ${socHm(rec.start)}-${socHm(rec.end)} (only ${best.dMin - best.aMin} min on the ground, an SOC needs 2h40)`);
      if (notes.offGround.length > before) {
        const opts = socSuggestions(rec, rows, base).filter(o => o.line.replace(/\s+AFTER\s+\S+$/, "") !== rec.raw.toUpperCase().replace(/\s+AFTER\s+\S+$/, ""));
        notes.pick.push({ reg: rec.reg, raw: rec.raw, why: notes.offGround[notes.offGround.length - 1].replace(/^\S+ \S+ \((.*)\)$/, "$1"), options: opts });
      }
    }
    target.remark = target.remark ? `${target.remark} / ${text}` : text;
    notes.attached++;
  }
  return notes;
}


/* ---------------- SOC from an MCC chart screenshot ---------------- */
/* Pixel work (no OCR): finds the pink SOC boxes, the aircraft rows and the time scale.
   img = { data: RGBA array, width, height }. Time scale: the dark-red vertical lines are UTC
   midnight = 08:00 KUL, 24 h apart. */

function socGeometry(img) {
  const W = img.width, H = img.height, d = img.data;
  const px = (x, y) => (y * W + x) * 4;
  const gray = (x, y) => { const i = px(x, y); return Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]); };

  // 1) UTC-midnight lines: dark red (83,19,20). The match is loose on purpose: a picture sent through WhatsApp is
  // compressed again and the red shifts (one of two lines was missed on 5 Dec 2026, which put every time out).
  const lineCols = [];
  for (let x = 0; x < W; x++) {
    let n = 0;
    for (let y = 0; y < H; y++) {
      const i = px(x, y), r = d[i], g = d[i + 1], b = d[i + 2];
      if (Math.abs(r - 83) < 32 && g < 50 && b < 50 && r - g > 35 && r - b > 35) n++;
    }
    if (n / H > 0.25) lineCols.push(x);
  }
  const lines = [];
  for (const x of lineCols) {
    if (lines.length && x - lines[lines.length - 1][lines[lines.length - 1].length - 1] <= 2) lines[lines.length - 1].push(x);
    else lines.push([x]);
  }
  const lineX = lines.map(a => a.reduce((s, v) => s + v, 0) / a.length);

  // 1b) hour width from the thin grey hour lines (one every hour), so the scale is known even with one red line.
  // A grid column is a dark grey pixel with lighter pixels 2 px either side, on at least a fifth of the rows.
  const gridX = [];
  for (let x = SOC_CHART_LEFT; x < W - 2; x++) {
    let n = 0;
    for (let y = 0; y < H; y++) {
      const i = px(x, y), r = d[i], g = d[i + 1], b = d[i + 2];
      if (Math.max(r, g, b) - Math.min(r, g, b) > 24 || r < 90 || r > 200) continue;
      const l = d[px(x - 2, y)], rr = d[px(x + 2, y)];
      if (l - r > 30 && rr - r > 30) n++;
    }
    if (n / H > 0.2 && !(gridX.length && x - gridX[gridX.length - 1] <= 2)) gridX.push(x);
  }
  let pxPerHour = null;
  if (gridX.length >= 4) {
    const gaps = gridX.slice(1).map((x, i) => x - gridX[i]).sort((a, b) => a - b);
    const g0 = gaps[Math.floor(gaps.length / 2)];
    if (g0 >= 12 && g0 <= 80) {
      // spread the estimate over the whole width: (last - first) / number of hours between them
      const span = gridX[gridX.length - 1] - gridX[0];
      pxPerHour = span / Math.round(span / g0);
    }
  }
  // 1c) only one red line found: add the ones 24 h either side that fall inside the chart, so lineX[0] is always the
  // first UTC midnight on the chart (08:00 KUL on the board day).
  if (lineX.length === 1 && pxPerHour) {
    const day = 24 * pxPerHour;
    while (lineX[0] - day >= SOC_CHART_LEFT) lineX.unshift(lineX[0] - day);
    while (lineX[lineX.length - 1] + day < W) lineX.push(lineX[lineX.length - 1] + day);
  }

  // 2) aircraft rows: thin dark separator lines in the label column (x 4..45)
  const gcol = [];
  for (let y = 0; y < H; y++) { const r = []; for (let x = 4; x < 46; x++) r.push(gray(x, y)); gcol.push(r); }
  const med = arr => { const s = arr.slice().sort((a, b) => a - b); const n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
  const sepYs = [];
  for (let y = 8; y < H - 8; y++) {
    let hit = 0;
    for (let c = 0; c < 42; c++) {
      const nb = [];
      for (let k = -7; k <= -3; k++) nb.push(gcol[y + k][c]);
      for (let k = 3; k <= 7; k++) nb.push(gcol[y + k][c]);
      if (med(nb) - gcol[y][c] > 12) hit++;
    }
    if (hit / 42 > 0.95) sepYs.push(y);
  }
  const seps = [];
  for (const y of sepYs) {
    if (seps.length && y - seps[seps.length - 1][1] <= 2) seps[seps.length - 1][1] = y; else seps.push([y, y]);
  }
  const bands = [];
  if (seps.length && seps[0][0] >= 20) bands.push({ y0: 0, y1: seps[0][0] }); // cropped picture: first row has no line above it
  for (let i = 0; i < seps.length; i++) {
    const y0 = seps[i][1] + 1, y1 = i + 1 < seps.length ? seps[i + 1][0] : H;
    if (y1 - y0 >= 20) bands.push({ y0, y1 });
  }

  // 3) pink boxes: fill colour ~(254,205,206); close 5x5 then connected components
  const mask = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = px(x, y), r = d[i], g = d[i + 1], b = d[i + 2];
    if (r > 235 && g > 190 && g < 225 && b > 190 && b < 225 && Math.abs(g - b) < 14) mask[y * W + x] = 1;
  }
  const filt = (src, isMax) => { // 5x5 max (dilate) / min (erode), separable
    const tmp = new Uint8Array(W * H), out = new Uint8Array(W * H), edge = isMax ? 0 : 1;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let v = isMax ? 0 : 1;
      for (let k = -2; k <= 2; k++) { const xx = x + k, s = (xx < 0 || xx >= W) ? edge : src[y * W + xx]; v = isMax ? Math.max(v, s) : Math.min(v, s); }
      tmp[y * W + x] = v;
    }
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let v = isMax ? 0 : 1;
      for (let k = -2; k <= 2; k++) { const yy = y + k, s = (yy < 0 || yy >= H) ? edge : tmp[yy * W + x]; v = isMax ? Math.max(v, s) : Math.min(v, s); }
      out[y * W + x] = v;
    }
    return out;
  };
  const closed = filt(filt(mask, true), false);
  // never join pink boxes across a row line: two SOCs one above the other on neighbouring aircraft (9M-LFG over
  // 9M-LFJ, 5 Dec 2026) were read as one box
  for (const [a, b] of seps) for (let y = Math.max(0, a - 1); y <= Math.min(H - 1, b + 1); y++) closed.fill(0, y * W, (y + 1) * W);
  const seen = new Uint8Array(W * H), boxes = [];
  for (let s = 0; s < W * H; s++) {
    if (!closed[s] || seen[s]) continue;
    let minx = W, maxx = 0, miny = H, maxy = 0, area = 0;
    const stack = [s]; seen[s] = 1;
    while (stack.length) {
      const p = stack.pop(), x = p % W, y = (p - x) / W;
      area++; if (x < minx) minx = x; if (x > maxx) maxx = x; if (y < miny) miny = y; if (y > maxy) maxy = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
        const q = yy * W + xx;
        if (closed[q] && !seen[q]) { seen[q] = 1; stack.push(q); }
      }
    }
    const w = maxx - minx + 1, h = maxy - miny + 1;
    // Size limits follow the chart's scale (6 Dec 2026): the limits were fixed pixels tuned on screenshots at about
    // 30 px per hour, so a smaller screenshot (25 px per hour) had every SOC box come out just under them and the
    // reader said "No pink SOC boxes found". A real box is a solid block (at least 0.6 of its rectangle is pink); the
    // red date text in the header makes pinkish smudges that are under 0.52, so that is what tells them apart now.
    const k = pxPerHour ? Math.min(1.6, Math.max(0.5, pxPerHour / 29.7)) : 1;
    if (area > 800 * k * k && w > 45 * k && h > 15 * k && area / (w * h) >= 0.6) boxes.push({ x: minx, y: miny, w, h });
  }
  boxes.sort((a, b) => a.y - b.y || a.x - b.x);
  return { lineX, bands, boxes, pxPerHour, inferredLines: lines.length === 1 && lineX.length > 1 };
}
const SOC_CHART_LEFT = 154; // the chart starts right of the yellow/blue aircraft-name column

// Flight bars (blue/orange/purple blobs) in the chart: saturated colour, opened 3x3, connected components.
function socBars(img) {
  const W = img.width, H = img.height, d = img.data;
  const mask = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 156; x < W; x++) {
    const i = (y * W + x) * 4, r = d[i], g = d[i + 1], b = d[i + 2];
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (mx > 100 && mx > 0 && (mx - mn) / mx * 255 > 80) mask[y * W + x] = 1;
  }
  const filt3 = (src, isMax) => {
    const tmp = new Uint8Array(W * H), out = new Uint8Array(W * H), edge = isMax ? 0 : 1;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let v = isMax ? 0 : 1;
      for (let k = -1; k <= 1; k++) { const xx = x + k, s = (xx < 0 || xx >= W) ? edge : src[y * W + xx]; v = isMax ? Math.max(v, s) : Math.min(v, s); }
      tmp[y * W + x] = v;
    }
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let v = isMax ? 0 : 1;
      for (let k = -1; k <= 1; k++) { const yy = y + k, s = (yy < 0 || yy >= H) ? edge : tmp[yy * W + x]; v = isMax ? Math.max(v, s) : Math.min(v, s); }
      out[y * W + x] = v;
    }
    return out;
  };
  const opened = filt3(filt3(mask, false), true);
  const seen = new Uint8Array(W * H), out = [];
  for (let s = 0; s < W * H; s++) {
    if (!opened[s] || seen[s]) continue;
    let minx = W, maxx = 0, miny = H, maxy = 0;
    const stack = [s]; seen[s] = 1;
    while (stack.length) {
      const p = stack.pop(), x = p % W, y = (p - x) / W;
      if (x < minx) minx = x; if (x > maxx) maxx = x; if (y < miny) miny = y; if (y > maxy) maxy = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
        const q = yy * W + xx;
        if (opened[q] && !seen[q]) { seen[q] = 1; stack.push(q); }
      }
    }
    const w = maxx - minx + 1, h = maxy - miny + 1;
    if (w > 17 && h > 14 && h < 34) out.push({ x: minx, y: miny, w, h }); // short sectors are drawn ~25 px wide ("PEN OD")
  }
  return out.sort((a, b) => a.y - b.y || a.x - b.x);
}

// What a flight bar says: { flight: "OD631" } for an arrival with its number, { origin: "SBW" } for an arrival whose
// number is not printed (short bar "SBW OD"), { departure: true } for a bar from KUL, { other: true } for a purple
// MTCE box, {} when it cannot be read.
function socBarRead(text) {
  const f = socArrivalFlight(text);
  if (f) return { flight: f };
  const c = text.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (/M[TI1]CE|^B\d{5}/.test(c)) return { other: true }; // a purple maintenance box, not a flight
  if (/KULOD/.test(c)) return { departure: true };
  const m = c.match(/([A-Z]{3})OD(?!\d)/);
  return m ? { origin: m[1] } : {};
}

// "PEN OD 2103 KUL" read from a bar -> flight if it is an ARRIVAL into KUL (origin is not KUL), else null
function socArrivalFlight(text) {
  const c = text.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const m = c.match(/([A-Z0-9]{3})OD(\d{2,4})(KUL)?/); // origin may carry a misread letter, e.g. 5YX
  if (!m || m[1] === KUL) return null;
  return "OD" + m[2];
}

// KUL minutes-of-day (0..1439) for an x position, given the midnight lines
function socXToMinutes(x, geo, assumedPxPerHour) {
  const pxh = geo.lineX.length >= 2 ? (geo.lineX[1] - geo.lineX[0]) / 24 : (geo.pxPerHour || assumedPxPerHour);
  return 480 + (x - geo.lineX[0]) / pxh * 60;
}

// Crop -> 3x bilinear upscale -> grey -> Otsu black/white -> 10px white border. Returns {data(grey 0/255), width, height}.
// A smaller screenshot gets a bigger upscale (S), so the letters reach the reader at the same size (6 Dec 2026).
function socPrep(img, x0, y0, x1, y1, darkText, S = 3) {
  const W = img.width, d = img.data, P = 10;
  x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(img.width, x1); y1 = Math.min(img.height, y1);
  const cw = x1 - x0, ch = y1 - y0, ow = cw * S, oh = ch * S;
  const g = (x, y) => { const i = ((y0 + y) * W + (x0 + x)) * 4; return darkText ? Math.max(d[i], d[i + 1], d[i + 2]) : 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; };
  const gray = new Float32Array(ow * oh);
  for (let y = 0; y < oh; y++) for (let x = 0; x < ow; x++) {
    const fx = Math.min(cw - 1, Math.max(0, (x + 0.5) / S - 0.5)), fy = Math.min(ch - 1, Math.max(0, (y + 0.5) / S - 0.5));
    const ix = Math.floor(fx), iy = Math.floor(fy), ax = fx - ix, ay = fy - iy;
    const ix2 = Math.min(cw - 1, ix + 1), iy2 = Math.min(ch - 1, iy + 1);
    gray[y * ow + x] = g(ix, iy) * (1 - ax) * (1 - ay) + g(ix2, iy) * ax * (1 - ay) + g(ix, iy2) * (1 - ax) * ay + g(ix2, iy2) * ax * ay;
  }
  const hist = new Array(256).fill(0);
  for (const v of gray) hist[Math.max(0, Math.min(255, Math.round(v)))]++;
  const total = gray.length; let sum = 0; for (let t = 0; t < 256; t++) sum += t * hist[t];
  let sB = 0, wB = 0, best = -1, thr = darkText ? (typeof darkText === "number" ? darkText : 120) : 127;
  if (!darkText) {
  for (let t = 0; t < 256; t++) {
    wB += hist[t]; if (!wB) continue; const wF = total - wB; if (!wF) break;
    sB += t * hist[t]; const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) * (mB - mF);
    if (v > best) { best = v; thr = t; }
  }
  }
  const W2 = ow + 2 * P, H2 = oh + 2 * P, out = new Uint8ClampedArray(W2 * H2).fill(255);
  for (let y = 0; y < oh; y++) for (let x = 0; x < ow; x++) out[(y + P) * W2 + x + P] = Math.round(gray[y * ow + x]) > thr ? 255 : 0;
  return { data: out, width: W2, height: H2 };
}

const SOC_LABEL_CHARS = "9MPKLRQVCZDFHNUGEBSTAWXYJ-0123456789/";
const SOC_BOX_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789() ";

// ocrFn(prepImage, whitelist) -> Promise<string>
async function socReadChart(img, ocrFn, assumedPxPerHour = 33.58) {
  const geo = socGeometry(img);
  const warn = [], socs = [];
  if (!geo.lineX.length) { warn.push("No UTC-midnight line (dark red vertical line) found in the picture, so times cannot be read. Include at least one in the screenshot."); return { socs, warn }; }
  if (geo.lineX.length === 1) warn.push(geo.pxPerHour ? "Only one UTC-midnight line is visible: the hour width was measured from the grid lines. Check the times against MCC." : "Only one UTC-midnight line is visible and the grid lines could not be measured, so the standard chart zoom was assumed. Include both red lines for exact times.");
  if (geo.inferredLines) warn.push("Only one UTC-midnight line was seen; the other was placed 24 h away using the grid lines. Check the times against MCC.");
  if (!geo.boxes.length) { warn.push("No pink SOC boxes found in the picture."); return { socs, warn }; }
  // letters on a smaller screenshot are smaller: enlarge them more before reading (25 px per hour -> 4x instead of 3x)
  const S = geo.pxPerHour && geo.pxPerHour < 27.5 ? 4 : 3;
  const regs = [];
  for (const b of geo.bands) {
    let reg = null;
    for (const hgt of [30, 46]) { // short crop first: some rows have a second text line under the name
      const t = (await ocrFn(socPrep(img, 2, b.y0, 152, Math.min(b.y1, b.y0 + hgt), false, S), SOC_LABEL_CHARS)).toUpperCase();
      const m = t.match(/(9M|PK)-?([A-Z]{3})/) || t.match(/\b[A-Z0-9]M-([A-Z]{3})\b/); // second form: a misread 9
      if (m) { reg = m.length === 3 ? m[1] + "-" + m[2] : "9M-" + m[1]; break; }
    }
    regs.push(reg);
  }
  const allBars = socBars(img);
  const r5 = v => Math.round(v / 5) * 5;
  const hm = v => { const m = ((r5(v) % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, "0") + String(m % 60).padStart(2, "0"); };
  for (const bx of geo.boxes) {
    const cy = bx.y + bx.h / 2;
    const bi = geo.bands.findIndex(b => cy >= b.y0 && cy < b.y1);
    const reg = bi >= 0 ? regs[bi] : null;
    const txt = (await ocrFn(socPrep(img, bx.x + 1, bx.y + 1, bx.x + bx.w - 1, bx.y + bx.h - 1, false, S), SOC_BOX_CHARS)).toUpperCase();
    const where = `box at x=${bx.x}, y=${bx.y}`;
    // Every pink box on the MCC chart is an SOC (Wilsent, 5 Dec 2026), so the box colour decides and the text is read
    // only for the station. The text reader often misreads the word SOC itself (03C, S44, SHE...).
    const sm = txt.match(/\(([A-Z0-9]{3})\)/);
    const station = socStation(sm ? sm[1] : null); // 5ZB -> SZB, KUI -> KUL
    const start = socXToMinutes(bx.x, geo, assumedPxPerHour), end = socXToMinutes(bx.x + bx.w, geo, assumedPxPerHour);
    const edge = bx.x + bx.w >= img.width - 2 ? " (box touches the right edge of the picture: end time may be cut)" : "";
    if (!reg) { warn.push(`SOC found but the aircraft name could not be read (${where}, ${hm(start)}-${hm(end)}). Add it by hand.`); continue; }
    if (!station) { warn.push(`SOC for ${reg} ${hm(start)}-${hm(end)}: station not read, treated as KUL, please check.`); }
    if (edge) warn.push(`${reg} ${hm(start)}-${hm(end)}${edge}`);
    // the arrival the SOC is plotted after. A flight bar can be drawn as several touching colour blobs, so each bar's END is the
    // end of its chain. 1) an arrival that ends inside the SOC box (the aircraft lands, then the SOC) wins;
    // 2) else the arrival that ends latest at or just before the SOC box.
    let after = null;
    if ((station || KUL) === KUL && bi >= 0) {
      const band = geo.bands[bi];
      const mine = allBars.filter(b => b.y + b.h / 2 >= band.y0 && b.y + b.h / 2 < band.y1 && !(b.x >= bx.x - 2 && Math.abs(b.y - bx.y) <= 3 && b.w === bx.w));
      const endOf = b => { let cur = b, moved = true; while (moved) { moved = false; for (const o of mine) if (o !== cur && Math.abs(o.y - cur.y) <= 3 && o.x >= cur.x + cur.w - 2 && o.x <= cur.x + cur.w + 8 && o.x + o.w > cur.x + cur.w) { cur = o; moved = true; break; } } return cur.x + cur.w; };
      // one entry per flight: touching blobs share the same end, keep the widest (the one carrying the text)
      const byEnd = new Map();
      for (const b of mine) { const e = endOf(b), k = byEnd.get(e); if (!k || b.w > k.b.w) byEnd.set(e, { b, end: e }); }
      const withEnd = [...byEnd.values()];
      const inside = withEnd.filter(o => o.end >= bx.x - 5 && o.end <= bx.x + bx.w + 3).sort((p, q) => Math.abs(p.end - bx.x) - Math.abs(q.end - bx.x));
      const before = withEnd.filter(o => o.end <= bx.x + 25 && !inside.includes(o)).sort((p, q) => q.end - p.end);
      // Only the nearest bar counts. When its flight number is not printed (a short bar shows just "SBW OD"), the SOC
      // is written "AFTER SBW" and flagged; jumping back to an older bar gave a wrong flight (9M-LCK, 5 Dec 2026).
      // A bar read as a departure from KUL is passed over; a bar that cannot be read at all stops the search.
      for (const o of inside.concat(before).slice(0, 8)) {
        const b = o.b;
        // Read each bar several ways (normal split, and black-text-only at three strengths for dark bars) and take the
        // answer most of them agree on: one pass alone can misread a digit (613 -> 612).
        const fv = new Map(), ov = new Map(); let dep = 0;
        for (const dark of [false, 150, 135, 165]) {
          const t = await ocrFn(socPrep(img, b.x + 1, b.y + 1, b.x + b.w - 1, b.y + b.h - 1, dark, S), SOC_BOX_CHARS);
          const a = socBarRead(t);
          if (a.flight) fv.set(a.flight, (fv.get(a.flight) || 0) + 1);
          else if (a.origin) ov.set(a.origin, (ov.get(a.origin) || 0) + 1);
          else if (a.departure || a.other) dep++;
        }
        const top = m => { let k = null, n = 0; for (const [kk, nn] of m) if (nn > n) { k = kk; n = nn; } return k; };
        if (fv.size) { after = top(fv); break; }
        if (ov.size) { const org = top(ov); after = org; warn.push(`${reg}: the flight before the SOC (from ${org}) has no number on the chart. Check which flight it is.`); break; }
        if (dep) continue;
        break;
      }
    }
    const day = Math.floor(r5(start) / 1440); // 0 = the chart's first day (the board day), 1 = next day
    socs.push({ reg, station: station || KUL, text: `${reg}${station && station !== KUL ? " (" + station + ")" : ""} SOC ${hm(start)}-${hm(end)} D${Math.max(0, Math.min(2, day))}${after ? " AFTER " + after : ""}` });
  }
  return { socs, warn };
}

/* FGS: aircraft on the roster's FGS list (one list kept across dates, settings/fgs) get "FGS" in REMARK on every one of
   their rows, with that row's FGS remark when there is one: "FGS (GPU)". Regs may be typed as "9M-LNA", "9M LNA", "9MLNA" or just "LNA" (a 3-letter reg is taken as 9M-). */
function normFgsReg(s) {
  const t = String(s || "").toUpperCase().replace(/\s+/g, "");
  let m;
  if ((m = t.match(/^([A-Z]{3})$/))) return "9M-" + m[1];
  if ((m = t.match(/^(9M|PK)[-–—]?([A-Z0-9]{2,4})$/))) return m[1] + "-" + m[2];
  return t;
}
function mergeFgsIntoBoard(rows, fgsList) {
  // reg → the REMARK text: "FGS", or "FGS (GPU)" when the FGS list has a remark for it (two rows for one reg: both remarks)
  const note = new Map();
  for (const f of fgsList || []) {
    const reg = normFgsReg(f && typeof f === "object" ? f.reg : f);
    if (!reg) continue;
    const rem = String((f && typeof f === "object" && f.remark) || "").trim().toUpperCase();
    const list = note.get(reg) || [];
    if (rem && !list.includes(rem)) list.push(rem);
    note.set(reg, list);
  }
  const regs = [...note.keys()], onBoard = new Set();
  let marked = 0;
  for (const r of rows) {
    if (r.cancelled || !note.has(r.reg)) continue;
    onBoard.add(r.reg);
    const rems = note.get(r.reg), text = rems.length ? `FGS (${rems.join(", ")})` : "FGS";
    const parts = (r.remark || "").split(" / ").filter(Boolean);
    const at = parts.findIndex(p => p === "FGS" || p.startsWith("FGS ("));
    if (at >= 0) { if (parts[at] === text || !rems.length) continue; parts[at] = text; }   // already there: add the list's remark to it
    else parts.push(text);
    r.remark = parts.join(" / ");
    marked++;
  }
  return { listed: regs.length, marked, aircraft: onBoard.size, notOnBoard: regs.filter(g => !onBoard.has(g)) };
}

function mergeEobIntoBoard(rows, eobRecords, nicknames, rosterNames) {
  const nicks = nickIndex(nicknames);
  const roster = rosterNames ? nickIndex(rosterNames) : null;     // staff ID → the short name the roster shows
  const nicknamed = new Set(), fromRoster = new Set(), withId = new Set(), unknown = new Map();
  // The EOB belongs to the DEPARTURE FLIGHT, not the aircraft: match on flight number + date only.
  // If the same flight number is on the list twice for one date, the departure time picks the right one.
  const kulDeps = eobRecords.filter(r => r.dep === KUL);
  const byFd = new Map();
  for (const r of kulDeps) {
    const key = [r.flight, dateISO(r.date)].join("|");
    if (!byFd.has(key)) byFd.set(key, []);
    byFd.get(key).push(r);
  }
  const used = new Set();
  const timeMismatch = new Set(), ambiguous = [], missing = [];
  for (const row of rows) {
    if (!row.depFlt) continue;
    const cands = byFd.get([row.depFlt, dateISO(row.depDate)].join("|")) || [];
    const exact = cands.filter(c => c.timeDep === row.std);
    let recs;
    if (exact.length) recs = exact;
    else if (cands.length && new Set(cands.map(c => c.timeDep)).size === 1) {
      recs = cands; // only one time on the list for this flight/date: take it, but say the time differs
      timeMismatch.add(`${row.depFlt}: EOB list ${cands[0].timeDep}, board STD ${row.std}`);
    } else {
      if (cands.length) ambiguous.push(`${row.depFlt} (board ${row.std}; EOB list has ${[...new Set(cands.map(c => c.timeDep))].sort().join(", ")})`);
      missing.push(row.depFlt);
      continue;
    }
    const names = [];
    for (const rec of recs) {
      used.add(rec);
      const id = rec.staffId, nick = id ? nicks.get(id) : null, rname = id && !nick && roster ? roster.get(id) : null;
      if (id) withId.add(id);
      if (nick) nicknamed.add(id); else if (rname) fromRoster.add(id);
      else if (id && nicknames) {                                    // not on the roster and no nickname: flag it
        const u = unknown.get(id) || { id, name: rec.name, suggest: kulShortName(rec.name), flights: [] };
        if (!u.flights.includes(row.depFlt)) u.flights.push(row.depFlt);
        unknown.set(id, u);
        (row.eobUnknown = row.eobUnknown || []).push(`${rec.name} (${id})`);
      }
      const shown = nick || rname || rec.name;
      if (!names.includes(shown)) names.push(shown);
    }
    row.eob = names.join(" / ");
  }
  const unused = kulDeps.filter(r => !used.has(r)).map(r => `${r.flight} ${dateISO(r.date)} ${r.dep}-${r.arr} ${r.timeDep}`);
  return {
    assigned: rows.filter(r => r.eob).length,
    kulDepartures: rows.filter(r => r.depFlt).length,
    missing, unused, ambiguous, timeMismatch: [...timeMismatch].sort(),
    nicknames: nicknames ? { loaded: true, available: nicks.size, matched: nicknamed.size, fromRoster: fromRoster.size, people: withId.size, rosterLoaded: !!roster } : { loaded: false },
    unknown: [...unknown.values()],
  };
}

/* ---------------- revision compare (mirrors compare_revisions) ---------------- */

const MON3 = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function compareRevisions(curLegs, prevLegs) { return compareRevisionsDetailed(curLegs, prevLegs).notes; }

/* Same comparison, plus what changed per flight for the red text on the board:
   marks: "arr|OD101|2026-12-04" → { fields: Set("new"|"reg"|"time"|"route"|"date"), why: [...] }   (keys of the current plan)
   removed: keys of the previous plan that are gone; removedInfo: the same keys → { side, flt, reg, time }. */
function compareRevisionsDetailed(curLegs, prevLegs) {
  const index = (legs) => {
    const d = new Map();
    for (const l of legs) {
      if (l.dep === KUL) { const [t, dt] = utcToMyt(l.etd, l.depDate); d.set(["dep", l.flight, dateISO(dt)].join("|"), { reg: l.reg, time: t, other: l.arr, date: dt }); }
      if (l.arr === KUL) { const [t, dt] = utcToMyt(l.eta, l.arrDate); d.set(["arr", l.flight, dateISO(dt)].join("|"), { reg: l.reg, time: t, other: l.dep, date: dt }); }
    }
    return d;
  };
  const cur = index(curLegs), prev = index(prevLegs);
  const head = k => k.split("|").slice(0, 2).join("|");
  const pairs = [];
  let curLeft = [], prevLeft = [];
  for (const k of cur.keys()) { if (prev.has(k)) pairs.push([k, k]); else curLeft.push(k); }
  for (const k of prev.keys()) if (!cur.has(k)) prevLeft.push(k);
  for (const k of [...curLeft]) {
    const same = prevLeft.filter(p => head(p) === head(k));
    if (same.length === 1 && curLeft.filter(c => head(c) === head(k)).length === 1) {
      pairs.push([k, same[0]]);
      curLeft = curLeft.filter(c => c !== k);
      prevLeft = prevLeft.filter(p => p !== same[0]);
    }
  }
  const out = { new: [], removed: [], aircraft: [], time: [], route: [] };
  const marks = new Map();
  const mark = (k, field, why) => { const m = marks.get(k) || { fields: new Set(), why: [] }; m.fields.add(field); m.why.push(why); marks.set(k, m); };
  const dd = d => `${d.d} ${MON3[d.m - 1]}`;
  for (const [ck, pk] of pairs) {
    const c = cur.get(ck), p = prev.get(pk);
    const [side, flt] = ck.split("|");
    const label = `${flt} ${side}`;
    if (c.reg !== p.reg) { out.aircraft.push(`${label} ${p.reg}→${c.reg}`); mark(ck, "reg", `aircraft ${p.reg}→${c.reg}`); }
    if (c.time !== p.time || ck !== pk) {
      const t = ck !== pk ? `${p.time} (${dd(p.date)})→${c.time} (${dd(c.date)})` : `${p.time}→${c.time}`;
      out.time.push(`${label} ${t}`); mark(ck, "time", `time ${t}`);
      if (ck !== pk) mark(ck, "date", "date changed");
    }
    if (c.other !== p.other) { out.route.push(`${label} ${p.other}→${c.other}`); mark(ck, "route", `route ${p.other}→${c.other}`); }
  }
  out.new = curLeft.map(k => { const [side, flt] = k.split("|"); mark(k, "new", "new flight"); return `${flt} ${side} (${cur.get(k).reg} ${cur.get(k).time})`; });
  out.removed = prevLeft.map(k => { const [side, flt] = k.split("|"); return `${flt} ${side} (${prev.get(k).reg} ${prev.get(k).time})`; });
  for (const key of Object.keys(out)) out[key].sort();
  const removedInfo = new Map(prevLeft.map(k => { const [side, flt] = k.split("|"); return [k, { side, flt, reg: prev.get(k).reg, time: prev.get(k).time }]; }));
  return { notes: out, marks, removed: new Set(prevLeft), removedInfo };
}

/* Red text: the cells of each board row that changed since the plan it is compared with. Column numbers are
   OUTPUT_COLUMNS: REG 0, ARR FLT 1, ARR FROM 2, DEP TO 3, DEP FLT 4, STA 5, STD 6, ARR DATE 7, DEP DATE 8. */
// An aircraft change is shown on the ARRIVAL side, like the ops room whiteboard (Wilsent, 5 Dec 2026): the row is
// held by its departure (TO, OUT, STD stay as they were), and REG, IN, FROM, STA turn red for the aircraft now
// coming into it. A departure's own time or route change still shows on the departure side.
const REV_CELLS = {
  arr: { new: [1, 2, 5, 7], reg: [0, 1, 2, 5], time: [5], date: [7], route: [2] },
  dep: { new: [3, 4, 6, 8], reg: [0], time: [6], date: [8], route: [3] },
};
// The cells a board row shows, for comparing with the compared plan's row (carried * arrivals included).
const REV_COL_NAMES = ["REG", "ARR FLT", "ARR FROM", "DEP TO", "DEP FLT", "STA", "STD", "ARR DATE", "DEP DATE"];
function revCells(r) { return rowToCells(r).slice(0, 9).map(v => String(v || "").replace(/\*$/, "")); }

function markRevisionChanges(shownRows, det, sinceLabel) {
  // With the compared plan's rows: red is exactly the cells that differ from that plan's row for the same
  // departure (or, for a row with no departure, the same arrival), like the ops room whiteboard (5 Dec 2026):
  // 9M-LRV OD399 CGK -> LHE OD131 1215 1305 after a swap and retime shows only LRV and 1305 in red.
  if (det && det.prevRows) {
    const byDep = new Map(), byArr = new Map();
    for (const p of det.prevRows) {
      if (p.depFlt && p.depDate) byDep.set(`${p.depFlt}|${dateISO(p.depDate)}`, p);
      if (p.arrFlt && p.arrDate) byArr.set(`${p.arrFlt}|${dateISO(p.arrDate)}`, p);
    }
    markRevisionChangesByFlight(shownRows, det, sinceLabel); // removed rows and new flights keep this marking
    let n = 0;
    for (const r of shownRows) {
      if (r.cancelled) { if (r.revRed) n++; continue; }
      const p = (r.depFlt && r.depDate && byDep.get(`${r.depFlt}|${dateISO(r.depDate)}`)) ||
                (!r.depFlt && r.arrFlt && r.arrDate && byArr.get(`${r.arrFlt}|${dateISO(r.arrDate)}`)) || null;
      if (!p) { if (r.revRed) n++; continue; }                      // a new flight: as marked by flight above
      const a = revCells(r), b = revCells(p), cols = [], why = [];
      a.forEach((v, i) => { if (v !== b[i]) { cols.push(i); if (i < 7) why.push(`${REV_COL_NAMES[i]} ${b[i] || "-"}→${v || "-"}`); } });
      r.revRed = cols.length ? cols : null;
      r.revWhy = cols.length ? `Changed since ${sinceLabel}: ${why.join(", ")}` : null;
      if (cols.length) n++;
    }
    return n;
  }
  return markRevisionChangesByFlight(shownRows, det, sinceLabel);
}

/* An SOC that now sits on a different flight than it did in the compared plan turns its REMARK cell red, like any
   other change (Wilsent, 6 Dec 2026). An aircraft swap is the usual reason: the SOC belongs to the aircraft, so when
   9M-LRV moves to other flights its SOC moves with it, and the whiteboard has to be rewritten in both places.
   The same SOC list is placed on the compared plan's rows and on today's, and the two places are compared. */
function socRowKey(r) {
  if (r.depFlt && r.depDate) return `dep|${r.depFlt}|${dateISO(r.depDate)}`;
  if (r.arrFlt && r.arrDate) return `arr|${r.arrFlt}|${dateISO(r.arrDate)}`;
  return null;
}
function socRowName(r) { return [r.arrFlt, r.depFlt].filter(Boolean).join(" / ") || r.reg; }
function socPlaces(rows) {                                            // "9M-LRV SOC 1655-1950" -> the row it is written on
  const m = new Map();
  for (const r of rows) for (const part of String(r.remark || "").split(" / ")) if (/^SOC\b/.test(part.trim())) m.set(`${r.reg} ${part.trim()}`, r);
  return m;
}
function markSocMoves(shown, prevRows, socRecords, baseDate, sinceLabel) {
  const prevCopy = prevRows.map(r => Object.assign({}, r, { remark: "" }));
  mergeSocIntoBoard(prevCopy, socRecords, baseDate);
  const before = socPlaces(prevCopy), now = socPlaces(shown.filter(r => !r.cancelled));
  const REMARK = OUTPUT_COLUMNS.indexOf("REMARK"), moved = [];
  for (const [soc, r] of now) {
    const p = before.get(soc);
    if (p && socRowKey(p) === socRowKey(r)) continue;                  // same flight as before: nothing to rewrite
    r.revRed = (r.revRed || []).filter(c => c !== REMARK).concat([REMARK]).sort((a, b) => a - b);
    const why = p ? `${soc} moved here from ${socRowName(p)}` : `${soc} written here, it was not on the board in ${sinceLabel}`;
    r.revWhy = (r.revWhy ? r.revWhy + "; " : `Changed since ${sinceLabel}: `) + why;
    moved.push(p ? `${soc}: now on ${socRowName(r)}, was on ${socRowName(p)}` : `${soc}: now on ${socRowName(r)}, not on the board in ${sinceLabel}`);
  }
  // and the other way: written in the compared plan, nowhere now (its aircraft lost the flight it followed). There is
  // no row to colour, so the report says where to erase it; the SOC box below offers where it could go now.
  for (const [soc, p] of before) if (!now.has(soc)) moved.push(`${soc}: was on ${socRowName(p)} in ${sinceLabel}, not written now (erase it there, place it from the SOC box)`);
  return moved;
}

function markRevisionChangesByFlight(shownRows, det, sinceLabel) {
  let rowsMarked = 0;
  for (const r of shownRows) {
    r.revRed = null; r.revWhy = null;
    if (!det) continue;
    const keys = { arr: r.arrFlt && r.arrDate ? `arr|${r.arrFlt}|${dateISO(r.arrDate)}` : null, dep: r.depFlt && r.depDate ? `dep|${r.depFlt}|${dateISO(r.depDate)}` : null };
    const cols = new Set(), why = [];
    if (r.cancelled) {                                               // a row that was in the previous plan and is gone now
      if ((keys.arr && det.removed.has(keys.arr)) || (keys.dep && det.removed.has(keys.dep))) { OUTPUT_COLUMNS.forEach((_, i) => cols.add(i)); why.push("removed"); }
    } else {
      for (const side of ["arr", "dep"]) {
        const m = keys[side] && det.marks.get(keys[side]);
        if (!m) continue;
        for (const f of m.fields) REV_CELLS[side][f].forEach(i => cols.add(i));
        why.push(`${side === "arr" ? r.arrFlt : r.depFlt}: ${m.why.filter(w => w !== "date changed").join(", ")}`);
      }
    }
    if (cols.size) { r.revRed = [...cols].sort((a, b) => a - b); r.revWhy = `Changed since ${sinceLabel}: ${why.join("; ")}`; rowsMarked++; }
  }
  // a flight removed from an aircraft that is still on the board (and has no greyed CANCELLED row): its REG in red
  if (det && det.removedInfo) for (const [k, info] of det.removedInfo) {
    if (shownRows.some(r => r.cancelled && [`arr|${r.arrFlt}|${r.arrDate ? dateISO(r.arrDate) : ""}`, `dep|${r.depFlt}|${r.depDate ? dateISO(r.depDate) : ""}`].includes(k))) continue;
    const row = shownRows.find(r => !r.cancelled && r.reg === info.reg);
    if (!row) continue;
    const note = `${info.flt} ${info.side} removed (was ${info.time})`;
    if (!row.revRed) { row.revRed = [0]; row.revWhy = `Changed since ${sinceLabel}: ${note}`; rowsMarked++; }
    else { if (!row.revRed.includes(0)) row.revRed = [0, ...row.revRed]; row.revWhy += `; ${note}`; }
  }
  return rowsMarked;
}

/* ---------------- step 7, sort ---------------- */

// Order of the board: by STD, an arrival with no departure after it by its STA among them. With the switch "night stops
// at the bottom" (Wilsent, 5 Dec 2026): rows with a departure first, by STD; then the aircraft that stay (arrival with
// no departure after it), by STA. The switch is remembered on this device (localStorage kul_ns_last).
let NS_LAST = false;
try { NS_LAST = typeof localStorage !== "undefined" && localStorage.getItem("kul_ns_last") === "1"; } catch (e) { /* storage blocked: the switch starts off */ }
function sortKeyStr(row) {
  const primary = (row.depDate && row.std) ? `0${dateISO(row.depDate)}${row.std}` : null;
  if (primary) return primary;
  const fallback = (row.arrDate && row.sta) ? `${NS_LAST ? 1 : 0}${dateISO(row.arrDate)}${row.sta}` : null;
  return fallback || "2";
}

function sortBoard(rows) {
  return [...rows].sort((a, b) => sortKeyStr(a).localeCompare(sortKeyStr(b)));
}

/* ---------------- output shaping ---------------- */

const OUTPUT_COLUMNS = ["REG", "ARR FLT NUMBER", "ARR FROM WHERE", "DEP TO WHERE", "DEP FLT NUMBER", "STA", "STD", "ARR DATE", "DEP DATE", "BAY", "EOB", "REMARK"];

function rowToCells(row) {
  // Rows enriched from the previous-day file (see applyPreviousDayCarryOver)
  // display the carried-over arrival marked with "*", these are NOT the
  // same as an in-file arrival: they don't count toward this file's arrival
  // totals in the Summary, they're shown purely so you don't have to look
  // it up by hand.
  const arrFlt = row.arrCarried ? `${row.carriedArrFlt}*` : (row.arrFlt || "");
  const arrFrom = row.arrCarried ? row.carriedArrFrom : (row.arrFrom || "");
  const sta = row.arrCarried ? row.carriedSta : (row.sta || "");
  const arrDate = row.arrCarried ? dateISO(row.carriedArrDate) : dateISO(row.arrDate);
  return [
    row.reg, arrFlt, arrFrom, row.depTo || "", row.depFlt || "",
    sta, row.std || "", arrDate, dateISO(row.depDate), row.bay || "", row.eob || "", row.remark || "",
  ];
}

// Full-row highlight color: amber (JT/IU/ID charter flight number) > violet
// (MY / AirBorneo) > none. Carrier colors take the whole row since they're
// an unambiguous classification and apply to both the arrival and
// departure side alike.
function rowHighlightFull(row) {
  const flightNums = [row.arrFlt, row.depFlt, row.arrCarried ? row.carriedArrFlt : null].filter(Boolean);
  if (flightNums.some(n => n.startsWith("JT") || n.startsWith("IU") || n.startsWith("ID"))) return "amber";
  if (flightNums.some(n => n.startsWith("MY"))) return "violet";
  return null;
}

// 0-indexed OUTPUT_COLUMNS positions that make up the "arrival side" of a
// row: ARR FLT NUMBER, ARR FROM WHERE, STA, ARR DATE.
const ARRIVAL_COLUMN_INDICES = [1, 2, 5, 7];

// Whether to tint just the arrival-side cells blue: carried over from the
// previous day, or a TURNAROUND with an arrival before 1000 MYT. Plain
// arrival_only / nightstop rows are expected to land at all hours and
// aren't flagged just for landing early, only skipped if the row already
// got a carrier color (rowHighlightFull takes priority over this).
function rowHighlightArrivalBlue(row) {
  if (rowHighlightFull(row)) return false;
  if (row.arrCarried) return true;
  if (row.rowKind === "turnaround" && row.sta && parseInt(row.sta, 10) < 1000) return true;
  return false;
}

// Cross-reference yesterday's board: for today's departure_only rows with
// no in-file arrival, find that tail's overnight arrival_only row from
// yesterday's file. Per the 0400 rule: if that arrival was at/after 04:00
// MYT, carry it over for display; before 04:00 (a genuine long overnight
// stay), leave the row blank as before.
function applyPreviousDayCarryOver(rows, prevDayRows, boardDate) {
  // Latest arrival BEFORE today's departure (yesterday's file may also hold tonight's arrival).
  const prevArrivalsByReg = new Map();
  for (const r of prevDayRows) {
    if (r.arrFlt && r.sta && r.arrDate) {
      if (!prevArrivalsByReg.has(r.reg)) prevArrivalsByReg.set(r.reg, []);
      prevArrivalsByReg.get(r.reg).push(r);
    }
  }
  let carriedCount = 0, leftBlankCount = 0;
  for (const row of rows) {
    if (row.rowKind !== "departure_only" || row.arrFlt) continue;
    if (!row.depDate || !row.std) continue;
    const depKey = dateISO(row.depDate) + row.std;
    const cands = (prevArrivalsByReg.get(row.reg) || []).filter(c =>
      dateISO(c.arrDate) + c.sta <= depKey &&
      !(c.depDate && c.std && dateISO(c.depDate) + c.std < depKey));
    if (!cands.length) continue;
    const match = cands.reduce((m, c) => (dateISO(c.arrDate) + c.sta > dateISO(m.arrDate) + m.sta ? c : m));
    const staHour = parseInt(match.sta.slice(0, 2), 10);
    // with a board date: only an arrival ON that date from 04:00 is filled; a previous-day arrival is a night-stop, left blank
    if (staHour >= 4 && (!boardDate || dateISO(match.arrDate) === dateISO(boardDate))) {
      row.arrCarried = true;
      row.carriedArrFlt = match.arrFlt;
      row.carriedArrFrom = match.arrFrom;
      row.carriedSta = match.sta;
      row.carriedArrDate = match.arrDate;
      carriedCount++;
    } else {
      leftBlankCount++;
    }
  }
  return { carriedCount, leftBlankCount };
}

// Box 1 ticked as newer than today's base (Wilsent ticks it by hand: it is not always so). Today's base can be issued
// before yesterday's last revision (5 Dec 2026: OD643 moved from 9M-LNZ 04.12 to 9M-LCW 05.12, OD642 retimed past
// midnight, OD216 retimed). Each flight in yesterday's file that touches KUL and is dated yesterday or today:
// - replaces today's copy of the same flight (number and sector) when time or aircraft differ. A flight yesterday's
//   file moved into today replaces today's stale copy still dated yesterday;
// - is added when today's file does not have it, it departs KUL (or was moved into today) and it is at KUL on the
//   board date from 04:00 MYT. Plain arrivals from yesterday stay with the carry-over (*), as before.
// Nothing else is moved between aircraft: rotations that no longer join up are left to the checks, for OCC to sort.
function mergePrevDayLegs(todayLegs, prevLegs, baseDate) {
  const yISO = dateISO(addDays(baseDate, -1)), tISO = dateISO(baseDate);
  const out = todayLegs.slice();
  const notes = { replaced: [], added: [], changed: [] };
  const fmt = l => `${dateISO(l.depDate).slice(8)}.${dateISO(l.depDate).slice(5, 7)} ${l.flight} ${l.dep}-${l.arr} ${l.etd}-${l.eta} ${l.reg}`;
  const touched = new Set();
  for (const p of prevLegs) {
    if (p.source !== "movement" || (p.dep !== KUL && p.arr !== KUL)) continue;
    const pd = dateISO(p.depDate);
    if (pd !== yISO && pd !== tISO) continue;
    const same = l => l.flight === p.flight && l.dep === p.dep && l.arr === p.arr;
    let i = -1;
    if (pd === tISO && !prevLegs.some(q => q !== p && same(q) && dateISO(q.depDate) === yISO))
      i = out.findIndex(l => same(l) && dateISO(l.depDate) === yISO);
    if (i < 0) i = out.findIndex(l => same(l) && dateISO(l.depDate) === pd);
    if (i >= 0) {
      const t = out[i];
      const swap = t.reg !== p.reg, rtm = t.etd !== p.etd || t.eta !== p.eta || dateISO(t.depDate) !== pd;
      if (!swap && !rtm) continue;
      out[i] = { ...p, prevDay: swap ? "SWAP" : "RTM" };
      notes.replaced.push(`${fmt(t)}  became  ${fmt(p)}`); notes.changed.push(out[i]);
      touched.add(t.reg); touched.add(p.reg);
    } else {
      // a plain arrival from yesterday is left to the carry-over (*); only departures, and flights moved into today, are added
      if (p.dep !== KUL && pd !== tISO) continue;
      const [hm, d] = p.dep === KUL ? utcToMyt(p.etd, p.depDate) : utcToMyt(p.eta, p.arrDate);
      if (dateISO(d) !== tISO || parseInt(hm.slice(0, 2), 10) < 4) continue;
      const leg = { ...p, prevDay: "ADDED" };
      out.push(leg); notes.added.push(fmt(p)); notes.changed.push(leg); touched.add(p.reg);
    }
  }
  // each aircraft keeps its place in the plan; a changed aircraft's flights are put back in time order
  const firstPos = new Map(); out.forEach((l, k) => { if (!firstPos.has(l.reg)) firstPos.set(l.reg, k); });
  const legs = out.map((l, k) => ({ l, k })).sort((a, b) =>
    firstPos.get(a.l.reg) - firstPos.get(b.l.reg) ||
    (touched.has(a.l.reg) ? legDtMs(a.l.depDate, a.l.etd) - legDtMs(b.l.depDate, b.l.etd) : 0) ||
    a.k - b.k).map(x => x.l);
  return { legs, notes };
}

// With box 1 ticked as newer: where yesterday's last revision leaves each aircraft, against today's first flight.
// 9M-LNZ on 5 Dec 2026: yesterday's file ends at PER (OD191), today's base starts it from KUL (OD1900).
function prevDayLocationBreaks(todayLegs, prevLegs) {
  const out = [], at = l => legDtMs(l.depDate, l.etd);
  for (const reg of new Set(todayLegs.map(l => l.reg))) {
    const first = todayLegs.filter(l => l.reg === reg).reduce((a, b) => (at(b) < at(a) ? b : a));
    const before = prevLegs.filter(l => l.reg === reg && at(l) < at(first));
    if (!before.length) continue;
    const last = before.reduce((a, b) => (at(b) > at(a) ? b : a));
    if (last.arr !== first.dep) out.push(`CHECK ${reg}: location break — ${last.flight} in the previous day's last revision arrives ${last.arr} but ${first.flight} departs ${first.dep} — [${(last.rawLine || "").trim()}] then [${(first.rawLine || "").trim()}]`);
  }
  return out;
}

// REMARK and an orange bar on the rows changed by box 1: "RTM / SWAP / ADDED per 04 DEC rev".
function markPrevDayRows(rows, changed, prevDate) {
  const tag = `per ${String(prevDate.d).padStart(2, "0")} ${MON3[prevDate.m - 1].toUpperCase()} rev`;
  let n = 0;
  for (const leg of changed) {
    const text = `${leg.prevDay} ${tag}`;
    const hit = rows.filter(r => r.reg === leg.reg && ((leg.arr === KUL && r.arrFlt === leg.flight) || (leg.dep === KUL && r.depFlt === leg.flight)));
    for (const r of hit) {
      if (!(r.remark || "").includes(text)) { r.remark = r.remark ? `${r.remark} / ${text}` : text; n++; }
      const why = `${leg.flight} taken from the previous day's last revision (box 1): ${leg.prevDay === "ADDED" ? "not in today's plan" : leg.prevDay === "SWAP" ? "aircraft changed" : "retimed"}`;
      if (r.flags && !r.flags.includes(why)) r.flags.push(why);
    }
  }
  return n;
}

/* ---------------- validation checklist ---------------- */

function legTupleKey(l) { return [l.reg, l.flight, l.dep, l.arr, l.etd, l.eta].join("~"); }
function rowSigKey(r) { return [r.reg, r.arrFlt, r.depFlt, r.sta, r.std, r.rowKind].join("~"); }

function symmetricDiffCount(setA, setB) {
  let count = 0;
  for (const x of setA) if (!setB.has(x)) count++;
  for (const x of setB) if (!setA.has(x)) count++;
  return count;
}

// Report items: { group: "check" | "todo" | "info", ok (checks only), text, detail: [lines shown when opened] }
function runValidation(allLegs, allIndependentLegs, rows, unmatchedBoardRows, unmatchedBayRecords, renderedCells, contiguityWarnings, bayDataProvided, negativeFlights = [], eobNotes = null, revNotes = null, socNotes = null, orderNotes = null, displayRows = null, dateNote = null, fgsNotes = undefined, prevMerge = null) {
  const report = [];
  let allOk = true;
  const check = (ok, label, detail) => { allOk = allOk && ok; report.push({ group: "check", ok, text: label, detail: detail || [] }); };
  const todo = (text, detail) => report.push({ group: "todo", text, detail: detail || [] });
  const info = (text, detail) => report.push({ group: "info", text, detail: detail || [] });

  // 1. Independent re-extraction diff.
  const prodSet = new Set(allLegs.map(legTupleKey));
  const indepSet = new Set(allIndependentLegs.map(legTupleKey));
  const diff1 = symmetricDiffCount(prodSet, indepSet);
  check(diff1 === 0, "Plan read twice, same result", [`${diff1} mismatch(es)`]);

  // 2. Rebuild turnaround rows from independent extraction and diff.
  const indepRows = buildKulRows(allIndependentLegs);
  const prodSig = new Set(rows.map(rowSigKey));
  const indepSig = new Set(indepRows.map(rowSigKey));
  const diff2 = symmetricDiffCount(prodSig, indepSig);
  check(diff2 === 0, "Turnarounds rebuilt, same result", [`${diff2} mismatch(es)`]);

  // 3. UTC->MYT rollover spot-check.
  let myt_ok = true, samples = 0;
  for (const leg of allLegs) {
    const crosses = dateISO(leg.arrDate) !== dateISO(leg.depDate) || parseInt(leg.eta, 10) < parseInt(leg.etd, 10);
    if (!crosses) continue;
    samples++;
    const [sta, staDate] = utcToMyt(leg.eta, leg.arrDate);
    const totalCheck = parseInt(leg.eta.slice(0, 2), 10) * 60 + parseInt(leg.eta.slice(2), 10) + 480;
    const expectedHH = String(Math.floor(((totalCheck % 1440) + 1440) % 1440 / 60)).padStart(2, "0");
    const expectedMM = String(((totalCheck % 1440) + 1440) % 1440 % 60).padStart(2, "0");
    const expectedCarry = Math.floor(totalCheck / 1440);
    const expectedDate = addDays(leg.arrDate, expectedCarry);
    if (sta !== expectedHH + expectedMM || dateISO(staDate) !== dateISO(expectedDate)) myt_ok = false;
  }
  check(myt_ok, "UTC to MYT times and dates", [`${samples} cross-midnight leg(s) checked`]);

  // 4. Bay <-> board matching: not a failure when no bay text yet (it usually arrives later).
  if (!bayDataProvided) {
    info("Bay: not loaded yet");
  } else {
    const ok4 = unmatchedBoardRows.length === 0 && unmatchedBayRecords.length === 0;
    allOk = allOk && ok4;
    if (ok4) info("Bay: all matched");
    else {
      const det = [];
      for (const r of unmatchedBoardRows) det.push(`board row with no bay: ${JSON.stringify(rowToCells(r))}`);
      for (const rec of unmatchedBayRecords) det.push(`bay line with no board row: ${rec.rawLine}`);
      report.push({ group: "check", ok: false, text: `Bay: ${unmatchedBoardRows.length} board row(s) and ${unmatchedBayRecords.length} bay line(s) do not match`, detail: det });
    }
  }

  // 5. Re-read every rendered table cell and diff against the underlying data.
  const expectedCells = (displayRows || rows).map(rowToCells);
  let cellMismatches = Math.abs(renderedCells.length - expectedCells.length);
  for (let i = 0; i < Math.min(renderedCells.length, expectedCells.length); i++) {
    if (JSON.stringify(renderedCells[i]) !== JSON.stringify(expectedCells[i])) cellMismatches++;
  }
  check(cellMismatches === 0, "Table matches the data", [`${cellMismatches} mismatch(es)`]);

  // ---- things to check ----
  if (dateNote) todo(dateNote);
  if (negativeFlights.length) todo(`${negativeFlights.length} negative turnaround(s): ${negativeFlights.join(", ")}`);
  if (contiguityWarnings.length) todo(`${contiguityWarnings.length} plan line(s) to check`, contiguityWarnings);
  if (socNotes) {
    if (socNotes.unmatched.length) todo(`SOC, aircraft not on the board: ${socNotes.unmatched.join(", ")}`);
    if (socNotes.offGround.length) todo(`${socNotes.offGround.length} SOC time(s) differ from the board`, socNotes.offGround);
    if (socNotes.notWritten.length) todo(`${socNotes.notWritten.length} SOC not written (no arrival to follow)`, socNotes.notWritten);
    if (socNotes.fltMissing.length) todo(`${socNotes.fltMissing.length} SOC: arrival flight not on the board, placed by time`, socNotes.fltMissing);
    if (socNotes.moved && socNotes.moved.length) todo(`${socNotes.moved.length} SOC moved to another flight (aircraft swap or retime): rewrite on the whiteboard`, socNotes.moved);
    if (socNotes.noTime.length) todo(`SOC without a time, nothing written: ${socNotes.noTime.join(", ")}`);
  }
  if (eobNotes) {
    if (eobNotes.timeMismatch.length) todo(`${eobNotes.timeMismatch.length} EOB time(s) differ from the board`, eobNotes.timeMismatch);
    if (eobNotes.ambiguous.length) todo(`${eobNotes.ambiguous.length} EOB flight(s) unclear, no name written`, eobNotes.ambiguous);
    if (eobNotes.unused.length) todo(`${eobNotes.unused.length} EOB departure(s) not on the board`, eobNotes.unused);
  }

  // ---- done / information ----
  if (orderNotes) {
    const det = [];
    if (orderNotes.retimed.length) det.push("Retimed, position kept: " + orderNotes.retimed.join("; "));
    if (orderNotes.new.length) det.push("New, placed by time: " + orderNotes.new.join(", "));
    if (orderNotes.dropped.length) det.push("In the base, not in this revision: " + orderNotes.dropped.join(", "));
    info(`Base order kept: ${orderNotes.kept} row(s) held, ${orderNotes.retimed.length} retimed, ${orderNotes.new.length} new, ${orderNotes.dropped.length} dropped`, det);
  }
  if (revNotes) {
    const total = ["new", "removed", "aircraft", "time", "route"].reduce((a, k) => a + revNotes[k].length, 0);
    const since = revNotes.since || "the base";
    const labels = { new: "New", removed: "Removed", aircraft: "Aircraft changed", time: "Time changed", route: "Route changed" };
    const det = [];
    for (const [key, label] of Object.entries(labels)) if (revNotes[key].length) det.push(`${label} (${revNotes[key].length}): ${revNotes[key].join("; ")}`);
    info(total ? `Revision: ${total} change(s) since ${since}, shown in red on the board` : `Revision: no changes since ${since}`, det);
  }
  if (fgsNotes) info(`FGS: ${fgsNotes.aircraft} aircraft marked on ${fgsNotes.marked} row(s)` +
      (fgsNotes.fromPlan && fgsNotes.fromPlan.length ? ` (from the movement plan: ${fgsNotes.fromPlan.join(", ")})` : ""),
    fgsNotes.notOnBoard.length ? ["On the FGS list but not on this board: " + fgsNotes.notOnBoard.join(", ")] : []);
  if (fgsNotes === null || (fgsNotes && fgsNotes.listRead === false)) info("FGS: the roster's FGS list could not be read (log in on the OPS Manager), so no FGS from it");
  if (prevMerge && prevMerge.skipped) info("Previous day's file (box 1) NOT used for changes: a revision of today is in box 3, and it should already hold them. Box 1 still fills missing arrivals (*).");
  else if (prevMerge) info(`Previous day's last revision (box 1) used: ${prevMerge.replaced.length} flight(s) changed, ${prevMerge.added.length} added, ${prevMerge.rowsMarked || 0} row(s) marked in REMARK. Check the location breaks below with OCC.`,
    prevMerge.replaced.concat(prevMerge.added.map(a => "added: " + a)));
  if (socNotes) info(`SOC: ${socNotes.attached} of ${socNotes.kulTotal} written in REMARK` + (socNotes.otherStation ? ` (${socNotes.otherStation} at other stations ignored)` : ""));
  if (eobNotes) info(`EOB: ${eobNotes.assigned} of ${eobNotes.kulDepartures} KUL departures named`);
  if (eobNotes && eobNotes.nicknames) {
    const nn = eobNotes.nicknames;
    if (!nn.loaded) info("EOB names are as in the PDF: the roster nicknames could not be loaded (log in on the OPS Manager, then build again)");
    else {
      info(`EOB: ${nn.people} people (matched by staff ID): ${nn.matched} by nickname, ${nn.fromRoster} by their roster name, ${eobNotes.unknown.length} not found`);
      if (!nn.rosterLoaded) info("EOB: the roster for this date could not be read, so only nicknames were used");
      if (eobNotes.unknown.length) todo(`${eobNotes.unknown.length} EOB name(s) not found on the roster: shown as in the PDF. Add a nickname in the box above this report (edit login)`,
        eobNotes.unknown.map(u => `${u.name} (${u.id}) on ${u.flights.join(", ")}`));
    }
  }

  return { allOk, report };
}

/* ---------------- PDF text extraction (pdf.js) ---------------- */

pdfjsLib.GlobalWorkerOptions.workerSrc = "/kul/vendor/pdf.worker.min.js";

// Every PDF box goes through here, so a PDF that fails, or gives no text at all (a scanned picture of a plan), is
// reported to Self-check once, from one place.
async function extractPdfText(file) {
  let text;
  try { text = await extractPdfTextRaw(file); }
  catch (err) {
    if (window.opsGlitch) window.opsGlitch("A PDF could not be read", `${file && file.name}, ${Math.round(((file && file.size) || 0) / 1024)} KB: ${err.message}`);
    throw err;
  }
  if (!String(text || "").trim() && window.opsGlitch) window.opsGlitch("A PDF gave no text", `${file.name}, ${Math.round(file.size / 1024)} KB: probably a scanned picture, not a text PDF`);
  return text;
}
async function extractPdfTextRaw(file) {
  const buf = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: buf }).promise;
  let fullText = "";
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    // normalizeWhitespace lets pdf.js collapse odd internal spacing itself;
    // disableCombineTextItems keeps each positioned run separate so our own
    // x-gap logic (below) is the thing deciding where words/columns break.
    const content = await page.getTextContent({ normalizeWhitespace: true, disableCombineTextItems: false });
    // Use each item's *real* rendered width (from pdf.js) rather than a
    // guessed character width, guessing was inserting a stray space almost
    // everywhere on real PDFs, fragmenting numbers like "0100" into "0 10 0".
    const items = content.items
      .filter(it => it.str.length > 0)
      .map(it => ({
        str: it.str,
        x: it.transform[4],
        y: it.transform[5],
        width: typeof it.width === "number" && it.width > 0 ? it.width : it.str.length * Math.abs(it.transform[0] || 5),
        fontSize: Math.abs(it.transform[3]) || Math.abs(it.transform[0]) || 10,
      }));

    const byY = new Map();
    for (const it of items) {
      const key = Math.round(it.y);
      if (!byY.has(key)) byY.set(key, []);
      byY.get(key).push(it);
    }
    const keys = [...byY.keys()].sort((a, b) => b - a);
    const merged = [];
    let cur = null;
    for (const k of keys) {
      if (cur === null) cur = [k];
      else if (Math.abs(cur[cur.length - 1] - k) <= 2) cur.push(k);
      else { merged.push(cur); cur = [k]; }
    }
    if (cur) merged.push(cur);

    for (const group of merged) {
      let lineItems = [];
      for (const k of group) lineItems.push(...byY.get(k));
      lineItems.sort((a, b) => a.x - b.x);
      let line = "";
      let lastEndX = null;
      for (const it of lineItems) {
        // A gap wider than ~1/4 of the font size is treated as a real
        // word/column break; smaller gaps are normal inter-letter kerning
        // and should NOT get a space inserted (that's what was corrupting
        // numbers and hyphenated registrations like "9M-LFC" before).
        const threshold = Math.max(1, 0.28 * it.fontSize);
        if (lastEndX !== null && it.x - lastEndX > threshold && !line.endsWith(" ") && !it.str.startsWith(" ")) {
          line += " ";
        }
        line += it.str;
        lastEndX = it.x + it.width;
      }
      fullText += line.replace(/\s+/g, " ").trim() + "\n";
    }
    fullText += "\n";
  }
  return fullText;
}

/* ---------------- rendering ---------------- */

function escHtml(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/* ---------------- tapping a validation line jumps to that row on the board (Wilsent, 5 Dec 2026) ----------------
   "1 negative turnaround(s): OD643" told you there was a problem but not where, so you hunted through 78 rows. */
const REPORT_WORDS = new Set(["SOC","PDSC","FGS","EOB","KUL","STD","STA","REG","BAY","ARR","DEP","REV","NEW","ALL","AND","NOT","TOW","OCC","MCC","PDF","NIL","TBA","OUT","FLT"]);
function reportToken(text) {
  const t = String(text || "");
  const reg = t.match(/\b[0-9A-Z]{2}-[A-Z]{3}\b/);                                   // 9M-LRV, PK-LAJ
  if (reg) return reg[0];
  const flt = t.match(/\b(?:OD|ID|MY|JT|IU|AK|MH|QZ)\s?\d{2,4}\b/);                 // OD643, MY5003
  if (flt) return flt[0].replace(/\s/, "");
  const short = (t.match(/\b[A-Z]{3}\b/g) || []).find(w => !REPORT_WORDS.has(w));    // LFG, written short in the report
  return short || "";
}
function boardRowFor(token) {
  const t = String(token || "").toUpperCase();
  if (!t) return null;
  // a three-letter token is only a registration if the board has one ending in it, so ordinary words never match
  const needle = /^[A-Z]{3}$/.test(t) ? "-" + t : t;
  for (const tr of document.querySelectorAll("#boardBox tbody tr")) {
    if (tr.textContent.toUpperCase().includes(needle)) return tr;
  }
  return null;
}
// after the board is on the page: a line is tappable only when its flight or aircraft is really on it
function linkReport() {
  document.querySelectorAll("#reportBox .report-line[data-find]").forEach(l => {
    const token = l.getAttribute("data-find");
    const on = !!boardRowFor(token);
    l.classList.toggle("report-link", on);
    if (on) l.title = "Show " + token + " on the board"; else l.removeAttribute("title");
  });
}
document.addEventListener("click", (e) => {
  const link = e.target && e.target.closest && e.target.closest(".report-link");
  if (!link || (e.target.closest && e.target.closest(".report-detail"))) return;
  const tr = boardRowFor(link.getAttribute("data-find") || "");
  if (!tr) return;
  tr.scrollIntoView({ behavior: "smooth", block: "center" });
  tr.classList.remove("row-flash"); void tr.offsetWidth; tr.classList.add("row-flash");
  setTimeout(() => tr.classList.remove("row-flash"), 2200);
});

function renderReport(report, allOk) {
  const box = document.getElementById("reportBox");
  box.innerHTML = "";
  const checks = report.filter(r => r.group === "check"), todos = report.filter(r => r.group === "todo"), infos = report.filter(r => r.group === "info");
  const failed = checks.filter(c => !c.ok);
  const line = (cls, tag, text, detail) => {
    const wrap = document.createElement("div");
    wrap.className = "report-line";
    const head = `<span class="tag ${cls}">${tag}</span>${escHtml(text)}`;
    if (detail && detail.length) wrap.innerHTML = `<details><summary>${head}</summary><div class="report-detail">${detail.map(d => `<div>${escHtml(d)}</div>`).join("")}</div></details>`;
    else wrap.innerHTML = head;
    const token = reportToken([text].concat(detail || []).join(" "));      // a flight number or registration to jump to
    if (token) wrap.setAttribute("data-find", token);                      // linkReport() below decides if it is tappable
    box.appendChild(wrap);
  };
  const overall = document.createElement("div");
  overall.className = "overall " + (allOk ? "pass" : "fail");
  overall.textContent = !allOk ? "Problem: the data checks failed, do not rely on this board."
    : todos.length ? `Board OK. ${todos.length} item(s) to check below.` : "Board OK. Nothing to check.";
  box.appendChild(overall);
  if (failed.length) for (const c of failed) line("fail", "FAIL", c.text, c.detail);
  else line("pass", "PASS", `Data checks: all ${checks.length} passed`);
  if (todos.length) {
    const h = document.createElement("div"); h.className = "report-head"; h.textContent = "To check"; box.appendChild(h);
    for (const t of todos) line("warn", "CHECK", t.text, t.detail);
  }
  if (infos.length) {
    const h = document.createElement("div"); h.className = "report-head"; h.textContent = "Done"; box.appendChild(h);
    for (const i of infos) line("", "", i.text, i.detail);
  }
}

/* ---------------- whiteboard lists (like the ops room whiteboard, 5 Dec 2026) ----------------
   "SOC 05/12": every aircraft with an SOC in the SOC list, short reg, "- STN" when the SOC is away from KUL.
   "Not back to KUL": every aircraft in the plan whose last flight ends away from KUL, with where it ends.
   Charters (PK-) are left out of the second list: their registrations are often TBA. */
function shortReg(reg) { return /^9M-/.test(reg) ? reg.slice(3) : reg; }
// Fleet order for the SOC list (Wilsent, 5 Dec 2026): 737-800, then 737-8, then A330, then anything else.
// By registration first (9M-LC/LD/LN = 737-800, 9M-LR = 737-8, 9M-LF = A330), else the plan's type code
// (M738, M7M8/M7G8/M7H8, M330), else last.
function fleetRank(reg, acByReg) {
  if (/^9M-L[CDN]/.test(reg)) return 0;
  if (/^9M-LR/.test(reg)) return 1;
  if (/^9M-LF/.test(reg)) return 2;
  const ac = (acByReg && acByReg.get(reg)) || "";
  if (/^M738$|738/.test(ac)) return 0;
  if (/^M7.8$|7M8|38M/.test(ac)) return 1;
  if (/330/.test(ac)) return 2;
  return 3;
}
function whiteboardLists(socRecords, legs, baseDate) {
  const soc = [], seen = new Set();
  for (const r of socRecords || []) {
    if (seen.has(r.reg)) continue;
    seen.add(r.reg);
    soc.push({ reg: r.reg, text: shortReg(r.reg) + (r.station && r.station !== KUL ? " - " + r.station : "") });
  }
  const acByReg = new Map();
  for (const l of legs || []) if (l.ac && !acByReg.has(l.reg)) acByReg.set(l.reg, l.ac);
  const socSorted = soc.map((x, i) => ({ ...x, i, k: fleetRank(x.reg, acByReg) })).sort((a, b) => a.k - b.k || a.i - b.i).map(x => x.text);
  const last = new Map(), order = [];
  for (const l of legs || []) {
    if (l.source !== "movement" || /^PK-/.test(l.reg)) continue;
    if (!last.has(l.reg)) order.push(l.reg);
    const p = last.get(l.reg);
    if (!p || legDtMs(l.arrDate, l.eta) >= legDtMs(p.arrDate, p.eta)) last.set(l.reg, l);
  }
  const away = order.map((reg, i) => ({ l: last.get(reg), i })).filter(x => x.l.arr !== KUL)
    .map(x => ({ ...x, k: fleetRank(x.l.reg, acByReg) })).sort((a, b) => a.k - b.k || a.i - b.i)
    .map(x => `${shortReg(x.l.reg)} - ${x.l.arr}`);
  const date = `${String(baseDate.d).padStart(2, "0")}/${String(baseDate.m).padStart(2, "0")}`;
  return { date, soc: socSorted, away };
}
function renderWhiteboard(wb) {
  const box = document.getElementById("whiteboardBox");
  if (!box) return;
  box.textContent = "";
  if (!wb) { const p = document.createElement("p"); p.className = "empty"; p.textContent = "Build the board to see the lists."; box.appendChild(p); return; }
  const col = (title, lines, empty, note, red, after) => {
    const d = document.createElement("div"); d.className = "wb-col";
    const h = document.createElement("h3"); h.textContent = `${title} (${lines.length})`; d.appendChild(h);
    if (note) { const n = document.createElement("p"); n.className = "wb-note"; n.textContent = note; d.appendChild(n); }
    const ul = document.createElement("ul");
    if (!lines.length) { const li = document.createElement("li"); li.className = "wb-empty"; li.textContent = empty; ul.appendChild(li); }
    for (const t of lines) { const li = document.createElement("li"); li.textContent = t; if (red && red.includes(t)) li.className = "wb-red"; ul.appendChild(li); }
    d.appendChild(ul);
    if (after) { const n = document.createElement("p"); n.className = "wb-note"; n.textContent = after; d.appendChild(n); }
    const b = document.createElement("button"); b.type = "button"; b.className = "btn-secondary"; b.textContent = "Copy";
    b.addEventListener("click", () => {
      const text = [`${title}`].concat(lines).join("\n");
      const done = () => { b.textContent = "Copied"; setTimeout(() => { b.textContent = "Copy"; }, 1500); };
      if (navigator.clipboard) navigator.clipboard.writeText(text).then(done, () => { b.textContent = "Copy failed"; }); else b.textContent = "Copy failed";
    });
    d.appendChild(b);
    return d;
  };
  box.appendChild(col(`SOC ${wb.date}`, wb.soc, "No SOC in the list (box 5).", "From the SOC list in box 5, in order 737-800, 737-8, A330. - STN = SOC away from KUL."));
  const since = wb.since ? ` Red: changed since ${wb.since}.` : "";
  const back = wb.backNow && wb.backNow.length ? `Now back at KUL (were away${wb.since ? " in " + wb.since : ""}): ${wb.backNow.join(", ")}` : "";
  box.appendChild(col("Not back to KUL (last flight)", wb.away, "Every aircraft ends the plan at KUL.", "Where each aircraft's last flight in the plan ends, in order 737-800, 737-8, A330." + since, wb.awayRed, back));
}

function renderSummary(summary) {
  const box = document.getElementById("summaryBox");
  const s = summary;
  const crossersNote = s.boundaryCrossers.length
    ? `<p class="hint" style="margin-top:8px;">${s.boundaryCrossers.length} transit turnaround(s) straddle the 07:00/19:00 boundary (arrive in one window, depart in the other) — that's why the two Transit rows below differ: `
      + s.boundaryCrossers.map(r => escHtml(`${r.reg} (arr ${r.arrFlt} ${r.sta}`) + " &rarr; " + escHtml(`dep ${r.depFlt} ${r.std})`)).join("; ") + ".</p>"
    : "";
  box.innerHTML = `
    <p style="margin:0 0 12px;font-size:13px;">
      <strong>${s.totalArr}</strong> total arrivals into KUL &nbsp;·&nbsp;
      <strong>${s.totalDep}</strong> total departures from KUL &nbsp;(whole day)
    </p>
    <table>
      <thead><tr><th>Category (MYT)</th><th>Day 0700-1900</th><th>Night 1900-0700</th></tr></thead>
      <tbody>
        <tr style="font-weight:600;"><td>TOTAL arrivals into KUL</td><td>${s.totalArrWindow.day}</td><td>${s.totalArrWindow.night}</td></tr>
        <tr style="font-weight:600;"><td>TOTAL departures from KUL</td><td>${s.totalDepWindow.day}</td><td>${s.totalDepWindow.night}</td></tr>
        <tr><td>Arrivals — layover or nightstop</td><td>${s.arrLayoverOrNightstop.day}</td><td>${s.arrLayoverOrNightstop.night}</td></tr>
        <tr><td>Departures — layover or nightstop</td><td>${s.depLayoverOrNightstop.day}</td><td>${s.depLayoverOrNightstop.night}</td></tr>
        <tr><td>Transit (by arrival time)</td><td>${s.transitByArr.day}</td><td>${s.transitByArr.night}</td></tr>
        <tr><td>Transit (by departure time)</td><td>${s.transitByDep.day}</td><td>${s.transitByDep.night}</td></tr>
      </tbody>
    </table>
    <p class="hint" style="margin-top:10px;">
      Breakdown — layover arrivals ${s.layoverArr.day}/${s.layoverArr.night},
      nightstop arrivals ${s.nightstopArr.day}/${s.nightstopArr.night},
      layover departures ${s.layoverDep.day}/${s.layoverDep.night},
      nightstop departures ${s.nightstopDep.day}/${s.nightstopDep.night} (day/night).
      Layover = turnaround &gt;120 min. Transit = turnaround &le;120 min. Nightstop = last location of the flight plan is KUL.
      Reconciliation: Arrivals + Transit(by arrival) = total arrivals per window; Departures + Transit(by departure) = total departures per window.
    </p>
    ${crossersNote}
  `;
}

function renderTable(containerId, columns, cellRows, emptyMsg, rowClasses = [], arrivalBlueFlags = [], rowTitles = [], redCells = []) {
  const box = document.getElementById(containerId);
  box.innerHTML = "";
  if (!cellRows.length) {
    box.innerHTML = `<p class="empty">${emptyMsg}</p>`;
    return [];
  }
  const table = document.createElement("table");
  const thead = document.createElement("thead");
  const headTr = document.createElement("tr");
  for (const c of columns) { const th = document.createElement("th"); th.textContent = c; headTr.appendChild(th); }
  thead.appendChild(headTr);
  table.appendChild(thead);
  const tbody = document.createElement("tbody");
  const rendered = [];
  cellRows.forEach((cells, i) => {
    const tr = document.createElement("tr");
    if (rowClasses[i]) tr.className = rowClasses[i];
    if (rowTitles[i]) tr.title = rowTitles[i];
    const rowVals = [];
    cells.forEach((val, colIdx) => {
      const td = document.createElement("td");
      td.textContent = val;
      if (!/hl-|cancelled/.test(rowClasses[i] || "") && arrivalBlueFlags[i] && ARRIVAL_COLUMN_INDICES.includes(colIdx)) {
        td.className = "td-blue-arrival";
      }
      if (redCells[i] && redCells[i].includes(colIdx)) td.classList.add("rev-chg");   // changed since the previous revision
      tr.appendChild(td);
      rowVals.push(val);
    });
    tbody.appendChild(tr);
    rendered.push(rowVals);
  });
  table.appendChild(tbody);
  box.appendChild(table);
  return rendered;
}

/* ---------------- pipeline glue ---------------- */

let lastView = []; // [{cells, hl, blue, cancelled}] of the board on screen
let lastStatusRecords = [];
let lastSummary = null;

// Mark rows that need a look: shown as an orange bar with the reason on hover.
function computeRowFlags(rows, planWarnings, socNotes, eobNotes) {
  const add = (r, why) => { if (!r.flags.includes(why)) r.flags.push(why); };
  rows.forEach(r => { r.flags = []; });
  for (const r of rows) {
    if (r.rowKind === "turnaround" && r.depDate && r.arrDate && r.std && r.sta && dateISO(r.depDate) + r.std < dateISO(r.arrDate) + r.sta) add(r, "Departs before the aircraft lands");
  }
  for (const w of planWarnings) {
    const rm = w.match(/\b(?:9M|PK)-[A-Z]{3}\b/);
    if (!rm) continue;
    const flts = w.match(/\b(?:OD|MY|ID|JT|IU)\d+[A-Z]?\b/g) || [];
    const why = w.replace(/^CHECK\s+/, "").split(" — [")[0];
    const mine = rows.filter(r => r.reg === rm[0]);
    const hit = mine.filter(r => flts.includes(r.arrFlt) || flts.includes(r.depFlt));
    (hit.length ? hit : mine).forEach(r => add(r, why));
  }
  if (socNotes) for (const s of socNotes.offGround) {
    const reg = s.split(" ")[0];
    rows.filter(r => r.reg === reg && /SOC/.test(r.remark || "")).forEach(r => add(r, "SOC time differs from the board"));
  }
  if (eobNotes) for (const r of rows) for (const who of r.eobUnknown || []) add(r, "EOB name not found on the roster: " + who + ". Add a nickname in the box above the Validation Report");
  if (eobNotes) for (const s of eobNotes.timeMismatch) {
    const f = s.split(":")[0];
    rows.filter(r => r.depFlt === f).forEach(r => add(r, "EOB time differs from the board: " + s));
  }
}

function parseBaseDate() {
  const val = document.getElementById("baseDate").value; // YYYY-MM-DD
  if (!val) return null;
  const [y, m, d] = val.split("-").map(Number);
  return { y, m, d };
}

function runPipeline() {
  const statusEl = document.getElementById("status");
  const baseDate = parseBaseDate();
  if (!baseDate) { statusEl.textContent = "Set the base date first."; return; }

  // box 2 = base plan, box 3 = new revision. Build from the new revision if there is one, else from the base.
  const baseText = document.getElementById("revText").value;
  const newRevText = document.getElementById("movementText").value;
  const movementText = newRevText.trim() ? newRevText : baseText;
  const bayText = document.getElementById("bayText").value;
  if (!movementText.trim()) { statusEl.textContent = "Load the Daily Movement Plan (box 2) or a new revision (box 3) first."; return; }
  const bayDataProvided = bayText.trim().length > 0;
  const dateNote = dateBoxNote(movementText, baseDate);

  const { legs, independentLegs, warnings } = parseMovementPlan(movementText, baseDate);
  const charterLegs = parseCharterSection(movementText, baseDate);
  // a plan with real text in it that gives no flights at all means the plan's layout changed under the reader
  const planLines = movementText.split(/\r?\n/).filter(l => l.trim()).length;
  if (!legs.length && !charterLegs.length && planLines >= 15 && window.opsGlitch)
    window.opsGlitch("Movement plan read but no flights found", `${planLines} lines of text, base date ${baseDate}. First lines: ` + movementText.split(/\r?\n/).filter(l => l.trim()).slice(0, 4).join(" / ").slice(0, 300));
  let allLegs = legs.concat(charterLegs);
  let allIndependentLegs = independentLegs.concat(charterLegs);
  // box 1 ticked as newer than today's base: its changes to flights that started yesterday come first (see mergePrevDayLegs)
  const prevForMerge = document.getElementById("prevMovementText").value;
  let prevMerge = null;
  if (document.getElementById("prevIsNewer").checked && prevForMerge.trim()) {
    if (newRevText.trim()) prevMerge = { skipped: true };
    else {
      const pl = parseMovementPlan(prevForMerge, addDays(baseDate, -1)).legs;
      const m = mergePrevDayLegs(allLegs, pl, baseDate);
      allLegs = m.legs;
      allIndependentLegs = mergePrevDayLegs(allIndependentLegs, pl, baseDate).legs; // same change, so "plan read twice" still compares like with like
      prevMerge = m.notes;
      warnings.push(...prevDayLocationBreaks(allLegs, pl));
    }
  }
  warnings.push(...checkSequenceAnomalies(allLegs));
  const revText = newRevText.trim() && baseText.trim() ? baseText : ""; // keep the base plan's order only when both plans are loaded
  let revNotes = null, baseRows = null, orderNotes = null, revDet = null, revSince = null, comparedLegs = null;
  if (revText.trim() && document.getElementById("keepBaseOrder").checked) {
    const pr = parseMovementPlan(revText, baseDate);
    baseRows = sortBoard(buildKulRows(pr.legs.concat(parseCharterSection(revText, baseDate))));
  }
  const cmp = pickRevComparison(document.getElementById("baseDate").value, movementText, baseText, newRevText,
    new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
  if (cmp) {                                                       // what changed since the plan built before this one
    const pc = parseMovementPlan(cmp.text, baseDate);
    comparedLegs = pc.legs;
    revDet = compareRevisionsDetailed(allLegs, pc.legs.concat(parseCharterSection(cmp.text, baseDate)));
    revNotes = revDet.notes; revSince = cmp.label;
  }

  let rows = buildKulRows(allLegs);
  const bayRecords = bayDataProvided ? parseBayAllotment(bayText, allLegs) : [];
  const { unmatchedBoardRows, unmatchedBayRecords, statusRecords } = mergeBayIntoBoard(rows, bayRecords);
  rows = sortBoard(rows);
  let displayRows = null;
  if (baseRows) { const o = orderLikeBase(rows, baseRows); rows = o.rows; orderNotes = o.notes; displayRows = o.display; }

  const eobText = document.getElementById("eobText").value;
  const eobNotes = eobText.trim() ? mergeEobIntoBoard(rows, parseEobList(eobText), ROSTER_NICKS, ROSTER_NAMES) : null;

  const prevMovementText = document.getElementById("prevMovementText").value;
  let carryOverNote = "";
  if (prevMovementText.trim()) {
    const prevBaseDate = addDays(baseDate, -1);
    const { legs: prevLegs } = parseMovementPlan(prevMovementText, prevBaseDate);
    const prevCharterLegs = parseCharterSection(prevMovementText, prevBaseDate);
    const prevRows = sortBoard(buildKulRows(prevLegs.concat(prevCharterLegs)));
    const { carriedCount, leftBlankCount } = applyPreviousDayCarryOver(rows, prevRows, baseDate);
    carryOverNote = ` ${carriedCount} arrival(s) carried over from the previous day's file (marked *), ${leftBlankCount} left blank (night-stops: landed on the previous day or before 0400 MYT).`;
  }

  const socText = document.getElementById("socText").value;
  const socNotes = socText.trim() ? mergeSocIntoBoard(rows, parseSocList(socText), baseDate) : null;
  const planFgs = charterFgsRegs(movementText);                     // PK- aircraft marked "REQ FGS" in the plan
  const fgsNotes = FGS_LIST || planFgs.length ? mergeFgsIntoBoard(rows, (FGS_LIST || []).concat(planFgs.map(reg => ({ reg, remark: "" })))) : null;
  if (fgsNotes) { fgsNotes.fromPlan = planFgs; fgsNotes.listRead = !!FGS_LIST; }

  computeRowFlags(rows, warnings, socNotes, eobNotes);
  if (prevMerge && prevMerge.changed) prevMerge.rowsMarked = markPrevDayRows(rows, prevMerge.changed, addDays(baseDate, -1));
  const shown = displayRows || rows; // with a base revision, flights that were dropped stay as greyed CANCELLED rows
  if (revDet && comparedLegs) { // the compared plan as board rows, to compare cell by cell (with the same * carry-over)
    const pr = buildKulRows(comparedLegs.concat(parseCharterSection(cmp.text, baseDate)));
    if (prevMovementText.trim()) {
      const pd = addDays(baseDate, -1);
      applyPreviousDayCarryOver(pr, buildKulRows(parseMovementPlan(prevMovementText, pd).legs.concat(parseCharterSection(prevMovementText, pd))), baseDate);
    }
    revDet.prevRows = pr;
  }
  const revRowsMarked = markRevisionChanges(shown, revDet, revSince);
  if (socNotes && revDet && revDet.prevRows) socNotes.moved = markSocMoves(shown, revDet.prevRows, parseSocList(socText), baseDate, revSince);
  if (revNotes) { revNotes.since = revSince; revNotes.rowsMarked = revRowsMarked; }
  const rowClasses = shown.map(r => {
    if (r.cancelled) return "cancelled";
    const h = rowHighlightFull(r);
    return (h ? `hl-${h}` : "") + (r.flags && r.flags.length ? " flagged" : "");
  });
  const rowTitles = shown.map(r => (r.flags || []).concat(r.revWhy ? [r.revWhy] : []).join(" | "));
  const arrivalBlueFlags = shown.map(r => !r.cancelled && rowHighlightArrivalBlue(r));
  const renderedCells = renderTable("boardBox", OUTPUT_COLUMNS, shown.map(rowToCells), "No board built yet.", rowClasses, arrivalBlueFlags, rowTitles, shown.map(r => r.revRed));
  renderTable("statusBox", ["REG", "STATUS"], statusRecords.map(r => [r.reg, r.status]), bayDataProvided ? "No status records yet." : "No bay allotment text provided yet.");

  const { allOk, report } = runValidation(allLegs, allIndependentLegs, rows, unmatchedBoardRows, unmatchedBayRecords, renderedCells, warnings, bayDataProvided, findNegativeTurnarounds(allLegs), eobNotes, revNotes, socNotes, orderNotes, shown, dateNote, fgsNotes, prevMerge);
  renderReport(report, allOk);
  renderEobNickBox(eobNotes);
  renderSocPickBox(socNotes);

  const summary = computeSummary(rows);
  renderSummary(summary);
  const wb = whiteboardLists(socText.trim() ? parseSocList(socText) : [], allLegs, baseDate);
  if (comparedLegs) { // red: where an aircraft now ends differently from the plan it is compared with
    const before = whiteboardLists([], comparedLegs, baseDate).away, regOf = t => t.split(" - ")[0];
    wb.awayRed = wb.away.filter(t => !before.includes(t));
    wb.backNow = before.filter(t => !wb.away.some(n => regOf(n) === regOf(t))).map(regOf);
    wb.since = revSince;
  }
  renderWhiteboard(wb);

  const planDate = document.getElementById("baseDate").value;
  const snap = makeSnapshot(shown, rowClasses, rowTitles, arrivalBlueFlags, summary, report, allOk, statusRecords, planDate, rows.length);
  snap.wb = wb; // the whiteboard lists, so view logins see them on the saved board
  adoptSnapshot(snap);
  saveDay();
  const statusNow = document.getElementById("status");
  HOST.saveBoard(planDate, snap).then(() => {
    refreshSavedDates();
    if (!isViewMode()) statusNow.textContent += " Saved for " + planDate + ".";
  }, e => { statusNow.textContent += " NOT saved (" + ((e && (e.code || e.message)) || e) + ")."; });
  const bayNote = bayDataProvided ? `${statusRecords.length} status-only tail(s).` : "no bay allotment yet — BAY column left blank, paste it in and rebuild to fill it.";
  statusEl.textContent = `Built ${rows.length} board row(s), ${bayNote} ${allOk ? "All validation checks passed." : "Validation found issues — see report below."}${carryOverNote}`;
  linkReport();
  foldInputs(true);
}

/* ---------------- boxes 1 to 6: folded once the board is built (Wilsent, 5 Dec 2026) ----------------
   On a phone the board started about 4,866px down the page, six screens past boxes already filled in. After a build
   the boxes fold to their headings; tap a heading to open that one, or "Open the boxes above" for all of them. */
function inputCards() { return Array.from(document.querySelectorAll(".input-card")); }
function foldInputs(on) {
  inputCards().forEach(c => c.classList.toggle("folded", !!on));
  const jump = document.getElementById("jumpBtn"), open = document.getElementById("openInputsBtn");
  if (jump) jump.hidden = !on;
  if (open) open.hidden = !on;
}
document.addEventListener("click", (e) => {
  const h = e.target && e.target.closest && e.target.closest(".input-card > h2");
  if (h) h.parentNode.classList.toggle("folded");
});
document.getElementById("jumpBtn").addEventListener("click", () => {
  const b = document.getElementById("boardCard");
  if (b) b.scrollIntoView({ behavior: "smooth", block: "start" });
});
document.getElementById("openInputsBtn").addEventListener("click", () => {
  foldInputs(false);
  const first = document.querySelector(".input-card");
  if (first) first.scrollIntoView({ behavior: "smooth", block: "start" });
});

const HIGHLIGHT_FILL_ARGB = {
  amber: "FFFDECC8",
  violet: "FFEAD9F7",
  blue: "FFD9E6FB",
};

async function downloadXlsx() {
  const wb = new ExcelJS.Workbook();

  const ws1 = wb.addWorksheet("Movement Board");
  ws1.addRow(OUTPUT_COLUMNS).font = { bold: true };
  OUTPUT_COLUMNS.forEach((header, i) => { ws1.getColumn(i + 1).width = Math.max(12, header.length + 2); });
  ws1.getColumn(OUTPUT_COLUMNS.indexOf("EOB") + 1).width = 44; // long staff names
  lastView.forEach(row => {
    const excelRow = ws1.addRow(row.cells);
    if (row.cancelled) {
      excelRow.eachCell({ includeEmpty: true }, cell => { cell.font = { color: { argb: "FF888888" }, strike: true }; });
    } else if (row.hl) {
      excelRow.eachCell({ includeEmpty: true }, cell => {
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: HIGHLIGHT_FILL_ARGB[row.hl] } };
      });
    } else if (row.blue) {
      ARRIVAL_COLUMN_INDICES.forEach(colIdx => {
        excelRow.getCell(colIdx + 1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: HIGHLIGHT_FILL_ARGB.blue } };
      });
    }
    if (row.red) row.red.forEach(ci => { const c = excelRow.getCell(ci + 1); c.font = { ...(c.font || {}), color: { argb: "FFDC2626" }, bold: true }; });
  });

  const ws2 = wb.addWorksheet("Non-Flying Status");
  ws2.addRow(["REG", "STATUS"]).font = { bold: true };
  ws2.getColumn(1).width = 14;
  ws2.getColumn(2).width = 40;
  lastStatusRecords.forEach(r => ws2.addRow([r.reg, r.status]));

  if (lastSummary) {
    const s = lastSummary;
    const ws3 = wb.addWorksheet("Summary");
    ws3.getColumn(1).width = 34;
    ws3.getColumn(2).width = 16;
    ws3.getColumn(3).width = 16;
    const summaryRows = [
      ["Metric", "Whole day"],
      ["Total arrivals into KUL", s.totalArr],
      ["Total departures from KUL", s.totalDep],
      [],
      ["Category", "Day 0700-1900", "Night 1900-0700"],
      ["TOTAL arrivals into KUL", s.totalArrWindow.day, s.totalArrWindow.night],
      ["TOTAL departures from KUL", s.totalDepWindow.day, s.totalDepWindow.night],
      ["Arrivals - layover or nightstop", s.arrLayoverOrNightstop.day, s.arrLayoverOrNightstop.night],
      ["Departures - layover or nightstop", s.depLayoverOrNightstop.day, s.depLayoverOrNightstop.night],
      ["Transit (by arrival time)", s.transitByArr.day, s.transitByArr.night],
      ["Transit (by departure time)", s.transitByDep.day, s.transitByDep.night],
      [],
      ["Reconciliation: Arrivals + Transit(by arrival) = total arrivals per window;"],
      ["Departures + Transit(by departure) = total departures per window."],
      [`${s.boundaryCrossers.length} transit turnaround(s) straddle 07:00/19:00 (arrive one window, depart the other) — that's why the two Transit rows differ.`],
      [],
      ["Breakdown", "Day", "Night"],
      ["  Layover arrivals", s.layoverArr.day, s.layoverArr.night],
      ["  Nightstop arrivals", s.nightstopArr.day, s.nightstopArr.night],
      ["  Layover departures", s.layoverDep.day, s.layoverDep.night],
      ["  Nightstop departures", s.nightstopDep.day, s.nightstopDep.night],
      [],
      ["Movement Board color key: amber (whole row) = JT/IU/ID charter, violet (whole row) = MY (AirBorneo),"],
      ["blue (arrival cells only) = carried over from previous day, or a turnaround arriving before 1000 MYT."],
      ["arrival_only / nightstop rows are never flagged blue."],
    ];
    summaryRows.forEach(r => ws3.addRow(r));
  }

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = "kul_board.xlsx";
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function downloadCsv() {
  const rowsCsv = [OUTPUT_COLUMNS, ...lastView.map(r => r.cells)]
    .map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(","))
    .join("\r\n");
  const blob = new Blob([rowsCsv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = "kul_board.csv";
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/* ---------------- sample data (mirrors the Python self-test) ---------------- */

const SAMPLE_MOVEMENT = `KULOCCOD26203 - 22 JUL 2026
TIME IN UTC
DATE FLIGHT DEP ARR ETD ETA REG AC PAX REMARKS
-----------------------------------------------------------
22.07 OD100 SIN KUL 0100 0200 9M-LNA 738 150
22.07 OD101 KUL PEN 0300 0345 9M-LNA 738 145
22.07 OD102 PEN KUL 0430 0515 9M-LNA 738 140 EDTO
-----------------------------------------------------------
22.07 OD200 BKI KUL 2300 0130 9M-LNB 738 160
-----------------------------------------------------------
22.07 OD300 SIN KUL 1000 1100 9M-LNC 738 155
-----------------------------------------------------------
CHARTER FLIGHTS
PK-BGF/ID-737/C12/Y150
ID501 DPS 220100 KUL 220400
ID502 KUL 221500 DPS 221800`;

const SAMPLE_BAY = `PARKING BAY ALLOTMENT BATIK 22 JULY 2026
9M-LNA
ARR OD100 DEP OD101 -B23
ARR OD102 N/S KUL -TBA
9M-LNB
ARR OD200 N/S KUL -B45
9M-LNC
ARR OD300 N/S KUL -B10
9M-LND
AOG AT KUL - M02
PK-BGF
ARR ID501 DEP ID502 -C27`;

/* ---------------- wiring ---------------- */

/* ---------------- the date from the plan, and remembering the day's inputs ---------------- */
/* ---------------- host adapter: where the day's inputs and the built board are kept ----------------
   Standalone, this uses this browser's localStorage. To merge into another app, define window.KUL_HOST BEFORE this
   script runs (same shape) and nothing else in this file has to change:
     mode: "edit" | "view"            view = only shows / prints / downloads the saved board
     userName: string                 optional, stored with the saved board
     loadInputs(iso) / saveInputs(iso, obj)      the six input boxes for a plan date (iso = "YYYY-MM-DD")
     loadBoard(iso) / saveBoard(iso, snapshot)   the built board for a plan date (snapshot is plain JSON)
     listBoardDates()                            array of iso dates that have a saved board, newest first
     loadNicknames()                             optional: the roster's { staffId: nickname } map, for the EOB column
     loadRosterNames(iso)                        optional: { staffId: short name } of everyone on the roster around that date
     saveNickname(id, nick)                      optional: add a nickname to the roster's list (edit logins)
     loadFgsList()                               optional: the roster's FGS list [{ reg, remark }] (same for every date)
   All methods may return a Promise. */
function defaultKulHost() {
  const P_IN = "kulBoard.day.", P_BD = "kulBoard.board.";
  const get = k => { try { const r = localStorage.getItem(k); return r ? JSON.parse(r) : null; } catch (e) { return null; } };
  const keysOf = p => { const ks = []; try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith(p)) ks.push(k); } } catch (e) { /* storage blocked: nothing to tidy */ } return ks.sort(); };
  const put = (p, iso, o) => { try { localStorage.setItem(p + iso, JSON.stringify(o)); keysOf(p).slice(0, Math.max(0, keysOf(p).length - 14)).forEach(k => localStorage.removeItem(k)); } catch (e) { /* storage blocked */ } };
  return {
    mode: "edit", userName: "",
    loadInputs: async iso => get(P_IN + iso), saveInputs: async (iso, o) => put(P_IN, iso, o),
    loadBoard: async iso => get(P_BD + iso), saveBoard: async (iso, o) => put(P_BD, iso, o),
    listBoardDates: async () => keysOf(P_BD).map(k => k.slice(P_BD.length)).reverse(),
    forgetInputs: async iso => { try { localStorage.removeItem(P_IN + iso); } catch (e) { /* storage blocked: nothing kept to forget */ } },
    loadNicknames: async () => get("ops_nicknames"),
    loadRosterNames: async () => null,                             // no database: only nicknames
    loadFgsList: async () => get("ops_fgs"),
    saveNickname: async (id, nick) => { const m = get("ops_nicknames") || {}; m[id] = nick; localStorage.setItem("ops_nicknames", JSON.stringify(m)); },
  };
}
const HOST = (typeof window !== "undefined" && window.KUL_HOST) || defaultKulHost();
/* Revisions: compare the plan being built with the one built just before it for this date (Rev 0 → Rev A → Rev B…),
   so only the latest changes are red. Building the same plan again (e.g. after adding bays) keeps the same red.
   Remembered with the day's inputs (key _rev), so another edit login carries on from the same point. */
let REV_STATE = null;   // { iso, lastText, lastLabel, cmpText, cmpLabel }
const normPlan = t => String(t || "").replace(/\s+/g, " ").trim();
function planLabel(text, fallback) {
  const m = String(text || "").match(/\bREV(?:ISION)?\.?\s*[:#-]?\s*([A-Z]|\d{1,2})\b/i);
  return m ? "Rev " + m[1].toUpperCase() : fallback;
}
function pickRevComparison(iso, movementText, baseText, newRevText, nowLabel) {
  const st = REV_STATE && REV_STATE.iso === iso ? REV_STATE : { iso };
  const label = planLabel(movementText, newRevText.trim() ? "the new revision" : "the base plan");
  if (st.lastText != null && normPlan(st.lastText) !== normPlan(movementText)) {
    st.cmpText = st.lastText; st.cmpLabel = st.lastLabel || "the previous plan";       // a newer plan: compare with the last one built
  } else if (st.lastText == null && newRevText.trim() && baseText.trim()) {
    st.cmpText = baseText; st.cmpLabel = planLabel(baseText, "the base plan");         // first build of the day already has a revision
  }
  st.lastText = movementText; st.lastLabel = label + (nowLabel ? ` (built ${nowLabel})` : "");
  REV_STATE = st;
  return st.cmpText ? { text: st.cmpText, label: st.cmpLabel } : null;
}

const DAY_BOXES = [["revText", "base plan"], ["movementText", "new revision"], ["prevMovementText", "previous day"], ["eobText", "EOB"], ["socText", "SOC"], ["bayText", "bay"]];
const isViewMode = () => HOST.mode === "view";

function setDateFromPlan(text) {
  const d = detectPlanDate(text);
  if (!d) return "";
  const box = document.getElementById("baseDate");
  const iso = dateISO(d);
  if (box.value === iso) return "";
  box.value = iso;
  box.dispatchEvent(new Event("change"));
  return ` Date set to ${d.d} ${MON3[d.m - 1]} ${d.y} from the plan.`;
}

async function saveDay() {
  const iso = document.getElementById("baseDate").value;
  if (!iso || isViewMode()) return;
  try {
    const o = {};
    for (const [id] of DAY_BOXES) o[id] = document.getElementById(id).value;
    o._prevNewer = document.getElementById("prevIsNewer").checked;
    if (REV_STATE && REV_STATE.iso === iso) o._rev = { lastText: REV_STATE.lastText || null, lastLabel: REV_STATE.lastLabel || null, cmpText: REV_STATE.cmpText || null, cmpLabel: REV_STATE.cmpLabel || null };
    await HOST.saveInputs(iso, o);
  } catch (e) { /* nothing remembered, everything else still works */ }
}

async function restoreDay() {
  const iso = document.getElementById("baseDate").value;
  const memo = document.getElementById("dayMemo");
  if (!iso) return;
  try {
    if (isViewMode()) { memo.textContent = ""; return; }
    const o = await HOST.loadInputs(iso);
    REV_STATE = o && o._rev && o._rev.lastText ? { iso, ...o._rev } : { iso };   // which plan this date was last built from
    if (!o) { memo.textContent = ""; return; }
    const got = [];
    for (const [id, label] of DAY_BOXES) {
      const box = document.getElementById(id);
      if (o[id] && o[id].trim() && !box.value.trim()) { box.value = o[id]; got.push(label); }
    }
    if (typeof o._prevNewer === "boolean") document.getElementById("prevIsNewer").checked = o._prevNewer;
    memo.textContent = got.length ? `Saved for this date and put back into the empty boxes: ${got.join(", ")}.` : "";
  } catch (e) { memo.textContent = ""; }
}

/* ---- the built board as plain JSON (saved per day; view logins only read this) ---- */
function makeSnapshot(shown, rowClasses, rowTitles, arrivalBlueFlags, summary, report, allOk, statusRecords, planDate, rowCount) {
  return {
    v: 1, savedAt: Date.now(), savedBy: HOST.userName || "", planDate, rowCount, allOk,
    rows: shown.map((r, i) => ({ cells: rowToCells(r), cls: rowClasses[i] || "", title: rowTitles[i] || "", hl: r.cancelled ? null : (rowHighlightFull(r) || null), blue: !!arrivalBlueFlags[i], cancelled: !!r.cancelled, red: r.revRed || null })),
    summary: { ...summary, boundaryCrossers: summary.boundaryCrossers.map(r => ({ reg: r.reg, arrFlt: r.arrFlt, sta: r.sta, depFlt: r.depFlt, std: r.std })) },
    report, status: statusRecords.map(r => [r.reg, r.status]),
  };
}
function adoptSnapshot(snap) { // what downloads and print use
  lastView = snap.rows; lastSummary = snap.summary; lastStatusRecords = snap.status.map(([reg, status]) => ({ reg, status }));
  const has = snap.rows.length > 0;
  for (const id of ["xlsxBtn", "csvBtn", "printBtn"]) document.getElementById(id).disabled = !has;
  document.getElementById("printHeader").innerHTML =
    `<strong>KUL Movement Board</strong> &nbsp; Plan date ${escHtml(snap.planDate)} (MYT) &nbsp;·&nbsp; ${snap.rowCount} rows` +
    ` &nbsp;·&nbsp; ${snap.summary.totalArr} arrivals / ${snap.summary.totalDep} departures` +
    ` &nbsp;·&nbsp; printed ${escHtml(new Date().toLocaleString())}`;
}
function showSnapshot(snap, note) {
  renderEobNickBox(null);                                          // the "names to add" box belongs to a fresh build only
  renderTable("boardBox", OUTPUT_COLUMNS, snap.rows.map(r => r.cells), "No board built yet.", snap.rows.map(r => r.cls), snap.rows.map(r => r.blue && !r.cancelled), snap.rows.map(r => r.title), snap.rows.map(r => r.red || null));
  renderTable("statusBox", ["REG", "STATUS"], snap.status, "No status records yet.");
  renderReport(snap.report, snap.allOk);
  renderSummary(snap.summary);
  renderWhiteboard(snap.wb || null);
  adoptSnapshot(snap);
  const when = snap.savedAt ? new Date(snap.savedAt).toLocaleString() : "";
  document.getElementById("status").textContent = `${note || "Saved board"} for ${snap.planDate}: ${snap.rowCount} row(s)${when ? ", saved " + when : ""}${snap.savedBy ? " by " + snap.savedBy : ""}.`;
}
async function showSavedBoard(iso, onlyIfEmpty) {
  if (!iso) return false;
  if (onlyIfEmpty && document.querySelector("#boardBox table")) return false;
  try {
    const snap = await HOST.loadBoard(iso);
    if (!snap) { if (!onlyIfEmpty) document.getElementById("status").textContent = `No saved board for ${iso}.`; return false; }
    showSnapshot(snap);
    return true;
  } catch (e) { return false; }
}
async function refreshSavedDates() {
  const box = document.getElementById("savedDates");
  try {
    const dates = (await HOST.listBoardDates()) || [];
    box.innerHTML = dates.length ? "Saved boards: " + dates.slice(0, 14).map(d => `<button type="button" class="btn-secondary chip" data-iso="${escHtml(d)}">${escHtml(d)}</button>`).join(" ") : "";
    box.querySelectorAll("button").forEach(b => b.addEventListener("click", () => { const el = document.getElementById("baseDate"); el.value = b.dataset.iso; el.dispatchEvent(new Event("change")); }));
  } catch (e) { box.textContent = ""; }
}
function applyMode() {
  const view = isViewMode();
  document.body.classList.toggle("view-only", view);
  document.getElementById("buildTitle").textContent = view ? "Board date" : "7 · Build the board";
  if (view) document.getElementById("pageIntro").textContent = "Saved movement board. Pick a date to see it, print it or download it.";
}

document.getElementById("baseDate").addEventListener("change", async () => {
  try { const v = document.getElementById("baseDate").value; if (v) { sessionStorage.setItem("ops_date", v); sessionStorage.removeItem("ops_date_from"); } } catch (e) { /* storage blocked: the roster keeps its own date */ }
  await restoreDay();
  await showSavedBoard(document.getElementById("baseDate").value, !isViewMode());
});
(function () {
  const cb = document.getElementById("nsLast");
  if (!cb) return;
  cb.checked = NS_LAST;
  cb.addEventListener("change", () => {
    NS_LAST = cb.checked;
    try { localStorage.setItem("kul_ns_last", NS_LAST ? "1" : "0"); } catch (e) { /* only for this visit */ }
    if (!isViewMode() && document.querySelector("#boardBox table") && document.getElementById("revText").value.trim()) {
      try { runPipeline(); } catch (err) { document.getElementById("status").textContent = "Error: " + err.message; }
    }
  });
})();
document.getElementById("forgetDayBtn").addEventListener("click", async () => {
  const iso = document.getElementById("baseDate").value;
  try { if (iso && HOST.forgetInputs) await HOST.forgetInputs(iso); } catch (e) { (window.opsQuiet ? window.opsQuiet : function () { return function () {}; })("Saved inputs could not be forgotten")(e); }
  REV_STATE = { iso };                                               // the next build starts the revision chain again
  document.getElementById("dayMemo").textContent = iso ? "Forgot the saved inputs for this date (and which revision was built last)." : "";
});

document.getElementById("pdfInput").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  const pdfStatus = document.getElementById("pdfStatus");
  if (!file) return;
  pdfStatus.textContent = "Extracting text from PDF…";
  try {
    const text = await extractPdfText(file);
    document.getElementById("movementText").value = text;
    pdfStatus.textContent = `Extracted ${text.split("\n").length} line(s) from "${file.name}". Review/edit above before parsing — PDF text extraction can misjudge column spacing.` + setDateFromPlan(text);
  } catch (err) {
    pdfStatus.textContent = "Failed to extract text: " + err.message;
  }
});

document.getElementById("prevPdfInput").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  const prevPdfStatus = document.getElementById("prevPdfStatus");
  if (!file) return;
  prevPdfStatus.textContent = "Extracting text from PDF…";
  try {
    const text = await extractPdfText(file);
    document.getElementById("prevMovementText").value = text;
    prevPdfStatus.textContent = `Extracted ${text.split("\n").length} line(s) from "${file.name}". Review/edit above before parsing.`;
  } catch (err) {
    prevPdfStatus.textContent = "Failed to extract text: " + err.message;
  }
});

document.getElementById("eobPdfInput").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  const st = document.getElementById("eobPdfStatus");
  if (!file) return;
  st.textContent = "Extracting text from PDF…";
  try {
    const text = await extractPdfText(file);
    document.getElementById("eobText").value = text;
    st.textContent = `Extracted ${text.split("\n").length} line(s) from "${file.name}". Review before building.`;
  } catch (err) {
    st.textContent = "Failed to extract text: " + err.message;
  }
});

document.getElementById("revPdfInput").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  const st = document.getElementById("revPdfStatus");
  if (!file) return;
  st.textContent = "Extracting text from PDF…";
  try {
    const text = await extractPdfText(file);
    document.getElementById("revText").value = text;
    st.textContent = `Extracted ${text.split("\n").length} line(s) from "${file.name}". Review before building.` + setDateFromPlan(text);
  } catch (err) {
    st.textContent = "Failed to extract text: " + err.message;
  }
});

let socOcrWorkerPromise = null;
function loadScriptOnce(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script"); s.src = src; s.onload = resolve; s.onerror = () => reject(new Error("could not load " + src));
    document.head.appendChild(s);
  });
}
async function getSocOcrWorker() {
  if (!socOcrWorkerPromise) {
    socOcrWorkerPromise = (async () => {
      if (!window.Tesseract) await loadScriptOnce("https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js");
      return await window.Tesseract.createWorker("eng");
    })();
    socOcrWorkerPromise.catch(() => { socOcrWorkerPromise = null; });
  }
  return socOcrWorkerPromise;
}
async function socImageFromFile(file) {
  const bmp = await createImageBitmap(file);
  const c = document.createElement("canvas"); c.width = bmp.width; c.height = bmp.height;
  const ctx = c.getContext("2d"); ctx.drawImage(bmp, 0, 0);
  const id = ctx.getImageData(0, 0, c.width, c.height);
  return { data: id.data, width: id.width, height: id.height };
}
async function socOcr(prep, whitelist) {
  const worker = await getSocOcrWorker();
  await worker.setParameters({ tessedit_char_whitelist: whitelist, tessedit_pageseg_mode: "6" });
  const c = document.createElement("canvas"); c.width = prep.width; c.height = prep.height;
  const ctx = c.getContext("2d"), id = ctx.createImageData(prep.width, prep.height);
  for (let i = 0; i < prep.data.length; i++) { const v = prep.data[i]; id.data[i * 4] = v; id.data[i * 4 + 1] = v; id.data[i * 4 + 2] = v; id.data[i * 4 + 3] = 255; }
  ctx.putImageData(id, 0, 0);
  const r = await worker.recognize(c);
  return r.data.text;
}
document.getElementById("socImgInput").addEventListener("change", async (e) => {
  const files = Array.from(e.target.files || []);
  const st = document.getElementById("socImgStatus");
  if (!files.length) return;
  const box = document.getElementById("socText");
  const lines = [], warns = [];
  try {
    for (const f of files) {
      st.textContent = `Reading "${f.name}" — the first picture takes longer (loading the text reader)…`;
      const img = await socImageFromFile(f);
      const { socs, warn } = await socReadChart(img, socOcr);
      socs.forEach(s => lines.push(s.text));
      warn.forEach(w => warns.push(`${f.name}: ${w}`));
      // tell Self-check when the reader comes back empty-handed: an MCC chart always has SOC boxes on it
      const about = `${f.name}, ${img.width}x${img.height} px, ${Math.round(f.size / 1024)} KB. Reader notes: ${warn.join(" | ") || "none"}`;
      if (!socs.length && window.opsGlitch) window.opsGlitch("SOC reader found no SOC in a chart picture", about);
      else if (warn.some(w => /aircraft name could not be read/.test(w)) && window.opsGlitch) window.opsGlitch("SOC reader could not read an aircraft name", about);
    }
    const have = new Set(box.value.split(/\r?\n/).map(l => l.trim()));
    const fresh = lines.filter(l => !have.has(l));
    if (fresh.length) box.value = (box.value.trim() ? box.value.trim() + "\n" : "") + fresh.join("\n");
    const away = lines.filter(l => /\([A-Z]{3}\)/.test(l)).length; // all found, not only the new ones (it said 0 on a re-upload)
    st.textContent = `Found ${lines.length} SOC box(es) (${away} at other stations — kept in the list but ignored). Check the list below against MCC before building.` + (warns.length ? " Notes: " + warns.join(" | ") : "");
  } catch (err) {
    st.textContent = "Could not read the picture: " + err.message + ". You can still type the SOC list by hand.";
    if (window.opsGlitch) window.opsGlitch("SOC reader could not read a chart picture", err.message + " · " + files.map(f => f.name + " " + Math.round(f.size / 1024) + " KB").join(", "));
  }
});

/* roster names for the EOB column: nicknames from the login's database (host), else this browser's copy kept by the
   roster page; and the short names on the roster around the plan date (host only), to know who is on the roster */
let ROSTER_NICKS = null, ROSTER_NAMES = null;
const within5s = p => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error("timeout")), 5000))]);
async function loadRosterNicknames() {
  ROSTER_NICKS = null; ROSTER_NAMES = null;
  if (typeof HOST.loadNicknames === "function") {
    try { const v = await within5s(HOST.loadNicknames()); if (v && typeof v === "object") ROSTER_NICKS = v; } catch (e) { (window.opsQuiet ? window.opsQuiet : function () { return function () {}; })("Nicknames could not be read for the EOB names")(e); /* then the copy on this device, below */ }
  }
  if (!ROSTER_NICKS) { try { const raw = localStorage.getItem("ops_nicknames"); if (raw) ROSTER_NICKS = JSON.parse(raw) || null; } catch (e) { /* no copy on this device: the names stay as on the plan */ } }
  const iso = document.getElementById("baseDate").value;
  if (iso && typeof HOST.loadRosterNames === "function") {
    try { const v = await within5s(HOST.loadRosterNames(iso)); if (v && typeof v === "object") ROSTER_NAMES = v; } catch (e) { (window.opsQuiet ? window.opsQuiet : function () { return function () {}; })("Roster names could not be read for the EOB names")(e); /* only nicknames then */ }
  }
}

/* "Names to add": EOB people not found on the roster. An edit login types a nickname and saves it to the roster's
   nickname list (settings/nicknames), then the board is built again with it. View logins see the list only. */
// SOCs the rules could not place, or that do not fit where they went: the places they could go, to pick from.
// Picking one replaces that SOC's line in the SOC list box (so it is saved with the day) and builds again.
function renderSocPickBox(socNotes) {
  const box = document.getElementById("socPickBox");
  if (!box) return;
  const list = (socNotes && socNotes.pick) || [];
  box.textContent = "";
  box.hidden = !list.length;
  if (!list.length) return;
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const edit = !isViewMode();
  box.appendChild(el("h3", null, `SOC to place (${list.length})`));
  box.appendChild(el("p", "eob-nick-help", edit
    ? "These SOCs could not be placed by the rules, or do not fit where they went. An SOC needs 2h40 on the ground. Pick where it should go: its line in the SOC list is replaced and the board is built again. Places with 2h40 or more come first."
    : "These SOCs could not be placed by the rules, or do not fit where they went. An edit login can pick where they go."));
  for (const p of list) {
    const div = el("div", "soc-pick");
    div.appendChild(el("div", "soc-pick-head", `${p.raw}: ${p.why}`));
    if (!p.options.length) div.appendChild(el("div", "soc-pick-none", "Nowhere to put it on this board. Check with MCC, or delete the line from the SOC list."));
    else if (!p.options.some(o => o.fits)) div.appendChild(el("div", "soc-pick-none", "No ground stop of 2h40 or more for this aircraft on this board. The shorter ones:"));
    for (const o of p.options) {
      if (!edit) { div.appendChild(el("div", "soc-pick-opt", o.label)); continue; }
      const b = el("button", o.fits ? "btn-secondary" : "btn-secondary soc-pick-short", o.label);
      b.type = "button";
      b.addEventListener("click", () => {
        const ta = document.getElementById("socText");
        const lines = ta.value.split(/\r?\n/);
        const i = lines.findIndex(l => l.trim() === p.raw);
        if (i >= 0) lines[i] = o.line; else lines.push(o.line);
        ta.value = lines.join("\n");
        try { runPipeline(); } catch (err) { document.getElementById("status").textContent = "Error: " + err.message; return; }
        document.getElementById("status").textContent += ` SOC for ${p.reg} moved: ${o.line}.`;
      });
      div.appendChild(b);
    }
    box.appendChild(div);
  }
}

function renderEobNickBox(eobNotes) {
  const box = document.getElementById("eobNickBox");
  if (!box) return;
  const list = (eobNotes && eobNotes.unknown) || [];
  box.textContent = "";
  box.hidden = !list.length;
  if (!list.length) return;
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const edit = !isViewMode() && typeof HOST.saveNickname === "function";
  box.appendChild(el("h3", null, `EOB names not found on the roster (${list.length})`));
  box.appendChild(el("p", "eob-nick-help", edit
    ? "These staff IDs are not on the roster and have no nickname, so the board shows the PDF name. Type the nickname to use (a suggestion is filled in), then Save. It is added to the roster's nicknames, so the roster shows it too and next time they are found."
    : "These staff IDs are not on the roster and have no nickname, so the board shows the PDF name. An edit login can add their nicknames."));
  const tbl = el("table", "eob-nick-table"), head = el("tr");
  ["Staff ID", "Name in the EOB list", "Flight", edit ? "Nickname" : ""].forEach(h => head.appendChild(el("th", null, h)));
  tbl.appendChild(head);
  const inputs = [];
  for (const u of list) {
    const tr = el("tr");
    tr.appendChild(el("td", "mono", u.id)); tr.appendChild(el("td", null, u.name)); tr.appendChild(el("td", "mono", u.flights.join(", ")));
    const td = el("td");
    if (edit) { const inp = el("input"); inp.type = "text"; inp.value = u.suggest || ""; inp.maxLength = 30; inp.dataset.id = u.id; inp.setAttribute("aria-label", "Nickname for " + u.name); td.appendChild(inp); inputs.push(inp); }
    tr.appendChild(td); tbl.appendChild(tr);
  }
  box.appendChild(tbl);
  if (!edit) return;
  const btn = el("button", "btn-primary", "Save nicknames and build again"), msg = el("span", "eob-nick-msg");
  btn.type = "button";
  btn.addEventListener("click", async () => {
    const todo = inputs.map(i => [i.dataset.id, i.value.trim().toUpperCase()]).filter(([, n]) => n);
    if (!todo.length) { msg.textContent = "Type at least one nickname first."; return; }
    btn.disabled = true; msg.textContent = "Saving…";
    const failed = [];
    for (const [id, nick] of todo) {
      try { await within5s(HOST.saveNickname(id, nick)); ROSTER_NICKS = Object.assign({}, ROSTER_NICKS || {}, { [id]: nick }); }
      catch (e) { failed.push(`${id} (${(e && (e.code || e.message)) || e})`); }
    }
    if (failed.length) { btn.disabled = false; msg.textContent = "NOT saved: " + failed.join(", "); return; }
    try { runPipeline(); } catch (err) { document.getElementById("status").textContent = "Error: " + err.message; }
    document.getElementById("status").textContent += ` ${todo.length} nickname(s) added to the roster.`;
  });
  const bar = el("div", "eob-nick-bar"); bar.appendChild(btn); bar.appendChild(msg); box.appendChild(bar);
}

/* the roster's FGS list (the same for every date): read before every build */
let FGS_LIST = null;
async function loadFgsList() {
  FGS_LIST = null;
  if (typeof HOST.loadFgsList === "function") {
    try { const v = await within5s(HOST.loadFgsList()); if (Array.isArray(v)) { FGS_LIST = v; return; } } catch (e) { (window.opsQuiet ? window.opsQuiet : function () { return function () {}; })("The FGS list could not be read")(e); /* then the copy on this device, below */ }
  }
  try { const raw = localStorage.getItem("ops_fgs"); if (raw) FGS_LIST = JSON.parse(raw) || null; } catch (e) { /* no copy on this device: the report says the FGS list could not be read */ }
}

document.getElementById("buildBtn").addEventListener("click", async (ev) => {
  // Building reads the FGS list and the nicknames over the network and then does the whole board in one go, which on a
  // phone is a second or two with nothing happening. The button now spins and is locked, so it cannot be started twice.
  const stop = window.opsBusy ? window.opsBusy(ev.currentTarget) : function () {};
  // the board area shimmers while it builds (picked from the preview, 6 Dec 2026); put back if the build fails
  const box = document.getElementById("boardBox"), was = box ? box.innerHTML : "";
  if (box && window.opsSkeleton) window.opsSkeleton(box, 6);
  try {
    await loadFgsList();
    if (document.getElementById("eobText").value.trim()) await loadRosterNicknames();
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));   // let the spinner show before the work
    try { runPipeline(); }
    catch (err) { document.getElementById("status").textContent = "Error: " + err.message; console.error(err); }
  } finally {
    stop();
    if (box && box.querySelector(".ops-skel")) box.innerHTML = was;   // nothing was built: the old board comes back
  }
});

document.getElementById("sampleBtn").addEventListener("click", () => {
  document.getElementById("revText").value = SAMPLE_MOVEMENT; // the sample is a base plan (box 2)
  document.getElementById("movementText").value = "";
  document.getElementById("bayText").value = SAMPLE_BAY;
  document.getElementById("baseDate").value = "2026-07-22";
  document.getElementById("pdfStatus").textContent = "";
});

document.getElementById("xlsxBtn").addEventListener("click", downloadXlsx);
document.getElementById("csvBtn").addEventListener("click", downloadCsv);
document.getElementById("printBtn").addEventListener("click", () => window.print());

/* ---- start-up: mode, saved dates; open the roster page's date, else (view logins / edit with nothing) the newest saved board ---- */
(async function startUp() {
  try { applyMode(); } catch (e) { return; }
  await refreshSavedDates();
  let dates = [];
  try { dates = (await HOST.listBoardDates()) || []; } catch (e) { (window.opsQuiet ? window.opsQuiet : function () { return function () {}; })("Saved board dates could not be listed")(e); }
  const el = document.getElementById("baseDate");
  // the roster page's date (Wilsent, 5 Dec 2026): open on the same day as the roster, saved board or not
  let rosterDate = "";
  try { rosterDate = sessionStorage.getItem("ops_date") || ""; } catch (e) { /* storage blocked: the date is picked by hand */ }
  if (/^\d{4}-\d{2}-\d{2}$/.test(rosterDate) && !el.value) {
    el.value = rosterDate;
    let from = ""; try { from = sessionStorage.getItem("ops_date_from") || ""; } catch (e) { /* storage blocked: only the date is shown */ }
    if (from) document.getElementById("status").textContent = `Roster ${from.trim()}: board for ${rosterDate}.`;
    if (isViewMode()) { if (!(await showSavedBoard(rosterDate, false))) document.getElementById("status").textContent = `No saved board for ${rosterDate} (${from ? "roster " + from.trim() : "the roster's date"}). Pick another date above.`; }
    else el.dispatchEvent(new Event("change"));
    return;
  }
  if (isViewMode()) {
    if (dates.length) { el.value = dates[0]; await showSavedBoard(dates[0], false); }
    else document.getElementById("status").textContent = "No saved board yet.";
  } else if (dates.length && !el.value) {
    // edit login: come back to the newest saved board (and that day's saved inputs) instead of an empty page
    el.value = dates[0];
    el.dispatchEvent(new Event("change"));
  }
})();
