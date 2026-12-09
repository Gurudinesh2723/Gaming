import { chromium } from 'playwright-core';
// node scripts/shot2.mjs <url> <png> [waitMs] [w] [h]
//   SHOT_INTRO=1 → keep the once-per-session brand intro overlay · SHOT_TOKEN=<session token> → signed in
const [,, url, out, wait='6000', w='1440', h='900'] = process.argv;
const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
const kill = setTimeout(() => { console.log('TIMEOUT'); b.close().finally(() => process.exit(2)); }, +wait + 45000);
const p = await b.newPage({ viewport: { width: +w, height: +h } });
if (!process.env.SHOT_INTRO) await p.addInitScript(() => { try { sessionStorage.setItem('sax.intro.v1','1'); } catch {} });
if (process.env.SHOT_TOKEN) await p.addInitScript((t) => { try { localStorage.setItem('vortrix.token', t); } catch {} }, process.env.SHOT_TOKEN);
p.on('pageerror', e => console.log('PAGEERROR', e.message));
await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 }); await p.waitForTimeout(+wait);
await p.screenshot({ path: out }); clearTimeout(kill); await b.close();
