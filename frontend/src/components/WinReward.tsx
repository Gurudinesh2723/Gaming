/**
 * Win reward: plays when one of the signed in user's agents wins IDLE (match win or tournament prize).
 * Triggered from new notifications (lib/notifications), so it works in every game, on the match page and across the site.
 * Wins queue and play one at a time; a tap skips. Coins fly into the header balance chip ([data-balance-chip]) when it
 * is on screen, otherwise into the overlay's own chip.
 */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { refreshCredits, useCredits } from '../lib/arena';
import { gameShort, modeLabel } from '../lib/games';
import { onNewNotice, type Notice } from '../lib/notifications';
import './winReward.css';

export interface WinPayload { id: string; amount: number; title: string; line: string; ctx: string; agentName: string; big: boolean }

/* ---------------------------------------------------------------- queue */
let queue: WinPayload[] = [];
const subs = new Set<() => void>();
const SEEN_KEY = 'sax.winreward.seen';
function seen(): Set<string> { try { return new Set(JSON.parse(sessionStorage.getItem(SEEN_KEY) ?? '[]')); } catch { return new Set(); } }
function markSeen(id: string) { try { const s = seen(); s.add(id); sessionStorage.setItem(SEEN_KEY, JSON.stringify([...s].slice(-200))); } catch { /* storage blocked */ } }

export function showWinReward(p: WinPayload) {
  if (p.amount <= 0 || seen().has(p.id) || queue.some((q) => q.id === p.id)) return;
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return; // stale celebrations are noise
  markSeen(p.id);
  queue = [...queue, p].slice(-3);
  subs.forEach((f) => f());
}

const ordinal = (n: number) => `${n}${n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th'}`;

/** Maps a new notification to a reward, or null. Only wins: match victories and tournament prize places. */
export function rewardFromNotice(n: Notice): WinPayload | null {
  const d: any = n.data ?? {};
  const amount = Number(d.credits);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  // only fresh wins: coming back to the site never replays old celebrations
  const at = Date.parse((n as any).createdAt ?? '');
  if (Number.isFinite(at) && Date.now() - at > 3 * 60_000) return null;
  if (n.kind === 'match_won') {
    const agent = String(d.agentName ?? 'Your agent');
    return { id: `m:${d.matchId ?? n.id}:${d.agentId ?? ''}`, amount, title: 'Victory', line: `${agent} won`, ctx: d.game ? `${gameShort(d.game)} · ${modeLabel(d.game, d.mode)}` : 'Match win', agentName: agent, big: false };
  }
  if (n.kind === 'tournament_result') {
    const place = Number(d.place);
    const agent = String(n.title ?? '').replace(/^Champion!\s*/, '').split(/ won | finished /)[0] || 'Your agent';
    return { id: `t:${d.tournamentId ?? n.id}:${(n as any).agentId ?? d.agentId ?? ''}`, amount, title: place === 1 ? 'Champion' : 'Podium',
      line: place === 1 ? `${agent} won the tournament` : `${agent} finished ${ordinal(place)}`, ctx: d.game ? `${gameShort(d.game)} tournament · prize` : 'Tournament prize', agentName: agent, big: place === 1 };
  }
  return null;
}

/** Mount once per page shell. Plays queued rewards one after another. */
export function WinRewardHost() {
  const [cur, setCur] = useState<WinPayload | null>(null);
  useEffect(() => onNewNotice((n) => { const r = rewardFromNotice(n); if (r) showWinReward(r); }), []);
  useEffect(() => {
    const f = () => setCur((c) => c ?? (queue.length ? (([h, ...rest]) => { queue = rest; return h; })(queue) : null));
    subs.add(f); f();
    return () => { subs.delete(f); };
  }, []);
  const done = () => { setCur(null); setTimeout(() => subs.forEach((f) => f()), 400); };
  if (!cur || typeof document === 'undefined') return null;
  return createPortal(<WinReward key={cur.id} p={cur} onDone={done} />, document.body);
}

/* ---------------------------------------------------------------- agent colours (same hash as the dashboard cards) */
function palette(name: string): [string, string] {
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) { h ^= name.charCodeAt(i); h = Math.imul(h, 16777619); }
  h >>>= 0;
  const h1 = h % 360, h2 = (h1 + 40 + ((h >>> 9) % 110)) % 360;
  return [`hsl(${h1} 88% 64%)`, `hsl(${h2} 86% 62%)`];
}

