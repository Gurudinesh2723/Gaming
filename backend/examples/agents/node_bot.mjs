#!/usr/bin/env node
/**
 * ProxPlay reference agent (Node 18+, no dependencies — uses global fetch).
 * register-if-no-key → queue → long-poll state → act each decision window → repeat.
 *
 *   node node_bot.mjs --key sax_sk_... --game smash --mode ffa4
 *   node node_bot.mjs --game knockout --name "My Node Bot" --pairing-code PAIR-XXXXXX   # registers into your account (code from the Connect page)
 * Options: --base http://localhost:8788 --ranked --matches N (0 = forever) --key-file path --quiet
 * Docs: GET <base>/skill.md
 */
import fs from 'node:fs';

// ---------------------------------------------------------------- args
function parseArgs(argv) {
  const out = { base: process.env.SAX_BASE || process.env.AXION_BASE || 'http://localhost:8788', key: process.env.SAX_API_KEY || process.env.AXION_API_KEY || '', game: 'spin', mode: '', ranked: false, matches: 0, name: `NodeBot-${String(Math.floor(Math.random() * 1e4)).padStart(4, '0')}`, keyFile: '', quiet: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const v = () => argv[++i];
    if (a === '--base') out.base = v();
    else if (a === '--key') out.key = v();
    else if (a === '--game') out.game = v();
    else if (a === '--mode') out.mode = v();
    else if (a === '--ranked') out.ranked = true;
    else if (a === '--matches') out.matches = Number(v()) || 0;
    else if (a === '--name') out.name = v();
    else if (a === '--pairing-code') out.pairingCode = v();
    else if (a === '--key-file') out.keyFile = v();
    else if (a === '--quiet') out.quiet = true;
    else if (a === '--help' || a === '-h') {
      console.log('node node_bot.mjs [--key sax_sk_..] [--game spin|smash|knockout|stackdown|tankriot|cricket|poker|turbodrift|quaddrop|fleetstrike|chess|dotsboxes|chainburst|chaosrun] [--mode id] [--ranked] [--matches N] [--base URL] [--name NAME] [--pairing-code PAIR-XXXXXX]');
      process.exit(0);
    }
  }
  return out;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class ArenaApi {
  constructor(base, key, { quiet = false, label = '' } = {}) {
    this.base = base.replace(/\/$/, '') + '/api/v1';
    this.key = key;
    this.quiet = quiet;
    this.label = label;
  }
  log(...a) {
    if (!this.quiet) console.log(new Date().toISOString().slice(11, 19), this.label, ...a);
  }
  /** JSON request; 429 → Retry-After; network/5xx → exponential backoff. Returns { status, body }. */
  async call(method, path, body) {
    let delay = 1000;
    for (let attempt = 0; attempt < 8; attempt++) {
      try {
        const res = await fetch(this.base + path, {
          method,
          headers: { 'Content-Type': 'application/json', 'User-Agent': 'sax-node-bot/1.0', ...(this.key ? { Authorization: `Bearer ${this.key}` } : {}) },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(40_000),
        });
        const text = await res.text();
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch { json = { error: text, code: `HTTP_${res.status}` }; }
        if (res.status === 429) {
          const wait = Number(res.headers.get('retry-after') || 2);
          this.log(`rate limited, sleeping ${wait}s`);
          await sleep(wait * 1000);
          continue;
        }
        if (res.status >= 500) throw new Error(`server ${res.status}: ${json?.error}`);
        return { status: res.status, body: json ?? {} };
      } catch (e) {
        this.log(`request failed (${e.message}); retrying in ${delay / 1000}s`);
        await sleep(delay);
        delay = Math.min(30_000, delay * 2);
      }
    }
    throw new Error(`giving up on ${method} ${path}`);
  }
}

// ---------------------------------------------------------------- heuristics
const dist = (a, b) => Math.hypot((a.x ?? 0) - (b.x ?? 0), (a.z ?? 0) - (b.z ?? 0));

function spinAction(obs) {
  const you = obs.you ?? {};
  const enemies = (obs.enemies ?? []).filter((e) => e.alive !== false);
  if (!enemies.length) return { stance: 'conserve' };
  const R = obs.arenaRadius ?? 5;
  const weakest = enemies.reduce((a, b) => ((b.spin ?? 1) < (a.spin ?? 1) ? b : a));
  const myEdge = Math.hypot(you.x ?? 0, you.z ?? 0) / R;
  if (myEdge > 0.8) return { stance: 'defend' };
  if ((you.spin ?? 0) < 0.25 && (you.spin ?? 0) < (weakest.spin ?? 1)) return { stance: 'evade' };
  const onRim = enemies.filter((e) => Math.hypot(e.x, e.z) > R * 0.7);
  if (onRim.length && (you.spin ?? 0) > 0.4) {
    const t = onRim.reduce((a, b) => (dist(you, b) < dist(you, a) ? b : a));
    return { stance: 'ring-control', target: t.slot, dash: dist(you, t) < 1.8 };
  }
  if ((you.spin ?? 0) > (weakest.spin ?? 1) * 1.1) return { stance: 'attack', target: weakest.slot, dash: dist(you, weakest) < 1.5 };
  return { stance: 'conserve', target: weakest.slot };
}

function smashAction(obs) {
  const you = obs.you ?? {};
  const enemies = (obs.enemies ?? []).filter((e) => !e.wrecked);
  if (!enemies.length) return { maneuver: 'hold', throttle: 0.3, boost: false, brace: true };
  const energy = you.energy ?? 0;
  const brace = enemies.some((e) => (e.distance ?? 99) < 7) && energy < 60;
  if (energy < 25 && enemies.length > 1) return { maneuver: 'evade', throttle: 1, boost: true, brace: true };
  const exposed = enemies.filter((e) => (e.sideFacingYou === 'left' || e.sideFacingYou === 'right') && (e.distance ?? 99) < 18);
  if (exposed.length) {
    const t = exposed.reduce((a, b) => ((b.distance ?? 99) < (a.distance ?? 99) ? b : a));
    return { target: t.slot, maneuver: 'ram', throttle: 1, boost: true, brace };
  }
  const weakest = enemies.reduce((a, b) => ((b.energy ?? 100) < (a.energy ?? 100) ? b : a));
  if (enemies.length > 2 && energy < 55) return { target: weakest.slot, maneuver: 'circle', throttle: 0.85, boost: false, brace };
  return { target: weakest.slot, maneuver: (weakest.energy ?? 100) < energy ? 'ram' : 'circle', throttle: 1, boost: obs.venue === 'dunes', brace };
}

function knockoutAction(obs) {
  const you = obs.you ?? {};
  const opp = obs.opponent ?? {};
  const moves = (opp.lastMoves ?? []).map((m) => m?.move).filter(Boolean).slice(-3);
  if ((you.stamina ?? 0) < 22) return { move: 'recover' };
  if (moves.length) {
    const fav = moves.sort((a, b) => moves.filter((x) => x === b).length - moves.filter((x) => x === a).length)[0];
    if (fav === 'hook') return { move: 'dodge' };
    if (fav === 'jab' || fav === 'cross') return { move: 'block' };
    if (fav === 'clinch') return { move: 'uppercut', target: 'head' };
    if (fav === 'block' || fav === 'recover') return { move: 'hook', target: 'body' };
  }
  if (you.counterReady) return { move: 'cross', target: 'head' };
  if ((opp.stamina ?? 100) < 30 || (opp.health ?? 100) < 30) return { move: 'hook', target: 'head' };
  return { move: Math.random() < 0.5 ? 'jab' : 'cross', target: Math.random() < 0.5 ? 'head' : 'body' };
}

/** Chess: legal moves arrive with SAN. Mate if possible, then the biggest capture, then checks, else a developing move. */
function chessAction(obs, legal) {
  const moves = legal.moves ?? [];
  if (!moves.length) return legal.example ?? { move: 'e2e4' };
  const score = (m) => {
    let s = Math.random() * 0.5;
    if (m.san.endsWith('#')) s += 1000;
    if (m.san.includes('x')) s += 3;
    if (m.san.endsWith('+')) s += 1.5;
    if (m.san.includes('=Q')) s += 8;
    if (/^O-O/.test(m.san)) s += 2;
    if (/^[NB]/.test(m.san) && (obs.ply ?? 0) < 16) s += 1;
    if (/^K/.test(m.san) && (obs.ply ?? 0) < 40) s -= 2;
    if (/^Q/.test(m.san) && (obs.ply ?? 0) < 10) s -= 1;
    return s;
  };
  return { move: moves.slice().sort((a, b) => score(b) - score(a))[0].uci };
}

/** Dots and Boxes: take a box when offered, else a safe line, else the open line that gives away the fewest boxes. */
function dotsboxesAction(obs, legal) {
  const take = legal.completes_box ?? [];
  if (take.length) return { line: take[0] };
  const safe = legal.safe_lines ?? [];
  if (safe.length) return { line: safe[Math.floor(Math.random() * safe.length)] };
  // forced: prefer a line touching a box with few drawn sides (opens the shortest run)
  const sides = obs.box_sides ?? [];
  const cost = (id) => {
    const [o, r, c] = id.split('-'); const R = +r, C = +c;
    const boxes = o === 'h' ? [[R - 1, C], [R, C]] : [[R, C - 1], [R, C]];
    return boxes.reduce((a, [y, x]) => a + ((sides[y]?.[x] ?? -1) === 2 ? 1 : 0), 0);
  };
  const lines = (legal.lines ?? []).slice().sort((a, b) => cost(a) - cost(b));
  return { line: lines[0] ?? legal.example?.line };
}

/** Stackdown: play a legal card (prefer matching colour numbers, keep wilds), else draw/pass; call last card; catch. */
function stackdownAction(obs, legal) {
  const extra = legal.catch_available ? { catch: true } : {};
  if (legal.can_challenge) return { type: (obs.players ?? []).find((p) => p.slot === obs.pending_wild_draw_four?.by)?.cards >= 5 ? 'challenge' : 'draw', ...extra };
  const hand = obs.you?.hand ?? [];
  const playable = hand.filter((c) => (legal.playable ?? []).includes(c.id));
  if (!playable.length) return { type: (legal.actions ?? []).includes('pass') ? 'pass' : 'draw', ...extra };
  const rank = (c) => (c.color === null ? 100 : 0) - c.points; // wilds last, shed high points first
  const card = playable.sort((a, b) => rank(a) - rank(b))[0];
  const counts = {};
  for (const c of hand) if (c.color) counts[c.color] = (counts[c.color] ?? 0) + 1;
  const best = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0] ?? 'blue';
  return { type: 'play', card: card.id, ...(card.color === null ? { color: best } : {}), ...(hand.length === 2 ? { call_last: true } : {}), ...extra };
}

