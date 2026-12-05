// No silent errors (Wilsent, 6 Dec 2026: "Self-check should detect any silent error from the system").
// Every place in the code that catches an error and carries on must either report it to Self-check or say, in a
// comment inside the handler, why carrying on is fine (storage blocked in a private window, a cosmetic retry...).
// "ignore" is not a reason. A new silent catch makes this test fail, so none can creep back in.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');

function sources() {
  const out = [];
  (function walk(d) {
    for (const f of fs.readdirSync(path.join(ROOT, d))) {
      const p = path.join(d, f);
      if (fs.statSync(path.join(ROOT, p)).isDirectory()) { if (!/vendor|node_modules/.test(p)) walk(p); }
      else if (p.endsWith('.js') && !/(^|\/)sw\.js$/.test(p)) out.push(p);
    }
  })('public');
  for (const f of fs.readdirSync(path.join(ROOT, 'lib'))) if (f.endsWith('.js')) out.push('lib/' + f);
  out.push('server.js');
  return out;
}
// a catch block or a .catch() handler with nothing in it but (maybe) a comment
const SWALLOW = /catch\s*(\(\s*\w*\s*\))?\s*\{\s*(\/\*([^*]|\*(?!\/))*\*\/\s*)?\}|\.catch\(\s*(\(\s*\w*\s*\)\s*=>\s*\{\s*(\/\*([^*]|\*(?!\/))*\*\/\s*)?\}|function\s*\(\s*\w*\s*\)\s*\{\s*(\/\*([^*]|\*(?!\/))*\*\/\s*)?\})\s*\)/g;

test('no silent errors: every caught error is reported to Self-check or says why carrying on is fine', () => {
  const bad = [];
  let total = 0;
  for (const f of sources()) {
    const s = read(f);
    let m;
    while ((m = SWALLOW.exec(s))) {
      total++;
      const why = ((m[0].match(/\/\*\s*([\s\S]*?)\s*\*\//) || [])[1] || '').trim();
      if (!why || /^(ignore|ignored|nothing|todo)\.?$/i.test(why) || why.length < 12)
        bad.push(`${f}:${s.slice(0, m.index).split('\n').length}  ${m[0].replace(/\s+/g, ' ').slice(0, 70)}`);
    }
  }
  assert.ok(total > 50, 'the scan found the handlers (' + total + ')');
  assert.deepEqual(bad, [], 'say why in the handler, or report it with opsQuiet / opsGlitch:\n' + bad.join('\n'));
});

test('opsQuiet: a background failure goes to Self-check under "Worth knowing" with the error text, never alerting', () => {
  const log = read('public/shared/errlog.js');
  assert.match(log, /win\.opsQuiet = function \(what\) \{\s*return function \(err\) \{\s*try \{ report\("quiet", what, \{ stack: text\(\(err && \(err\.code \|\| err\.message\)\) \|\| err\) \}\); \}/);
  const { priority } = require('../lib/admin');
  assert.equal(priority({ kind: 'quiet', msg: 'An activity log entry was not saved' }), 'medium');
  // the roster pages use a safe wrapper (pages and tests without errlog.js keep working)
  assert.match(read('public/js/01-core-auth-sync.js'), /function quiet\(what\)\{ return function\(e\)\{ try\{ if\(window\.opsQuiet\) window\.opsQuiet\(what\)\(e\); \}/);
});

test('the background steps that used to fail silently now report', () => {
  const want = {
    'public/js/01-core-auth-sync.js': ['Your last page was not saved to the cloud', 'The last date and shift were not saved to the cloud', 'Could not read your last page from the cloud', 'Could not open your last page'],
    'public/js/08-tools.js': ['An activity log entry was not saved', 'A roster change was not written to the activity log'],
    'public/js/99-main.js': ['The installed app (offline support) could not start'],
    'public/kul/kul-board.js': ['Nicknames could not be read for the EOB names', 'Roster names could not be read for the EOB names', 'The FGS list could not be read', 'Saved board dates could not be listed', 'Saved inputs could not be forgotten'],
    'public/board/board.js': ['An earlier photo could not be moved to the cloud'],
  };
  for (const [f, msgs] of Object.entries(want)) for (const m of msgs) assert.ok(read(f).includes('("' + m + '")'), f + ': ' + m);
});

test('server: a failed alert is kept as a quiet error (so a broken alert path cannot set off more alerts)', () => {
  const a = read('lib/admin.js');
  assert.match(a, /function alertFailed\(err\) \{/);
  assert.match(a, /record\(\{ kind: 'quiet', msg,/);
  assert.equal((a.match(/\.catch\(alertFailed\)/g) || []).length, 4, 'wrong-passcode alert, health alert, error alert, "no explanation" note');
});

test('Silent errors reach the phone/Discord: data lost at once, others when they keep coming back', () => {
  const { shouldAlert } = require('../lib/admin');
  const t = 1e12;
  assert.equal(shouldAlert({ kind: 'error', msg: 'boom', count: 1 }, t), 'new');
  assert.equal(shouldAlert({ kind: 'error', msg: 'boom', count: 2 }, t), null);
  assert.equal(shouldAlert({ kind: 'quiet', msg: 'A roster change was not written to the activity log', count: 1 }, t), 'data lost');
  const q = { kind: 'quiet', msg: 'Nicknames could not be read for the EOB names', count: 1 };
  assert.equal(shouldAlert(q, t), null, 'one weak-signal failure: Self-check only');
  assert.equal(shouldAlert(q, t + 1000), null);
  assert.equal(shouldAlert(q, t + 2000), 'repeating', 'third within the hour: ping');
  assert.equal(shouldAlert(q, t + 3000), null, 'pinged once, not every time after');
  const old = { kind: 'quiet', msg: 'Saved board dates could not be listed', count: 1 };
  shouldAlert(old, t); shouldAlert(old, t + 1000);
  assert.equal(shouldAlert(old, t + 2 * 3600000), null, 'spread over hours: not a repeating bug');
  assert.equal(shouldAlert({ kind: 'quiet', msg: 'Your last page was not saved to the cloud', count: 1 }, t), null, 'late, not lost');
});
