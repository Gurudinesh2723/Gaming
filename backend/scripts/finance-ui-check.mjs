// Drives the finance UI in a real browser against a running app with real data. Usage: node scripts/finance-ui-check.mjs <outDir> [apiBase] [webBase]
import { chromium } from 'playwright-core';
const out = process.argv[2]; const api = process.argv[3] ?? 'http://localhost:8791'; const web = process.argv[4] ?? 'http://localhost:5174';
const call = async (method, path, body, token) => {
  const r = await fetch(api + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- data: admin, one player with an agent, a sim deposit, real matches against house bots (commission is taken at settlement)
const admin = await call('POST', '/api/auth/login', { email: 'ui.admin@dev.local', password: 'ui-admin-12345' });
if (!admin.token) throw new Error('admin login failed: ' + JSON.stringify(admin));
const email = `ui.player.${Date.now()}@dev.local`;
const reg = await call('POST', '/api/auth/register', { email, password: 'ui-player-12345', displayName: 'UI Player' });
const player = reg.token ? reg : await call('POST', '/api/auth/login', { email, password: 'ui-player-12345' });
const ag = await call('POST', '/api/agents', { name: 'UI Agent', kind: 'builtin' }, player.token);
console.log('agent created:', ag.status);
const dep = await call('POST', '/api/wallet/dev/send', { asset: 'IDLE', amount: '3000' }, player.token);
console.log('sim deposit sent:', dep.status);
if (dep.signature) console.log('deposit verify:', (await call('POST', '/api/wallet/deposit/verify', { signature: dep.signature }, player.token)).status);
for (let i = 0; i < 3; i++) { const g = await call('POST', '/api/play/now', {}, player.token); console.log('play now', g.status, g.game ?? g.error ?? ''); await sleep(7000); }
await sleep(8000);

const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
const problems = [];
async function visit(ctx, tag, url, actions) {
  const p = await ctx.newPage();
  p.on('pageerror', (e) => problems.push(`${tag} pageerror: ${e.message}`));
  p.on('console', (m) => { if (m.type() === 'error' && !/favicon|WebGL|THREE|Failed to load resource.*(png|jpg|webp|glb)/.test(m.text())) problems.push(`${tag} console: ${m.text().slice(0, 180)}`); });
  p.on('response', (r) => { const u = r.url(); if (/\/api\/(admin|finance|wallet)/.test(u) && r.status() >= 400 && r.status() !== 404) problems.push(`${tag} HTTP ${r.status()} ${u.replace(web, '').replace(api, '')}`); });
  await p.goto(url, { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(3500);
  if (actions) await actions(p);
  return p;
}
const results = [];
for (const [vw, vh, vt] of [[1440, 900, 'd'], [390, 844, 'm']]) {
  // ---- admin
  const actx = await b.newContext({ viewport: { width: vw, height: vh } });
  await actx.addInitScript((t) => { localStorage.setItem('vortrix.token', t); sessionStorage.setItem('sax.intro.v1', '1'); }, admin.token);
  const ap = await visit(actx, `${vt}/admin`, `${web}/admin?s=wallet`);
  await ap.waitForTimeout(4000);
  await ap.screenshot({ path: `${out}/${vt}-admin-wallet.png`, fullPage: vt === 'd' });
  // open the Finance tab inside Treasury and walk every sub section
  const finTab = ap.getByText(/^Finance$/).locator('visible=true');
  if (await finTab.count()) {
    await finTab.first().click(); await ap.waitForTimeout(2500);
    for (const name of ['Treasury', 'Rates and fees', 'Pools', 'Commission', 'Reconciliation', 'Withdrawal queue', 'Approvals', 'Roles']) {
      const el = ap.getByText(new RegExp(`^${name}$`, 'i')).locator('visible=true').first();
      if (await el.count()) { await el.click({ timeout: 8000 }); await ap.waitForTimeout(1800); await ap.screenshot({ path: `${out}/${vt}-admin-finance-${name.replace(/\s+/g, '-').toLowerCase()}.png`, fullPage: vt === 'd' }); results.push(`${vt} finance section opened: ${name}`); }
      else results.push(`${vt} finance section NOT FOUND: ${name}`);
    }
  } else results.push(`${vt} Finance tab NOT FOUND`);
  await actx.close();
  // ---- player wallet
  const pctx = await b.newContext({ viewport: { width: vw, height: vh } });
  await pctx.addInitScript((t) => { localStorage.setItem('vortrix.token', t); sessionStorage.setItem('sax.intro.v1', '1'); }, player.token);
  const pp = await visit(pctx, `${vt}/wallet`, `${web}/wallet`);
  await pp.screenshot({ path: `${out}/${vt}-player-wallet.png`, fullPage: true });
  results.push(`${vt} wallet text has Virtual IDLE: ${/virtual idle/i.test(await pp.innerText('body'))}; has On chain: ${/on chain/i.test(await pp.innerText('body'))}`);
  await pctx.close();
}
await b.close();
console.log('--- RESULTS\n' + results.join('\n'));
console.log('--- PROBLEMS (' + problems.length + ')\n' + (problems.length ? [...new Set(problems)].join('\n') : 'none'));
