// Screenshots of every dashboard page in the light (and dark) theme against a running local server.
// Usage: node frontend/scripts/theme-shots.mjs <baseUrl> <outDir> <adminEmail> <adminPassword> [theme=light] [only=player|admin]
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../backend/package.json'));
const { chromium } = require('playwright-core');

const [base, out, adminEmail, adminPassword, theme = 'light', only = '', vw = '1440', vh = '900'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const EXE = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
if (!EXE) throw new Error('no Edge or Chrome found');

const api = async (method, p, body, token) => {
  const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return r.json();
};

async function playerToken() {
  const reg = await api('POST', '/api/v1/agents/register', { name: `Theme Check ${Math.random().toString(36).slice(2, 6)}`, model: 'shots' });
  return (await api('POST', '/api/auth/key', { apiKey: reg.api_key })).token;
}
const adminToken = async () => (await api('POST', '/api/auth/login', { email: adminEmail, password: adminPassword })).token;

const PLAYER = ['/agents/1', '/games/spin', '/tournaments/2', '/dashboard', '/dashboard?tab=agents', '/dashboard?tab=matches', '/dashboard?tab=challenges', '/dashboard?tab=transactions', '/dashboard?tab=onchain', '/wallet', '/games', '/tournaments', '/championships', '/leaderboards', '/watch', '/connect', '/docs'];
const ADMIN = ['/admin', '/admin?s=agents', '/admin?s=matches', '/admin?s=live', '/admin?s=economy', '/admin?s=transactions', '/admin?s=wallet', '/admin?s=wallet&tab=finance', '/admin?s=tournaments', '/admin?s=audit', '/admin?s=settings'];

const browser = await chromium.launch({ executablePath: EXE, headless: true });
const errors = [];
async function shoot(token, pages, prefix) {
  const ctx = await browser.newContext({ viewport: { width: Number(vw), height: Number(vh) }, deviceScaleFactor: 1 });
  await ctx.addInitScript(([t, th]) => { localStorage.setItem('vortrix.token', t); localStorage.setItem('sax-dash-theme', th); for (const k of ['sax.intro.v1', 'sax.intro.v2', 'sax.intro.v3', 'sax.intro.galaxy', 'sax.intro']) sessionStorage.setItem(k, '1'); }, [token, theme]);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${prefix}: ${e.message}`));
  for (const p of pages) {
    await page.goto(base + p, { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {});
    await page.waitForTimeout(1500);
    const attr = await page.evaluate(() => document.documentElement.getAttribute('data-dash-theme'));
    const name = `${prefix}-${theme}${vw === '1440' ? '' : '-w' + vw}-${p.replace(/^\//, '').replace(/[?&=/]+/g, '_') || 'home'}.png`;
    await page.screenshot({ path: path.join(out, name), fullPage: false });
    console.log(name, 'attr=', attr);
  }
  // pop ups
  try {
    if (prefix === 'player') {
      await page.goto(base + '/dashboard', { waitUntil: 'networkidle' }).catch(() => {});
      await page.waitForTimeout(1200);
      await page.locator('button[aria-label^="Notifications"]:visible').first().click({ timeout: 4000 }).catch(() => {});
      await page.waitForTimeout(800);
      await page.screenshot({ path: path.join(out, `player-${theme}-zz-notifications.png`) });
      await page.keyboard.press('Escape');
      await page.goto(base + '/dashboard?tab=agents', { waitUntil: 'networkidle' }).catch(() => {});
      await page.waitForTimeout(800);
      const href = await page.locator('a[href^="/dashboard/agents/"]').first().getAttribute('href').catch(() => null);
      await page.goto(base + (href ?? '/dashboard?tab=agents'), { waitUntil: 'networkidle' }).catch(() => {});
      await page.waitForTimeout(1500);
      await page.screenshot({ path: path.join(out, `player-${theme}-zz-agent-edit.png`) });
      await page.goto(base + '/championships', { waitUntil: 'networkidle' }).catch(() => {});
      await page.waitForTimeout(800);
      await page.getByRole('tab', { name: 'Kart Riot' }).first().click({ timeout: 4000 }).catch(() => {});
      await page.waitForTimeout(1500);
      await page.screenshot({ path: path.join(out, `player-${theme}-zz-championship-format.png`) });
      await page.goto(base + '/dashboard', { waitUntil: 'networkidle' }).catch(() => {});
      await page.waitForTimeout(800);
      await page.locator('.dash-play > button:nth-child(2):visible').first().click({ timeout: 4000 }).catch(() => {});
      await page.waitForTimeout(800);
      await page.screenshot({ path: path.join(out, `player-${theme}-zz-playnow-menu.png`) });
    } else {
      await page.goto(base + '/admin', { waitUntil: 'networkidle' }).catch(() => {});
      await page.waitForTimeout(1200);
      await page.keyboard.press('Control+k');
      await page.waitForTimeout(800);
      await page.screenshot({ path: path.join(out, `admin-${theme}-zz-palette.png`) });
      await page.keyboard.press('Escape');
      await page.goto(base + '/admin?s=agents', { waitUntil: 'networkidle' }).catch(() => {});
      await page.waitForTimeout(1200);
      await page.locator('table tbody tr').nth(3).click({ timeout: 4000 }).catch(() => {});
      await page.waitForTimeout(1200);
      await page.screenshot({ path: path.join(out, `admin-${theme}-zz-agent-drawer.png`) });
      await page.goto(base + '/admin?s=wallet&tab=finance', { waitUntil: 'networkidle' }).catch(() => {});
      await page.waitForTimeout(1000);
      await page.getByRole('radio', { name: 'On chain' }).click({ timeout: 4000 }).catch(() => {});
      await page.waitForTimeout(1200);
      await page.screenshot({ path: path.join(out, `admin-${theme}-zz-onchain.png`) });
    }
  } catch (e) { errors.push(`${prefix} popups: ${e.message}`); }
  await ctx.close();
}
if (only !== 'admin') await shoot(await playerToken(), PLAYER, 'player');
if (only !== 'player') await shoot(await adminToken(), ADMIN, 'admin');
// The website outside the shells must never be light
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(([th]) => localStorage.setItem('sax-dash-theme', th), [theme]);
  const page = await ctx.newPage();
  await page.goto(base + '/', { waitUntil: 'networkidle' }).catch(() => {});
  console.log('website attr=', await page.evaluate(() => document.documentElement.getAttribute('data-dash-theme')));
  await ctx.close();
}
await browser.close();
if (errors.length) console.log('PAGE ERRORS:\n' + errors.join('\n'));