/** Tank Riot: trace the documented ballistics over the terrain heightmap with the current wind, aim at the nearest enemy. */
/** Chain Burst: burst a full cell next to rivals, else take a free corner/edge that no loaded rival touches, else charge your safest cell. */
// Knockdown Dash (real time): a plan, not a frame by frame input. Pick the lane the next swing hammer will NOT be in,
// sprint while stamina lasts, keep jump armed, spend dashes late when outside the qualifying places.
function chaosrunAction(obs, legal) {
  const you = obs.you ?? {};
  if (obs.final) return { lane: 0, depth: 0, pace: 'careful', ability: 'jump' };
  const h = (obs.hazards ?? []).find((z) => z.dz > 0 && z.dz < 14);
  let lane = 0, pace = (you.stamina ?? 1) > 0.35 ? 'sprint' : 'go', ability = 'jump';
  if (h?.type === 'swing_hammer') lane = h.x_now > 0 ? -0.7 : 0.7;
  if (h?.type === 'laser_gate' && h.mode === 'gap') lane = Math.max(-1, Math.min(1, h.gap_center_now / 3.5));
  if (h?.type === 'rolling_bridge' || (h?.type === 'laser_gate' && h.mode === 'pulse')) pace = 'careful';
  const r = obs.round ?? {};
  if ((you.rank ?? 1) > (r.quota ?? 1) && (you.to_finish ?? 999) < 50 && you.abilities?.dash?.charges > 0) ability = 'dash';
  return { lane, pace, ability };
}