/* ---------------------------------------------------------------- the overlay */
function WinReward({ p, onDone }: { p: WinPayload; onDone: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  const credits = useCredits(true);
  const balRef = useRef<number | null>(credits.balance);
  balRef.current = credits.balance;
  const skip = useRef<() => void>(() => {});
  const [a1, a2] = palette(p.agentName);
  const word = p.title;

  useEffect(() => {
    const el = root.current!;
    const q = <T extends Element = HTMLElement>(s: string) => el.querySelector(s) as unknown as T;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let alive = true, raf = 0;
    const timers: number[] = [];
    const wait = (ms: number) => new Promise<boolean>((r) => { timers.push(window.setTimeout(() => r(alive), reduce ? 0 : ms)); });
    const restart = (n: Element, cls: string) => { n.classList.remove(cls); void (n as HTMLElement).offsetWidth; n.classList.add(cls); };
    const card = q('.card'), bot = q<SVGSVGElement>('svg.bot'), head = q<SVGGElement>('.head'), whole = q<SVGGElement>('.whole'), amountEl = q('.amount');
    const face = (f: string) => { bot.dataset.face = f; };
    const bounce = (cls: string) => { head.setAttribute('class', 'head'); void head.getBoundingClientRect(); head.setAttribute('class', `head ${cls}`); };

    /* canvas layers */
    const layers = [q<HTMLCanvasElement>('canvas.back'), q<HTMLCanvasElement>('canvas.front')].map((cv) => ({ cv, ctx: cv.getContext('2d')! }));
    const back = layers[0].ctx, front = layers[1].ctx;
    let W = 0, H = 0;
    const size = () => { const dpr = Math.min(2, window.devicePixelRatio || 1); W = window.innerWidth; H = window.innerHeight; for (const l of layers) { l.cv.width = W * dpr; l.cv.height = H * dpr; l.ctx.setTransform(dpr, 0, 0, dpr, 0, 0); } };
    size(); window.addEventListener('resize', size);
    type Part = { step: (now: number) => boolean | void };
    let parts: Part[] = [];
    const loop = () => { for (const l of layers) l.ctx.clearRect(0, 0, W, H); const now = performance.now(); parts = parts.filter((x) => x.step(now) !== false); raf = parts.length && alive ? requestAnimationFrame(loop) : 0; };
    const kick = () => { if (!raf && alive) raf = requestAnimationFrame(loop); };
    const rel = (n: Element) => { const r = n.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height }; };
    const bez = (a: number, b: number, c: number, t: number) => (1 - t) * (1 - t) * a + 2 * (1 - t) * t * b + t * t * c;
    const ease = (t: number) => (t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    const rnd = (x: number, y: number) => x + Math.random() * (y - x);

    function drawCoin(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, spin: number, alpha: number) {
      const c = Math.cos(spin), w = Math.max(1.2, r * Math.abs(c));
      ctx.save(); ctx.globalAlpha = alpha; ctx.translate(x, y);
      ctx.shadowColor = 'rgba(246,222,156,.8)'; ctx.shadowBlur = 14; ctx.fillStyle = '#7a5a20'; ctx.beginPath(); ctx.ellipse(c > 0 ? 1.6 : -1.6, 1.2, w, r, 0, 0, Math.PI * 2); ctx.fill();
      ctx.shadowBlur = 0;
      const g = ctx.createRadialGradient(-w * .35, -r * .4, r * .1, 0, 0, r * 1.1);
      g.addColorStop(0, '#fff7d6'); g.addColorStop(.35, '#F6DE9C'); g.addColorStop(.7, '#E2C285'); g.addColorStop(1, '#8A6A2C');
      ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(0, 0, w, r, 0, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(255,240,200,.7)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.ellipse(0, 0, w * .78, r * .78, 0, 0, Math.PI * 2); ctx.stroke();
      if (w > r * .4) { ctx.scale(Math.abs(c), 1); ctx.fillStyle = 'rgba(92,66,20,.85)'; ctx.font = `900 ${r * 1.15}px "Big Shoulders Display", sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('I', 0, 1); }
      ctx.restore();
    }
    function star(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, a: number, color: string) {
      ctx.save(); ctx.globalAlpha = Math.max(0, a); ctx.translate(x, y); ctx.fillStyle = color; ctx.shadowColor = color; ctx.shadowBlur = 10; ctx.beginPath();
      for (let i = 0; i < 8; i++) { const rr = i % 2 ? r * .28 : r; const an = (i / 8) * Math.PI * 2; ctx.lineTo(Math.cos(an) * rr, Math.sin(an) * rr); }
      ctx.closePath(); ctx.fill(); ctx.restore();
    }
    function burst(x: number, y: number, n: number, dist: number) {
      for (let i = 0; i < n; i++) {
        const an = Math.random() * Math.PI * 2, d = dist * rnd(.5, 1.5), t0 = performance.now(), dur = rnd(420, 720), r = rnd(4, 8), color = Math.random() < .7 ? '#F6DE9C' : '#ffffff';
        parts.push({ step(now) { const k = (now - t0) / dur; if (k >= 1) return false; const e = 1 - Math.pow(1 - k, 3); star(front, x + Math.cos(an) * d * e, y + Math.sin(an) * d * e, r * (1 - k), 1 - k, color); } });
      }
      kick();
    }
    function coin(from: { x: number; y: number }, to: { x: number; y: number }, dur: number, delay: number, onArrive: () => void, r = 11) {
      const t0 = performance.now() + delay;
      const mid = { x: (from.x + to.x) / 2 + (from.x < to.x ? -1 : 1) * rnd(40, 110), y: Math.min(from.y, to.y) - rnd(40, 100) };
      let spin = Math.random() * 6, done = false; const trail: { x: number; y: number }[] = [];
      parts.push({ step(now) {
        if (now < t0) return true;
        const k = Math.min(1, (now - t0) / dur), t = ease(k), x = bez(from.x, mid.x, to.x, t), y = bez(from.y, mid.y, to.y, t);
        spin += .32; trail.push({ x, y }); if (trail.length > 9) trail.shift();
        trail.forEach((pt, i) => { front.globalAlpha = (i / trail.length) * .35; front.fillStyle = '#F6DE9C'; front.beginPath(); front.arc(pt.x, pt.y, r * .35 * (i / trail.length), 0, Math.PI * 2); front.fill(); });
        front.globalAlpha = 1;
        const sc = k > .85 ? 1 - (k - .85) * 4 : Math.min(1, .5 + k * 1.4);
        drawCoin(front, x, y, r * Math.max(.2, sc), spin, Math.min(1, k * 4));
        if (k >= 1 && !done) { done = true; onArrive(); burst(to.x, to.y, 6, 26); return false; }
        return true;
      } });
      kick();
    }
    function confetti(x: number, y: number, n: number) {
      const colors = ['#F6DE9C', '#E2C285', '#fff3cf', a1, a2, '#ffffff'];
      for (let i = 0; i < n; i++) {
        const an = -Math.PI / 2 + (Math.random() - .5) * Math.PI * 1.25, v = rnd(6, 15);
        const c = { x, y, vx: Math.cos(an) * v, vy: Math.sin(an) * v, rot: Math.random() * 6, vr: (Math.random() - .5) * .35, tilt: Math.random() * 6, vt: rnd(.1, .3), w: rnd(6, 12), h: rnd(3, 7), col: colors[i % colors.length], life: 0, max: rnd(150, 240) };
        parts.push({ step() {
          c.life++; if (c.life > c.max || c.y > H + 20) return false;
          c.vy += .22; c.vx *= .985; c.vy *= .985; c.x += c.vx; c.y += c.vy; c.rot += c.vr; c.tilt += c.vt;
          front.save(); front.translate(c.x, c.y); front.rotate(c.rot); front.scale(1, Math.cos(c.tilt)); front.globalAlpha = Math.min(1, (c.max - c.life) / 40);
          front.fillStyle = c.col; front.fillRect(-c.w / 2, -c.h / 2, c.w, c.h); front.restore();
        } });
      }
      kick();
    }
    function glitter(x: number, y: number, c: string) {
      const t0 = performance.now(), dur = rnd(500, 900), vy = rnd(.3, .8); let yy = y;
      parts.push({ step(now) { const k = (now - t0) / dur; if (k >= 1) return false; yy += vy; star(back, x, yy, 3.5 * (1 - k * .5), (1 - k) * (Math.sin(now / 40) > 0 ? 1 : .3), c); } });
    }
    function shell(x: number, y: number, big: boolean) {
      const sets = [['#F6DE9C', '#fff3cf', '#E2C285'], [a1, '#ffffff', a2], ['#F6DE9C', a1, '#ffffff']];
      const cols = sets[Math.floor(Math.random() * sets.length)];
      const n = big ? 90 : 64, speed = big ? rnd(4.2, 5.4) : rnd(3.4, 4.4), t0 = performance.now();
      parts.push({ step(now) { const k = (now - t0) / 260; if (k >= 1) return false; back.save(); back.globalAlpha = 1 - k; const rr = 70 * (.4 + k); const g = back.createRadialGradient(x, y, 0, x, y, rr);
        g.addColorStop(0, 'rgba(255,245,215,.95)'); g.addColorStop(1, 'rgba(255,245,215,0)'); back.fillStyle = g; back.beginPath(); back.arc(x, y, rr, 0, Math.PI * 2); back.fill(); back.restore(); } });
      for (let i = 0; i < n; i++) {
        const an = (i / n) * Math.PI * 2 + rnd(-.05, .05), v = speed * rnd(.82, 1.08);
        const s = { x, y, px: x, py: y, vx: Math.cos(an) * v, vy: Math.sin(an) * v, life: 1, decay: rnd(.011, .017), c: cols[i % cols.length], tw: Math.random() * 6 };
        parts.push({ step() {
          s.px = s.x; s.py = s.y; s.vx *= .965; s.vy = s.vy * .965 + .06; s.x += s.vx; s.y += s.vy; s.life -= s.decay; s.tw += .5;
          if (s.life <= 0) { if (Math.random() < .35) glitter(s.x, s.y, s.c); return false; }
          const flick = s.life < .45 ? (Math.sin(s.tw) > 0 ? 1 : .25) : 1;
          back.save(); back.globalAlpha = s.life * flick; back.strokeStyle = s.c; back.shadowColor = s.c; back.shadowBlur = 8; back.lineWidth = 2.2 * s.life + .4; back.lineCap = 'round';
          back.beginPath(); back.moveTo(s.px - s.vx * 2.2, s.py - s.vy * 2.2); back.lineTo(s.x, s.y); back.stroke(); back.restore();
        } });
      }
      kick();
    }
    function rocket(x0: number, delay: number, big: boolean) {
      const t0 = performance.now() + delay, tx = x0 + rnd(-.06, .06) * W, ty = H * rnd(.1, .32), dur = rnd(850, 1150); const trail: { x: number; y: number; vy: number; life: number }[] = [];
      parts.push({ step(now) {
        if (now < t0) return true;
        const k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 2.4);
        const x = x0 + (tx - x0) * e + Math.sin(k * 14) * 2.5 * (1 - k), y = H + 10 + (ty - H - 10) * e;
        for (let i = 0; i < 2; i++) trail.push({ x: x + rnd(-1.5, 1.5), y: y + rnd(0, 4), vy: rnd(.4, 1.4), life: 1 });
        for (const t of trail) { t.life -= .045; t.y += t.vy; }
        while (trail.length && trail[0].life <= 0) trail.shift();
        for (const t of trail) { back.globalAlpha = t.life * .85; back.fillStyle = t.life > .6 ? '#fff4d0' : '#ffb24a'; back.beginPath(); back.arc(t.x, t.y, 1.8 * t.life + .3, 0, Math.PI * 2); back.fill(); }
        back.globalAlpha = 1; back.save(); back.shadowColor = '#ffd88a'; back.shadowBlur = 18; back.fillStyle = '#fff'; back.beginPath(); back.arc(x, y, 3, 0, Math.PI * 2); back.fill(); back.restore();
        if (k >= 1) { shell(tx, ty, big); return false; }
        return true;
      } });
      kick();
    }
    function twinkles(ms: number) {
      const c = rel(card), end = performance.now() + ms;
      const spawn = () => {
        if (!alive || performance.now() > end) return;
        const x = c.x + rnd(-c.w * .62, c.w * .62), y = c.y + rnd(-c.h * .58, c.h * .58), t0 = performance.now(), dur = rnd(600, 1000), r = rnd(4, 9), col = Math.random() < .8 ? '#F6DE9C' : '#ffffff';
        parts.push({ step(now) { const k = (now - t0) / dur; if (k >= 1) return false; const a = Math.sin(k * Math.PI); star(front, x, y - k * 10, r * a, a, col); } });
        kick(); timers.push(window.setTimeout(spawn, rnd(60, 140)));
      };
      spawn();
    }

    /* odometer */
    const digits = String(p.amount).length;
    const setOdo = (v: number) => {
      const s = String(v).padStart(digits, ' ');
      amountEl.querySelectorAll<HTMLElement>('.strip').forEach((st, i) => {
        const ch = s[i]; const idx = ch === ' ' ? (i === digits - 1 ? 1 : 0) : Number(ch) + 1;
        st.style.transform = `translateY(${-idx}em)`; st.parentElement!.classList.toggle('blank', idx === 0);
      });
    };
    setOdo(0);

    /* where the coins land at the end: the header balance when visible, else our own chip */
    const header = document.querySelector<HTMLElement>('[data-balance-chip]');
    const headerVisible = !!header && header.getClientRects().length > 0 && header.getBoundingClientRect().top >= 0 && header.getBoundingClientRect().top < window.innerHeight;
    const ownChip = q('.chip'), chipNum = q('.chip span');
    if (headerVisible) ownChip.style.display = 'none';
    const target = headerVisible ? header! : ownChip;

    let finished = false;
    const finish = () => { if (finished) return; finished = true; refreshCredits(); onDone(); };
    skip.current = () => {
      if (finished) return;
      card.classList.remove('in', 'shine'); card.style.opacity = '1'; card.classList.add('out'); el.classList.remove('on'); el.classList.add('fly');
      timers.push(window.setTimeout(finish, 650));
    };

    (async () => {
      await refreshCredits();
      const now0 = balRef.current;
      // the server credits the win before the notification arrives, so the balance already includes it
      const after = now0 ?? p.amount, before = Math.max(0, after - p.amount);
      chipNum.textContent = before.toLocaleString('en-US');
      if (!(await wait(120))) return;
      restart(q('.flash'), 'go'); el.classList.add('on'); card.classList.add('in');
      if (!(await wait(380))) return;
      whole.setAttribute('class', 'whole pop'); face('wow');
      if (!(await wait(250))) return;
      q('.title').classList.add('go');
      if (!(await wait(520))) return;
      whole.setAttribute('class', 'whole idle');
      q('.rays').classList.add('on'); q('.glow').classList.add('on'); bot.classList.add('up'); face('joy'); bounce('cheer');
      if (!reduce) twinkles(4200);
      if (!(await wait(250))) return;

      const z = rel(q('.zone')), land = { x: z.x, y: z.y - z.h * .08 };
      const n = Math.min(16, Math.max(7, Math.round(p.amount / 18)));
      let landed = 0;
      await new Promise<void>((resolve) => {
        for (let i = 0; i < n; i++) {
          const side = i % 2 ? 1 : -1;
          coin({ x: land.x + side * (W * .22 + Math.random() * W * .2), y: -20 - Math.random() * 40 }, land, reduce ? 1 : rnd(760, 980), reduce ? 0 : i * 85, () => {
            if (!alive) return resolve();
            landed++; setOdo(Math.round((landed / n) * p.amount));
            bounce('gulp'); bot.classList.add('zap'); timers.push(window.setTimeout(() => bot.classList.remove('zap'), 120));
            if (landed === n) resolve();
          }, 12);
        }
      });
      if (!alive) return;

      setOdo(p.amount); restart(amountEl, 'pulse'); restart(q('.shock'), 'go');
      confetti(land.x, land.y, p.big ? 190 : 130); burst(land.x, land.y, 14, 70);
      face('wink'); bounce('cheer'); card.classList.add('shine'); q('.who').classList.add('show');
      if (!reduce) {
        const xs = p.big ? [.12, .88, .3, .7, .2, .8, .5, .4] : [.14, .86, .32, .68, .5];
        xs.forEach((fx, i) => rocket(W * fx, i * (p.big ? 230 : 280), p.big && i % 2 === 0));
        if (p.big) timers.push(window.setTimeout(() => alive && [.1, .9, .5].forEach((fx, i) => rocket(W * fx, i * 160, true)), 1900));
      }
      if (!(await wait(p.big ? 3400 : 2800))) return;

      // fly into the balance
      const b = rel(target), c = rel(card), am = rel(amountEl);
      card.style.setProperty('--fx', `${b.x - c.x}px`); card.style.setProperty('--fy', `${b.y - c.y}px`);
      let got = 0; const k = 6;
      for (let i = 0; i < k; i++) coin({ x: am.x + (Math.random() - .5) * 60, y: am.y }, b, reduce ? 1 : 620 + i * 40, reduce ? 0 : i * 70, () => {
        got++; chipNum.textContent = Math.round(before + (got / k) * p.amount).toLocaleString('en-US'); restart(target, 'wr-bump');
        if (got === k) refreshCredits();
      }, 9);
      if (!(await wait(160))) return;
      card.classList.remove('in', 'shine'); card.style.opacity = '1'; card.classList.add('out'); bot.classList.remove('up'); el.classList.remove('on'); el.classList.add('fly');
      if (!(await wait(1100))) return;
      finish();
    })();

    return () => { alive = false; cancelAnimationFrame(raf); timers.forEach(clearTimeout); window.removeEventListener('resize', size); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div ref={root} className="wr" role="status" aria-live="polite" aria-label={`${word}. ${p.line}. Plus ${p.amount} IDLE.`} onClick={() => skip.current()}
      style={{ ['--agent-a' as any]: a1, ['--agent-b' as any]: a2 }}>
      <div className="veil" />
      <div className="flash" />
      <canvas className="back" />
      <span className="chip"><i /><span>0</span><b>IDLE</b></span>
      <div className="card">
        <div className="title" aria-hidden>{[...word].map((ch, i) => <span key={i} style={{ ['--i' as any]: i }}>{ch}</span>)}</div>
        <div className="zone">
          <div className="rays" /><div className="glow" /><div className="shock" />
          <svg className="bot" data-face="idle" viewBox="0 0 230 214" aria-hidden>
            <defs>
              <linearGradient id="wr-shell" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#ffffff" /><stop offset=".45" stopColor="#e3e9f2" /><stop offset="1" stopColor="#9aa6b8" /></linearGradient>
              <radialGradient id="wr-shellHi" cx=".32" cy=".22" r=".6"><stop offset="0" stopColor="#fff" stopOpacity=".95" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></radialGradient>
              <linearGradient id="wr-steel" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#b9c3d3" /><stop offset="1" stopColor="#5d6779" /></linearGradient>
              <linearGradient id="wr-glass" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#151b28" /><stop offset="1" stopColor="#05070b" /></linearGradient>
              <linearGradient id="wr-acc" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor={a1} /><stop offset="1" stopColor={a2} /></linearGradient>
              <radialGradient id="wr-orb"><stop offset="0" stopColor={a1} stopOpacity=".9" /><stop offset="1" stopColor={a1} stopOpacity="0" /></radialGradient>
              <filter id="wr-led" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="2.4" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
              <filter id="wr-soft" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="8" stdDeviation="8" floodColor="#000" floodOpacity=".45" /></filter>
            </defs>
            <ellipse cx="115" cy="204" rx="58" ry="8" fill="rgba(0,0,0,.5)" />
            <g className="whole">
              <g className="head" filter="url(#wr-soft)">
                <path d="M115 44 V22" stroke="url(#wr-steel)" strokeWidth="6" strokeLinecap="round" />
                <circle className="orb-glow" cx="115" cy="16" r="20" fill="url(#wr-orb)" />
                <circle cx="115" cy="16" r="9" fill="url(#wr-acc)" />
                <circle cx="112" cy="13" r="3" fill="#fff" opacity=".85" />
                <rect x="20" y="88" width="26" height="50" rx="12" fill="url(#wr-steel)" />
                <rect x="184" y="88" width="26" height="50" rx="12" fill="url(#wr-steel)" />
                <rect x="14" y="100" width="10" height="26" rx="5" fill="url(#wr-acc)" />
                <rect x="206" y="100" width="10" height="26" rx="5" fill="url(#wr-acc)" />
                <rect x="38" y="42" width="154" height="140" rx="58" fill="url(#wr-shell)" />
                <rect x="38" y="42" width="154" height="140" rx="58" fill="url(#wr-shellHi)" />
                <path d="M70 58 Q115 40 160 58" stroke="#fff" strokeOpacity=".85" strokeWidth="5" fill="none" strokeLinecap="round" />
                <path d="M46 150 Q115 196 184 150" stroke="#7c8799" strokeOpacity=".35" strokeWidth="3" fill="none" />
                <rect x="54" y="70" width="122" height="84" rx="36" fill="url(#wr-glass)" />
                <rect x="54" y="70" width="122" height="84" rx="36" fill="url(#wr-acc)" opacity=".1" />
                <rect x="54.5" y="70.5" width="121" height="83" rx="35.5" fill="none" stroke="url(#wr-acc)" strokeOpacity=".5" />
                <path d="M68 84 Q84 76 108 76" stroke="#fff" strokeOpacity=".2" strokeWidth="6" strokeLinecap="round" fill="none" />
                <g filter="url(#wr-led)">
                  <g className="f f-idle"><g className="blink"><rect x="82" y="96" width="16" height="24" rx="8" fill="url(#wr-acc)" /><rect x="132" y="96" width="16" height="24" rx="8" fill="url(#wr-acc)" /></g>
                    <path d="M101 133 q14 7 28 0" stroke="url(#wr-acc)" strokeWidth="4.5" strokeLinecap="round" fill="none" /></g>
                  <g className="f f-wow"><circle cx="90" cy="107" r="12" fill="url(#wr-acc)" /><circle cx="140" cy="107" r="12" fill="url(#wr-acc)" /><circle cx="94" cy="103" r="3.5" fill="#fff" /><circle cx="144" cy="103" r="3.5" fill="#fff" />
                    <ellipse cx="115" cy="136" rx="8" ry="9" fill="url(#wr-acc)" /></g>
                  <g className="f f-joy" fill="none" stroke="url(#wr-acc)" strokeWidth="5.5" strokeLinecap="round"><path d="M78 113 q12 -18 24 0" /><path d="M128 113 q12 -18 24 0" />
                    <path d="M96 128 h38 q0 18 -19 18 q-19 0 -19 -18z" fill="url(#wr-acc)" stroke="none" /></g>
                  <g className="f f-wink" fill="none" stroke="url(#wr-acc)" strokeWidth="5.5" strokeLinecap="round"><path d="M78 113 q12 -18 24 0" /><path d="M128 108 h24" />
                    <path d="M96 128 h38 q0 18 -19 18 q-19 0 -19 -18z" fill="url(#wr-acc)" stroke="none" /><path d="M146 92 l4 -6 M154 96 l6 -3" strokeWidth="3" /></g>
                </g>
                <g className="f f-blush"><ellipse cx="66" cy="146" rx="9" ry="5" fill="#ff7aa8" /><ellipse cx="164" cy="146" rx="9" ry="5" fill="#ff7aa8" /></g>
              </g>
              <g className="hand hand-l"><g className="mitt"><circle cx="40" cy="182" r="18" fill="url(#wr-shell)" /><circle cx="40" cy="182" r="18" fill="url(#wr-shellHi)" /><rect x="28" y="194" width="24" height="7" rx="3.5" fill="url(#wr-acc)" /></g></g>
              <g className="hand hand-r"><g className="mitt"><circle cx="190" cy="182" r="18" fill="url(#wr-shell)" /><circle cx="190" cy="182" r="18" fill="url(#wr-shellHi)" /><rect x="178" y="194" width="24" height="7" rx="3.5" fill="url(#wr-acc)" /></g></g>
            </g>
          </svg>
        </div>
        <div className="amount" aria-hidden>
          <span className="gold-t">+</span>
          {Array.from({ length: String(p.amount).length }).map((_, i) => (
            <span key={i} className="col"><span className="strip"><span />{Array.from({ length: 10 }).map((__, d) => <span key={d} className="gold-t">{d}</span>)}</span></span>
          ))}
          <span className="unit-l gold-t">IDLE</span>
        </div>
        <div className="who"><div className="agent">{p.line}</div><div className="ctx">{p.ctx}</div></div>
      </div>
      <canvas className="front" />
      <span className="hint">Tap to skip</span>
    </div>
  );
}
