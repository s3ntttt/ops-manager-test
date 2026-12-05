const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const read = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

test('GitHub check: runs on push to main, unit tests first, then the browser smoke test on every page', () => {
  const wf = read('.github/workflows/check.yml');
  assert.match(wf, /push:\s*\n\s*branches: \[main\]/);
  assert.ok(wf.indexOf('npm test') > 0 && wf.indexOf('npm test') < wf.indexOf('node e2e/smoke.mjs'));
  assert.match(wf, /npm i --no-save playwright/);                       // the browser is for the check only, not added to the app
  assert.doesNotMatch(read('package.json'), /playwright/);
  const smoke = read('e2e/smoke.mjs');
  for (const p of ["['/',", "['/kul/',", "['/board/',", "['/help/',", "['/admin/',"]) assert.ok(smoke.includes(p), p);
  assert.match(smoke, /page\.on\('pageerror'/);
  assert.match(smoke, /r\.status\(\) >= 400/);
  assert.match(smoke, /typeof opsBoardPublish === 'function'/);           // the script that was once left out of index.html
});
