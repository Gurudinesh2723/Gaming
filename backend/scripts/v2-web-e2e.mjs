// ProxPlay v2 — web platform end-to-end suite (Playwright + system Chrome). Contract: docs/ARENA_V2.md §3.
// Usage: node scripts/v2-web-e2e.mjs [flowNumbers...]     e.g. `node scripts/v2-web-e2e.mjs 1 4`
// Env: BASE_URL (default http://localhost:5190), API (default http://localhost:8788), SHOTS, CHROME, TIMEOUT_S (default 600)
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const BASE = (process.env.BASE_URL || process.env.BASE || 'http://localhost:5190').replace(/\/+$/, '');
const API = (process.env.API || 'http://localhost:8788').replace(/\/+$/, '');
const SHOTS = process.env.SHOTS || 'C:/Users/Admin/AppData/Local/Temp/claude/1d05e7b192851782/c1cb56ac-3b52-4a13-9f7f-73b79f3a38dc/scratchpad/v2-qa';
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const only = process.argv.slice(2).map(Number).filter(Boolean);
const RUN = Date.now().toString(36).slice(-5);
const T0 = Date.now();
fs.mkdirSync(SHOTS, { recursive: true });

const results = [];
let currentFlow = '';
let shotN = 0;
let browser = null;
let curPage = null; // last page opened (for failure screenshots)
const el = () => `${((Date.now() - T0) / 1000).toFixed(0)}s`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HARD = Number(process.env.TIMEOUT_S || 600) * 1000;
const hardTimer = setTimeout(async () => { console.log(`HARD TIMEOUT ${HARD / 1000}s`); results.push({ flow: currentFlow, step: 'HARD TIMEOUT', ok: false, detail: `suite exceeded ${HARD / 1000}s` }); await finish(); }, HARD);