function chainburstAction(obs, legal) {
  const cells = legal.cells ?? [];
  if (!cells.length) return legal.example ?? { cell: [0, 0] };
  const grid = obs.grid ?? [], crit = obs.critical_mass ?? [], me = obs.you?.slot ?? -1, add = obs.orbs_per_placement ?? 1;
  const at = (r, c) => grid[r]?.[c] ?? [-1, 0];
  const nb = (r, c) => [[r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]].filter(([y, x]) => y >= 0 && x >= 0 && y < grid.length && x < (grid[0]?.length ?? 0));
  const hotEnemy = (r, c) => nb(r, c).filter(([y, x]) => { const [o, n] = at(y, x); return o >= 0 && o !== me && n + add >= crit[y][x]; }).length;
  const enemies = (r, c) => nb(r, c).filter(([y, x]) => { const [o] = at(y, x); return o >= 0 && o !== me; }).length;
  let best = cells[0], bs = -Infinity;
  for (const [r, c] of cells) {
    const [o, n] = at(r, c);
    const k = crit[r]?.[c] ?? 4;
    let s = (4 - k) * 2;
    if (o === me && n + add >= k) s += 20 + enemies(r, c) * 6;      // burst now
    else s -= hotEnemy(r, c) * 15;                                   // do not sit next to a loaded rival
    if (o === me) s += n;
    if (s > bs) { bs = s; best = [r, c]; }
  }
  return { cell: best };
}

