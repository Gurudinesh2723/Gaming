// Screenshot helper for the game renderers: GPU flags, console errors, optional multiple shots.
// node scripts/gshot.mjs <url> <out.png> [waitMs] [w] [h] [extraShotsEveryMs] [count]
import { chromium } from 'playwright-core';
const [,, url, out, wait = '8000', w = '1440', h = '900', every = '0', count = '1'] = process.argv;
const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=d3d11'] });
try {
  const p = await b.newPage({ viewport: { width: +w, height: +h } });
  await p.addInitScript(() => { try { sessionStorage.setItem('sax.intro.v1', '1'); } catch {}
    window.__lt = []; const t0 = performance.now();
    try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lt.push([Math.round(e.startTime), Math.round(e.duration)]); }).observe({ type: 'longtask', buffered: true }); } catch {}
    let last = 0; window.__gaps = []; const tick = (t) => { if (last && t - last > 100) window.__gaps.push([Math.round(t), Math.round(t - last)]); last = t; requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
  p.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  const T0 = Date.now();
  p.on('console', (m) => { if (/lost|ready/i.test(m.text())) console.log('@', Date.now() - T0); if (m.type() === 'error' || m.type() === 'warning') console.log('CONSOLE', m.type(), m.text().slice(0, 300)); });
  await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await p.waitForTimeout(+wait);
  const n = +count;
  for (let i = 0; i < n; i++) {
    const o = n > 1 ? out.replace(/\.png$/, `-${i}.png`) : out;
    await p.screenshot({ path: o });
    if (i < n - 1) await p.waitForTimeout(+every);
  }
  console.log('LONGTASKS', JSON.stringify(await p.evaluate(() => window.__lt)));
  console.log('GAPS', JSON.stringify(await p.evaluate(() => window.__gaps)));
} finally { await b.close(); }
