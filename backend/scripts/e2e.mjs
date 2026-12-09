// ProxPlay end-to-end QA script (real UI, real backend).
// Usage: node scripts/e2e.mjs [flowNumbers...]   e.g. `node scripts/e2e.mjs 1 3`
// Env: BASE or BASE_URL (default http://localhost:5173), SHOTS (screenshot dir), CHROME (chrome.exe path)
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const BASE = (process.env.BASE || process.env.BASE_URL || 'http://localhost:5173').replace(/\/+$/, '');
const SHOTS = process.env.SHOTS || path.join(os.tmpdir(), 'vortrix-e2e');
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const only = process.argv.slice(2).map(Number).filter(Boolean);
const RUN = Date.now().toString(36).slice(-5);
fs.mkdirSync(SHOTS, { recursive: true });

const results = [];       // { flow, step, ok, detail }
let currentFlow = '';
let shotN = 0;

// ---------------------------------------------------------------- helpers
async function apiJson(p, opts = {}) {
  const r = await fetch(`${BASE}/api${p}`, { ...opts, headers: { 'content-type': 'application/json', ...(opts.headers || {}) } });
  const text = await r.text();
  return { status: r.status, data: text ? JSON.parse(text) : null };
}
async function apiLogin(email, password) {
  const r = await apiJson('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
  return r.data.token;
}

/** Attach issue collectors to a page; `issues` array is shared per context. */
function watch(page, issues, allow = []) {
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (/Failed to load resource: the server responded with a status of (401|403|404|409)/.test(t)) return; // reported via response hook
    if (allow.some((re) => re.test(t))) return;
    issues.push(`console: ${t.slice(0, 240)}`);
  });
  page.on('pageerror', (e) => issues.push(`pageerror: ${e.message.slice(0, 300)}`));
  page.on('response', (r) => {
    const u = r.url();
    if (r.status() >= 400 && !allow.some((re) => re.test(`${r.status()} ${u}`))) issues.push(`http ${r.status()} ${r.request().method()} ${u.replace(BASE, '')}`);
  });
}

async function shot(page, name) {
  const f = path.join(SHOTS, `${String(++shotN).padStart(2, '0')}-${name.replace(/[^\w-]+/g, '_')}.png`);
  await page.screenshot({ path: f }).catch(() => {});
  return f;
}

/** Programmatic content check: no blank pages, no leaked undefined/NaN/[object Object], no placeholder pages. */
async function contentCheck(page, { min = 80 } = {}) {
  const text = await page.evaluate(() => document.body.innerText || '');
  const problems = [];
  if (text.trim().length < min) problems.push(`page nearly blank (${text.trim().length} chars)`);
  for (const bad of [/\bundefined\b/, /\bNaN\b/, /\[object Object\]/, /under construction/i, /lorem ipsum/i, /\bnull\b(?! ?hypothesis)/]) {
    const m = text.match(bad);
    if (m) {
      const i = m.index ?? 0;
      problems.push(`text contains "${m[0]}": …${text.slice(Math.max(0, i - 50), i + 40).replace(/\s+/g, ' ')}…`);
    }
  }
  return problems;
}

let flowBroken = false; // later steps of a flow depend on earlier ones: skip after the first failure
async function step(name, fn, { independent = false } = {}) {
  const t0 = Date.now();
  if (flowBroken && !independent) {
    results.push({ flow: currentFlow, step: name, ok: false, skipped: true, detail: 'skipped (earlier step failed)', ms: 0 });
    console.log(`  SKIP ${name}`);
    return false;
  }
  try {
    const detail = await fn();
    results.push({ flow: currentFlow, step: name, ok: true, detail: detail ?? '', ms: Date.now() - t0 });
    console.log(`  PASS ${name}${detail ? ` — ${detail}` : ''}`);
    return true;
  } catch (e) {
    results.push({ flow: currentFlow, step: name, ok: false, detail: String(e?.message ?? e).split('\n')[0].slice(0, 400), ms: Date.now() - t0 });
    console.log(`  FAIL ${name} — ${String(e?.message ?? e).split('\n')[0].slice(0, 400)}`);
    if (!independent) flowBroken = true;
    return false;
  }
}
function assert(c, msg) { if (!c) throw new Error(msg); }
function drain(issues) { const out = issues.splice(0); return out; }
function assertNoIssues(issues, label = '') {
  const out = drain(issues);
  if (out.length) throw new Error(`${label}${[...new Set(out)].slice(0, 5).join(' | ')}`);
}

async function newCtx(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(() => { try { sessionStorage.setItem('sax.intro.v1', '1'); } catch {} }); // skip the once-per-session brand intro overlay
  const page = await ctx.newPage();
  const issues = [];
  watch(page, issues);
  return { ctx, page, issues };
}

async function uiLogin(page, email, password) {
  // one retry: the dev server may hot-reload mid-step while other work is in progress
  for (let attempt = 0; ; attempt++) {
    try {
      await page.goto(`${BASE}/login`);
      await page.getByLabel('Email').fill(email, { timeout: 10000 });
      await page.getByLabel('Password').fill(password);
      await page.locator('form button[type=submit]').click();
      await page.waitForURL(/\/account/, { timeout: 15000 });
      await page.getByText(email).first().waitFor({ timeout: 10000 });
      return;
    } catch (e) { if (attempt >= 1) throw e; }
  }
}

async function waitText(page, re, timeout = 15000) {
  await page.getByText(re).first().waitFor({ timeout });
}