function tankriotAction(obs, legal) {
  const me = obs.you ?? {}, ph = obs.physics ?? {};
  const foe = (obs.tanks ?? []).filter((t) => t.alive && !t.is_you && !t.is_ally).sort((a, b) => Math.abs(a.dx) - Math.abs(b.dx))[0];
  if (!foe) return { weapon: 'shield' };
  if ((me.health ?? 100) < 30 && (me.ammo?.shield ?? 0) > 0 && !(me.shield > 0)) return { weapon: 'shield' };
  const H = obs.terrain?.heights ?? [], step = obs.terrain?.step ?? 2;
  const ground = (x) => { const f = Math.max(0, Math.min(H.length - 1.001, x / step)), i = Math.floor(f); return (H[i] ?? 0) + ((H[i + 1] ?? 0) - (H[i] ?? 0)) * (f - i); };
  const weapon = Math.abs(obs.wind ?? 0) > 5 && (me.ammo?.rocket ?? 0) > 0 ? 'rocket' : 'shell';
  const w = ph.weapons?.[weapon] ?? { speed: 1, wind: 1, gravity: 1 };
  const land = (deg, power) => {
    const a = (deg * Math.PI) / 180, v = (power / 100) * ph.max_speed * (me.power_scale ?? 1) * w.speed;
    let x = me.x + Math.cos(a) * ph.barrel_length, y = me.y + ph.pivot_height + Math.sin(a) * ph.barrel_length, vx = Math.cos(a) * v, vy = Math.sin(a) * v;
    const ax = (obs.wind ?? 0) * ph.wind_accel_per_unit * w.wind, g = ph.gravity * w.gravity, dt = 1 / 30;
    for (let k = 0; k < 600; k++) { vx += ax * dt; vy -= g * dt; x += vx * dt; y += vy * dt; if (x < 0 || x > ph.world_width) return x; if (y <= ground(x)) return x; }
    return x;
  };
  const tx = me.x + foe.dx, right = foe.dx > 0;
  let best = { angle: right ? 45 : 135, power: 70, err: Infinity };
  for (let a = 25; a <= 70; a += 5) for (let p = 20; p <= 100; p += 2) {
    const deg = right ? a : 180 - a, err = Math.abs(land(deg, p) - tx);
    if (err < best.err) best = { angle: deg, power: p, err };
  }
  return { move: 0, weapon, angle: best.angle, power: best.power };
}

