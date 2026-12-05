// Manpower alerts to Discord (Wilsent, 6 Dec 2026). The sheet watcher (lib/watcher.js) re-reads the roster every few minutes;
// for each running or coming shift the group works (yesterday's night still running, today, and the next 2 days) this compares the roster and the saved
// allocation with the last confirmed copy and posts to the shift's Discord channel when:
//   - someone allocated in the plan (roles, towers, runners, WC, MOJO, acting GL, SOC, PDSC) goes off duty (MC, AL, off, moved)
//   - a swap: someone leaves the shift and someone else joins in the same update
//   - a sudden change: on-duty headcount moves by MIN_JUMP or more at once
//   - Line Ops technicians drop below MIN_TECH (again when it drops further, and once when it is back). The number is the Summary
//     tab's HEADCOUNT TECH L/O figure, so a transfer to IRR in the plan counts too, and the alert names it., whether from the roster
//     or from a transfer in the app (LO → IRR); a new transfer is named as the reason
// A change must be seen on two checks in a row before it is posted, so a cell re-typed and changed back sends nothing.
// Discord only, no phone push. Only "below 11" and "allocated staff off" posts @-ping: DISCORD_MANPOWER_C_PING / DISCORD_MANPOWER_D_PING = role:<id> (each shift its own role).
// Channels (Railway variables, secrets): DISCORD_MANPOWER_C_WEBHOOK_URL, DISCORD_MANPOWER_D_WEBHOOK_URL.
// With only one of them set, both shifts post there. With neither set, nothing runs.
const discord = require('./discord');

const MIN_TECH = 11, MIN_JUMP = 2, DAILY_CAP = 20;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmt = n => String(Math.round(n * 100) / 100);

function hookFor(group, env = process.env) {
  const own = String(env['DISCORD_MANPOWER_' + group + '_WEBHOOK_URL'] || '').trim();
  if (own) return own;
  const other = group === 'C' ? 'D' : 'C';
  return String(env['DISCORD_MANPOWER_' + other + '_WEBHOOK_URL'] || '').trim();
}
const enabled = (env = process.env) => ['C', 'D'].some(g => discord._RE.test(hookFor(g, env)));

// The change between two copies, as a stable text (to see the same change on two checks) and its parts.
function changesOf(base, fresh) {
  const ids = new Set([...Object.keys(base.staff || {}), ...Object.keys(fresh.staff || {})]);
  const out = [], inn = [];
  [...ids].sort().forEach(id => {
    const o = (base.staff || {})[id] || { w: 0, v: 'not listed' }, n = (fresh.staff || {})[id] || { w: 0, v: 'not listed' };
    if (o.w === n.w) return;
    const row = { id, name: n.n || o.n || id, from: o.v || '—', to: n.v || '—', delta: n.w - o.w };
    (row.delta < 0 ? out : inn).push(row);
  });
  const tech = { from: Number(base.tech) || 0, to: Number(fresh.tech) || 0 };
  const had = new Set(base.xfer || []), xfer = (fresh.xfer || []).filter(x => !had.has(x));   // new Line Ops → other team transfers
  const sig = JSON.stringify([out.map(r => [r.id, r.to]), inn.map(r => [r.id, r.to]), tech.from === tech.to ? null : tech.to]);
  return { out, inn, tech, xfer, sig, none: !out.length && !inn.length && tech.from === tech.to };
}

// The message for a confirmed change, or null when it does not touch the plan (a single unallocated change stays in the log).
function messageFor(ch, fresh, label) {
  const alloc = Array.isArray(fresh.alloc) ? Object.fromEntries(fresh.alloc) : (fresh.alloc || {});
  const where = r => alloc[r.name] || [];
  const lines = [], why = [];
  const allocatedOut = ch.out.filter(r => where(r).length);
  allocatedOut.forEach(r => lines.push(`⚠ **${r.name}**: ${r.from} → ${r.to}. Was on ${where(r).join(', ')}`));
  if (allocatedOut.length) why.push('allocated staff off');
  const swap = ch.out.length && ch.inn.length;
  if (swap) {
    why.push('swap');
    ch.out.filter(r => !where(r).length).forEach(r => lines.push(`Out: ${r.name} (${r.from} → ${r.to})`));
    ch.inn.forEach(r => lines.push(`In: ${r.name} (${r.from} → ${r.to})`));
  }
  const net = [...ch.out, ...ch.inn].reduce((t, r) => t + r.delta, 0);
  if (Math.abs(net) >= MIN_JUMP) {
    why.push('sudden change');
    if (!swap) [...ch.out.filter(r => !where(r).length), ...ch.inn].forEach(r => lines.push(`${r.delta < 0 ? 'Out' : 'In'}: ${r.name} (${r.from} → ${r.to})`));
    lines.push(`On duty ${net > 0 ? '+' : ''}${fmt(net)} at once`);
  }
  const t = ch.tech;
  let red = false;
  if (t.to < MIN_TECH && (t.from >= MIN_TECH || t.to < t.from)) {
    why.push('LO technicians low'); red = true;
    lines.push(`🔴 **Line Ops technicians ${fmt(t.to)}** (below ${MIN_TECH}, was ${fmt(t.from)})`);
    (ch.xfer || []).forEach(x => lines.push(`Transfer: ${x}`));
  }
  else if (t.from < MIN_TECH && t.to >= MIN_TECH) { why.push('LO technicians back'); lines.push(`✅ Line Ops technicians back to ${fmt(t.to)} (was ${fmt(t.from)})`); }
  else if (lines.length && t.from !== t.to) lines.push(`Line Ops technicians ${fmt(t.from)} → ${fmt(t.to)}`);
  if (!lines.length) return null;
  return { title: `${label}: ${why.join(', ')}`, body: lines.join('\n'), red, ping: red || allocatedOut.length > 0 };   // ping: below 11, or someone in your plan went off
}

