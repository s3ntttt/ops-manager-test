// Text from the sheet or the database must never add code to the roster page (it puts names and remarks in as HTML).
// cleanText swaps < > " for look-alikes as the text comes in; staff IDs keep only safe characters.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadApp } = require('./helpers');

const read = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const ATTACK = '<img src=x onerror="alert(1)">';
const J = v => JSON.parse(JSON.stringify(v));
const noHtml = v => assert.doesNotMatch(JSON.stringify(v), /[<>]|\\"/, 'still has < > or "');

test('cleanText / cleanId / cleanDeep', () => {
  const app = loadApp();
  assert.equal(app.ctx.cleanText(ATTACK), '‹img src=x onerror=”alert(1)”›');
  assert.equal(app.ctx.cleanText('AHMAD BIN ALI'), 'AHMAD BIN ALI', 'normal names unchanged');
  assert.equal(app.ctx.cleanText('SOC 0840-1000 / FGS (GPU)'), 'SOC 0840-1000 / FGS (GPU)');
  assert.equal(app.ctx.cleanText(5), 5);
  assert.equal(app.ctx.cleanId("M10001_BK"), 'M10001_BK');
  assert.equal(app.ctx.cleanId("M1');alert(1);//"), 'M1alert1//', 'no quotes or brackets left for onclick');
  const deep = J(app.ctx.cleanDeep({ a: [ATTACK, { b: ATTACK }], [ATTACK]: 1, n: 2, t: true }));
  noHtml(deep);
  assert.equal(deep.n, 2); assert.equal(deep.t, true);
});

test('roster sheet: a name or designation with HTML in it arrives cleaned (one place: buildStaff)', () => {
  const head = ['', 'Team', 'Staff ID', 'Staff Name', 'Designation', 'Aircraft Type/Certification', 'Desig Code', 'Type', 'Team', 'Shift',
    'Timing', 'PA', 'Status', '30 Nov 2026', '01 Dec 2026'];
  const r = (id, name, desig) => ['', 'LO', id, name, desig, 'NG/MAX', 'TECH', 'MAX', 'LO', 'C', 'M10/M29', 'TECH', 'AC', 'DAY', 'DAY'];
  const rows = [[''], head, ['', 'LINE OPERATIONS SHIFT C'],
    r('M10001', ATTACK, 'AIRCRAFT TECHNICIAN (B1)'), r("M10002');x('", 'SITI BINTI OMAR', ATTACK)];
  const app = loadApp({ shift: 'DAY' });
  const staff = J(app.ctx.buildStaff(rows, '01 Dec 2026', 'DAY', 'C'));
  assert.equal(staff.length, 2);
  noHtml(staff);
  assert.ok(staff.every(s => /^[A-Za-z0-9 _./-]*$/.test(s.id)), 'IDs safe for onclick');
  assert.ok(staff.some(s => /^‹IMG /i.test(s.fullName)), 'the name is kept, as harmless look-alike text');
});

test('saved shift data (load and live updates): backups, SOC remarks, roles, acting GL are cleaned', () => {
  const app = loadApp();
  app.ctx.__raw = { backups: { lo: [{ name: ATTACK, pos: 'TECH' }] }, soc: [{ flight: 'OD1', name: ATTACK, time: '', remark: ATTACK }],
    actingGL: { lo: ATTACK }, roles: { mojo: [ATTACK, '', ''] }, overrides: { M10001: 'MC/EL' } };
  const d = J(app.run('sanitizeState(__raw)'));
  noHtml({ b: d.backups, s: d.soc, a: d.actingGL, r: d.roles });
  assert.equal(d.overrides.M10001, 'MC/EL');
  assert.match(read('public/js/01-core-auth-sync.js'), /function applyRemoteData\(raw\)\{\s*const d=sanitizeState\(raw\);/, 'live updates go through it too');
});

test('nicknames, FGS list, towers, trainees, exclusions, ADP, snapshots and the activity log are cleaned when read', () => {
  const app = loadApp();
  app.ctx.__bad = ATTACK;
  app.run(`fbReady=true; fbDb={ ref:()=>({ get: async () => ({ exists: () => true, val: () => ({ M10001: __bad }) }) }) }; renderAll=()=>{};`);
  return app.run('loadNicknames()').then(() => {
    noHtml(J(app.run('S.nicknames')));
    noHtml(J(app.run(`fgsRowsClean([{reg:__bad, remark:__bad}])`)));
    const js = ['03-sheets-history.js', '05b-adp-wcauth.js', '08-tools.js'].map(f => read('public/js/' + f)).join('\n');
    for (const re of [/const cloud=cleanDeep\(snap\.val\(\)\);[\s\S]*?S\.towers\.permanent=cloud/, /const cloud=cleanDeep\(snap\.val\(\)\);[\s\S]*?S\.trainees\.permanent=cloud/,
      /S\.exclusions=d\.map\(cleanId\)/, /S\.sheetConfigs=cleanDeep\(/, /_adpExpiry=cleanDeep\(/, /_wcAuth=snap\.exists\(\)\?cleanDeep\(/,
      /Object\.entries\(cleanDeep\(snap\.val\(\)\)\)\.filter\(\(\[ts\]\)=>\/\^\\d\+\$\/\.test\(ts\)\)/, /const d=cleanDeep\(snap\.val\(\)\);/,
      /Object\.values\(cleanDeep\(snap\.val\(\)\)\)/])
      assert.match(js, re);
    // a nickname typed on the roster is cleaned before it is saved
    assert.match(read('public/js/05-render.js'), /S\.nicknames\[id\]=cleanText\(input\.trim\(\)\.toUpperCase\(\)\);/);
  });
});
