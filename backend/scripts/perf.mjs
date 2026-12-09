// Perf / smoothness probe. Usage: node scripts/perf.mjs [--gpu] [--secs=15] [--only=/arena,/] [--out=file.json]
// --base=http://localhost:4181 targets a staging preview. Needs `npm run dev` running (web :5173, api :8787) and Chrome installed.
// For every route records: page errors, console errors, long tasks (count / max ms / total ms),
// WebGL contexts created (and lost), JS heap after N seconds, and responsiveness (evaluate round-trip every 2s).
import { chromium } from 'playwright-core';
import { writeFileSync } from 'node:fs';

const args = Object.fromEntries(process.argv.slice(2).map((a) => { const [k, v] = a.replace(/^--/, '').split('='); return [k, v ?? '1']; }));
const BASE = args.base || 'http://localhost:5173';
const API = args.api || 'http://localhost:8787/api';
const SECS = +(args.secs || 15);
const CHROME = args.chrome || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const gpuArgs = ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=d3d11', '--enable-unsafe-swiftshader'];

const j = async (path, init) => { try { const r = await fetch(API + path, init); return r.ok ? r.json() : null; } catch { return null; } };
const login = await j('/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'player@proxplay.ai', password: 'player123' }) });
const featured = await j('/matches?featured=1&limit=4');
const live = await j('/matches/live');
const fid = (Array.isArray(featured) ? featured : featured?.matches ?? featured?.items ?? [])[0]?.id;
const lid = (Array.isArray(live) ? live : live?.matches ?? [])[0]?.id;

let routes = [
  ['/', false], ['/championships', false], ['/arena', false], ['/arena/collection', false],
  ['/arena/collection/crimson-tempest', false], ['/arena/garage', true], ['/arena/builder', true],
  fid ? [`/arena/replay/${fid}`, false] : null, lid ? [`/arena/live/${lid}`, false] : null,
  ['/leaderboards/players', false],
].filter(Boolean);
if (args.only) { const keep = args.only.split(','); routes = routes.filter(([r]) => keep.some((k) => r === k || r.startsWith(k + '/') && k !== '/')); }

const browser = await chromium.launch({
  executablePath: CHROME,
  headless: true,
  args: [...(args.gpu ? gpuArgs : []), '--enable-precise-memory-info', '--js-flags=--expose-gc'],
});

const INIT = () => {
  try { sessionStorage.setItem('sax.intro.v1', '1'); } catch {}
  const w = window;
  w.__perf = { longtasks: [], gl: 0, glLost: 0, renderer: null, maxGap: 0, gaps: [] };
  try {
    new PerformanceObserver((l) => { for (const e of l.getEntries()) w.__perf.longtasks.push(Math.round(e.duration)); }).observe({ type: 'longtask', buffered: true });
  } catch {}
  // largest rAF gap (= visible freeze) after the page has started painting
  let last = 0;
  const tick = (t) => { if (last && document.visibilityState === 'visible') { const g = t - last; if (g > w.__perf.maxGap) w.__perf.maxGap = g; if (g > 200) w.__perf.gaps.push(Math.round(g)); } last = t; requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  const orig = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
    const had = this.__ctx;
    const ctx = orig.call(this, type, ...rest);
    if (ctx && !had && /webgl/.test(String(type))) {
      this.__ctx = ctx; w.__perf.gl++;
      this.addEventListener('webglcontextlost', () => { w.__perf.glLost++; });
      try { if (!w.__perf.renderer) { const d = ctx.getExtension('WEBGL_debug_renderer_info'); w.__perf.renderer = d ? ctx.getParameter(d.UNMASKED_RENDERER_WEBGL) : 'unknown'; } } catch {}
    }
    return ctx;
  };
};

const results = [];
for (const [route, auth] of routes) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(INIT);
  if (auth && login?.token) await ctx.addInitScript((t) => { try { localStorage.setItem('vortrix.token', t); } catch {} }, login.token);
  const page = await ctx.newPage();
  const pageErrors = []; const consoleErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message.slice(0, 160)));
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 160)); });
  const t0 = Date.now();
  let stuck = 0; let maxRtt = 0; let navOk = true;
  try { await page.goto(BASE + route, { waitUntil: 'domcontentloaded', timeout: 30000 }); } catch (e) { navOk = false; pageErrors.push('NAV ' + e.message.slice(0, 100)); }
  const loadMs = Date.now() - t0;
  // scroll through the page halfway to trigger in-view canvases, then back
  for (let s = 0; s < SECS / 2; s++) {
    const a = Date.now();
    const ok = await Promise.race([
      page.evaluate((i) => { const h = document.documentElement.scrollHeight; window.scrollTo(0, i % 4 === 1 ? h * 0.35 : i % 4 === 2 ? h * 0.7 : 0); return 1; }, s).then(() => true).catch(() => false),
      new Promise((r) => setTimeout(() => r(false), 5000)),
    ]);
    const rtt = Date.now() - a; maxRtt = Math.max(maxRtt, rtt);
    if (!ok || rtt > 1000) stuck++;
    await new Promise((r) => setTimeout(r, Math.max(0, 2000 - rtt)));
  }
  const m = await Promise.race([
    page.evaluate(() => { try { window.gc?.(); } catch {} const p = window.__perf; return { lt: p.longtasks, maxGap: Math.round(p.maxGap), gaps: p.gaps, gl: p.gl, glLost: p.glLost, renderer: p.renderer, heap: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null, canvases: document.querySelectorAll('canvas').length }; }),
    new Promise((r) => setTimeout(() => r(null), 8000)),
  ]);
  const lt = m?.lt ?? [];
  const row = {
    route, navOk, loadMs, pageErrors: [...new Set(pageErrors)], consoleErrors: [...new Set(consoleErrors)].slice(0, 5),
    longTasks: lt.length, lt200: lt.filter((x) => x > 200).length, maxFrameGap: m?.maxGap ?? '?', gaps200: m?.gaps ?? [], maxLongTask: lt.length ? Math.max(...lt) : 0, totalLongTask: lt.reduce((a, b) => a + b, 0),
    webgl: m?.gl ?? '?', webglLost: m?.glLost ?? '?', canvases: m?.canvases ?? '?', heapMB: m?.heap ?? '?', maxRttMs: maxRtt, stuckProbes: stuck, renderer: m?.renderer,
  };
  results.push(row);
  console.log(JSON.stringify(row));
  await ctx.close().catch(() => {});
}
await browser.close();

console.log('\n| route | errors | long tasks (n / max / total ms) | WebGL ctx (lost) | heap MB | max RTT ms | stuck |');
console.log('|---|---|---|---|---|---|---|');
for (const r of results) console.log(`| ${r.route} | ${r.pageErrors.length + r.consoleErrors.length} | ${r.longTasks} / ${r.lt200} / ${r.maxLongTask} / ${r.totalLongTask} | ${r.maxFrameGap} | ${r.webgl} (${r.webglLost}) | ${r.heapMB} | ${r.maxRttMs} | ${r.stuckProbes} |`);
if (args.out) writeFileSync(args.out, JSON.stringify(results, null, 2));
