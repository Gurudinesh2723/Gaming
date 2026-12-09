// CPU profile a page; prints top self-time functions inside the longest task window.
import { chromium } from 'playwright-core';
const [,, url, secs = '20'] = process.argv;
const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=d3d11'] });
try {
  const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
  await p.addInitScript(() => { try { sessionStorage.setItem('sax.intro.v1', '1'); } catch {} });
  const cdp = await p.context().newCDPSession(p);
  await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 500 });
  await cdp.send('Profiler.start');
  await p.goto(url, { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(+secs * 1000);
  const { profile } = await cdp.send('Profiler.stop');
  // find long continuous busy windows: aggregate self time by function for samples inside windows where consecutive samples are non-idle
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const parent = new Map(); for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
  let t = profile.startTime; const samples = profile.samples.map((s, i) => { t += profile.timeDeltas[i]; return [t, s]; });
  // busy runs
  let runs = [], cur = null;
  for (const [ts, s] of samples) { const fn = byId.get(s).callFrame.functionName; const idle = fn === '(idle)' || fn === '(program)' || fn === '(garbage collector)' && false;
    if (!idle) { if (!cur) cur = { a: ts, b: ts, s: [] }; cur.b = ts; cur.s.push(s); } else if (cur && ts - cur.b > 5000) { runs.push(cur); cur = null; } }
  if (cur) runs.push(cur);
  runs.sort((x, y) => (y.b - y.a) - (x.b - x.a));
  for (const r of runs.slice(0, 2)) {
    console.log('RUN ms', Math.round((r.b - r.a) / 1000));
    const self = new Map(), incl = new Map();
    for (const s of r.s) { const n = byId.get(s); const k = `${n.callFrame.functionName}@${n.callFrame.url.split('/').pop()}:${n.callFrame.lineNumber}`; self.set(k, (self.get(k) ?? 0) + 1);
      let id = s; const seen = new Set(); while (id) { const nn = byId.get(id); const kk = `${nn.callFrame.functionName}@${nn.callFrame.url.split('/').pop()}:${nn.callFrame.lineNumber}`; if (!seen.has(kk)) { incl.set(kk, (incl.get(kk) ?? 0) + 1); seen.add(kk); } id = parent.get(id); } }
    console.log(' SELF', [...self].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, v]) => `${k} ${v / 2}ms`).join('\n   '));
    console.log(' INCL', [...incl].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, v]) => `${k} ${v / 2}ms`).join('\n   '));
  }
} finally { await b.close(); }
