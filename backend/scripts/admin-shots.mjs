// Screenshots every admin console section (desktop + phone). Usage: node scripts/admin-shots.mjs <outDir> [base]
import { chromium } from 'playwright-core';
const out = process.argv[2]; const base = process.argv[3] ?? 'http://localhost:5190';
const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
const login = await (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'console.admin@dev.local', password: 'devadmin-12345' }) })).json();
const errors = [];
for (const [vw, vh, tag] of [[1440, 900, 'd'], [390, 844, 'm']]) {
  const ctx = await b.newContext({ viewport: { width: vw, height: vh }, deviceScaleFactor: 1 });
  await ctx.addInitScript((t) => { localStorage.setItem('vortrix.token', t); sessionStorage.setItem('sax.intro.v1', '1'); }, login.token);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(`${tag} pageerror ${e.message}`));
  p.on('console', (m) => { if (m.type() === 'error' && !/favicon|WebGL|THREE/.test(m.text())) errors.push(`${tag} console ${m.text().slice(0, 200)}`); });
  p.on('response', (r) => { if (r.url().includes('/api/admin') && r.status() >= 400) errors.push(`${tag} ${r.status()} ${r.url()}`); });
  for (const s of ['overview', 'live', 'users', 'agents', 'matches', 'economy', 'tournaments', 'audit', 'settings']) {
    await p.goto(`${base}/admin${s === 'overview' ? '' : `?s=${s}`}`, { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(4000);
    await p.screenshot({ path: `${out}/${tag}-${s}.png`, fullPage: tag === 'd' });
  }
  if (tag === 'd') {
    await p.goto(`${base}/admin?s=users&show=all`); await p.waitForTimeout(2000);
    const row = p.locator('tbody tr').first(); if (await row.count()) { await row.click(); await p.waitForTimeout(2000); await p.screenshot({ path: `${out}/d-user-drawer.png` }); }
    await p.goto(`${base}/admin?s=economy&tab=ledger`); await p.waitForTimeout(2000); await p.screenshot({ path: `${out}/d-ledger.png` });
  }
  await ctx.close();
}
await b.close();
console.log(errors.length ? errors.join('\n') : 'no errors');
