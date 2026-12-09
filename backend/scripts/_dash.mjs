import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=d3d11'] });
const login = async (email, password) => (await (await fetch('http://localhost:8787/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) })).json()).token;
const t = await login(process.argv[4] ?? 'player@proxplay.ai', process.argv[5] ?? 'player123');
const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
const errs = []; p.on('pageerror', (e) => errs.push(e.message));
await p.addInitScript((tk) => { try { sessionStorage.setItem('sax.intro.v1', '1'); sessionStorage.setItem('sax.landed', '1'); localStorage.setItem('vortrix.token', tk); } catch {} }, t);
for (const [path, name, full] of JSON.parse(process.argv[3])) {
  await p.goto('http://localhost:5173' + path, { waitUntil: 'domcontentloaded' }); await p.waitForTimeout(7000);
  console.log(name, 'overflow', await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth));
  await p.screenshot({ path: process.argv[2] + '-' + name + '.png', fullPage: !!full });
}
console.log('errors', errs.slice(0, 3));
await b.close();