// ---------------------------------------------------------------- helpers
async function api(p, { method = 'GET', token, key, body, base = BASE } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (token || key) headers.authorization = `Bearer ${token || key}`;
  let r;
  for (let i = 0; ; i++) { // ride out dev API hot-reloads
    try { r = await fetch(`${base}${p}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(35000) }); if (r.status >= 502 && r.status <= 504 && i < 20) { await sleep(1500); continue; } break; }
    catch (e) { if (i >= 20) throw e; await sleep(1500); }
  }
  const text = await r.text();
  let data = null; try { data = text ? JSON.parse(text) : null; } catch {}
  return { status: r.status, data, text };
}
const arr = (d, k) => (Array.isArray(d) ? d : d?.[k] ?? d?.items ?? d?.rows ?? []);

function watch(page, issues) {
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (/Failed to load resource: the server responded with a status of/.test(t)) return; // reported by response hook with URL
    if (t.includes('%s')) {
      // React dev warnings: substitute the args so the report names the key/component
      Promise.all(m.args().slice(1).map((a) => a.jsonValue().catch(() => '?'))).then((vals) => {
        let i = 0; const f = t.replace(/%s/g, () => String(vals[i++] ?? '').replace(/\s+/g, ' ').slice(0, 160));
        issues.push(`console: ${f.slice(0, 420)} @ ${page.url().replace(BASE, '')}`);
      });
      return;
    }
    issues.push(`console: ${t.slice(0, 220)} @ ${page.url().replace(BASE, '')}`);
  });
  page.on('pageerror', (e) => issues.push(`pageerror: ${e.message.slice(0, 260)}`));
  page.on('response', (r) => {
    if (r.status() >= 400) {
      const u = r.url().replace(BASE, '');
      if (/\/api\/auth\/me$/.test(u) && r.status() === 401) return; // anon session probe
      issues.push(`http ${r.status()} ${r.request().method()} ${u}`);
    }
  });
}
const drain = (issues) => issues.splice(0);
function assert(c, msg) { if (!c) throw new Error(msg); }
function assertNoIssues(issues, label = '') {
  const out = drain(issues);
  if (out.length) throw new Error(`${label}${[...new Set(out)].slice(0, 5).join(' | ')}`);
}
async function shot(page, name) {
  const f = path.join(SHOTS, `w${String(++shotN).padStart(2, '0')}-${name.replace(/[^\w-]+/g, '_').slice(0, 60)}.png`);
  await page.screenshot({ path: f, timeout: 8000 }).catch(() => {});
  return f;
}
let flowBroken = false;
async function step(name, fn, { independent = false } = {}) {
  const t0 = Date.now();
  if (flowBroken && !independent) {
    results.push({ flow: currentFlow, step: name, ok: false, skipped: true, detail: 'skipped (earlier step failed)' });
    console.log(`[${el()}]   SKIP ${name}`);
    return false;
  }
  try {
    const d = await fn();
    results.push({ flow: currentFlow, step: name, ok: true, detail: d ?? '', ms: Date.now() - t0 });
    console.log(`[${el()}]   PASS ${name}${d ? ` — ${d}` : ''}`);
    return true;
  } catch (e) {
    const d = String(e?.message ?? e).split('\n')[0].slice(0, 420);
    results.push({ flow: currentFlow, step: name, ok: false, detail: d, ms: Date.now() - t0 });
    console.log(`[${el()}]   FAIL ${name} — ${d}`);
    if (curPage) await shot(curPage, `FAIL-${name}`);
    if (!independent) flowBroken = true;
    return false;
  }
}

const OFFLINE = [/championship/i, /\bcity\b|\bcities\b/i, /venue registration/i, /\borgani[sz]er/i, /\breferee/i, /Hyderabad/i, /Bengaluru|Mumbai|Delhi|Chennai/i, /register (for|to) (the )?(event|tournament) in person/i, /guardian consent/i, /physical (event|tournament)/i, /\bUSDC\b|\bcrypto\b|\bwager/i];
async function contentCheck(page, { min = 80, allowOfflineHistory = false } = {}) {
  const text = await page.evaluate(() => document.body.innerText || '');
  const problems = [];
  if (text.trim().length < min) problems.push(`page nearly blank (${text.trim().length} chars)`);
  for (const bad of [/\bundefined\b/, /\bNaN\b/, /\[object Object\]/, /lorem ipsum/i, /under construction/i, /Infinity/]) {
    const m = text.match(bad);
    if (m) { const i = m.index ?? 0; problems.push(`text contains "${m[0]}": …${text.slice(Math.max(0, i - 50), i + 40).replace(/\s+/g, ' ')}…`); }
  }
  for (const re of OFFLINE) {
    const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
    for (const m of text.matchAll(g)) {
      const ctx = text.slice(Math.max(0, m.index - 80), m.index + 60).replace(/\s+/g, ' ');
      if (allowOfflineHistory && /histor|previous|formerly|began|origin|started|used to|no longer|retired/i.test(ctx)) continue;
      problems.push(`offline content "${m[0]}": …${ctx}…`);
      break;
    }
  }
  if (/Something went wrong|Application error|Unexpected Application Error/i.test(text)) problems.push('error boundary visible');
  return problems;
}
async function settle(page, ms = 900) {
  // no networkidle: live pages hold SSE streams open forever
  await page.waitForLoadState('load', { timeout: 8000 }).catch(() => {});
  const t0 = Date.now();
  while (Date.now() - t0 < 6000) {
    const loading = await page.evaluate(() => /^\s*Loading/m.test(document.querySelector('main')?.innerText ?? '') || !!document.querySelector('[aria-busy="true"]')).catch(() => false);
    if (!loading) break;
    await sleep(400);
  }
  await sleep(ms);
}
async function layoutCheck(page) {
  return page.evaluate(() => {
    const out = [];
    const W = window.innerWidth;
    const sw = document.scrollingElement.scrollWidth;
    if (sw > W + 1) out.push(`horizontal overflow: scrollWidth ${sw} > ${W}`);
    const scroller = (el) => { for (let e = el.parentElement; e; e = e.parentElement) { const s = getComputedStyle(e); if (/(auto|scroll|hidden|clip)/.test(s.overflowX)) return true; } return false; };
    const bad = [];
    for (const el of document.querySelectorAll('h1,h2,h3,p,a,button,span,td,th,label,li')) {
      if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 2 || r.height <= 2 || el.closest('.sr-only')) continue;
      const st = getComputedStyle(el);
      if (st.visibility === 'hidden' || st.opacity === '0' || st.position === 'fixed') continue;
      if ((r.right > W + 2 || r.left < -2) && !scroller(el)) bad.push(`${el.tagName.toLowerCase()} "${el.textContent.trim().slice(0, 30)}" [${Math.round(r.left)}..${Math.round(r.right)}]`);
      if (el.scrollWidth > el.clientWidth + 2 && /(hidden|clip)/.test(st.overflowX) && st.textOverflow !== 'ellipsis' && el.clientWidth > 0) bad.push(`clipped ${el.tagName.toLowerCase()} "${el.textContent.trim().slice(0, 30)}"`);
    }
    if (bad.length) out.push(`offscreen/clipped text: ${bad.slice(0, 4).join('; ')}`);
    return out;
  });
}
async function newCtx({ mobile = false, token = null } = {}) {
  const ctx = await browser.newContext(mobile ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE }).catch(() => {});
  await ctx.addInitScript((t) => {
    try { sessionStorage.setItem('sax.intro.v1', '1'); } catch {}
    try { if (t) localStorage.setItem('vortrix.token', t); } catch {}
  }, token);
  ctx.setDefaultTimeout(12000);
  const page = await ctx.newPage();
  curPage = page;
  const issues = [];
  watch(page, issues);
  return { ctx, page, issues };
}

// ---------------------------------------------------------------- data
async function humanSignup(tag) {
  const email = `qa-web-${tag}-${RUN}@example.test`;
  const r = await api('/api/auth/register', { method: 'POST', body: { email, password: 'qa-pass-12345', displayName: `QA Web ${tag}` } });
  assert(r.status === 201 || r.status === 200, `signup ${r.status} ${r.text.slice(0, 120)}`);
  return { email, token: r.data.token, user: r.data.user };
}
async function routeData() {
  const d = {};
  d.tours = arr((await api('/api/tournaments')).data, 'tournaments');
  const ms = arr((await api('/api/matches?limit=10')).data, 'matches');
  d.match = ms.find((m) => m.status === 'finished' || m.status === 'completed' || m.result) ?? ms[0];
  d.live = arr((await api('/api/matches/live')).data, 'matches')[0];
  const lb = await api('/api/leaderboard?game=spin');
  const rows = arr(lb.data, 'rows');
  d.agentId = rows[0]?.agentId ?? rows[0]?.id ?? rows[0]?.agent?.id;
  const coll = (await api('/api/collection')).data;
  d.collId = (coll?.tops ?? coll)?.[0]?.id;
  return d;
}

// ---------------------------------------------------------------- flows
async function flow1() {
  currentFlow = '1. Routes render (desktop)';
  console.log(`\n${currentFlow}`);
  const d = await routeData();
  const admin = await api('/api/auth/login', { method: 'POST', body: { email: 'admin@proxplay.ai', password: 'admin123' } });
  const h = await humanSignup('routes');
  const mine = await api('/api/agents', { method: 'POST', token: h.token, body: { name: `QA Route ${RUN}`, kind: 'builtin' } });
  const myAgentId = mine.data?.agent?.id ?? mine.data?.id;
  const routes = [
    ['/', 'home'], ['/connect', 'connect (anon)'], ['/docs', 'docs'], ['/games', 'games index'],
    ['/games/spin', 'game spin'], ['/games/smash', 'game smash'], ['/games/knockout', 'game knockout'],
    ['/games/spin/collection', 'spin collection'], ...(d.collId ? [[`/games/spin/collection/${d.collId}`, 'collection detail']] : []),
    ['/play', 'play (anon)'], ['/tournaments', 'tournaments'], ...(d.tours[0] ? [[`/tournaments/${d.tours[0].id}`, 'tournament detail']] : []),
    ['/leaderboards', 'leaderboards'], ['/watch', 'watch'],
    ...(d.match ? [[`/match/${d.match.id}`, 'match replay']] : []), ...(d.live ? [[`/match/${d.live.id}`, 'match live']] : []),
    ...(d.agentId ? [[`/agents/${d.agentId}`, 'agent profile']] : []),
    ['/login', 'login'], ['/about', 'about'], ['/dashboard', 'dashboard (anon)'], ['/no-such-page-qa', '404'],
    ['/dashboard', 'dashboard (user)', h.token], ['/play', 'play (user)', h.token], ['/connect', 'connect (user)', h.token],
    ...(myAgentId ? [[`/dashboard/agents/${myAgentId}`, 'agent edit (owner)', h.token]] : []),
    ...(admin.data?.token ? [['/admin', 'admin (admin)', admin.data.token]] : [['/admin', 'admin (anon)']]),
  ];
  if (!d.tours[0]) results.push({ flow: currentFlow, step: 'data: tournaments exist', ok: false, detail: 'GET /api/tournaments returned none' });
  if (!d.match) results.push({ flow: currentFlow, step: 'data: matches exist', ok: false, detail: 'GET /api/matches returned none' });
  if (!d.agentId) results.push({ flow: currentFlow, step: 'data: leaderboard spin has rows', ok: false, detail: 'GET /api/leaderboard?game=spin returned no rows' });
  let cur = { tok: undefined, ctx: null };
  try {
    for (const [url, name, tok] of routes) {
      await step(`${name} ${url}`, async () => {
        if (cur.tok !== (tok ?? null)) { await cur.ctx?.close(); cur = { tok: tok ?? null, ...(await newCtx({ token: tok ?? null })) }; }
        const { page } = cur;
        for (let attempt = 0; ; attempt++) {
        await page.goto(`${BASE}${url}`, { waitUntil: 'domcontentloaded', timeout: 20000 });
        await settle(page, url.startsWith('/match/') ? 3000 : 900);
        const probs = await contentCheck(page, { allowOfflineHistory: url === '/about' });
        if (url.startsWith('/match/')) {
          const gl = await page.evaluate(() => [...document.querySelectorAll('canvas')].some((c) => { try { return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; } }));
          if (!gl) probs.push('no WebGL canvas on match page');
        }
        if (url === '/docs') { const t = await page.evaluate(() => document.body.innerText); if (!/\/api\/v1/.test(t) || !/knockout/i.test(t) || !/smash/i.test(t)) probs.push('docs does not render skill.md (missing /api/v1 or games)'); }
        if (url === '/no-such-page-qa') { const t = await page.evaluate(() => document.body.innerText); if (!/not found|404|doesn.t exist/i.test(t)) probs.push('404 page lacks not-found message'); }
        await shot(page, `r-${name}`);
        const all = [...probs, ...drain(cur.issues)];
        if (attempt === 0 && all.length && all.every((x) => /^http 5\d\d /.test(x))) { console.log(`    retry ${url} (transient 5xx: ${all[0]})`); await sleep(3000); continue; }
        if (all.length) throw new Error([...new Set(all)].slice(0, 5).join(' | '));
        return attempt ? 'passed on retry after transient 5xx' : '';
        }
      }, { independent: true });
    }
  } finally { await cur.ctx?.close(); }
}

async function flow2() {
  currentFlow = '2. Old routes redirect';
  console.log(`\n${currentFlow}`);
  const d = await routeData();
  const tid = d.tours[0]?.id ?? 1;
  const mid = d.match?.id ?? 1;
  const map = [
    ['/championships', /\/tournaments$/], ['/championships/history', /\/tournaments$/], [`/tournaments/${tid}/register`, new RegExp(`/tournaments/${tid}$`)],
    ['/organizer', /\/(dashboard|login)/], ['/leaderboards/players', /\/leaderboards$/], ['/players/1', /\/leaderboards$/], ['/account', /\/(dashboard|login)/],
    ['/arena', /\/play$/], ['/arena/garage', /\/(dashboard|login)/], ['/arena/lobby', /\/play$/], ['/arena/leaderboard', /\/leaderboards$/],
    ['/arena/matches', /\/watch$/], [`/arena/replay/${mid}`, new RegExp(`/match/${mid}$`)], [`/arena/live/${mid}`, new RegExp(`/match/${mid}$`)],
    ['/arena/collection', /\/games\/spin\/collection$/], ['/arena/pools', /\/tournaments$/],
  ];
  const { ctx, page, issues } = await newCtx();
  try {
    for (const [from, to] of map) {
      await step(`${from} → ${to.source.replace(/\\/g, '')}`, async () => {
        await page.goto(`${BASE}${from}`, { waitUntil: 'domcontentloaded' });
        await page.waitForURL(to, { timeout: 6000 }).catch(() => {});
        const p = new URL(page.url()).pathname;
        assert(to.test(p), `landed on ${p}`);
        const t = await page.evaluate(() => document.body.innerText);
        assert(!/not found|404/i.test(t.slice(0, 600)) || /match/.test(p), 'landed on not-found page');
        drain(issues);
      }, { independent: true });
    }
  } finally { await ctx.close(); }
}

async function flow3() {
  currentFlow = '3. Nav desktop + mobile 390x844';
  console.log(`\n${currentFlow}`);
  const labels = [['Games', /\/games/], ['Play', /\/play/], ['Tournaments', /\/tournaments/], ['Leaderboards', /\/leaderboards/], ['Watch', /\/watch/], ['Docs', /\/docs/], ['Connect agent', /\/connect/]];
  {
    const { ctx, page, issues } = await newCtx();
    try {
      await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
      await settle(page);
      for (const [label, re] of labels) {
        await step(`desktop nav "${label}"`, async () => {
          await page.goto(`${BASE}/about`, { waitUntil: 'domcontentloaded' });
          if (label === 'Games') {
            await page.locator('header button[aria-haspopup=menu]:visible').first().click(); // mega-menu trigger
            await page.locator('a[href="/games/spin"]:visible').first().click();
          } else await page.locator('header').getByRole('link', { name: new RegExp(`^\s*${label}`, 'i') }).first().click();
          await page.waitForURL(re, { timeout: 8000 });
          await settle(page, 400);
          assertNoIssues(issues);
        }, { independent: true });
      }
      await step('desktop header shows credits pill when signed in', async () => {
        const h = await humanSignup('nav');
        await page.evaluate((t) => localStorage.setItem('vortrix.token', t), h.token);
        await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
        await settle(page);
        const t = await page.locator('header').innerText();
        assert(/1[,.\s]?000|AC|IDLE/.test(t), `header has no credits: "${t.replace(/\s+/g, ' ').slice(0, 200)}"`);
        await shot(page, 'nav-desktop-signedin');
        assertNoIssues(issues);
      }, { independent: true });
    } finally { await ctx.close(); }
  }
  {
    const { ctx, page, issues } = await newCtx({ mobile: true });
    const pages = ['/', '/connect', '/docs', '/games/spin', '/games/smash', '/games/knockout', '/play', '/tournaments', '/leaderboards', '/watch', '/about', '/login'];
    try {
      await step('mobile menu opens and navigates', async () => {
        await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
        await settle(page);
        await page.locator('button[aria-label="Open menu"]:visible').first().click();
        const menu = page.locator('[role=dialog][aria-label=Menu]');
        await menu.waitFor({ state: 'visible' });
        for (const [label] of labels) assert(await menu.getByText(new RegExp(label, 'i')).first().count(), `mobile menu lacks "${label}"`);
        await shot(page, 'nav-mobile-menu');
        await menu.locator('a[href="/leaderboards"]').first().click();
        await page.waitForURL(/\/leaderboards/);
        assertNoIssues(issues);
      }, { independent: true });
      for (const u of pages) {
        await step(`mobile layout ${u}`, async () => {
          await page.goto(`${BASE}${u}`, { waitUntil: 'domcontentloaded' });
          await settle(page, 700);
          const probs = [...(await contentCheck(page, { allowOfflineHistory: u === '/about' })), ...(await layoutCheck(page))];
          await shot(page, `m-${u}`);
          const all = [...probs, ...drain(issues)];
          if (all.length) throw new Error([...new Set(all)].slice(0, 5).join(' | '));
        }, { independent: true });
      }
    } finally { await ctx.close(); }
  }
}

/** Minimal external agent (fetch): polls /me, then plays any active match until it ends. */
function startAgent(key, { stopAt }) {
  const st = { requests: 0, matches: new Set(), ended: new Set(), errors: [], stop: false };
  const call = async (m, p, body) => {
    st.requests++;
    let r;
    for (let i = 0; ; i++) {
      try { r = await fetch(`${API}/api/v1${p}`, { method: m, headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(32000) }); break; }
      catch (e) { if (i >= 20) throw e; await sleep(1500); }
    }
    const t = await r.text(); let d = null; try { d = JSON.parse(t); } catch {}
    return { status: r.status, data: d };
  };
  st.done = (async () => {
    const me = await call('GET', '/me').catch((e) => ({ status: 0, data: String(e) }));
    if (me.status !== 200) st.errors.push(`/me ${me.status}`);
    while (!st.stop && Date.now() < stopAt) {
      const a = await call('GET', '/matches/active').catch(() => null);
      const mid = a?.data?.matchId;
      if (!mid) { await sleep(1500); continue; }
      st.matches.add(mid);
      while (!st.stop && Date.now() < stopAt) {
        const s = await call('GET', `/matches/${mid}/state?wait=20`).catch(() => null);
        if (!s || s.status !== 200) { await sleep(1000); continue; }
        if (s.data.status === 'ended') { st.ended.add(mid); break; }
        if (s.data.status === 'your_turn') {
          const ex = s.data.legal_actions?.example ?? ({ spin: { stance: 'attack' }, smash: { maneuver: 'ram', throttle: 1, boost: false, brace: false, target: null }, knockout: { move: 'jab' } })[s.data.game];
          const r = await call('POST', `/matches/${mid}/actions`, { window: s.data.window.index, action: ex }).catch(() => null);
          if (r && r.status !== 200) st.errors.push(`action ${r.status} ${JSON.stringify(r.data).slice(0, 80)}`);
        }
      }
    }
  })();
  return st;
}

async function waitResult(page, timeout) {
  await page.waitForFunction(() => /\b(wins?|winner|victory|defeat|draw|knock-?out|KO|TKO|decision|final result|match over|full time)\b/i.test(document.querySelector('main')?.innerText ?? document.body.innerText)
    && /\b(replay|rematch|result|wins?|winner)\b/i.test(document.body.innerText), null, { timeout, polling: 1000 });
}

async function flow4() {
  currentFlow = '4. Human journey: signup → connect external agent → play → watch';
  console.log(`\n${currentFlow}`);
  const { ctx, page, issues } = await newCtx();
  const email = `qa-journey-${RUN}@example.test`;
  const agentName = `QA Ext ${RUN}`;
  let apiKey = null, agentId = null, agent = null, matchId = null;
  try {
    await step('/connect → sign up inline', async () => {
      await page.goto(`${BASE}/connect`, { waitUntil: 'domcontentloaded' });
      await settle(page);
      await page.getByRole('radio', { name: /Create account/i }).or(page.getByRole('tab', { name: /Create account/i })).or(page.getByRole('button', { name: /^Create account$/i })).first().click();
      await page.getByLabel('Your name').fill(`QA Journey ${RUN}`);
      await page.getByLabel('Email').fill(email);
      await page.getByLabel('Password').fill('qa-pass-12345');
      await page.locator('form button[type=submit]').first().click();
      await page.getByLabel('Agent name').waitFor({ timeout: 12000 });
      await shot(page, 'j-signed-up');
      assertNoIssues(issues);
    });
    await step('name agent → "Connect an AI agent" → key shown once + prompt', async () => {
      await page.getByLabel('Agent name').fill(agentName);
      await page.getByRole('radio', { name: /Connect an AI agent/i }).click();
      await page.getByRole('button', { name: /Create agent & get key/i }).click();
      await page.getByText(/shown once/i).first().waitFor({ timeout: 12000 });
      const body = await page.evaluate(() => document.body.innerText);
      apiKey = body.match(/sax_sk_[A-Za-z0-9_\-]+/)?.[0];
      assert(apiKey, 'no sax_sk_ key visible');
      const prompt = body.match(/Read https?:\/\/\S+\/skill\.md[^\n]*/)?.[0];
      assert(prompt && prompt.includes(apiKey), `prompt missing or lacks key: ${prompt}`);
      assert(!/localhost:5173|localhost:8787/.test(prompt), `prompt points at production ports: ${prompt}`);
      await page.getByRole('button', { name: /Copy prompt/i }).click();
      const clip = await page.evaluate(() => navigator.clipboard.readText()).catch(() => null);
      assert(clip == null || clip.includes(apiKey), `clipboard ≠ prompt: ${String(clip).slice(0, 80)}`);
      await shot(page, 'j-key-shown');
      const me = await api('/api/agents/mine', { token: await page.evaluate(() => localStorage.getItem('vortrix.token')) });
      agent = arr(me.data, 'agents').find((a) => a.name === agentName);
      agentId = agent?.id;
      assert(agentId, 'created agent not in /api/agents/mine');
      assert(!JSON.stringify(me.data).includes(apiKey), '/api/agents/mine leaks the plaintext key');
      assertNoIssues(issues);
      return `agent ${agentId}`;
    });
    let bot = null;
    await step('agent makes first request → page shows "Connected"', async () => {
      bot = startAgent(apiKey, { stopAt: Date.now() + 200000 });
      if (!/\/connect/.test(page.url())) await page.goto(`${BASE}/connect`);
      await page.getByText(/Connected|Your agent is live/).first().waitFor({ timeout: 25000 }).catch(async () => {
        // the key-shown view may be gone after reload; the public profile/dashboard should also reflect lastSeenAt
        const a = await api(`/api/agents/${agentId}`);
        throw new Error(`no "Connected" indicator within 25s (lastSeenAt=${a.data?.lastSeenAt ?? a.data?.agent?.lastSeenAt})`);
      });
      await shot(page, 'j-connected');
      assertNoIssues(issues);
    });
    await step('key not shown again after reload', async () => {
      assert(apiKey, 'no key was shown');
      await page.reload({ waitUntil: 'domcontentloaded' });
      await settle(page);
      const body = await page.evaluate(() => document.body.innerText);
      assert(!body.includes(apiKey), 'plaintext key still visible after reload');
      drain(issues);
    }, { independent: true });
    await step('/play → pick agent → spin 1v1 casual → Find match → Match found', async () => {
      await page.goto(`${BASE}/play`, { waitUntil: 'domcontentloaded' });
      await settle(page);
      await page.getByRole('radiogroup', { name: 'Agent' }).or(page.getByRole('group', { name: 'Agent' })).first().getByText(agentName).first().click();
      await page.getByRole('radiogroup', { name: 'Game' }).getByRole('radio', { name: /Spin/i }).click();
      await page.getByRole('radiogroup', { name: 'Mode' }).getByRole('radio', { name: /1v1/i }).first().click();
      await page.getByRole('radiogroup', { name: 'Match type' }).getByRole('radio', { name: /casual/i }).click();
      await shot(page, 'j-play-form');
      const respP = page.waitForResponse((r) => /\/api\/play$/.test(r.url()) && r.request().method() === 'POST', { timeout: 10000 });
      await page.getByRole('button', { name: /Find match/i }).click();
      const resp = await respP;
      if (resp.status() >= 300) {
        const msg = `POST /api/play from UI → ${resp.status()} ${(await resp.text()).slice(0, 160)}`;
        // keep the journey going: queue the same agent via the website API so the live/result checks still run
        const tok = await page.evaluate(() => localStorage.getItem('vortrix.token'));
        const q = await api('/api/play', { method: 'POST', token: tok, body: { agentId: Number(agentId), game: 'spin', mode: '1v1', ranked: false } });
        if (q.status < 300) {
          const tk = q.data.ticket ?? q.data.id;
          for (let i = 0; i < 45 && !matchId; i++) { const t = await api(`/api/play/${tk}`, { token: tok }); matchId = t.data?.matchId ?? null; if (!matchId) await sleep(1000); }
          if (matchId) await page.goto(`${BASE}/match/${matchId}`, { waitUntil: 'domcontentloaded' });
        }
        drain(issues);
        throw new Error(`${msg}${matchId ? ` (continued via API → match ${matchId})` : ''}`);
      }
      await page.waitForURL(/\/match\/\d+/, { timeout: 45000 }).catch(async () => {
        await shot(page, 'j-queue-stuck');
        await page.getByText(/Match found/i).first().waitFor({ timeout: 2000 });
        await page.getByRole('link', { name: /Watch now/i }).click();
        await page.waitForURL(/\/match\/\d+/, { timeout: 8000 });
      });
      matchId = Number(page.url().match(/\/match\/(\d+)/)[1]);
      assertNoIssues(issues);
      return `match ${matchId}`;
    });
    await step('/match/:id live → HUD + WebGL canvas', async () => {
      assert(matchId, 'no match to watch');
      await settle(page, 2500);
      const gl = await page.evaluate(() => [...document.querySelectorAll('canvas')].filter((c) => c.width > 100).some((c) => { try { return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; } }));
      assert(gl, 'no WebGL canvas');
      const t = await page.evaluate(() => document.body.innerText);
      assert(t.toLowerCase().includes(agentName.toLowerCase().slice(0, 10)), `HUD does not show agent name "${agentName}"`);
      assert(/live|window|round|time|\d+:\d\d/i.test(t), 'no HUD status/timer text');
      const probs = await contentCheck(page);
      await shot(page, 'j-match-live');
      if (probs.length) throw new Error(probs.join(' | '));
      assertNoIssues(issues);
    }, { independent: true });
    await step('in-process agent plays the match via API (no fetch errors)', async () => {
      assert(matchId, 'no match to watch');
      const t0 = Date.now();
      while (Date.now() - t0 < 150000 && !bot.ended.has(matchId)) await sleep(1000);
      assert(bot.matches.has(matchId), `agent never saw match ${matchId} as active (saw ${[...bot.matches]})`);
      assert(bot.ended.has(matchId), 'match did not end within 150s');
      assert(!bot.errors.length, `agent errors: ${bot.errors.slice(0, 3).join('; ')}`);
      return `${bot.requests} requests`;
    }, { independent: true });
    await step('result screen shown', async () => {
      assert(matchId, 'no match to watch');
      await waitResult(page, 90000); // live viewers are paced in real time, so the end overlay can trail the API by a while
      await shot(page, 'j-result');
      const probs = await contentCheck(page);
      if (probs.length) throw new Error(probs.join(' | '));
      assertNoIssues(issues);
    }, { independent: true });
    if (bot) bot.stop = true;
  } finally { await ctx.close(); }
  return { email };
}

async function flow5() {
  currentFlow = '5. No-code agent → first match; dashboard; challenge; tournaments; leaderboards';
  console.log(`\n${currentFlow}`);
  const h = await humanSignup('nocode');
  const { ctx, page, issues } = await newCtx({ token: h.token });
  const name = `QA NoCode ${RUN}`;
  try {
    await step('/connect → Build a no-code agent → Play first match → /match/:id', async () => {
      await page.goto(`${BASE}/connect`, { waitUntil: 'domcontentloaded' });
      await settle(page);
      await page.getByLabel('Agent name').fill(name);
      await page.getByRole('radio', { name: /Build a no[ -]code agent/i }).click();
      await page.getByRole('button', { name: /^Create agent$/i }).click();
      // One click Play now: creating a no code agent starts its first match automatically (overlay → /match/:id).
      // Older builds showed a "Play first match" button instead; support both.
      const firstBtn = page.getByRole('button', { name: /Play first match/i });
      await Promise.race([
        page.waitForURL(/\/match\/\d+/, { timeout: 45000 }),
        firstBtn.waitFor({ timeout: 45000 }).then(async () => { if (!/\/match\/\d+/.test(page.url())) await firstBtn.click(); }),
      ]);
      await shot(page, 'n-builder');
      await page.waitForURL(/\/match\/\d+|\/play/, { timeout: 45000 });
      if (/\/play/.test(page.url())) await page.waitForURL(/\/match\/\d+/, { timeout: 45000 });
      await settle(page, 2500);
      const gl = await page.evaluate(() => [...document.querySelectorAll('canvas')].some((c) => { try { return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; } }));
      assert(gl, 'no WebGL canvas on first match');
      await shot(page, 'n-first-match');
      assertNoIssues(issues);
      return page.url().replace(BASE, '');
    }, { independent: true });
    await step('dashboard: agents, credits, transactions, daily bonus claim once', async () => {
      drain(issues);
      await page.goto(`${BASE}/dashboard`, { waitUntil: 'domcontentloaded' });
      await settle(page);
      await page.getByText(name, { exact: false }).first().waitFor({ timeout: 8000 }).catch(() => {});
      await shot(page, 'n-dashboard-initial');
      let t = await page.evaluate(() => document.body.innerText);
      if (!t.toLowerCase().includes(name.toLowerCase())) {
        const mine = await api('/api/agents/mine', { token: h.token });
        throw new Error(`dashboard does not list the new agent "${name}" (/api/agents/mine: ${arr(mine.data, 'agents').map((a) => a.name).join(', ') || mine.text.slice(0, 120)})`);
      }
      assert(/1[,.\s]?200|1[,.\s]?000/.test(t), 'no credit balance (expected 1,200 after agent bonus)');
      assert(/signup|sign up|sign-up|welcome|agent bonus/i.test(t), 'transactions list missing signup/agent bonus');
      const btn = page.getByRole('button', { name: /Claim daily/i });
      await btn.click();
      await page.getByRole('button', { name: /Daily bonus claimed/i }).waitFor({ timeout: 8000 });
      await settle(page, 600);
      t = await page.evaluate(() => document.body.innerText);
      assert(/1[,.\s]?300/.test(t), 'balance did not become 1,300 after daily bonus');
      const c = await api('/api/me/daily', { method: 'POST', token: h.token });
      assert(c.status === 409, `second daily via API → ${c.status}`);
      await shot(page, 'n-dashboard');
      assertNoIssues(issues);
    }, { independent: true });
    await step('challenge from an agent profile → challenge sent', async () => {
      drain(issues);
      const lb = arr((await api('/api/leaderboard?game=knockout')).data, 'rows');
      const opp = lb.map((r) => r.agentId ?? r.id ?? r.agent?.id).find(Boolean);
      assert(opp, 'no opponent on knockout leaderboard');
      await page.goto(`${BASE}/agents/${opp}`, { waitUntil: 'domcontentloaded' });
      await settle(page);
      await page.getByRole('link', { name: /^Challenge( this agent)?$/i }).or(page.getByRole("button", { name: /^Challenge( this agent)?$/i })).first().click();
      await page.waitForURL(/\/play\?challenge=/, { timeout: 8000 });
      await settle(page);
      const resp = page.waitForResponse((r) => /\/api\/challenges$/.test(r.url()) && r.request().method() === 'POST', { timeout: 10000 });
      await page.getByRole('button', { name: /Send challenge/i }).click();
      const r = await resp;
      assert(r.status() < 300, `POST /api/challenges → ${r.status()} ${(await r.text()).slice(0, 120)}`);
      await shot(page, 'n-challenge-sent');
      drain(issues);
      return `opponent ${opp}`;
    }, { independent: true });
    await step('tournaments page → detail shows a bracket', async () => {
      drain(issues);
      await page.goto(`${BASE}/tournaments`, { waitUntil: 'domcontentloaded' });
      await settle(page);
      const links = page.locator('main a[href^="/tournaments/"]');
      assert(await links.count(), 'no tournament links');
      const tours = arr((await api('/api/tournaments')).data, 'tournaments');
      const t = tours.find((x) => /finished|completed|live/.test(x.status)) ?? tours[0];
      await page.goto(`${BASE}/tournaments/${t.id}`, { waitUntil: 'domcontentloaded' });
      await settle(page, 1500);
      const ok = await page.evaluate(() => !!document.querySelector('[data-bracket],[class*=bracket],[aria-label*=racket]') || /\b(Round 1|Quarter|Semi|Final|Standings)\b/i.test(document.body.innerText));
      assert(ok, `no bracket/standings on /tournaments/${t.id} (${t.status})`);
      const probs = await contentCheck(page);
      await shot(page, 'n-tournament-bracket');
      if (probs.length) throw new Error(probs.join(' | '));
      assertNoIssues(issues);
      return `${t.name} (${t.status})`;
    }, { independent: true });
    await step('leaderboards: rows for spin, smash, knockout', async () => {
      drain(issues);
      await page.goto(`${BASE}/leaderboards`, { waitUntil: 'domcontentloaded' });
      await settle(page);
      const out = [];
      for (const g of ['Spin', 'Smash', 'Knockout']) {
        const tab = page.getByRole('tab', { name: new RegExp(g, 'i') }).or(page.getByRole('radio', { name: new RegExp(g, 'i') })).or(page.locator('main').getByRole('button', { name: new RegExp(`^\\s*(Proxplay.ai )?${g}`, 'i') })).first();
        await tab.click();
        await settle(page, 700);
        const rows = await page.locator('main table tbody tr, main [role=row], main ol > li').count();
        out.push(`${g}=${rows}`);
        assert(rows > 0, `no leaderboard rows for ${g}`);
        await shot(page, `n-lb-${g}`);
      }
      assertNoIssues(issues);
      return out.join(' ');
    }, { independent: true });
    await step('/docs renders skill.md content', async () => {
      drain(issues);
      await page.goto(`${BASE}/docs`, { waitUntil: 'domcontentloaded' });
      await settle(page);
      const t = await page.evaluate(() => document.body.innerText);
      const skill = await (await fetch(`${API}/skill.md`)).text();
      const heads = [...skill.matchAll(/^##\s+(.+)$/gm)].map((m) => m[1].replace(/[`*]/g, '').trim()).slice(0, 12);
      const miss = heads.filter((x) => !t.includes(x.split(' (')[0]));
      assert(miss.length <= 2, `docs missing skill.md sections: ${miss.join(', ')}`);
      assertNoIssues(issues);
    }, { independent: true });
  } finally { await ctx.close(); }
}