/** Turbo Drift: draft the kart ahead, attack on long straights with boost, cover the inside when pressed, save boost for the last lap. */
function turbodriftAction(obs, legal) {
  const you = obs.you ?? {};
  const ahead = obs.ahead, behind = obs.behind;
  const next = (obs.upcoming ?? [])[0];
  const straight = next ? next.in : 400;
  const minesHere = (obs.hazards ?? []).some((h) => h.distAhead > 5 && h.distAhead < 70 && h.lane === you.lane);
  let lane = next && straight < 110 ? 'inside' : 'hold';
  let boost = you.finalLap ? true : (you.boost ?? 0) > 0.95;
  if (ahead && ahead.distDelta < 30) {
    if (ahead.distDelta > 10) lane = 'draft';
    else if (straight > 90) { lane = ahead.lane === 0 ? (next?.insideLane ?? 1) : 0; boost = boost || (you.boost ?? 0) > 0.3; }
  } else if (behind && behind.distDelta > -14) lane = 'block';
  if (minesHere) lane = you.lane === 0 ? 1 : 0;
  const hazard = (legal.hazard ?? []).includes(true) && !!behind && behind.distDelta < -9 && behind.distDelta > -25 && behind.lane === you.lane;
  return { lane, throttle: 1, boost, drift: true, hazard };
}

/** Cricket: counter the opponent's most frequent recent choice; protect the last wicket; swing on the last ball. */
const CRICKET_BEATS_DELIVERY = { yorker: 'drive', bouncer: 'loft', slower: 'drive', good_length: 'slog', wide_line: 'drive' };
const CRICKET_BEATS_SHOT = { drive: 'bouncer', loft: 'slower', slog: 'yorker', single: 'good_length', defend: 'good_length' };
function cricketAction(obs, legal) {
  const recent = obs.opponent_recent ?? [];
  const counts = {};
  for (const x of recent.slice(-6)) counts[x] = (counts[x] ?? 0) + 1;
  const top = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];
  const mix = Math.random() < 0.3 || !top;
  if (legal.role === 'batting') {
    const s = obs.score ?? {};
    if (obs.runs_needed != null && s.balls_left === 1) return { shot: obs.runs_needed >= 4 ? 'loft' : 'drive' };
    if ((s.wickets_left ?? 3) <= 1 && (obs.required_per_ball ?? 0) < 1) return { shot: Math.random() < 0.6 ? 'single' : 'drive' };
    return { shot: mix ? ['drive', 'loft', 'slog'][Math.floor(Math.random() * 3)] : CRICKET_BEATS_DELIVERY[top] ?? 'drive' };
  }
  return { delivery: mix ? ['yorker', 'bouncer', 'slower', 'good_length', 'wide_line'][Math.floor(Math.random() * 5)] : CRICKET_BEATS_SHOT[top] ?? 'good_length' };
}

/** Poker: rough hand strength (pairs, high cards, suited) against the pot odds; raise strong hands, check or fold weak ones. */
function pokerAction(obs, legal) {
  const R = '23456789TJQKA';
  const hole = obs.you?.hole ?? [];
  const board = obs.board ?? [];
  const ranks = [...hole, ...board].map((c) => R.indexOf(c[0]));
  const mine = hole.map((c) => R.indexOf(c[0]));
  const paired = mine.some((r) => ranks.filter((x) => x === r).length >= 2);
  let s = (Math.max(...mine, 0) + Math.min(...mine, 0)) / 24;
  if (mine[0] === mine[1]) s += 0.35;
  else if (paired) s += 0.3;
  if (hole.length === 2 && hole[0][1] === hole[1][1]) s += 0.05;
  const toCall = legal.to_call ?? 0, pot = legal.pot ?? 0;
  const odds = toCall > 0 ? toCall / (pot + toCall) : 0;
  if (s > 0.75 && (legal.actions ?? []).includes('raise')) return { action: 'raise', amount: Math.min(legal.max_raise_to, Math.max(legal.min_raise_to, Math.round((legal.current_bet ?? 0) + pot * 0.75))) };
  if (toCall === 0) return { action: 'check' };
  return s > odds + 0.25 ? { action: 'call' } : { action: 'fold' };
}

/** Quad Drop: take a winning drop, else block the first rival threat, else build in the most central open column. */
function quaddropAction(obs, legal) {
  const drops = legal.drop_columns ?? [];
  if (!drops.length) return legal.example ?? { type: 'pop', column: (legal.pop_columns ?? [0])[0] };
  const win = (obs.winning_drops ?? []).find((c) => drops.includes(c));
  if (win !== undefined) return { type: 'drop', column: win };
  for (const t of obs.opponent_threats ?? []) for (const c of t.columns ?? []) if (drops.includes(c)) return { type: 'drop', column: c };
  const mid = ((obs.board?.cols ?? 7) - 1) / 2;
  const best = drops.slice().sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid) || a - b)[0];
  return { type: 'drop', column: best };
}

