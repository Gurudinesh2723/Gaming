// Dev diagnostic: records every fragment shader source (compile-time vs render-time) and program deletions.
// node scripts/progdiff.mjs /route [secs] [auth]   (set DUMP=<file.json> to save the raw sources)
import { chromium } from 'playwright-core';
import { writeFileSync } from 'node:fs';
const [,, route = '/', secs = '12', auth] = process.argv;
const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=d3d11'] });
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
if (auth) {
  const r = await fetch('http://localhost:8787/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'player@proxplay.ai', password: 'player123' }) }).then((r) => r.json());
  await ctx.addInitScript((t) => localStorage.setItem('vortrix.token', t), r.token);
}
const p = await ctx.newPage();
await p.addInitScript(() => {
  try { sessionStorage.setItem('sax.intro.v1', '1'); } catch {}
  const t0 = performance.now(); window.__src = [];
  const where = () => (new Error().stack || '').split('\n').slice(3, 9).map((l) => l.trim().split(' (')[0]).join(' < ');
  for (const C of [WebGL2RenderingContext, WebGLRenderingContext]) {
    const od = C.prototype.deleteProgram;
    C.prototype.deleteProgram = function (pr) { window.__src.push({ t: Math.round(performance.now() - t0), from: 'delete', src: '', stack: where() }); return od.call(this, pr); };
    const os = C.prototype.shaderSource;
    C.prototype.shaderSource = function (sh, src) {
      if (/pc_fragColor|gl_FragColor/.test(src) && !/gl_Position/.test(src)) {
        const st = where();
        window.__src.push({ t: Math.round(performance.now() - t0), from: /prepareMaterial/.test(st) ? 'compile' : 'render', src, stack: st });
      }
      return os.call(this, sh, src);
    };
  }
});
await p.goto('http://localhost:5173' + route, { waitUntil: 'domcontentloaded' });
await p.evaluate(() => { const t0 = performance.now(); let last = ''; setInterval(() => { const g = (window.__axionGL || []).at(-1); if (!g) return; const v = `tm=${g.toneMapping} rt=${!!g.getRenderTarget()}`; if (v !== last) { last = v; window.__src.push({ t: Math.round(performance.now() - t0), from: 'state', src: '', stack: v }); } }, 50); });
await p.waitForTimeout(+secs * 1000);
const all = await p.evaluate(() => window.__src);
for (const d of all.filter((x) => x.from !== 'compile')) {
  const ty = (d.src.match(/#define SHADER_TYPE (\w+)/) || [])[1] || (d.src.match(/#define SHADER_NAME (\w+)/) || [])[1] || (d.src ? 'custom' : '');
  const exact = d.src && all.some((c) => c.from === 'compile' && c.src === d.src);
  console.log(`${d.t}ms ${d.from} ${ty} ${d.src ? 'len=' + d.src.length + (exact ? ' (identical source was precompiled!)' : '') : d.stack}`);
}
if (process.env.DUMP) writeFileSync(process.env.DUMP, JSON.stringify(all));
await b.close();
