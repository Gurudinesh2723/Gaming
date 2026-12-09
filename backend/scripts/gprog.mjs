import { chromium } from 'playwright-core';
const [,, url, secs = '22'] = process.argv;
const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=d3d11'] });
try {
  const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
  await p.addInitScript(() => {
    try { sessionStorage.setItem('sax.intro.v1', '1'); } catch {}
    window.__plog = []; const seen = new Set(); const t0 = performance.now();
    let lastFrame = 0;
    const poll = () => { const gls = window.__axionGL || []; for (const gl of gls) for (const pr of gl.info.programs || []) { if (!seen.has(pr)) { seen.add(pr); window.__plog.push([Math.round(performance.now() - t0), pr.name, pr.cacheKey.slice(0, 160)]); } } requestAnimationFrame(poll); };
    requestAnimationFrame(poll);
    try { new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.duration > 200) window.__plog.push([Math.round(e.startTime - t0), 'LONGTASK', String(Math.round(e.duration))]); }).observe({ type: 'longtask' }); } catch {}
  });
  await p.goto(url, { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(+secs * 1000);
  const log = await p.evaluate(() => window.__plog);
  for (const l of log) console.log(l.join(' | '));
} finally { await b.close(); }