// ---------------------------------------------------------------- flows
async function buildRoutes() {
  const tours = (await apiJson('/tournaments')).data;
  const upcoming = tours.find((t) => t.status === 'upcoming');
  const live = tours.find((t) => t.status === 'live') ?? upcoming;
  const completed = tours.find((t) => t.status === 'completed');
  const lb = (await apiJson('/leaderboard/players')).data;
  const playerId = (Array.isArray(lb) ? lb : lb.rows ?? [])[0]?.playerId ?? (Array.isArray(lb) ? lb : lb.rows ?? [])[0]?.id ?? 1;
  const pools = (await apiJson('/pools')).data;
  const matches = (await apiJson('/matches?limit=5')).data;
  const agents = (await apiJson('/agents')).data;
  const agentId = (Array.isArray(agents) ? agents : agents.agents)[0]?.id;
  const liveM = (await apiJson('/matches/live')).data;
  const matchId = matches[0]?.id;
  const coll = (await apiJson('/collection')).data;
  const collId = (coll.tops ?? coll)[0]?.id;

  const token = await apiLogin('player@proxplay.ai', 'player123');
  const admTok = await apiLogin('admin@proxplay.ai', 'admin123');
  const routes = [
    ['/', 'home'], ['/about', 'about'], ['/championships', 'championships'], ['/championships?status=completed', 'championships-completed'],
    ['/championships/history', 'history'], [`/tournaments/${upcoming.id}`, 'tournament-upcoming'], [`/tournaments/${completed.id}`, 'tournament-completed'],
    [`/tournaments/${upcoming.id}/register`, 'register (anon→login)'], [`/tournaments/${live.id}/live`, 'tournament-live'],
    [`/players/${playerId}`, 'player-profile'], ['/leaderboards/players', 'player-leaderboard'], ['/organizer', 'organizer (anon)'],
    ['/admin', 'admin (anon)'], ['/login', 'login'], ['/account', 'account (anon)'],
    ['/arena', 'arena-home'], ['/arena/garage', 'garage (anon)'], ['/arena/builder', 'builder (anon)'], ['/arena/training', 'training (anon)'],
    ['/arena/lobby', 'lobby (anon)'], ['/arena/collection', 'collection'], [`/arena/collection/${collId}`, 'collection-detail'], ['/arena/pools', 'pools'], [`/arena/pools/${pools[0].id}`, 'pool-detail'],
    ['/arena/leaderboard', 'agent-leaderboard'], ['/arena/matches', 'match-history'], [`/arena/agents/${agentId}`, 'agent-detail'],
    [`/arena/replay/${matchId}`, 'replay'], ...(liveM[0] ? [[`/arena/live/${liveM[0].id}`, 'live']] : []), ['/no-such-page', '404'],
    // signed-in variants
    ['/account', 'account (player)', token], ['/arena/garage', 'garage (player)', token], ['/arena/builder', 'builder (player)', token],
    ['/arena/training', 'training (player)', token], ['/arena/lobby', 'lobby (player)', token], [`/tournaments/${upcoming.id}/register`, 'register (player)', token],
    ['/organizer', 'organizer (admin)', admTok], ['/admin', 'admin (admin)', admTok],
  ];
  return routes;
}

async function flow1(browser) {
  currentFlow = '1. All routes render';
  console.log(`
${currentFlow}`);
  const routes = await buildRoutes();

  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(() => { try { sessionStorage.setItem('sax.intro.v1', '1'); } catch {} }); // skip the once-per-session brand intro overlay
  const page = await ctx.newPage();
  const issues = [];
  watch(page, issues);
  let curTok = null;
  for (const [url, name, tok] of routes) {
    await step(`${name} ${url}`, async () => {
      if ((tok ?? null) !== curTok) {
        await page.goto(`${BASE}/about`);
        await page.evaluate((t) => { if (t) localStorage.setItem('vortrix.token', t); else localStorage.removeItem('vortrix.token'); }, tok ?? null);
        curTok = tok ?? null;
        drain(issues);
      }
      await page.goto(`${BASE}${url}`, { waitUntil: 'domcontentloaded' });
      await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
      await page.waitForTimeout(url.includes('/live/') || url.includes('/replay/') ? 3500 : 1200);
      const probs = await contentCheck(page);
      if (/Loading/.test(await page.evaluate(() => document.querySelector('main')?.innerText ?? '')) && (await page.evaluate(() => document.body.innerText.length)) < 300) probs.push('stuck loading');
      await shot(page, `r-${name}`);
      const iss = drain(issues);
      const all = [...probs, ...iss];
      if (all.length) throw new Error([...new Set(all)].slice(0, 5).join(' | '));
    }, { independent: true });
  }
  await ctx.close();
}

async function flow2(browser) {
  currentFlow = '2. Player registration';
  console.log(`\n${currentFlow}`);
  const { ctx, page, issues } = await newCtx(browser);
  const tok = await apiLogin('player@proxplay.ai', 'player123');
  // cancel any active registrations from earlier QA runs so the flow is repeatable
  const regs = (await apiJson('/me/registrations', { headers: { authorization: `Bearer ${tok}` } })).data ?? [];
  const tours = (await apiJson('/tournaments?status=upcoming')).data;
  const busyIds = new Set(regs.filter((r) => !['cancelled', 'rejected'].includes(r.status)).map((r) => r.tournamentId));
  const target = tours.find((t) => t.registrationOpen && t.registered < t.capacity && !busyIds.has(t.id) && t.isDemo);
  assert(target, 'no open upcoming tournament available');

  await step('sign in via UI', async () => { await uiLogin(page, 'player@proxplay.ai', 'player123'); assertNoIssues(issues); });
  await step('Championships list → open tournament', async () => {
    await page.locator('a[href="/championships"]:visible').first().click();
    await page.waitForURL(/\/championships/);
    await page.getByRole('link', { name: new RegExp(target.name.replace(/[—()]/g, '.').slice(0, 20)) }).first().click();
    await page.waitForURL(new RegExp(`/tournaments/${target.id}$`));
    await waitText(page, /Register — free/);
    await shot(page, 'p-tournament');
    assertNoIssues(issues);
    return target.name;
  });
  await step('minor (13-17) without guardian shows validation', async () => {
    await page.getByRole('link', { name: /Register — free/ }).click();
    await page.waitForURL(/\/register$/);
    await page.locator('label', { hasText: 'Junior' }).click();
    await page.getByText(/I have read and accept/).click();
    await page.getByRole('button', { name: /Confirm registration/ }).click();
    await waitText(page, /Guardian name is required/);
    await waitText(page, /Guardian consent is required/);
    await shot(page, 'p-minor-validation');
    assertNoIssues(issues);
  });
  await step('register as adult → success', async () => {
    await page.locator('label', { hasText: 'Adult' }).click();
    await page.getByRole('button', { name: /Confirm registration/ }).click();
    await waitText(page, /You’re on the list/);
    await shot(page, 'p-registered');
    assertNoIssues(issues);
  });
  await step('Account shows registration', async () => {
    await page.getByRole('link', { name: /My registrations/ }).click();
    await page.waitForURL(/\/account/);
    await page.getByRole('link', { name: target.name }).first().waitFor();
    await shot(page, 'p-account');
    assertNoIssues(issues);
  });
  await step('cancel registration works', async () => {
    const row = page.locator('li', { has: page.getByRole('link', { name: target.name }) }).first();
    await row.getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel registration' }).click();
    await row.getByText(/cancelled/i).first().waitFor({ timeout: 8000 });
    assert(await row.getByRole('button', { name: 'Cancel' }).count() === 0, 'cancel button still present');
    await shot(page, 'p-cancelled');
    assertNoIssues(issues);
  });
  await ctx.close();
}