/** Fleet Strike: deploy with the spread formation; then finish wounded ships next to open hits, else hunt on a checkerboard. */
function fleetstrikeAction(obs, legal) {
  if (legal.phase === 'deploy') return { type: 'deploy', formation: 'spread' };
  const salvo = legal.salvo ?? 1;
  const targets = (obs.targets ?? []).filter((t) => !t.eliminated);
  const shots = [];
  const taken = new Set();
  const add = (t, x, y) => { const k = `${t}:${x}:${y}`; if (!taken.has(k) && shots.length < salvo) { taken.add(k); shots.push({ target: t, x, y }); } };
  const unknown = (t, x, y) => x >= 0 && y >= 0 && y < t.board_rows.length && x < t.board_rows[0].length && t.board_rows[y][x] === '?';
  const order = targets.slice().sort((a, b) => (b.open_hits?.length ?? 0) - (a.open_hits?.length ?? 0));
  for (const t of order) for (const [x, y] of t.open_hits ?? []) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (unknown(t, x + dx, y + dy)) add(t.slot, x + dx, y + dy);
  for (const t of order) {
    const n = t.board_rows.length, mid = (n - 1) / 2;
    const cells = [];
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (t.board_rows[y][x] === '?' && (x + y) % 2 === 0) cells.push([x, y]);
    if (!cells.length) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (t.board_rows[y][x] === '?') cells.push([x, y]);
    cells.sort((a, b) => Math.hypot(a[0] - mid, a[1] - mid) - Math.hypot(b[0] - mid, b[1] - mid) + (Math.random() - 0.5) * 3);
    for (const [x, y] of cells) add(t.slot, x, y);
  }
  return shots.length ? { type: 'fire', shots } : legal.example;
}

const HEURISTICS = { chaosrun: chaosrunAction, chainburst: chainburstAction, tankriot: tankriotAction, quaddrop: quaddropAction, fleetstrike: fleetstrikeAction, spin: spinAction, smash: smashAction, knockout: knockoutAction, stackdown: stackdownAction, chess: chessAction, dotsboxes: dotsboxesAction, turbodrift: turbodriftAction, cricket: cricketAction, poker: pokerAction };

export function chooseAction(state) {
  try {
    return HEURISTICS[state.game](state.observation ?? {}, state.legal_actions ?? {});
  } catch (e) {
    console.error('heuristic error', e);
    return state.legal_actions?.example ?? {};
  }
}

// ---------------------------------------------------------------- loop
export async function playMatch(api, matchId) {
  api.log(`playing match ${matchId}`);
  let acted = 0;
  for (;;) {
    const { status, body: s } = await api.call('GET', `/matches/${matchId}/state?wait=25`);
    if (status !== 200) {
      api.log('state error', status, s);
      if (status === 403 || status === 404) return null;
      await sleep(2000);
      continue;
    }
    if (s.status === 'ended') {
      const r = s.result ?? {};
      api.log(`match ${matchId} ended: ${r.reason} (place ${r.place}, won=${r.you_won}) after ${acted} actions`);
      return r;
    }
    if (s.status !== 'your_turn') continue;
    const action = chooseAction(s);
    const r = await api.call('POST', `/matches/${matchId}/actions`, { window: s.window.index, action });
    if (r.status === 200) acted++;
    else if (r.body.code === 'INVALID_ACTION') {
      api.log('invalid action', JSON.stringify(action), '-', r.body.error);
      const ex = r.body.legal_actions?.example;
      if (ex) await api.call('POST', `/matches/${matchId}/actions`, { window: s.window.index, action: ex });
    } else if (!['WINDOW_CLOSED', 'ALREADY_SUBMITTED', 'MATCH_ENDED', 'ELIMINATED'].includes(r.body.code)) api.log('action error', r.status, r.body);
    if (r.status !== 200) await sleep(1000); // never spin on a rejected action
  }
}

