// Trace WebGL program links (and where from): node scripts/progtrace.mjs /route [secs]
import { chromium } from 'playwright-core';
const [,, route = '/', secs = '10', auth] = process.argv;
const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--enable-gpu','--ignore-gpu-blocklist','--use-angle=d3d11'] });
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
if (auth) {
  const r = await fetch('http://localhost:8787/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'player@proxplay.ai', password: 'player123' }) }).then((r) => r.json());
  await ctx.addInitScript((t) => localStorage.setItem('vortrix.token', t), r.token);
}
const p = await ctx.newPage();
await p.addInitScript(() => {
  try { sessionStorage.setItem('sax.intro.v1','1'); } catch {}
  const t0 = performance.now(); window.__links = [];
  for (const C of [WebGL2RenderingContext, WebGLRenderingContext]) {
    const os = C.prototype.shaderSource;
    C.prototype.shaderSource = function (sh, src) {
      if (/gl_FragColor|pc_fragColor|out highp vec4/.test(src) && /precision/.test(src)) {
        const ty = (src.match(/#define SHADER_TYPE (\w+)/) || [])[1] || (src.match(/#define SHADER_NAME (\w+)/) || [])[1] || 'custom';
        const tags = ['TONE_MAPPING', 'USE_SHADOWMAP', 'USE_ENVMAP', 'USE_FOG', 'USE_INSTANCING_COLOR', 'USE_INSTANCING', 'OPAQUE', 'DOUBLE_SIDED', 'FLIP_SIDED', 'USE_TRANSMISSION', 'USE_CLEARCOAT', 'USE_IRIDESCENCE', 'USE_SHEEN', 'USE_ANISOTROPY', 'USE_COLOR'].filter((t) => new RegExp('#define ' + t + '\b').test(src));
        const lights = (src.match(/NUM_(\w+)_LIGHTS (\d+)/g) || []).join(',');
        const shadows = (src.match(/NUM_(\w+)_LIGHT_SHADOWS (\d+)/g) || []).join(',');
        window.__links.push(`   frag ${ty} [${tags.join(' ')}] ${lights} ${shadows} cs=${(src.match(/linearToOutputTexel|sRGBTransferOETF/g)||[]).length}`);
      }
      return os.call(this, sh, src);
    };
    const orig = C.prototype.linkProgram;
    C.prototype.linkProgram = function (prog) {
      const st = (new Error().stack || '').split('\n').slice(2, 14).map((l) => l.trim().replace(/\(http.*\/([^/?]+)[^:]*:(\d+):\d+\)/, '($1:$2)')).filter((l) => !/linkProgram|WebGLProgram|getProgram|chunk-ISG.*:1[0-2]\d\d\d\)/.test(l)).slice(0, 4).join(' < ');
      window.__links.push(`${Math.round(performance.now() - t0)}ms ${st}`);
      return orig.call(this, prog);
    };
  }
});
await p.goto((process.env.BASE || 'http://localhost:5173') + route, { waitUntil: 'domcontentloaded' });
await p.waitForTimeout(+secs * 1000);
const links = await p.evaluate(() => window.__links);
console.log(links.length + ' links'); console.log(links.join('\n'));
await b.close();