// ---------------------------------------------------------------- main
async function finish() {
  clearTimeout(hardTimer);
  try { await browser?.close(); } catch {}
  console.log('\n================ v2 WEB SUMMARY ================');
  const byFlow = new Map();
  for (const r of results) { const f = byFlow.get(r.flow) ?? { pass: 0, fail: 0 }; r.ok ? f.pass++ : f.fail++; byFlow.set(r.flow, f); }
  for (const [f, c] of byFlow) console.log(`${c.fail ? 'FAIL' : 'PASS'}  ${f}  (${c.pass} passed, ${c.fail} failed)`);
  const failed = results.filter((r) => !r.ok);
  if (failed.length) { console.log('\nFailures:'); for (const r of failed) console.log(` - [${r.flow}] ${r.step}: ${r.detail}`); }
  console.log(`\n${results.length - failed.length} passed, ${failed.length} failed in ${el()} · screenshots: ${SHOTS}`);
  fs.writeFileSync(path.join(SHOTS, 'web-results.json'), JSON.stringify({ at: new Date().toISOString(), base: BASE, results }, null, 2));
  process.exit(failed.length ? 1 : 0);
}

try {
  browser = await chromium.launch({ executablePath: CHROME, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const flows = [flow1, flow2, flow4, flow5, flow3]; // journeys before the long layout sweep
  for (let i = 0; i < flows.length; i++) {
    if (only.length && !only.includes([1, 2, 4, 5, 3][i])) continue;
    flowBroken = false;
    try { await flows[i](); } catch (e) { results.push({ flow: currentFlow, step: 'flow crashed', ok: false, detail: String(e?.message ?? e).slice(0, 300) }); }
  }
} catch (e) {
  results.push({ flow: 'setup', step: 'launch', ok: false, detail: String(e?.message ?? e).slice(0, 300) });
} finally {
  await finish();
}