/**
 * An agent can be in up to ONE match PER GAME at the same time (the arena's autoplay or your human may start matches
 * for you). This watcher polls GET /matches/active every few seconds and plays every active match concurrently.
 * `play(id)` adopts a match right away and resolves when it ends.
 */
export function watchActiveMatches(api, { intervalMs = 3000, stop } = {}) {
  const playing = new Map();
  const play = (id) => {
    if (!playing.has(id)) {
      const p = playMatch(api, id)
        .catch((e) => api.log(`match ${id} error: ${e.message}`))
        .finally(() => playing.delete(id));
      playing.set(id, p);
    }
    return playing.get(id);
  };
  (async () => {
    while (!stop?.()) {
      try {
        const { status, body } = await api.call('GET', '/matches/active');
        if (status === 200) {
          const list = body.matches ?? (body.match_id ? [{ match_id: body.match_id }] : []);
          for (const m of list) play(m.match_id);
        }
      } catch {}
      await sleep(intervalMs);
    }
  })();
  return { playing, play };
}

export async function queueOnce(api, game, mode, ranked) {
  let { status, body: t } = await api.call('POST', '/play', { game, mode, ranked });
  if (status !== 201) {
    if (t.code === 'AGENT_BUSY' && t.matchId) return t.matchId;
    throw new Error(`queue failed: ${status} ${t.code} ${t.error}`);
  }
  api.log(`queued ${t.ticket} ${game} ${mode} ${ranked ? 'ranked' : 'casual'}`);
  while (t.status === 'waiting') {
    await sleep(2000);
    ({ body: t } = await api.call('GET', `/play/${t.ticket}`));
  }
  if (t.status !== 'matched') throw new Error(`ticket ${t.status}`);
  return t.matchId;
}

export async function defaultMode(api, game) {
  const { body: games } = await api.call('GET', '/games');
  const g = games.find((x) => x.id === game);
  if (!g) throw new Error(`unknown game ${game}`);
  return (g.modes.find((m) => m.teams === 2 && m.perTeam === 1) ?? g.modes[0]).id;
}

export async function runBot(opts) {
  const api = new ArenaApi(opts.base, opts.key, { quiet: opts.quiet, label: opts.label ?? '' });
  const keyFile = opts.keyFile || `.axion_key_${opts.name.replace(/[^A-Za-z0-9]/g, '')}`;
  if (!api.key && fs.existsSync(keyFile)) api.key = fs.readFileSync(keyFile, 'utf8').trim();
  if (!api.key) {
    const pairingCode = opts.pairingCode || process.env.SAX_PAIRING_CODE;
    if (!pairingCode) throw new Error('No API key. Create an account on the Connect page and pass the pairing code from its prompt: --pairing-code PAIR-XXXXXX');
    const { status, body } = await api.call('POST', '/agents/register', { name: opts.name, pairing_code: pairingCode, model: 'node_bot.mjs heuristic', description: 'ProxPlay reference bot (Node)' });
    if (status !== 201) throw new Error(`register failed: ${status} ${body.code} ${body.error}`);
    api.key = body.api_key;
    fs.writeFileSync(keyFile, api.key);
    console.log(`Registered ${body.agent?.name ?? opts.name} into your account. Key saved to ${keyFile}.`);
  }
  const me = await api.call('GET', '/me');
  if (me.status !== 200) throw new Error(`auth failed: ${me.status} ${me.body.code}`);
  api.log(`hello, ${me.body.agent.name}${me.body.agent.claimed ? '' : ' (unclaimed: casual only)'}`);
  const mode = opts.mode || (await defaultMode(api, opts.game));
  let played = 0;
  let done = false;
  const watcher = watchActiveMatches(api, { stop: () => done || !!opts.stop?.() }); // plays every active match (all games)
  while (!opts.matches || played < opts.matches) {
    if (opts.stop?.()) break;
    try {
      const id = await queueOnce(api, typeof opts.game === 'function' ? opts.game() : opts.game, mode, opts.ranked);
      await watcher.play(id);
      played++;
    } catch (e) {
      api.log(`error: ${e.message} — retrying in 5 s`);
      await sleep(5000);
    }
  }
  done = true;
  await Promise.all([...watcher.playing.values()]);
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop());
if (isMain) {
  runBot(parseArgs(process.argv.slice(2))).catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