async function flow3(browser) {
  currentFlow = '3. Player AI arena';
  console.log(`\n${currentFlow}`);
  const { ctx, page, issues } = await newCtx(browser);
  const agentName = `QA Agent ${RUN}`;
  await step('sign in', async () => { await uiLogin(page, 'player@proxplay.ai', 'player123'); assertNoIssues(issues); });
  await step('AI Arena → Agent Builder', async () => {
    await page.goto(`${BASE}/arena`);
    await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
    const link = page.locator('a[href="/arena/builder"]:visible').first();
    await link.click();
    await page.waitForURL(/\/arena\/builder$/);
    await waitText(page, /Engineer your agent/);
    assertNoIssues(issues);
  });
  await step('choose class, parts, preset, sliders, name → save', async () => {
    // The live 3D preview renders slowly under software GL (CI/headless): skip Playwright's rAF stability wait.
    const F = { force: true, timeout: 60000, trial: false };
    const tap = (loc) => loc.evaluate((el) => el.click()); // DOM click: unaffected by slow WebGL frames / sticky overlays
    await tap(page.getByRole('radiogroup', { name: 'Top class' }).getByRole('radio').first());
    for (const g of ['Blade', 'Core', 'Weight distribution', 'Tip']) {
      await tap(page.getByRole('radiogroup', { name: g }).getByRole('radio').nth(1));
    }
    await tap(page.getByRole('radiogroup', { name: 'Strategy preset' }).getByRole('radio').nth(1));
    const slider = page.locator('input[type=range][id^="p-"]').first();
    await slider.fill('80');
    await page.locator('#agent-name').fill(agentName);
    await shot(page, 'a-builder');
    const btn = page.getByRole('button', { name: 'Create agent' });
    assert(await btn.isEnabled(), 'Create agent disabled: ' + (await page.locator('[aria-live=polite]').innerText()));
    await btn.evaluate((b) => b.click());
    await page.waitForURL(/\/arena\/garage\?agent=/, { timeout: 60000 });
    await waitText(page, agentName);
    await shot(page, 'a-garage');
    assertNoIssues(issues);
  });
  let agentId = new URL(page.url()).searchParams.get('agent');
  await step('practice match → replay renders', async () => {
    await page.getByRole('button', { name: /Practice match/ }).evaluate((b) => b.click());
    await page.waitForURL(/\/arena\/replay\//, { timeout: 30000 });
    await page.waitForTimeout(5000);
    const probs = await contentCheck(page, { min: 40 });
    assert(await page.locator('canvas').count() > 0, 'no canvas on replay');
    await shot(page, 'a-replay');
    if (probs.length) throw new Error(probs.join(' | '));
    assertNoIssues(issues);
  });
  await step('Training Lab: 50 episodes → progress → honest verdict', async () => {
    await page.goto(`${BASE}/arena/training?agent=${agentId}`);
    await page.getByRole('button', { name: 'Start training' }).waitFor();
    await page.locator('#t-eps').fill('50');
    await page.getByRole('button', { name: 'Start training' }).click();
    await waitText(page, /Training in progress|Training complete/, 15000);
    await page.waitForTimeout(2500);
    await shot(page, 'a-training-progress');
    await waitText(page, /Training complete|Training failed/, 240000);
    await page.waitForTimeout(800);
    const txt = await page.evaluate(() => document.body.innerText);
    assert(!/Training failed/i.test(txt), "training failed");
    assert(/Improved — new policy promoted|No significant improvement — policy not promoted/i.test(txt), "no verdict");
    await shot(page, 'a-training-done');
    const probs = await contentCheck(page);
    if (probs.length) throw new Error(probs.join(' | '));
    assertNoIssues(issues);
    return /Improved — new/i.test(txt) ? "promoted" : "not promoted";
  });
  await step('Lobby ranked 2v2 → matched → replay', async () => {
    // a 2v2 ranked lineup needs two distinct agents; create a second via the builder if necessary
    const tok = await page.evaluate(() => localStorage.getItem('vortrix.token'));
    const mine = (await apiJson('/agents/mine', { headers: { authorization: `Bearer ${tok}` } })).data;
    const list = Array.isArray(mine) ? mine : mine.agents;
    if (list.filter((a) => !a.disabled).length < 2) {
      await page.goto(`${BASE}/arena/builder`);
      await page.locator('#agent-name').fill(`QA Wing ${RUN}`);
      await page.getByRole('button', { name: 'Create agent' }).click();
      await page.waitForURL(/\/arena\/garage\?agent=/);
    }
    await page.goto(`${BASE}/arena/lobby`);
    await page.getByRole('radiogroup', { name: 'Format' }).getByRole('radio', { name: '2v2' }).click();
    await page.getByRole('radiogroup', { name: 'Match type' }).getByRole('radio', { name: 'Ranked queue' }).click();
    const boxes = page.locator('ul[aria-label="Choose agents"] label');
    await boxes.nth(0).click();
    await boxes.nth(1).click();
    await shot(page, 'a-lobby');
    await page.getByRole('button', { name: 'Join ranked queue' }).click();
    await waitText(page, /In queue/);
    await page.waitForURL(/\/arena\/replay\//, { timeout: 45000 });
    await page.waitForTimeout(4000);
    await shot(page, 'a-ranked-replay');
    const probs = await contentCheck(page, { min: 40 });
    if (probs.length) throw new Error(probs.join(' | '));
    assertNoIssues(issues);
  });
  await step('Lobby 1v1 challenge duel → replay', async () => {
    await page.goto(`${BASE}/arena/lobby`);
    await page.getByRole('radiogroup', { name: 'Match type' }).getByRole('radio', { name: 'Challenge' }).click();
    const opp = page.getByRole('radiogroup', { name: 'Choose an opponent' }).getByRole('radio').first();
    await opp.waitFor({ timeout: 10000 });
    await opp.click();
    await page.locator('ul[aria-label="Choose agents"] label').first().click();
    await shot(page, 'a-challenge');
    await page.getByRole('button', { name: 'Start duel' }).click();
    await page.waitForURL(/\/arena\/replay\//, { timeout: 30000 });
    await page.waitForTimeout(4000);
    await shot(page, 'a-duel-replay');
    const probs = await contentCheck(page, { min: 40 });
    if (probs.length) throw new Error(probs.join(' | '));
    assertNoIssues(issues);
  });
  await ctx.close();
}

async function flow4(browser) {
  currentFlow = '4. Organizer / referee';
  console.log(`\n${currentFlow}`);
  const org = await newCtx(browser);
  const { page, issues } = org;
  const tname = `QA Cup ${RUN}`;
  let tid = null;
  await step('organizer sign in → dashboard', async () => {
    await uiLogin(page, 'organizer@proxplay.ai', 'organizer123');
    await page.getByRole('link', { name: /Organizer dashboard/ }).click();
    await page.waitForURL(/\/organizer/);
    await waitText(page, /Event control/);
    await shot(page, 'o-dashboard');
    assertNoIssues(issues);
  });
  await step('create tournament', async () => {
    await page.getByRole('tab', { name: 'Create' }).click();
    await page.getByLabel('Championship name').fill(tname);
    const city = page.locator('form select').first();
    await city.selectOption({ index: 1 });
    await page.getByLabel('Venue').fill('QA Hall');
    const d = new Date(Date.now() + 7 * 864e5);
    const local = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T18:00`;
    await page.getByLabel('Starts at').fill(local);
    await page.locator('form input[type=number]').fill('8');
    await page.getByRole('button', { name: 'Create championship' }).click();
    await page.waitForURL(/\?t=\d+/, { timeout: 10000 });
    tid = new URL(page.url()).searchParams.get('t');
    await waitText(page, tname);
    await shot(page, 'o-created');
    assertNoIssues(issues);
    return `id ${tid}`;
  });
  await step('open registration', async () => {
    const regPanel = page.locator('div.bg-obsidian', { has: page.locator('.eyebrow', { hasText: /^Registration$/ }) }).first();
    const txt = await regPanel.innerText();
    if (/Closed/.test(txt)) {
      await regPanel.getByRole('button', { name: 'Open' }).click();
      await regPanel.getByRole('button', { name: 'Close' }).waitFor({ timeout: 8000 });
    }
    assertNoIssues(issues);
  });
  // two players register through the UI: demo player + a fresh QA account
  await step('two players register via UI', async () => {
    for (const who of ['player', 'new']) {
      const c = await newCtx(browser);
      if (who === 'player') await uiLogin(c.page, 'player@proxplay.ai', 'player123');
      else {
        await c.page.goto(`${BASE}/login?mode=register`);
        await c.page.getByLabel('Display name').fill(`QA Rival ${RUN}`);
        await c.page.getByLabel('Email').fill(`qa-${RUN}@example.test`);
        await c.page.getByLabel('Password').fill('qa-password-123');
        await c.page.locator('form button[type=submit]').click();
        await c.page.waitForURL(/\/account/);
      }
      await c.page.goto(`${BASE}/tournaments/${tid}/register`);
      await c.page.locator('label', { hasText: 'Adult' }).click();
      await c.page.getByText(/I have read and accept/).click();
      await c.page.getByRole('button', { name: /Confirm registration/ }).click();
      await waitText(c.page, /You’re on the list/);
      assertNoIssues(c.issues, `${who}: `);
      await c.ctx.close();
    }
  });
  await step('approve registrations', async () => {
    await page.reload();
    await page.getByRole('tab', { name: /Registrations/ }).click();
    for (let i = 0; i < 2; i++) {
      await page.getByRole('button', { name: 'Approve' }).first().click();
      await page.waitForTimeout(1200);
    }
    await page.getByRole('button', { name: 'Approve' }).first().waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
    assert(await page.getByRole('button', { name: 'Approve' }).count() === 0, 'still unapproved rows');
    await shot(page, 'o-approved');
    assertNoIssues(issues);
  });
  await step('generate bracket', async () => {
    await page.getByRole('button', { name: /Generate bracket/ }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Generate' }).click();
    await waitText(page, /Bracket generated/);
    assertNoIssues(issues);
  });
  await step('referee enters a live score', async () => {
    const r = await newCtx(browser);
    await uiLogin(r.page, 'referee@proxplay.ai', 'referee123');
    await r.page.goto(`${BASE}/organizer?t=${tid}`);
    await waitText(r.page, tname);
    await r.page.getByRole('tab', { name: /Matches/ }).click();
    const row = r.page.locator('div.grid', { has: r.page.getByRole('button', { name: 'Mark live' }) }).first();
    const inputs = row.locator('input[inputmode=numeric]');
    await inputs.nth(0).fill('2');
    await inputs.nth(1).fill('1');
    await row.getByRole('button', { name: 'Mark live' }).click();
    await waitText(r.page, /Live score updated/);
    await r.page.getByRole('button', { name: 'Update live' }).first().waitFor({ timeout: 8000 });
    await shot(r.page, 'o-referee-live');
    // the public page reflects the live score before it is final
    const pub = await r.ctx.newPage();
    await pub.goto(`${BASE}/tournaments/${tid}`);
    await pub.getByRole('tab', { name: /Matches/ }).click();
    await pub.getByText(/live/i).first().waitFor({ timeout: 8000 });
    await shot(pub, 'o-public-live');
    await pub.close();
    // referee should not see organizer-only controls and should not hit forbidden APIs
    await r.page.getByRole('button', { name: /All championships/ }).click();
    for (const tab of await r.page.getByRole('tab').all()) { await tab.click(); await r.page.waitForTimeout(700); }
    assertNoIssues(r.issues, 'referee: ');
    await r.ctx.close();
  });
  await step('organizer enters final score', async () => {
    await page.reload();
    await page.getByRole('tab', { name: /Matches/ }).click();
    const row = page.locator('div.grid', { has: page.getByRole('button', { name: 'Final' }) }).first();
    const inputs = row.locator('input[inputmode=numeric]');
    await inputs.nth(0).fill('4');
    await inputs.nth(1).fill('2');
    await row.getByRole('button', { name: 'Final' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Confirm final' }).click();
    await waitText(page, /Result verified/);
    await page.waitForTimeout(800);
    await shot(page, 'o-final');
    assertNoIssues(issues);
  });
  await step('public tournament page & live page reflect result', async () => {
    await page.goto(`${BASE}/tournaments/${tid}`);
    await waitText(page, tname);
    const txt = await page.evaluate(() => document.body.innerText);
    assert(/Champion/.test(txt) || /4/.test(txt), 'no result on public page');
    await page.getByRole('tab', { name: /Matches/ }).click();
    await page.waitForTimeout(500);
    const t2 = await page.evaluate(() => document.querySelector('main')?.innerText ?? document.body.innerText);
    assert(/QA Rival|Demo Player/i.test(t2), 'players missing in matches tab');
    await shot(page, 'o-public');
    await page.goto(`${BASE}/tournaments/${tid}/live`);
    await page.waitForTimeout(2000);
    const probs = await contentCheck(page);
    await shot(page, 'o-live');
    if (probs.length) throw new Error(probs.join(' | '));
    assertNoIssues(issues);
  });
  await step('audit log has entries', async () => {
    await page.goto(`${BASE}/organizer`);
    await page.getByRole('tab', { name: 'Audit log' }).click();
    await page.getByText(/score|approve|bracket/i).first().waitFor({ timeout: 8000 });
    await shot(page, 'o-audit');
    const probs = await contentCheck(page);
    if (probs.length) throw new Error(probs.join(' | '));
    assertNoIssues(issues);
  });
  await step('player cannot score (access denied)', async () => {
    const p = await newCtx(browser);
    await uiLogin(p.page, 'player@proxplay.ai', 'player123');
    await p.page.goto(`${BASE}/organizer?t=${tid}`);
    await waitText(p.page, /Organizer access only/);
    assert(await p.page.getByRole('button', { name: /Mark live|Final/ }).count() === 0, 'score controls visible');
    await p.page.goto(`${BASE}/admin`);
    await waitText(p.page, /Admin access only/);
    await shot(p.page, 'o-player-denied');
    assertNoIssues(p.issues);
    await p.ctx.close();
  });
  await org.ctx.close();
}

async function flow5(browser) {
  currentFlow = '5. Admin & arena data';
  console.log(`\n${currentFlow}`);
  const { ctx, page, issues } = await newCtx(browser);
  const poolName = `QA Pool ${RUN}`;
  await step('admin dashboard overview', async () => {
    await uiLogin(page, 'admin@proxplay.ai', 'admin123');
    await page.goto(`${BASE}/admin`);
    await waitText(page, /Platform health/);
    await waitText(page, /Queue depth/);
    await page.waitForTimeout(800);
    await shot(page, 'ad-overview');
    const probs = await contentCheck(page);
    if (probs.length) throw new Error(probs.join(' | '));
    assertNoIssues(issues);
  });
  await step('start broadcast', async () => {
    const panel = page.locator('section, div', { has: page.getByText('Broadcaster', { exact: true }) }).last();
    await page.getByRole('button', { name: 'Start' }).click();
    await page.getByText(/Broadcast started|max|concurrent|already/i).first().waitFor({ timeout: 10000 });
    const t = await page.getByRole('status').allInnerTexts();
    assertNoIssues(issues);
    return t.join(' ').slice(0, 100);
  });
  await step('create + run pool', async () => {
    const form = page.locator('form', { has: page.getByRole('button', { name: 'Create pool' }) });
    await form.getByLabel('Name').fill(poolName);
    await form.locator('select').first().selectOption('1v1');
    await form.getByLabel('Max entries').fill('4');
    await form.getByRole('button', { name: 'Create pool' }).click();
    await waitText(page, /Pool created/);
    const row = page.locator('tr', { hasText: poolName });
    await row.waitFor();
    assert(await row.getByRole('button', { name: 'Run' }).isDisabled(), 'Run should be disabled for an empty pool');
    const poolHref = await row.getByRole('link', { name: poolName }).getAttribute('href');

    // the demo player enters two 1v1 entries through the pool page
    const p = await newCtx(browser);
    await uiLogin(p.page, 'player@proxplay.ai', 'player123');
    const tok = await p.page.evaluate(() => localStorage.getItem('vortrix.token'));
    const mine = (await apiJson('/agents/mine', { headers: { authorization: `Bearer ${tok}` } })).data;
    for (let i = (Array.isArray(mine) ? mine : mine.agents).filter((a) => !a.disabled).length; i < 2; i++) {
      await p.page.goto(`${BASE}/arena/builder`);
      await p.page.locator('#agent-name').fill(`QA Pool Agent ${RUN}${i}`);
      await p.page.getByRole('button', { name: 'Create agent' }).click();
      await p.page.waitForURL(/\/arena\/garage\?agent=/);
    }
    await p.page.goto(`${BASE}${poolHref}`);
    for (let i = 0; i < 2; i++) {
      await p.page.locator('ul[aria-label="Choose agents"] label:not(:has(input:disabled))').nth(i === 0 ? 0 : 0).click();
      await p.page.getByRole('button', { name: 'Enter pool' }).click();
      await waitText(p.page, /Entered\./);
      await p.page.reload();
      // the already-entered agent is now taken; pick the next one
      if (i === 0) await p.page.locator('ul[aria-label="Choose agents"]').waitFor();
    }
    await shot(p.page, 'ad-pool-entered');
    assertNoIssues(p.issues, 'player: ');
    await p.ctx.close();

    await page.reload();
    const row2 = page.locator('tr', { hasText: poolName });
    await row2.getByRole('button', { name: 'Run' }).click();
    await page.getByText(/running\.|Pool needs|already/i).first().waitFor({ timeout: 60000 });
    const st = await page.getByRole('status').allInnerTexts();
    await shot(page, 'ad-pool');
    assertNoIssues(issues);
    return st.join(' ').slice(0, 160);
  });
  await step('pools page shows results', async () => {
    await page.goto(`${BASE}/arena/pools`);
    await page.getByRole('link', { name: new RegExp(poolName) }).click();
    await page.waitForURL(/\/arena\/pools\/\d+/);
    await page.waitForTimeout(1500);
    await shot(page, 'ad-pool-detail');
    const probs = await contentCheck(page);
    if (probs.length) throw new Error(probs.join(' | '));
    assertNoIssues(issues);
    // completed demo pool shows standings
    await page.goto(`${BASE}/arena/pools`);
    await page.getByRole('link', { name: /Deccan Doubles/ }).click();
    await page.waitForTimeout(1500);
    const txt = await page.evaluate(() => document.body.innerText);
    assert(/Standings/i.test(txt), 'no standings on completed pool');
    await shot(page, 'ad-pool-completed');
    assertNoIssues(issues);
  });
  await step('agent leaderboard rows', async () => {
    await page.goto(`${BASE}/arena/leaderboard`);
    await page.waitForTimeout(1500);
    const rows = await page.locator('tbody tr').count();
    assert(rows > 0, 'no rows');
    await shot(page, 'ad-agent-lb');
    const probs = await contentCheck(page);
    if (probs.length) throw new Error(probs.join(' | '));
    assertNoIssues(issues);
    return `${rows} rows`;
  });
  await step('player leaderboard rows (no fake numbers)', async () => {
    await page.goto(`${BASE}/leaderboards/players`);
    await page.waitForTimeout(1500);
    const rows = await page.locator('tbody tr').count();
    assert(rows > 0, 'no rows');
    // cross-check top row points with API
    const api = (await apiJson('/leaderboard/players')).data;
    const list = Array.isArray(api) ? api : api.rows;
    const first = await page.locator('tbody tr').first().innerText();
    const topName = list[0].player?.displayName ?? list[0].displayName ?? list[0].name;
    assert(first.toLowerCase().includes(String(topName).toLowerCase()) && first.includes(String(list[0].points)), `UI top row "${first.slice(0, 60)}" != API top ${JSON.stringify(list[0]).slice(0, 120)}`);
    await shot(page, 'ad-player-lb');
    const probs = await contentCheck(page);
    if (probs.length) throw new Error(probs.join(' | '));
    assertNoIssues(issues);
    return `${rows} rows`;
  });
  await step('match history paginates / filters', async () => {
    await page.goto(`${BASE}/arena/matches`);
    await page.waitForTimeout(1500);
    await shot(page, 'ad-matches');
    const before = await page.locator('tbody tr, ul li a[href^="/arena/replay"]').count();
    assert(before > 0, 'no matches listed');
    const fmt = page.getByRole('radiogroup').first();
    if (await fmt.count()) {
      const opt = fmt.getByRole('radio').nth(1);
      await opt.click();
      await page.waitForTimeout(1200);
    }
    const more = page.getByRole('button', { name: /more|next|older/i }).first();
    let paged = 'no pager';
    if (await more.count()) { await more.click(); await page.waitForTimeout(1200); paged = 'paged'; }
    await shot(page, 'ad-matches-filtered');
    const probs = await contentCheck(page);
    if (probs.length) throw new Error(probs.join(' | '));
    assertNoIssues(issues);
    return `${before} rows, ${paged}`;
  });
  await ctx.close();
}

async function flow6(browser) {
  currentFlow = '6. Live broadcast';
  console.log(`\n${currentFlow}`);
  const { ctx, page, issues } = await newCtx(browser);
  await step('live HUD updates', async () => {
    let live = (await apiJson('/matches/live')).data;
    if (!live.length) {
      const tok = await apiLogin('admin@proxplay.ai', 'admin123');
      await apiJson('/admin/broadcast', { method: 'POST', body: JSON.stringify({ format: '2v2' }), headers: { authorization: `Bearer ${tok}` } });
      live = (await apiJson('/matches/live')).data;
    }
    assert(live.length, 'no live match');
    await page.goto(`${BASE}/arena/live/${live[0].id}`);
    await page.waitForTimeout(3000);
    const t1 = await page.evaluate(() => document.body.innerText);
    await shot(page, 'l-live-1');
    await page.waitForTimeout(2500);
    const t2 = await page.evaluate(() => document.body.innerText);
    await shot(page, 'l-live-2');
    assert(t1 !== t2, 'HUD text did not change in 2.5s');
    const probs = await contentCheck(page, { min: 40 });
    if (probs.length) throw new Error(probs.join(' | '));
    assertNoIssues(issues);
  });
  await ctx.close();
}

async function flow7(browser) {
  currentFlow = '7. Signature collection';
  console.log(`\n${currentFlow}`);
  const { ctx, page, issues } = await newCtx(browser);
  let detailUrl = '';
  await step('sign in → collection list', async () => {
    await uiLogin(page, 'player@proxplay.ai', 'player123');
    await page.goto(`${BASE}/arena/collection`);
    const cards = page.locator('a[href^="/arena/collection/"]');
    await cards.first().waitFor({ timeout: 15000 });
    const n = await cards.count();
    assert(n >= 3, `only ${n} collection links`);
    await shot(page, 'c-list');
    const probs = await contentCheck(page);
    if (probs.length) throw new Error(probs.join(' | '));
    assertNoIssues(issues);
    return `${n} links`;
  });
  await step('open detail', async () => {
    await page.locator('a[href^="/arena/collection/"]:visible').first().click();
    await page.waitForURL(/\/arena\/collection\/[\w-]+$/);
    detailUrl = page.url();
    await page.getByRole('button', { name: 'Select & Train' }).waitFor({ timeout: 15000 });
    await page.waitForTimeout(1500);
    await shot(page, 'c-detail');
    const probs = await contentCheck(page);
    if (probs.length) throw new Error(probs.join(' | '));
    assertNoIssues(issues);
  });
  await step('Select & Train → Training Lab with the new agent', async () => {
    const before = await myAgentIds(page);
    await page.getByRole('button', { name: 'Select & Train' }).click();
    await page.waitForURL(/\/arena\/training\?agent=\d+/, { timeout: 20000 });
    const id = new URL(page.url()).searchParams.get('agent');
    assert(!before.includes(String(id)), 'did not create a new agent');
    await page.getByRole('button', { name: 'Start training' }).waitFor();
    const sel = await page.locator('#t-agent').inputValue();
    assert(sel === id, `agent select shows ${sel}, expected ${id}`);
    await shot(page, 'c-training');
    assertNoIssues(issues);
  });
  await step('Customize in Builder → builder with the new agent', async () => {
    await page.goto(detailUrl);
    await page.getByRole('button', { name: 'Customize in Builder' }).click();
    await page.waitForURL(/\/arena\/builder\/\d+/, { timeout: 20000 });
    await page.getByRole('button', { name: 'Save new version' }).waitFor({ timeout: 15000 });
    await page.waitForTimeout(1500);
    await shot(page, 'c-builder');
    const probs = await contentCheck(page);
    if (probs.length) throw new Error(probs.join(' | '));
    assertNoIssues(issues);
  });
  await ctx.close();
}

async function myAgentIds(page) {
  const tok = await page.evaluate(() => localStorage.getItem('vortrix.token'));
  const mine = (await apiJson('/agents/mine', { headers: { authorization: `Bearer ${tok}` } })).data;
  return (Array.isArray(mine) ? mine : mine.agents).map((a) => String(a.id));
}

async function flow8(browser) {
  currentFlow = '8. 1v1 challenges';
  console.log(`\n${currentFlow}`);
  const { ctx, page, issues } = await newCtx(browser);
  await step('sign in', async () => { await uiLogin(page, 'player@proxplay.ai', 'player123'); assertNoIssues(issues); });
  await step('Lobby → Challenge → pick opponent → duel replay', async () => {
    await page.goto(`${BASE}/arena/lobby`);
    await page.getByRole('radiogroup', { name: 'Match type' }).getByRole('radio', { name: 'Challenge' }).click();
    const opp = page.getByRole('radiogroup', { name: 'Choose an opponent' }).getByRole('radio').first();
    await opp.waitFor({ timeout: 15000 });
    await opp.click();
    await page.locator('ul[aria-label="Choose agents"] label').first().click();
    await shot(page, 'd-lobby');
    await page.getByRole('button', { name: 'Start duel' }).click();
    await page.waitForURL(/\/arena\/replay\//, { timeout: 30000 });
    await page.waitForTimeout(4000);
    await shot(page, 'd-lobby-replay');
    const probs = await contentCheck(page, { min: 40 });
    if (probs.length) throw new Error(probs.join(' | '));
    assertNoIssues(issues);
  });
  await step('AgentDetail → Challenge this agent → duel replay', async () => {
    const mine = await myAgentIds(page);
    const all = (await apiJson('/agents?limit=200')).data;
    const target = (Array.isArray(all) ? all : all.agents).find((a) => !mine.includes(String(a.id)) && !a.disabled);
    assert(target, 'no opponent agent');
    await page.goto(`${BASE}/arena/agents/${target.id}`);
    await page.getByRole('link', { name: 'Challenge this agent' }).click();
    await page.waitForURL(/\/arena\/lobby\?/);
    await page.getByRole('radiogroup', { name: 'Choose an opponent' }).getByRole('radio', { checked: true }).waitFor({ timeout: 15000 });
    await page.locator('ul[aria-label="Choose agents"] label').first().click();
    await page.getByRole('button', { name: 'Start duel' }).click();
    await page.waitForURL(/\/arena\/replay\//, { timeout: 30000 });
    await page.waitForTimeout(4000);
    const txt = await page.evaluate(() => document.body.innerText);
    assert(txt.toLowerCase().includes(target.name.toLowerCase()), `replay does not mention ${target.name}`);
    await shot(page, 'd-agent-replay');
    assertNoIssues(issues);
    return target.name;
  });
  await ctx.close();
}

async function flow9(browser) {
  currentFlow = '9. Mobile 390x844 sweep';
  console.log(`\n${currentFlow}`);
  const routes = await buildRoutes();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await ctx.addInitScript(() => { try { sessionStorage.setItem('sax.intro.v1', '1'); } catch {} });
  const page = await ctx.newPage();
  const issues = [];
  watch(page, issues);
  let curTok = null;
  for (const [url, name, tok] of routes) {
    await step(`m ${name} ${url}`, async () => {
      if ((tok ?? null) !== curTok) {
        await page.goto(`${BASE}/about`);
        await page.evaluate((t) => { if (t) localStorage.setItem('vortrix.token', t); else localStorage.removeItem('vortrix.token'); }, tok ?? null);
        curTok = tok ?? null;
        await page.waitForTimeout(500);
        drain(issues);
      }
      await page.goto(`${BASE}${url}`, { waitUntil: 'domcontentloaded' });
      await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
      // stuck-spinner check: anything still saying Loading after 8s
      const t0 = Date.now();
      while (Date.now() - t0 < 8000) {
        const loading = await page.evaluate(() => /^\s*Loading/m.test(document.querySelector('main')?.innerText ?? document.body.innerText) || !!document.querySelector('[aria-busy="true"]'));
        if (!loading) break;
        await page.waitForTimeout(500);
      }
      await page.waitForTimeout(url.includes('/live/') || url.includes('/replay/') ? 2500 : 800);
      const probs = await contentCheck(page);
      const layout = await page.evaluate(() => {
        const out = [];
        const W = window.innerWidth;
        const sw = document.scrollingElement.scrollWidth;
        if (sw > W + 1) out.push(`horizontal overflow: scrollWidth ${sw} > ${W}`);
        // text that pokes past the viewport (and is not inside a horizontal scroller / clipped container)
        const scroller = (el) => { for (let e = el.parentElement; e; e = e.parentElement) { const s = getComputedStyle(e); if (/(auto|scroll|hidden|clip)/.test(s.overflowX)) return true; } return false; };
        const bad = [];
        for (const el of document.querySelectorAll('h1,h2,h3,p,a,button,span,td,th,label,li,dd,dt')) {
          if (!el.childNodes.length || ![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
          const r = el.getBoundingClientRect();
          if (r.width <= 2 || r.height <= 2 || el.closest('.sr-only')) continue; // visually-hidden a11y text (skip links)
          const st = getComputedStyle(el);
          if (st.visibility === 'hidden' || st.opacity === '0' || st.position === 'fixed') continue;
          if ((r.right > W + 2 || r.left < -2) && !scroller(el)) bad.push(`${el.tagName.toLowerCase()} "${el.textContent.trim().slice(0, 30)}" [${Math.round(r.left)}..${Math.round(r.right)}]`);
          // text clipped inside its own box (single-line overflow without ellipsis)
          if (el.scrollWidth > el.clientWidth + 2 && /(hidden|clip)/.test(st.overflowX) && st.textOverflow !== 'ellipsis' && el.clientWidth > 0) bad.push(`clipped ${el.tagName.toLowerCase()} "${el.textContent.trim().slice(0, 30)}"`);
        }
        if (bad.length) out.push(`offscreen/clipped text: ${bad.slice(0, 4).join('; ')}`);
        // horizontal strips (tabs / chips / sub-navs): an item cut by the strip edge must sit under an edge-fade mask
        const strips = [];
        for (const el of document.querySelectorAll('*')) {
          const st = getComputedStyle(el);
          if (!/(auto|scroll)/.test(st.overflowX) || el.scrollWidth <= el.clientWidth + 2) continue;
          const r = el.getBoundingClientRect();
          if (r.height > 220 || r.width < 50 || el.querySelector('table')) continue; // tables/brackets are 2-D scrollers
          const masked = [st.maskImage, st.webkitMaskImage].some((m) => m && m !== 'none') && (el.hasAttribute('data-fade-start') || el.hasAttribute('data-fade-end'));
          const items = [...el.querySelectorAll('a,button,[role=tab],[role=radio],li')].filter((k) => k.getBoundingClientRect().width > 0 && !k.closest('[aria-hidden=true]'));
          const cut = items.find((k) => { const kr = k.getBoundingClientRect(); return (kr.left < r.left - 1 && kr.right > r.left + 1) || (kr.right > r.right + 1 && kr.left < r.right - 1); });
          if (cut && !masked) strips.push(`"${cut.textContent.trim().slice(0, 20)}" in .${String(el.className).split(' ')[0] || el.tagName.toLowerCase()}`);
        }
        if (strips.length) out.push(`strip item clipped without fade: ${strips.slice(0, 3).join('; ')}`);
        return out;
      });
      await shot(page, `m-${name}`);
      const all = [...probs, ...layout, ...drain(issues)];
      if (all.length) throw new Error([...new Set(all)].slice(0, 6).join(' | '));
    }, { independent: true });
  }
  await ctx.close();
}

// ---------------------------------------------------------------- main
const browser = await chromium.launch({ executablePath: CHROME, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const flows = [flow1, flow2, flow3, flow4, flow5, flow6, flow7, flow8, flow9];
for (let i = 0; i < flows.length; i++) {
  if (only.length && !only.includes(i + 1)) continue;
  flowBroken = false;
  try { await flows[i](browser); } catch (e) { results.push({ flow: currentFlow, step: 'flow crashed', ok: false, detail: String(e?.message ?? e).slice(0, 300) }); }
}
await browser.close();

console.log('\n================ SUMMARY ================');
const byFlow = new Map();
for (const r of results) { const f = byFlow.get(r.flow) ?? { pass: 0, fail: 0 }; r.ok ? f.pass++ : f.fail++; byFlow.set(r.flow, f); }
for (const [f, c] of byFlow) console.log(`${c.fail ? 'FAIL' : 'PASS'}  ${f}  (${c.pass} passed, ${c.fail} failed)`);
const failed = results.filter((r) => !r.ok);
if (failed.length) { console.log('\nFailures:'); for (const r of failed) console.log(` - [${r.flow}] ${r.step}: ${r.detail}`); }
console.log(`\nScreenshots: ${SHOTS}`);
fs.writeFileSync(path.join(SHOTS, 'results.json'), JSON.stringify(results, null, 2));
process.exit(failed.length ? 1 : 0);
