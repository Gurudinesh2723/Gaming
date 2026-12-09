// CPU-profile a route: node scripts/profile.mjs /arena/collection/crimson-tempest [secs]
import { chromium } from 'playwright-core';
const [,, route = '/', secs = '8'] = process.argv;
const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--enable-gpu','--ignore-gpu-blocklist','--use-angle=d3d11'] });
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
await p.addInitScript(() => { try { sessionStorage.setItem('sax.intro.v1','1'); } catch {} });
const s = await p.context().newCDPSession(p);
await s.send('Profiler.enable'); await s.send('Profiler.setSamplingInterval', { interval: 500 }); await s.send('Profiler.start');
await p.goto((process.env.BASE || 'http://localhost:5173') + route, { waitUntil: 'domcontentloaded' });
await p.waitForTimeout(+secs * 1000);
const { profile } = await s.send('Profiler.stop');
const self = new Map(); const byId = new Map(profile.nodes.map(n => [n.id, n]));
const dt = profile.timeDeltas; const counts = new Map();
profile.samples.forEach((id, i) => counts.set(id, (counts.get(id) || 0) + (dt[i] || 0)));
for (const [id, us] of counts) { const n = byId.get(id); const k = `${n.callFrame.functionName || '(anon)'} ${n.callFrame.url.split('/').pop()}:${n.callFrame.lineNumber}`; self.set(k, (self.get(k) || 0) + us); }
console.log([...self].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, us]) => `${(us / 1000).toFixed(0).padStart(6)}ms ${k}`).join('\n'));
await b.close();
