import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
await p.goto(process.argv[2]); await p.waitForTimeout(5000);
console.log(JSON.stringify(await p.evaluate(() => { const c = document.querySelector('canvas'); let e = c, out = []; for (let i=0;i<4;i++){ e = e.parentElement; const s = getComputedStyle(e); out.push({cls: e.className, style: e.getAttribute('style'), pos: s.position, top: s.top, bottom: s.bottom, h: s.height, display: s.display}); } return out; }), null, 1));
await b.close();
