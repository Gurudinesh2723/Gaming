// node scripts/shot.mjs <url> <out.png> <waitMs> [width] [height] [scroll] [extraShotsMs]
//  scroll: a scrollY number, or the exact text of a heading/eyebrow to scroll into view; comma-separate several
//          positions to get out-0.png, out-1.png ...
//  extraShotsMs: after the (last) shot, wait this long and take another (out-b.png) — to compare motion over time
import { chromium } from 'playwright-core';
const [,, url, out, wait = '8000', w = '1440', h = '900', scroll = '0', extra = '0'] = process.argv;
const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: +w, height: +h }, reducedMotion: process.env.SHOT_RM ? 'reduce' : 'no-preference' });
if (!process.env.SHOT_INTRO) await p.addInitScript(() => { try { sessionStorage.setItem('sax.intro.v1', '1'); } catch {} });
p.on('console', m => { if (['error','warning'].includes(m.type())) console.log('CONSOLE', m.type(), m.text().slice(0, 300)); });
p.on('pageerror', e => console.log('PAGEERROR', e.message.slice(0, 500)));
p.on('requestfailed', r => console.log('REQFAIL', r.url()));
await p.goto(url, { waitUntil: 'domcontentloaded' });
const fps = async () => p.evaluate(() => new Promise((res) => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < 2000) requestAnimationFrame(f); else res((n / ((performance.now() - t0) / 1000)).toFixed(1)); }; requestAnimationFrame(f); }));
const ys = scroll.split(',');
for (let i = 0; i < ys.length; i++) {
  if (ys[i] && ys[i] !== '0') {
    await p.evaluate((y) => {
      if (!isNaN(+y)) { window.scrollTo(0, +y); return; }
      const el = [...document.querySelectorAll('h1,h2,h3')].find((e) => e.textContent.trim().toLowerCase().includes(y.toLowerCase()));
      if (el) { el.scrollIntoView({ block: 'start' }); window.scrollBy(0, -40); }
    }, ys[i]);
  }
  await p.waitForTimeout(i === 0 ? +wait : Math.max(2500, +wait / 2));
  const o = ys.length > 1 ? out.replace(/\.png$/, `-${i}.png`) : out;
  await p.screenshot({ path: o, timeout: 180000 });
  console.log('SHOT', o, 'scroll', ys[i], 'fps', await fps());
}
if (+extra) {
  await p.waitForTimeout(+extra);
  const o = out.replace(/\.png$/, '-b.png');
  await p.screenshot({ path: o, timeout: 180000 });
  console.log('SHOT', o);
}
await b.close();
