import { chromium } from 'playwright-core';
const url = process.argv[2];
const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
p.on('response', r => { if (r.status() >= 400) console.log('HTTP', r.status(), r.url()); });
p.on('pageerror', e => console.log('PAGEERROR', e.message));
await p.goto(url); await p.waitForTimeout(6000);
console.log(JSON.stringify(await p.evaluate(() => [...document.querySelectorAll('canvas')].map(c => {
  const gl = c.getContext('webgl2') || c.getContext('webgl');
  let par = c.parentElement, chain = [];
  for (let i = 0; i < 4 && par; i++) { const r = par.getBoundingClientRect(); chain.push(`${par.tagName}.${(par.className||'').toString().slice(0,40)} ${r.width}x${r.height}`); par = par.parentElement; }
  return { w: c.width, h: c.height, css: c.getBoundingClientRect().width + 'x' + c.getBoundingClientRect().height, gl: !!gl, chain };
})), null, 1));
await b.close();
