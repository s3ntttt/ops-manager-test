// Browser smoke test, run by GitHub Actions (.github/workflows/check.yml) after the unit tests.
// It starts the server with test passcodes, opens every page in a real Chromium and fails if:
//   - a page throws a script error while loading,
//   - a page asks for one of our own files and gets an error (a missing or misspelled script, CSS, icon...),
//   - the key functions of a page are missing (e.g. a script left out of index.html).
// No real data is touched: there is no Firebase or Google key in this run.
// Run it locally with:  npm i --no-save playwright && npx playwright install chromium && node e2e/smoke.mjs
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const PORT = 4700 + Math.floor(Math.random() * 200), BASE = `http://localhost:${PORT}`;
const server = spawn(process.execPath, ['server.js'], {
  env: { ...process.env, PORT: String(PORT), JWT_SECRET: 'smoke-test-secret', USER_CODES: 'SMOKE:smoke123:edit;LOOK:look123:view', WATCH_DISABLED: '1' },
  stdio: ['ignore', 'inherit', 'inherit'],
});
const fails = [];
const fail = (page, msg) => { fails.push(`${page}: ${msg}`); };

async function waitForServer() {
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${BASE}/api/health`)).ok) return; } catch {}
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error('server did not start');
}

// What must exist on each page once it has loaded
const PAGES = [
  ['/', `typeof renderSummary === 'function' && typeof fbSave === 'function' && typeof opsBoardPublish === 'function'
         && typeof applyRemoteData === 'function' && !!document.getElementById('access-input') && !!document.getElementById('menuBtn')`],
  ['/kul/', `!!window.KUL_HOST && !!document.getElementById('menuBtn')`],
  ['/board/', `!!window.BOARD_HOST && !!document.getElementById('handoverBtn') && !!document.getElementById('menuBtn')`],
  ['/help/', `!!document.getElementById('menuBtn')`],
  ['/admin/', `document.readyState === 'complete'`],
];

async function main() {
  await waitForServer();

  // the login API answers (edit and view), and a wrong passcode is refused
  const auth = async code => fetch(`${BASE}/api/auth`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) });
  const ok = await auth('smoke123');
  if (!ok.ok) fail('/api/auth', 'edit passcode refused (' + ok.status + ')');
  else if ((await ok.json()).user?.mode !== 'edit') fail('/api/auth', 'edit passcode did not give an edit login');
  if ((await auth('wrong-code')).ok) fail('/api/auth', 'a wrong passcode was accepted');

  const browser = await chromium.launch(process.env.SMOKE_CHROME ? { executablePath: process.env.SMOKE_CHROME } : {});
  for (const [path, check] of PAGES) {
    for (const size of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {   // desktop and phone
      const where = `${path} (${size.width}px)`;
      const page = await browser.newPage({ viewport: size });
      page.on('pageerror', e => fail(where, 'script error: ' + e.message));
      page.on('response', r => {
        const u = new URL(r.url());
        if (u.origin === BASE && r.status() >= 400 && !u.pathname.startsWith('/api/')) fail(where, `${r.status()} for ${u.pathname}`);
      });
      try {
        await page.goto(BASE + path, { waitUntil: 'load', timeout: 30000 });
        await page.waitForTimeout(800);
        if (!(await page.evaluate(check))) fail(where, 'page did not finish setting up (a script missing or broken?)');
        // the Plot Board must fit a phone screen (a sideways stretch makes the phone zoom out to "desktop" size, seen 5 Dec 2026)
        if (size.width < 500 && path === '/board/') {
          const wide = await page.evaluate(() => document.documentElement.scrollWidth);
          if (wide > size.width + 2) fail(where, `page is ${wide}px wide on a ${size.width}px phone`);
        }
      } catch (e) { fail(where, e.message); }
      await page.close();
    }
  }
  await browser.close();
}

main().catch(e => fail('smoke', e.stack || e.message)).finally(() => {
  server.kill();
  if (fails.length) { console.error('\nSMOKE TEST FAILED\n- ' + fails.join('\n- ')); process.exit(1); }
  console.log('Smoke test passed: every page loads without errors on desktop and phone.');
  process.exit(0);
});
