// No-dash copy check for ProxPlay.
// Owner rule: no em dash, no en dash and no " - " used as punctuation in user-visible text.
//
// Usage:
//   node scripts/check-dashes.mjs            # static source scan + browser pass
//   node scripts/check-dashes.mjs --static   # source scan only
//   node scripts/check-dashes.mjs --browser  # browser pass only
// Env: BASE (default http://localhost:5190), CHROME (chrome.exe path), TIMEOUT_MS (default 180000),
//      LOGIN_EMAIL / LOGIN_PASSWORD (optional, to also scan the dashboard; defaults to the dev seed player).
//
// Exit code 1 when a hit is found outside the files owned by other agents (those are listed separately).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = new Set(process.argv.slice(2));
const RUN_STATIC = !args.has('--browser');
const RUN_BROWSER = !args.has('--static');
const BASE = (process.env.BASE || 'http://localhost:5190').replace(/\/+$/, '');
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const TIMEOUT_MS = Number(process.env.TIMEOUT_MS || 180_000);

/** Paths edited by other specialists. Hits there are reported, not fixed here. */
const OWNED = [
  [/^frontend\/src\/games\/smash\//, 'Smash specialist'],
  [/^backend\/src\/sim\/games\/smash\//, 'Smash specialist'],
  [/^frontend\/src\/games\/knockout\//, 'Knockout specialist'],
  [/^frontend\/src\/pages\/Home\.tsx$/, 'Landing/layout agent'],
  [/^frontend\/src\/components\/Layout\.tsx$/, 'Landing/layout agent'],
  [/^frontend\/src\/components\/premium\//, 'Landing/layout agent'],
  [/^frontend\/src\/components\/ui\.tsx$/, 'Landing/layout agent'],
  [/^backend\/src\/(index|app)\.ts$/, 'Deployment agent'],
];
const ownerOf = (rel) => OWNED.find(([re]) => re.test(rel))?.[1] ?? null;

const DASH = /[\u2014\u2013]/;
/** " - " between two words of prose (not arithmetic between identifiers). */
const SPACED_HYPHEN = /[A-Za-z\u2019')\]] - [A-Za-z(]/;

// ------------------------------------------------------------------ static scan
const SCAN_DIRS = ['frontend/src', 'backend/src'];
const SCAN_FILES = ['frontend/index.html'];
const EXT = /\.(tsx?|html)$/;
const SKIP_FILE = /(\.test\.tsx?$|__fixtures__|test-helpers\.ts$|testkit\.ts$|\/three\/|\/dev\/)/;
/** Lines never shown to users: comments, logs, CSS/regex plumbing. */
const SKIP_LINE = [
  /^\s*(\/\/|\*|\/\*|\{\/\*)/,
  /\bconsole\.(log|warn|error|info|debug)\(/,
  /\blog\.(info|warn|error|debug)\(/,
];

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== 'dist') walk(p, out); }
    else if (EXT.test(e.name)) out.push(p);
  }
  return out;
}

/** Remove trailing `// comment` (only when preceded by whitespace, so URLs survive). */
const stripTrailingComment = (l) => l.replace(/\s\/\/\s.*$/, '').replace(/\{\/\*.*?\*\/\}/g, '').replace(/\/\*.*?\*\//g, '');

/** A spaced hyphen counts only inside a string literal or JSX text that reads like prose. */
function proseSpacedHyphen(line) {
  // String literals ('..', "..", `..`) and JSX text (>..<).
  const chunks = [...line.matchAll(/'([^'\n]*)'|"([^"\n]*)"|`([^`\n]*)`|>([^<>{}\n]+)</g)].map((m) => m[1] ?? m[2] ?? m[3] ?? m[4] ?? '');
  return chunks.some((c) => SPACED_HYPHEN.test(c) && /[A-Za-z]{3,} [A-Za-z]{2,}/.test(c) && !/[=;]|=>|\$\{[^}]* - /.test(c));
}

function staticScan() {
  const files = [...SCAN_DIRS.flatMap((d) => walk(path.join(ROOT, d))), ...SCAN_FILES.map((f) => path.join(ROOT, f))];
  const hits = [];
  for (const file of files) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/');
    if (SKIP_FILE.test('/' + rel)) continue;
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    let inFence = false; // fenced code blocks inside markdown template literals (skill.md, rules)
    let inBlockComment = false;
    lines.forEach((raw, i) => {
      if (/(\\`){3}|^```/.test(raw)) { inFence = !inFence; return; }
      if (inFence) return;
      if (inBlockComment) { if (raw.includes('*/')) inBlockComment = false; return; }
      if (/^\s*\/\*/.test(raw) && !raw.includes('*/')) { inBlockComment = true; return; }
      if (SKIP_LINE.some((re) => re.test(raw))) return;
      const line = stripTrailingComment(raw);
      // Inline code spans in markdown prose (`ring-control`) are machine values: ignore them.
      const prose = line.replace(/\\`[^`\\]*\\`/g, '');
      let kind = null;
      if (DASH.test(prose)) kind = /\u2014/.test(prose) ? 'em dash' : 'en dash';
      else if (proseSpacedHyphen(prose)) kind = 'spaced hyphen';
      if (kind) hits.push({ rel, line: i + 1, kind, text: raw.trim().slice(0, 160), owner: ownerOf(rel) });
    });
  }
  return hits;
}

// ------------------------------------------------------------------ browser pass
const ROUTES = ['/', '/games', '/games/spin', '/games/smash', '/games/knockout', '/games/spin/collection', '/play', '/tournaments',
  '/leaderboards', '/watch', '/connect', '/docs', '/about', '/login', '/this-page-does-not-exist'];

function textHits(where, text) {
  const out = [];
  for (const l of text.split('\n')) {
    const line = l.trim();
    if (!line) continue;
    if (DASH.test(line)) out.push({ where, kind: /\u2014/.test(line) ? 'em dash' : 'en dash', text: line.slice(0, 160) });
    else if (/\S - \S/.test(line)) out.push({ where, kind: 'spaced hyphen', text: line.slice(0, 160) });
  }
  return out;
}

/** skill.md prose (outside fenced code and inline code). */
async function skillHits() {
  const r = await fetch(`${BASE}/skill.md`).catch(() => null);
  if (!r || !r.ok) return [{ where: '/skill.md', kind: 'unreachable', text: `HTTP ${r?.status ?? 'error'}` }];
  let inFence = false;
  const prose = (await r.text()).split('\n').filter((l) => { if (l.startsWith('```')) { inFence = !inFence; return false; } return !inFence; })
    .map((l) => l.replace(/`[^`]*`/g, '')).join('\n');
  return textHits('/skill.md', prose);
}

async function browserPass() {
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ executablePath: CHROME, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const hardStop = setTimeout(() => { console.error(`browser pass exceeded ${TIMEOUT_MS} ms, aborting`); browser.close().finally(() => process.exit(2)); }, TIMEOUT_MS);
  const hits = [];
  const hyphenWords = new Map(); // advisory: hyphenated words in visible copy
  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.addInitScript(() => { try { sessionStorage.setItem('sax.intro.v1', '1'); } catch { /* ignore */ } });
    const page = await ctx.newPage();
    const visited = new Set();
    const queue = [...ROUTES];
    const extract = () => page.evaluate(() => {
      const clone = document.body.cloneNode(true);
      clone.querySelectorAll('code, pre, script, style, noscript, [aria-hidden="true"] svg').forEach((n) => n.remove());
      document.body.appendChild(clone); clone.style.position = 'absolute'; clone.style.left = '-99999px';
      const t = clone.innerText; clone.remove();
      return { text: t, title: document.title, links: [...document.querySelectorAll('a[href^="/"]')].map((a) => a.getAttribute('href')) };
    });
    const visit = async (route) => {
      if (visited.has(route)) return null; visited.add(route);
      try {
        await page.goto(BASE + route, { waitUntil: 'domcontentloaded', timeout: 20_000 });
        await page.waitForLoadState('networkidle', { timeout: 6_000 }).catch(() => {});
        await page.waitForTimeout(700);
        const { text, title, links } = await extract();
        hits.push(...textHits(route, text), ...textHits(`${route} <title>`, title));
        for (const m of text.matchAll(/\b[A-Za-z]+(?:-[A-Za-z]+)+\b/g)) {
          const w = m[0]; if (!hyphenWords.has(w)) hyphenWords.set(w, new Set()); hyphenWords.get(w).add(route);
        }
        return links;
      } catch (e) { hits.push({ where: route, kind: 'navigation failed', text: String(e.message).split('\n')[0] }); return null; }
    };
    for (const r of queue) {
      const links = await visit(r);
      if (!links) continue;
      // Follow one detail page per kind so data-driven copy (tournaments, agents, matches, collection) is covered.
      for (const re of [/^\/tournaments\/\d+$/, /^\/agents\/\d+$/, /^\/match\/\d+$/, /^\/games\/spin\/collection\/[\w-]+$/]) {
        const l = links.find((h) => re.test(h));
        if (l && ![...visited].some((v) => re.test(v))) queue.push(l);
      }
    }
    // Signed in pages (dashboard + agent edit), when the dev seed player exists.
    const email = process.env.LOGIN_EMAIL || 'player@proxplay.ai';
    const password = process.env.LOGIN_PASSWORD || 'player123';
    const login = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) }).catch(() => null);
    const token = login?.ok ? (await login.json()).token : null;
    if (token) {
      await page.evaluate((t) => localStorage.setItem('vortrix.token', t), token);
      const links = await visit('/dashboard');
      const edit = links?.find((h) => /^\/dashboard\/agents\/\d+$/.test(h));
      if (edit) await visit(edit);
      await visit('/play');
      visited.delete('/play');
    } else console.log('(dashboard skipped: could not sign in as the seed player)');
    hits.push(...await skillHits());
    console.log(`browser pass: ${visited.size} pages + /skill.md`);
  } finally { clearTimeout(hardStop); await browser.close(); }
  return { hits, hyphenWords };
}

// ------------------------------------------------------------------ main
let failed = false;
if (RUN_STATIC) {
  const hits = staticScan();
  const mine = hits.filter((h) => !h.owner);
  const owned = hits.filter((h) => h.owner);
  console.log(`\n== static scan: ${mine.length} hit(s) to fix, ${owned.length} in files owned by others`);
  for (const h of mine) console.log(`  ${h.rel}:${h.line} [${h.kind}] ${h.text}`);
  if (owned.length) {
    console.log('\n-- owned by others (forward to the owner):');
    const by = Object.groupBy(owned, (h) => h.owner);
    for (const [o, list] of Object.entries(by)) { console.log(`  ${o}:`); for (const h of list) console.log(`    ${h.rel}:${h.line} [${h.kind}] ${h.text}`); }
  }
  if (mine.length) failed = true;
}
if (RUN_BROWSER) {
  const { hits, hyphenWords } = await browserPass();
  console.log(`\n== browser pass: ${hits.length} hit(s)`);
  for (const h of hits) console.log(`  ${h.where} [${h.kind}] ${h.text}`);
  if (hyphenWords.size) {
    console.log('\n-- advisory: hyphenated words in visible copy (review; names and ids may be fine):');
    for (const [w, rs] of [...hyphenWords].sort()) console.log(`  ${w}  (${[...rs].slice(0, 3).join(', ')})`);
  }
  if (hits.length) failed = true;
}
process.exit(failed ? 1 : 0);