// One step for one shift. state: { base, pending } as kept in the database. Returns the new state and the message to post (or null).
function step(state, fresh, label) {
  const s = state || {};
  if (!s.base) return { state: { base: fresh, pending: null }, msg: null };
  const ch = changesOf(s.base, fresh);
  if (ch.none) return { state: { base: fresh, pending: null }, msg: null };          // allocation edits only: take them, nothing to say
  if (s.pending !== ch.sig) return { state: { base: s.base, pending: ch.sig }, msg: null };   // first sight: wait one more check
  return { state: { base: fresh, pending: null }, msg: messageFor(ch, fresh, label) };
}

// Does the group work this shift? At least MIN_OWN (10) of its own (not cross-shift backups) on duty. Read from the roster, so any rotation works.
const MIN_OWN = 10;   // rotation 2 DAY, 2 STBY, 2 NIGHT, 2 OFF (Wilsent, 6 Dec 2026): STBY and OFF days have ~0 own on duty; a few called in from STBY stay under 10
const groupWorks = staff => (staff || []).filter(s => !s.isBackup && s.avail && s.avail.st === 'WORKING').length >= MIN_OWN;

function shiftLabel(date, group, shift) {
  const [, m, d] = date.split('-').map(Number);
  return `Shift ${group} ${shift} ${d} ${MONTHS[m - 1]}`;
}

// Has this shift ended? DAY ends 19:00 on its date, NIGHT 07:00 the next day (the later of the shift times, so nothing ends early).
function ended(date, shift, nowIso, nowHour) {
  if (shift === 'DAY') return date < nowIso || (date === nowIso && nowHour >= 19);
  const next = new Date(Date.parse(date + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
  return next < nowIso || (next === nowIso && nowHour >= 7);
}

const sentByDay = new Map();
const state = { lastAt: 0, sent: 0, skipped: 0, lastError: '' };
async function post(group, msg, { env = process.env, fetchFn = globalThis.fetch, day = new Date().toISOString().slice(0, 10) } = {}) {
  const k = day + '|' + group, n = sentByDay.get(k) || 0;
  if (n >= DAILY_CAP) { state.skipped++; return 'daily limit'; }
  sentByDay.set(k, n + 1);
  if (sentByDay.size > 20) sentByDay.delete(sentByDay.keys().next().value);
  const body = discord.message(msg.title, msg.body, '/', env);
  body.username = 'OPS Manager · Manpower';
  body.embeds[0].color = msg.red ? 0xDC2626 : 0xD97706;
  delete body.content; body.allowed_mentions = { parse: [] };   // only "below 11" and "someone allocated went off" @-ping, the shift's own role
  const ping = (msg.red || msg.ping) ? discord.pingOf({ DISCORD_PING: env['DISCORD_MANPOWER_' + group + '_PING'] }) : null;
  if (ping) { body.content = ping.text; body.allowed_mentions = ping.allow; }
  state.lastAt = Date.now();
  try {
    const r = await fetchFn(hookFor(group, env), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error('HTTP ' + r.status + (r.status === 404 ? ' (the webhook was deleted in Discord)' : ''));
    state.sent++; state.lastError = '';
    return 'sent';
  } catch (e) { state.lastError = e.message; throw e; }
}

// Self-check "Send manpower test": a sample red post to each shift's channel, pinging that shift's role. Kept apart from the daily limit.
async function sendTest({ env = process.env, fetchFn = globalThis.fetch } = {}) {
  const out = {};
  for (const g of ['C', 'D']) {
    if (!discord._RE.test(hookFor(g, env))) { out[g] = 'off (no webhook set)'; continue; }
    const shared = !String(env['DISCORD_MANPOWER_' + g + '_WEBHOOK_URL'] || '').trim();
    const msg = { red: true, title: `Shift ${g}: TEST, manpower alerts work`,
      body: `This is a test from Self-check, nothing changed.\nA real alert looks like:\n🔴 **Line Ops technicians 10** (below 11, was 11)\nTransfer: NAME → IRR` + (shared ? `\n(Shift ${g} has no channel of its own: it posts here.)` : '') };
    try { out[g] = await post(g, msg, { env, fetchFn, day: 'test' }); }
    catch (e) { out[g] = 'failed: ' + e.message; }
    out[g + 'ping'] = discord.pingOf({ DISCORD_PING: env['DISCORD_MANPOWER_' + g + '_PING'] }) ? 'with the role ping' : 'no ping role set';
  }
  sentByDay.delete('test|C'); sentByDay.delete('test|D');
  return out;
}

function status(env = process.env) {
  const ch = g => { const own = String(env['DISCORD_MANPOWER_' + g + '_WEBHOOK_URL'] || '').trim(); return !own ? (enabled(env) ? 'shares the other channel' : 'not set') : discord._RE.test(own) ? 'set' : 'not a Discord webhook link'; };
  const pg = g => { const v = String(env['DISCORD_MANPOWER_' + g + '_PING'] || '').trim(); return !v ? 'no ping' : discord.pingOf({ DISCORD_PING: v }) ? 'pings ' + v : 'ping not understood (use role:<id>)'; };
  return { on: enabled(env), C: ch('C'), D: ch('D'), pingC: pg('C'), pingD: pg('D'), ...state };
}

module.exports = { sendTest, groupWorks, MIN_OWN, MIN_TECH, MIN_JUMP, DAILY_CAP, hookFor, enabled, changesOf, messageFor, step, shiftLabel, ended, post, status };
