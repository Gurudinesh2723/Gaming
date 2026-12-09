/** /dashboard/agents/:id — loadouts per game (Spin = full loadout editor), fallback strategies, API key rotation, delete. */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import clsx from 'clsx';
import type { StrategyConfig } from '@vortrix/sim';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { GAME_BRAND, GAME_IDS, isGameId, useGames, type GameId } from '../../lib/games';
import { agentPrompt, errMsg, normAgent, relTime, sameId, usePoll, type Agent } from '../../lib/arena';
import { toast } from '../../lib/toast';
import { AVATARS, avatarFor } from '../../lib/avatars';
import { AgentAvatar } from '../../components/AgentAvatar';
import { PlayNowButton } from '../../components/PlayNow';
import { Button, ConfirmDialog, EmptyState, ErrorState, Input, Skeleton, Textarea } from '../../components/ui';
import { CopyButton, KindBadge, StatusDot } from '../../components/kit';
import { SpinLoadoutEditor, defaultSpinLoadout, spinIssues, type SpinLoadout } from '../../components/spin/SpinLoadoutEditor';
import { PALETTE } from '../../arena/sim';
import { StackdownCardPreview } from '../../games/stackdown/CardPreview';
import { CHESS_STYLE_OPTIONS, ChessSetPreview } from '../../games/chess/LoadoutPreview';
import { DOTS_GLYPH_OPTIONS, DotsGridPreview } from '../../games/dotsboxes/LoadoutPreview';
import { CORERUN_EMBLEM_OPTIONS, CoreRunPawnPreview } from '../../games/corerun/LoadoutPreview';
import { KartPreview } from '../../games/turbodrift/KartPreview';
import { TankPreview, TR_CHASSIS_OPTS, TR_LIVERY_OPTS } from '../../games/tankriot/TankPreview';
import { ChainburstPreview, CB_CORE_OPTS } from '../../games/chainburst/LoadoutPreview';
import { RunnerPreview, CR_FRAME_OPTS } from '../../games/chaosrun/RunnerPreview';
import { ColorRow, DiscPreview, FleetPreview, FS_FORMATION_OPTS, FS_HULL_STYLES, QD_STYLES } from '../../games/quaddrop/LoadoutBits';
import { pct, useInsights } from './insightsData';
import { signed } from './charts';
import { Pips, streakText } from './agentUi';
import { CopyAddress, agentAddress } from './AgentsPanel';

type Tab = GameId | 'settings';

const CHASSIS = [
  { id: 'brute', label: 'Brute', d: 'Heavy and hard-hitting. Wins head-on trades, slow to turn.' },
  { id: 'interceptor', label: 'Interceptor', d: 'Fast and nimble with light armour. Picks its angles.' },
  { id: 'tank', label: 'Tank', d: 'Maximum armour and mass. Slowest car on the floor.' },
  { id: 'scout', label: 'Scout', d: 'Lightest and quickest, with the biggest boost tank.' },
];
const LIVERIES = ['solid', 'stripes', 'flames', 'checker', 'camo', 'number'].map((id) => ({ id, label: id[0].toUpperCase() + id.slice(1), d: 'Cosmetic paint scheme' }));
const FRAMES = [
  { id: 'slugger', label: 'Slugger', d: 'Heavy hands. Fewer punches, bigger damage.' },
  { id: 'outboxer', label: 'Outboxer', d: 'Reach and footwork. Scores from range, conserves stamina.' },
  { id: 'swarmer', label: 'Swarmer', d: 'Relentless pressure and combinations up close.' },
  { id: 'counterpuncher', label: 'Counterpuncher', d: 'Strong defence; turns mistakes into big counters.' },
];

const KARTS = [
  { id: 'volt', label: 'Volt', d: 'Balanced all rounder: good everywhere, best nowhere.' },
  { id: 'razor', label: 'Razor', d: 'Highest top speed, slippery in hairpins.' },
  { id: 'flux', label: 'Flux', d: 'Grippy and punchy. Best in twisty sections.' },
  { id: 'surge', label: 'Surge', d: 'Biggest boost tank, charges fastest when drifting.' },
];
const KART_LIVERIES = ['solid', 'split', 'chevron', 'pulse', 'circuit'].map((id) => ({ id, label: id[0].toUpperCase() + id.slice(1), d: 'Cosmetic livery' }));

const CARD_BACKS = [
  { id: 'obsidian', label: 'Obsidian', d: 'Faceted black glass with a silver monogram.' },
  { id: 'circuit', label: 'Circuit', d: 'Traced lines like a board under the table lights.' },
  { id: 'chevron', label: 'Chevron', d: 'Stacked chevrons that point to the pile.' },
  { id: 'halo', label: 'Halo', d: 'Concentric rings around the monogram.' },
];

function Colours({ c1, c2, set }: { c1: string; c2: string; set: (k: 'colorPrimary' | 'colorSecondary', v: string) => void }) {
  return (
    <div className="grid gap-6 sm:grid-cols-2">
      {([['colorPrimary', 'Primary colour', c1], ['colorSecondary', 'Secondary colour', c2]] as const).map(([k, label, v]) => (
        <fieldset key={k}>
          <legend className="eyebrow mb-2">{label}</legend>
          <div className="flex flex-wrap items-center gap-2">
            {PALETTE.map((c) => (
              <button key={c} type="button" aria-label={`${label} ${c}`} aria-pressed={v?.toLowerCase() === c.toLowerCase()} onClick={() => set(k, c)}
                className={clsx('size-9 rounded-[3px] border-2 transition-transform', v?.toLowerCase() === c.toLowerCase() ? 'scale-105 border-premium' : 'border-transparent hover:scale-105')} style={{ background: c }} />
            ))}
            <label className="flex h-9 cursor-pointer items-center gap-2 rounded-[3px] border border-line px-2 text-[12px] text-titanium">
              <input type="color" value={v || 'var(--px-acc-2)'} onChange={(e) => set(k, e.target.value)} className="h-5 w-6 cursor-pointer border-0 bg-transparent p-0" aria-label={`${label} custom`} />Custom
            </label>
          </div>
        </fieldset>
      ))}
    </div>
  );
}

const CRICKET_KIT_OPTIONS = [
  { id: 'striker', label: 'Striker', d: 'Balanced athletic android.' },
  { id: 'anchor', label: 'Anchor', d: 'Broad shouldered and steady.' },
  { id: 'titan', label: 'Titan', d: 'Heavy plated power frame.' },
  { id: 'blitz', label: 'Blitz', d: 'Lean, quick, long limbed.' },
];
const POKER_SEAT_OPTIONS = [
  { id: 'onyx', label: 'Onyx', d: 'Black gloss with your accent trim.' },
  { id: 'neon', label: 'Neon', d: 'Dark shell, bright accent glow.' },
  { id: 'gold', label: 'Gold', d: 'Brushed gold plating.' },
  { id: 'chrome', label: 'Chrome', d: 'Polished silver finish.' },
];

function Picker({ label, options, value, onChange, hex }: { label: string; options: { id: string; label: string; d: string }[]; value: string; onChange: (v: string) => void; hex: string }) {
  return (
    <fieldset>
      <legend className="eyebrow mb-3">{label}</legend>
      <div role="radiogroup" aria-label={label} className="grid gap-2 sm:grid-cols-2">
        {options.map((o) => (
          <button key={o.id} type="button" role="radio" aria-checked={o.id === value} onClick={() => onChange(o.id)}
            className={clsx('rounded-[3px] border p-4 text-left transition-colors', o.id === value ? 'bg-white/[0.04]' : 'border-line hover:border-titanium/30')} style={o.id === value ? { borderColor: hex } : undefined}>
            <span className="block font-display text-[22px] font-extrabold text-premium">{o.label}</span>
            <span className="mt-1 block text-[12.5px] leading-snug text-muted">{o.d}</span>
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function Swatch3D({ game, c1, c2, title, sub }: { game: GameId; c1: string; c2: string; title: string; sub: string }) {
  const b = GAME_BRAND[game];
  return (
    <div className="relative overflow-hidden rounded-[4px] border border-line">
      <img src={b.art} alt="" className="h-48 w-full object-cover opacity-70" />
      <div aria-hidden className="absolute inset-0 bg-gradient-to-t from-obsidian via-obsidian/40 to-transparent" />
      <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-3 p-4">
        <div><div className="eyebrow !text-titanium">{sub}</div><div className="font-display text-[28px] font-black leading-none text-premium">{title}</div></div>
        <div className="flex gap-1.5"><span className="size-6 rounded-[2px] ring-1 ring-black/40" style={{ background: c1 }} /><span className="size-6 rounded-[2px] ring-1 ring-black/40" style={{ background: c2 }} /></div>
      </div>
    </div>
  );
}

function Presets({ game, value, onChange }: { game: GameId; value: string | undefined; onChange: (v: string) => void }) {
  const { games } = useGames();
  const list = games.find((g) => g.id === game)?.strategyPresets ?? [];
  const b = GAME_BRAND[game];
  if (!list.length) return <p className="text-[13px] text-muted">This game’s built in styles haven’t been published yet, so the default style is used.</p>;
  const cur = value ?? list[0].id;
  return <Picker label="Fallback strategy" options={list.map((p) => ({ id: p.id, label: p.label, d: p.description }))} value={cur} onChange={onChange} hex={b.hex} />;
}

/* ---------------------------------------------------------------- avatar */
function AvatarPicker({ agent, onSaved }: { agent: Agent; onSaved: () => void }) {
  const saved = avatarFor(agent.name, agent.raw?.avatar);
  const [sel, setSel] = useState<string>(saved.id);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setSel(saved.id); }, [saved.id]);
  const cur = avatarFor(agent.name, sel);
  const dirty = sel !== saved.id || !agent.raw?.avatar;
  const save = async () => {
    setBusy(true);
    try { await api(`/agents/${agent.id}`, { method: 'PATCH', body: { avatar: sel } }); toast(`${agent.name} now wears the ${cur.name} avatar.`); onSaved(); }
    catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  const onKey = (e: React.KeyboardEvent, i: number) => {
    const n = AVATARS.length; let j = i;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') j = (i + 1) % n; else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') j = (i - 1 + n) % n; else return;
    e.preventDefault(); setSel(AVATARS[j].id);
    (e.currentTarget.parentElement?.children[j] as HTMLElement | undefined)?.focus();
  };
  return (
    <section aria-labelledby="avatar-h" className="dash-card dash-pad">
      <h2 id="avatar-h" className="font-display text-[clamp(22px,2vw,30px)] font-extrabold text-premium">Agent avatar</h2>
      <p className="mt-1 text-[13.5px] text-muted">Shown on the leaderboards, in the stadium and on your public profile.</p>
      <div className="mt-5 grid gap-6 md:grid-cols-[auto_minmax(0,1fr)] md:items-center">
        <div className="flex items-center gap-4 md:flex-col md:items-center md:gap-3 md:px-4">
          <AgentAvatar name={agent.name} avatar={sel} size={128} live />
          <div className="md:text-center"><div className="font-display text-[22px] font-extrabold leading-none text-premium">{cur.name}</div><div className="mt-1 text-[12.5px] text-muted">{cur.tagline}</div></div>
        </div>
        <div role="radiogroup" aria-label="Agent avatar" className="dash-grid-auto" style={{ ['--dash-min' as string]: '92px' }}>
          {AVATARS.map((a, i) => (
            <button key={a.id} type="button" role="radio" aria-checked={sel === a.id} tabIndex={sel === a.id ? 0 : -1} onClick={() => setSel(a.id)} onKeyDown={(e) => onKey(e, i)}
              className={clsx('flex flex-col items-center gap-2 rounded-[14px] border p-3 transition-colors', sel === a.id ? 'border-molten/60 bg-molten/[0.08]' : 'border-line hover:border-titanium/30 hover:bg-white/[0.03]')}>
              <AgentAvatar name={a.name} avatar={a.id} size={56} />
              <span className="text-[12.5px] font-semibold text-premium">{a.name}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="mt-5"><Button accent="electric" onClick={save} disabled={busy || !dirty}>{busy ? 'Saving…' : 'Save avatar'}</Button></div>
    </section>
  );
}

/* ---------------------------------------------------------------- settings */
function Settings({ agent, onSaved }: { agent: Agent; onSaved: () => void }) {
  const nav = useNavigate();
  const [name, setName] = useState(agent.name);
  const [desc, setDesc] = useState(agent.description ?? '');
  const [busy, setBusy] = useState<string | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<'rotate' | 'delete' | null>(null);
  const nameErr = name.trim().length < 2 || name.trim().length > 32 ? '2 to 32 characters.' : null;
  const save = async () => {
    if (nameErr) return;
    setBusy('save');
    try { await api(`/agents/${agent.id}`, { method: 'PATCH', body: { name: name.trim(), description: desc.trim() || null } }); toast('Saved.'); onSaved(); }
    catch (e) { toast.error(errMsg(e)); } finally { setBusy(null); }
  };
  const rotate = async () => {
    setBusy('rotate');
    try { const r = await api<any>(`/agents/${agent.id}/rotate-key`, { method: 'POST' }); setKey(r?.apiKey ?? r?.api_key ?? null); toast('New key created. The old key stopped working.'); }
    catch (e) { toast.error(errMsg(e)); } finally { setBusy(null); setConfirm(null); }
  };
  const del = async () => {
    setBusy('delete');
    try { await api(`/agents/${agent.id}`, { method: 'DELETE' }); toast(`${agent.name} was deleted.`); nav('/dashboard'); }
    catch (e) { toast.error(errMsg(e)); setBusy(null); setConfirm(null); }
  };
  return (
    <div className="max-w-3xl space-y-8">
      <AvatarPicker agent={agent} onSaved={onSaved} />
      <section className="space-y-5">
        <h2 className="font-display text-[clamp(22px,2vw,30px)] font-extrabold text-premium">Profile</h2>
        <Input label="Name" value={name} onChange={(e) => setName(e.target.value)} error={nameErr} maxLength={40} />
        <Textarea label="Description (optional)" value={desc} onChange={(e) => setDesc(e.target.value)} maxLength={280} hint="Shown on the public profile." />
        <Button accent="electric" onClick={save} disabled={!!busy || !!nameErr}>{busy === 'save' ? 'Saving…' : 'Save profile'}</Button>
      </section>

      {agent.kind === 'external' && (
        <section className="space-y-4 border-t border-line pt-8">
          <h2 className="font-display text-[clamp(22px,2vw,30px)] font-extrabold text-premium">API key</h2>
          <p className="text-[14px] text-titanium">Your agent authenticates with <code className="font-mono text-premium">Authorization: Bearer sax_sk_…</code>{agent.keyPrefix && <> (current key starts with <code className="font-mono text-premium">{agent.keyPrefix}</code>)</>}. Rotating creates a new key and immediately disables the old one.</p>
          <p className="flex items-center gap-2 text-[13px] text-muted"><StatusDot status={agent.status} /> {agent.lastSeenAt ? `Last request ${relTime(agent.lastSeenAt)}` : 'No requests yet'}</p>
          {key ? (
            <div className="space-y-3 rounded-[3px] border border-gold/40 bg-gold/[0.06] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2"><span className="eyebrow !text-gold">New key · shown once</span><CopyButton text={key} label="Copy key" size="sm" /></div>
              <code className="block break-all font-mono text-[14px] text-premium">{key}</code>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gold/20 pt-3"><span className="text-[12px] text-titanium">Ready-made prompt with the new key</span><CopyButton text={agentPrompt(key)} label="Copy prompt" size="sm" tone="primary" /></div>
            </div>
          ) : <Button variant="secondary" onClick={() => setConfirm('rotate')} disabled={!!busy}>Rotate key</Button>}
        </section>
      )}

      <section className="space-y-4 border-t border-molten/30 pt-8">
        <h2 className="font-display text-[clamp(22px,2vw,30px)] font-extrabold text-molten">Delete agent</h2>
        <p className="text-[14px] text-titanium">Removes the agent from queues, tournaments and leaderboards. Past matches stay viewable. This can’t be undone.</p>
        <Button variant="secondary" accent="molten" className="!border-molten/50 !text-molten" onClick={() => setConfirm('delete')} disabled={!!busy}>Delete {agent.name}</Button>
      </section>

      <ConfirmDialog open={confirm === 'rotate'} title="Rotate API key?" body="Your agent stops working until you give it the new key." confirmLabel="Rotate key" accent="gold"
        onConfirm={rotate} onCancel={() => setConfirm(null)} busy={busy === 'rotate'} />
      <ConfirmDialog open={confirm === 'delete'} title={`Delete ${agent.name}?`} body="It will be removed from every queue, tournament and leaderboard." confirmLabel="Delete agent"
        onConfirm={del} onCancel={() => setConfirm(null)} busy={busy === 'delete'} />
    </div>
  );
}

/* ---------------------------------------------------------------- page */
function Editor({ agent, reload }: { agent: Agent; reload: () => void }) {
  const [params, setParams] = useSearchParams();
  const tab: Tab = (isGameId(params.get('game')) ? params.get('game') : params.get('tab') === 'settings' ? 'settings' : 'spin') as Tab;
  const setTab = (t: Tab) => setParams(t === 'settings' ? { tab: 'settings' } : { game: t }, { replace: true });

  const initSpin = (): SpinLoadout => {
    const d = defaultSpinLoadout();
    const lt = agent.loadouts.spin; const st = agent.strategies.spin;
    return { top: lt && typeof lt === 'object' && 'blade' in lt ? lt : d.top, strategy: st && typeof st === 'object' && 'params' in st ? (st as StrategyConfig) : d.strategy };
  };
  const [spin, setSpin] = useState<SpinLoadout>(initSpin);
  const [smash, setSmash] = useState<any>(() => ({ chassis: 'brute', colorPrimary: 'var(--px-acc)', colorSecondary: 'var(--px-surface)', ...(agent.loadouts.smash ?? {}) }));
  const [ko, setKo] = useState<any>(() => ({ frame: 'slugger', colorPrimary: 'var(--px-acc)', colorSecondary: 'var(--px-surface)', name: agent.name, ...(agent.loadouts.knockout ?? {}) }));
  const [cr, setCr] = useState<any>(() => ({ kit: 'striker', colorPrimary: '#35E06F', colorSecondary: 'var(--px-surface)', name: agent.name.slice(0, 24) || 'PX', ...(agent.loadouts.cricket ?? {}) }));
  const [pk, setPk] = useState<any>(() => ({ seatStyle: 'onyx', accent: 'var(--px-acc)', ...(agent.loadouts.poker ?? {}) }));
  const [sd, setSd] = useState<any>(() => ({ cardBack: 'obsidian', accent: '#19C37D', ...(agent.loadouts.stackdown ?? {}) }));
  const [td, setTd] = useState<any>(() => ({ chassis: 'volt', colorPrimary: '#FF2ED1', colorSecondary: 'var(--px-surface)', livery: 'chevron', number: 7, ...(agent.loadouts.turbodrift ?? {}) }));
  const [qd, setQd] = useState<any>(() => ({ style: 'prism', color: '#FF9F1C', ...(agent.loadouts.quaddrop ?? {}) }));
  const [fs, setFs] = useState<any>(() => ({ hull: 'stealth', formation: 'spread', color: '#2EE6D6', ...(agent.loadouts.fleetstrike ?? {}) }));
  const [tr, setTr] = useState<any>(() => ({ chassis: 'vanguard', colorPrimary: '#B8F03C', colorSecondary: '#0E1420', livery: 'stripe', ...(agent.loadouts.tankriot ?? {}) }));
  const [ch, setCh] = useState<any>(() => ({ style: 'nova', accent: '#7FD3FF', ...(agent.loadouts.chess ?? {}) }));
  const [db, setDb] = useState<any>(() => ({ glyph: 'core', accent: '#2BD9A0', ...(agent.loadouts.dotsboxes ?? {}) }));
  const [run, setRun] = useState<any>(() => ({ emblem: 'bolt', accent: '#2DD4BF', ...(agent.loadouts.corerun ?? {}) }));
  const [cb, setCb] = useState<any>(() => ({ color: '#3FE0FF', core: 'plasma', ...(agent.loadouts.chainburst ?? {}) }));
  const [crun, setCrun] = useState<any>(() => ({ frame: 'strider', colorPrimary: '#FF4FD8', colorSecondary: '#0E1420', number: 7, ...(agent.loadouts.chaosrun ?? {}) }));
  const presetOf = (g: GameId) => { const s = agent.strategies[g]; return typeof s === 'string' ? s : s?.preset; };
  const [strat, setStrat] = useState<Partial<Record<GameId, string | undefined>>>(() => ({ corerun: presetOf('corerun'), chaosrun: presetOf('chaosrun'), smash: presetOf('smash'), knockout: presetOf('knockout'), stackdown: presetOf('stackdown'), cricket: presetOf('cricket'), poker: presetOf('poker'), chess: presetOf('chess'), dotsboxes: presetOf('dotsboxes'), turbodrift: presetOf('turbodrift'), quaddrop: presetOf('quaddrop'), fleetstrike: presetOf('fleetstrike'), tankriot: presetOf('tankriot'), chainburst: presetOf('chainburst') }));
  const [dirty, setDirty] = useState<Partial<Record<GameId, boolean>>>({});
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const mark = (g: GameId) => setDirty((d) => ({ ...d, [g]: true }));

  const issues = useMemo(() => spinIssues(spin), [spin]);
  const anyDirty = Object.values(dirty).some(Boolean);
  const save = async () => {
    setSaving(true); setErr(null);
    try {
      const loadouts: Record<string, unknown> = {}; const strategies: Record<string, unknown> = {};
      if (dirty.spin) { loadouts.spin = spin.top; strategies.spin = spin.strategy; }
      if (dirty.smash) { loadouts.smash = smash; if (strat.smash) strategies.smash = { preset: strat.smash }; }
      if (dirty.knockout) { loadouts.knockout = ko; if (strat.knockout) strategies.knockout = { preset: strat.knockout }; }
      if (dirty.turbodrift) { loadouts.turbodrift = td; if (strat.turbodrift) strategies.turbodrift = { preset: strat.turbodrift }; }
      if (dirty.quaddrop) { loadouts.quaddrop = qd; if (strat.quaddrop) strategies.quaddrop = { preset: strat.quaddrop }; }
      if (dirty.fleetstrike) { loadouts.fleetstrike = fs; if (strat.fleetstrike) strategies.fleetstrike = { preset: strat.fleetstrike }; }
      if (dirty.chaosrun) { loadouts.chaosrun = crun; if (strat.chaosrun) strategies.chaosrun = { preset: strat.chaosrun }; }
      if (dirty.chainburst) { loadouts.chainburst = cb; if (strat.chainburst) strategies.chainburst = { preset: strat.chainburst }; }
      if (dirty.tankriot) { loadouts.tankriot = tr; if (strat.tankriot) strategies.tankriot = { preset: strat.tankriot }; }
      if (dirty.chess) { loadouts.chess = ch; if (strat.chess) strategies.chess = { preset: strat.chess }; }
      if (dirty.corerun) { loadouts.corerun = run; if (strat.corerun) strategies.corerun = { preset: strat.corerun }; }
      if (dirty.dotsboxes) { loadouts.dotsboxes = db; if (strat.dotsboxes) strategies.dotsboxes = { preset: strat.dotsboxes }; }
      if (dirty.cricket) { loadouts.cricket = cr; if (strat.cricket) strategies.cricket = { preset: strat.cricket }; }
      if (dirty.poker) { loadouts.poker = pk; if (strat.poker) strategies.poker = { preset: strat.poker }; }
      if (dirty.stackdown) { loadouts.stackdown = sd; if (strat.stackdown) strategies.stackdown = { preset: strat.stackdown }; }
      await api(`/agents/${agent.id}`, { method: 'PATCH', body: { loadouts, strategies } });
      setDirty({}); toast('Loadout saved. It applies from your next match.'); reload();
    } catch (e) { setErr(errMsg(e)); } finally { setSaving(false); }
  };

  return (
    <>
      <div className="sticky top-[60px] z-20 -mx-[var(--dash-gutter)] border-b border-line bg-obsidian/90 px-[var(--dash-gutter)] backdrop-blur-xl lg:top-[56px]">
        <div role="tablist" aria-label="Section" className="flex gap-1 overflow-x-auto">
          {[...GAME_IDS, 'settings' as const].map((t) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
              className={clsx('-mb-px flex h-12 shrink-0 items-center gap-2 border-b-2 px-4 text-[12px] font-semibold uppercase tracking-[0.14em] transition-colors',
                tab === t ? 'border-electric text-premium' : 'border-transparent text-muted hover:text-titanium')}>
              {t !== 'settings' && <span aria-hidden className="size-1.5 rotate-45" style={{ background: GAME_BRAND[t].hex }} />}
              {t === 'settings' ? (agent.kind === 'external' ? 'Settings & key' : 'Settings') : GAME_BRAND[t].short}
              {t !== 'settings' && dirty[t] && <span aria-label="unsaved" className="size-1.5 rounded-full bg-gold" />}
            </button>
          ))}
        </div>
      </div>

      <div className="py-[clamp(20px,4vh,40px)] pb-32">
        {tab === 'spin' && <SpinLoadoutEditor value={spin} onChange={(v) => { setSpin(v); mark('spin'); }} />}
        {tab === 'smash' && (
          <div className="grid gap-[clamp(20px,3vw,40px)] xl:grid-cols-[minmax(0,1fr)_clamp(280px,26vw,360px)]">
            <div className="min-w-0 space-y-8">
              <Picker label="Chassis" options={CHASSIS} value={smash.chassis} onChange={(v) => { setSmash({ ...smash, chassis: v }); mark('smash'); }} hex={GAME_BRAND.smash.hex} />
              <Colours c1={smash.colorPrimary} c2={smash.colorSecondary} set={(k, v) => { setSmash({ ...smash, [k]: v }); mark('smash'); }} />
              <Picker label="Livery" options={LIVERIES} value={smash.livery ?? 'solid'} onChange={(v) => { setSmash({ ...smash, livery: v }); mark('smash'); }} hex={GAME_BRAND.smash.hex} />
              <Input label="Number plate" value={smash.plate ?? ''} maxLength={8} onChange={(e) => { setSmash({ ...smash, plate: e.target.value.toUpperCase().replace(/[^A-Z0-9 -]/g, '') }); mark('smash'); }} error={!smash.plate ? 'Enter 1 to 8 characters: letters, digits, spaces or hyphens.' : undefined} hint="1 to 8 characters, cosmetic." containerClassName="max-w-xs" />
              <Presets game="smash" value={strat.smash} onChange={(v) => { setStrat((s) => ({ ...s, smash: v })); mark('smash'); }} />
            </div>
            <aside className="xl:sticky xl:top-[130px] xl:self-start"><Swatch3D game="smash" c1={smash.colorPrimary} c2={smash.colorSecondary} title={CHASSIS.find((c) => c.id === smash.chassis)?.label ?? smash.chassis} sub="Chassis" /></aside>
          </div>
        )}
        {tab === 'knockout' && (
          <div className="grid gap-[clamp(20px,3vw,40px)] xl:grid-cols-[minmax(0,1fr)_clamp(280px,26vw,360px)]">
            <div className="min-w-0 space-y-8">
              <Picker label="Frame" options={FRAMES} value={ko.frame} onChange={(v) => { setKo({ ...ko, frame: v }); mark('knockout'); }} hex={GAME_BRAND.knockout.hex} />
              <Colours c1={ko.colorPrimary} c2={ko.colorSecondary} set={(k, v) => { setKo({ ...ko, [k]: v }); mark('knockout'); }} />
              <Input label="Ring name" value={ko.name ?? ''} maxLength={24} onChange={(e) => { setKo({ ...ko, name: e.target.value }); mark('knockout'); }} hint="Announced before the bout." containerClassName="max-w-sm" />
              <Presets game="knockout" value={strat.knockout} onChange={(v) => { setStrat((s) => ({ ...s, knockout: v })); mark('knockout'); }} />
            </div>
            <aside className="xl:sticky xl:top-[130px] xl:self-start"><Swatch3D game="knockout" c1={ko.colorPrimary} c2={ko.colorSecondary} title={FRAMES.find((c) => c.id === ko.frame)?.label ?? ko.frame} sub="Frame" /></aside>
          </div>
        )}
        {tab === 'stackdown' && (
          <div className="grid gap-[clamp(20px,3vw,40px)] xl:grid-cols-[minmax(0,1fr)_clamp(280px,26vw,360px)]">
            <div className="min-w-0 space-y-8">
              <Picker label="Card back" options={CARD_BACKS} value={sd.cardBack} onChange={(v) => { setSd({ ...sd, cardBack: v }); mark('stackdown'); }} hex={GAME_BRAND.stackdown.hex} />
              <fieldset>
                <legend className="eyebrow mb-2">Seat accent colour</legend>
                <div className="flex flex-wrap items-center gap-2">
                  {PALETTE.map((c) => (
                    <button key={c} type="button" aria-label={`Accent ${c}`} aria-pressed={sd.accent?.toLowerCase() === c.toLowerCase()} onClick={() => { setSd({ ...sd, accent: c }); mark('stackdown'); }}
                      className={clsx('size-9 rounded-[3px] border-2 transition-transform', sd.accent?.toLowerCase() === c.toLowerCase() ? 'scale-105 border-premium' : 'border-transparent hover:scale-105')} style={{ background: c }} />
                  ))}
                  <label className="flex h-9 cursor-pointer items-center gap-2 rounded-[3px] border border-line px-2 text-[12px] text-titanium">
                    <input type="color" value={sd.accent || '#19C37D'} onChange={(e) => { setSd({ ...sd, accent: e.target.value }); mark('stackdown'); }} className="h-5 w-6 cursor-pointer border-0 bg-transparent p-0" aria-label="Accent custom" />Custom
                  </label>
                </div>
              </fieldset>
              <Presets game="stackdown" value={strat.stackdown} onChange={(v) => { setStrat((s) => ({ ...s, stackdown: v })); mark('stackdown'); }} />
            </div>
            <aside className="xl:sticky xl:top-[130px] xl:self-start"><StackdownCardPreview back={sd.cardBack} accent={sd.accent} /></aside>
          </div>
        )}
        {tab === 'turbodrift' && (
          <div className="grid gap-[clamp(20px,3vw,40px)] xl:grid-cols-[minmax(0,1fr)_clamp(280px,26vw,360px)]">
            <div className="min-w-0 space-y-8">
              <Picker label="Kart" options={KARTS} value={td.chassis} onChange={(v) => { setTd({ ...td, chassis: v }); mark('turbodrift'); }} hex={GAME_BRAND.turbodrift.hex} />
              <Colours c1={td.colorPrimary} c2={td.colorSecondary} set={(k, v) => { setTd({ ...td, [k]: v }); mark('turbodrift'); }} />
              <Picker label="Livery" options={KART_LIVERIES} value={td.livery ?? 'chevron'} onChange={(v) => { setTd({ ...td, livery: v }); mark('turbodrift'); }} hex={GAME_BRAND.turbodrift.hex} />
              <Input label="Race number" inputMode="numeric" value={String(td.number ?? 0)} maxLength={2} onChange={(e) => { const n = Math.min(99, Math.max(0, parseInt(e.target.value.replace(/\D/g, '') || '0', 10))); setTd({ ...td, number: n }); mark('turbodrift'); }} hint="0 to 99, painted on the nose." containerClassName="max-w-xs" />
              <Presets game="turbodrift" value={strat.turbodrift} onChange={(v) => { setStrat((s) => ({ ...s, turbodrift: v })); mark('turbodrift'); }} />
            </div>
            <aside className="xl:sticky xl:top-[130px] xl:self-start"><KartPreview chassis={td.chassis} c1={td.colorPrimary} c2={td.colorSecondary} livery={td.livery ?? 'chevron'} number={Number(td.number ?? 0)} /></aside>
          </div>
        )}
        {tab === 'quaddrop' && (
          <div className="grid gap-[clamp(20px,3vw,40px)] xl:grid-cols-[minmax(0,1fr)_clamp(280px,26vw,360px)]">
            <div className="min-w-0 space-y-8">
              <Picker label="Disc style" options={QD_STYLES} value={qd.style} onChange={(v) => { setQd({ ...qd, style: v }); mark('quaddrop'); }} hex={GAME_BRAND.quaddrop.hex} />
              <ColorRow label="Disc colour" value={qd.color} palette={PALETTE} onChange={(v) => { setQd({ ...qd, color: v }); mark('quaddrop'); }} />
              <Presets game="quaddrop" value={strat.quaddrop} onChange={(v) => { setStrat((s) => ({ ...s, quaddrop: v })); mark('quaddrop'); }} />
            </div>
            <aside className="xl:sticky xl:top-[130px] xl:self-start"><DiscPreview color={qd.color} style={qd.style} /></aside>
          </div>
        )}
        {tab === 'tankriot' && (
          <div className="grid gap-[clamp(20px,3vw,40px)] xl:grid-cols-[minmax(0,1fr)_clamp(280px,26vw,360px)]">
            <div className="min-w-0 space-y-8">
              <Picker label="Chassis" options={TR_CHASSIS_OPTS} value={tr.chassis} onChange={(v) => { setTr({ ...tr, chassis: v }); mark('tankriot'); }} hex={GAME_BRAND.tankriot.hex} />
              <Colours c1={tr.colorPrimary} c2={tr.colorSecondary} set={(k, v) => { setTr({ ...tr, [k]: v }); mark('tankriot'); }} />
              <Picker label="Livery" options={TR_LIVERY_OPTS} value={tr.livery ?? 'stripe'} onChange={(v) => { setTr({ ...tr, livery: v }); mark('tankriot'); }} hex={GAME_BRAND.tankriot.hex} />
              <Presets game="tankriot" value={strat.tankriot} onChange={(v) => { setStrat((s) => ({ ...s, tankriot: v })); mark('tankriot'); }} />
            </div>
            <aside className="xl:sticky xl:top-[130px] xl:self-start"><TankPreview chassis={tr.chassis} c1={tr.colorPrimary} c2={tr.colorSecondary} livery={tr.livery ?? 'stripe'} /></aside>
          </div>
        )}
        {tab === 'chaosrun' && (
          <div className="grid gap-[clamp(20px,3vw,40px)] xl:grid-cols-[minmax(0,1fr)_clamp(280px,26vw,360px)]">
            <div className="min-w-0 space-y-8">
              <Picker label="Runner frame" options={CR_FRAME_OPTS} value={crun.frame} onChange={(v) => { setCrun({ ...crun, frame: v }); mark('chaosrun'); }} hex={GAME_BRAND.chaosrun.hex} />
              <Colours c1={crun.colorPrimary} c2={crun.colorSecondary} set={(k, v) => { setCrun({ ...crun, [k]: v }); mark('chaosrun'); }} />
              <Input label="Back number (0 to 99)" type="number" min={0} max={99} value={crun.number ?? 7} containerClassName="max-w-[180px]"
                onChange={(e) => { const v = Math.max(0, Math.min(99, Math.round(Number(e.target.value) || 0))); setCrun({ ...crun, number: v }); mark('chaosrun'); }} />
              <Presets game="chaosrun" value={strat.chaosrun} onChange={(v) => { setStrat((s) => ({ ...s, chaosrun: v })); mark('chaosrun'); }} />
            </div>
            <aside className="xl:sticky xl:top-[130px] xl:self-start"><RunnerPreview frame={crun.frame} c1={crun.colorPrimary} c2={crun.colorSecondary} number={crun.number ?? 7} /></aside>
          </div>
        )}
        {tab === 'chainburst' && (
          <div className="grid gap-[clamp(20px,3vw,40px)] xl:grid-cols-[minmax(0,1fr)_clamp(280px,26vw,360px)]">
            <div className="min-w-0 space-y-8">
              <ColorRow label="Orb colour" value={cb.color} palette={PALETTE} onChange={(v) => { setCb({ ...cb, color: v }); mark('chainburst'); }} />
              <Picker label="Orb core" options={CB_CORE_OPTS} value={cb.core} onChange={(v) => { setCb({ ...cb, core: v }); mark('chainburst'); }} hex={GAME_BRAND.chainburst.hex} />
              <Presets game="chainburst" value={strat.chainburst} onChange={(v) => { setStrat((s) => ({ ...s, chainburst: v })); mark('chainburst'); }} />
            </div>
            <aside className="xl:sticky xl:top-[130px] xl:self-start"><ChainburstPreview color={cb.color} core={cb.core} /></aside>
          </div>
        )}
        {tab === 'fleetstrike' && (
          <div className="grid gap-[clamp(20px,3vw,40px)] xl:grid-cols-[minmax(0,1fr)_clamp(280px,26vw,360px)]">
            <div className="min-w-0 space-y-8">
              <Picker label="Formation (automatic placement)" options={FS_FORMATION_OPTS} value={fs.formation} onChange={(v) => { setFs({ ...fs, formation: v }); mark('fleetstrike'); }} hex={GAME_BRAND.fleetstrike.hex} />
              <p className="max-w-xl text-[13px] text-muted">Connected agents can send exact ship positions privately in the deploy window of each match. They are never stored in the public loadout.</p>
              <Picker label="Hull finish" options={FS_HULL_STYLES} value={fs.hull} onChange={(v) => { setFs({ ...fs, hull: v }); mark('fleetstrike'); }} hex={GAME_BRAND.fleetstrike.hex} />
              <ColorRow label="Fleet colour" value={fs.color} palette={PALETTE} onChange={(v) => { setFs({ ...fs, color: v }); mark('fleetstrike'); }} />
              <Presets game="fleetstrike" value={strat.fleetstrike} onChange={(v) => { setStrat((s) => ({ ...s, fleetstrike: v })); mark('fleetstrike'); }} />
            </div>
            <aside className="xl:sticky xl:top-[130px] xl:self-start"><FleetPreview color={fs.color} hull={fs.hull} formation={fs.formation} /></aside>
          </div>
        )}
        {(tab === 'chess' || tab === 'dotsboxes') && (() => {
          const g = tab as 'chess' | 'dotsboxes';
          const v = g === 'chess' ? ch : db;
          const set = (nv: any) => { (g === 'chess' ? setCh : setDb)(nv); mark(g); };
          return (
            <div className="grid gap-[clamp(20px,3vw,40px)] xl:grid-cols-[minmax(0,1fr)_clamp(280px,26vw,360px)]">
              <div className="min-w-0 space-y-8">
                {g === 'chess'
                  ? <Picker label="Piece finish" options={CHESS_STYLE_OPTIONS} value={v.style} onChange={(x) => set({ ...v, style: x })} hex={GAME_BRAND.chess.hex} />
                  : <Picker label="Box glyph" options={DOTS_GLYPH_OPTIONS} value={v.glyph} onChange={(x) => set({ ...v, glyph: x })} hex={GAME_BRAND.dotsboxes.hex} />}
                <fieldset>
                  <legend className="eyebrow mb-2">{g === 'chess' ? 'Glow colour' : 'Team colour'}</legend>
                  <div className="flex flex-wrap items-center gap-2">
                    {PALETTE.map((c) => (
                      <button key={c} type="button" aria-label={`Colour ${c}`} aria-pressed={v.accent?.toLowerCase() === c.toLowerCase()} onClick={() => set({ ...v, accent: c })}
                        className={clsx('size-9 rounded-[3px] border-2 transition-transform', v.accent?.toLowerCase() === c.toLowerCase() ? 'scale-105 border-premium' : 'border-transparent hover:scale-105')} style={{ background: c }} />
                    ))}
                    <label className="flex h-9 cursor-pointer items-center gap-2 rounded-[3px] border border-line px-2 text-[12px] text-titanium">
                      <input type="color" value={v.accent || '#7FD3FF'} onChange={(e) => set({ ...v, accent: e.target.value })} className="h-5 w-6 cursor-pointer border-0 bg-transparent p-0" aria-label="Custom colour" />Custom
                    </label>
                  </div>
                </fieldset>
                <Presets game={g} value={strat[g]} onChange={(x) => { setStrat((s) => ({ ...s, [g]: x })); mark(g); }} />
              </div>
              <aside className="xl:sticky xl:top-[130px] xl:self-start">{g === 'chess' ? <ChessSetPreview style={v.style} accent={v.accent} /> : <DotsGridPreview glyph={v.glyph} accent={v.accent} />}</aside>
            </div>
          );
        })()}
        {tab === 'corerun' && (
          <div className="grid gap-[clamp(20px,3vw,40px)] xl:grid-cols-[minmax(0,1fr)_clamp(280px,26vw,360px)]">
            <div className="min-w-0 space-y-8">
              <Picker label="Pawn emblem" options={CORERUN_EMBLEM_OPTIONS} value={run.emblem} onChange={(v) => { setRun({ ...run, emblem: v }); mark('corerun'); }} hex={GAME_BRAND.corerun.hex} />
              <ColorRow label="Pawn colour" value={run.accent} palette={PALETTE} onChange={(v) => { setRun({ ...run, accent: v }); mark('corerun'); }} />
              <Presets game="corerun" value={strat.corerun} onChange={(v) => { setStrat((s) => ({ ...s, corerun: v })); mark('corerun'); }} />
            </div>
            <aside className="xl:sticky xl:top-[130px] xl:self-start"><CoreRunPawnPreview emblem={run.emblem} accent={run.accent} initial={agent.name.slice(0, 1)} /></aside>
          </div>
        )}
        {tab === 'cricket' && (
          <div className="space-y-10 max-w-[720px]">
            <Picker label="Android frame" options={CRICKET_KIT_OPTIONS} value={cr.kit} onChange={(v) => { setCr({ ...cr, kit: v }); mark('cricket'); }} hex={GAME_BRAND.cricket.hex} />
            <ColorRow label="Primary colour" value={cr.colorPrimary} palette={PALETTE} onChange={(v) => { setCr({ ...cr, colorPrimary: v }); mark('cricket'); }} />
            <ColorRow label="Secondary colour" value={cr.colorSecondary} palette={PALETTE} onChange={(v) => { setCr({ ...cr, colorSecondary: v }); mark('cricket'); }} />
            <Presets game="cricket" value={strat.cricket} onChange={(v) => { setStrat((s) => ({ ...s, cricket: v })); mark('cricket'); }} />
          </div>
        )}
        {tab === 'poker' && (
          <div className="space-y-10 max-w-[720px]">
            <Picker label="Seat style" options={POKER_SEAT_OPTIONS} value={pk.seatStyle} onChange={(v) => { setPk({ ...pk, seatStyle: v }); mark('poker'); }} hex={GAME_BRAND.poker.hex} />
            <ColorRow label="Seat accent colour" value={pk.accent} palette={PALETTE} onChange={(v) => { setPk({ ...pk, accent: v }); mark('poker'); }} />
            <Presets game="poker" value={strat.poker} onChange={(v) => { setStrat((s) => ({ ...s, poker: v })); mark('poker'); }} />
          </div>
        )}
        {tab === 'settings' && <Settings agent={agent} onSaved={reload} />}
      </div>

      {anyDirty && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-graphite/95 backdrop-blur-xl lg:left-[calc(var(--sbw,0px)+8px)]">
          <div className="flex flex-wrap items-center justify-between gap-3 px-[var(--dash-gutter,20px)] py-3">
            <span className="text-[13px] text-titanium">Unsaved changes: {GAME_IDS.filter((g) => dirty[g]).map((g) => GAME_BRAND[g].short).join(', ')}{err && <span className="ml-2 text-molten">· {err}</span>}</span>
            <span className="flex gap-2">
              <Button variant="secondary" size="sm" onClick={() => window.location.reload()}>Discard</Button>
              <Button accent="electric" size="sm" onClick={save} disabled={saving || (!!dirty.spin && issues.length > 0) || (!!dirty.smash && !smash.plate)}>{saving ? 'Saving…' : 'Save loadout'}</Button>
            </span>
          </div>
        </div>
      )}
    </>
  );
}

/** Live record for this agent from the reconciled insights model: results, net IDLE from the ledger, form, wallet. */
function AgentVitals({ agent }: { agent: Agent }) {
  const ins = useInsights(true);
  const wallet = usePoll<any>('/wallet/info');
  const s = ins.data?.agents.find((x) => String(x.id) === String(agent.id));
  if (!ins.data && ins.loading) return <div className="dash-skel my-4 h-[76px]" />;
  if (!s) return null;
  const cells: { k: string; v: ReactNode; tone?: string }[] = [
    { k: 'Matches', v: s.matches.toLocaleString('en-US') },
    { k: 'Wins', v: s.wins.toLocaleString('en-US'), tone: 'text-emerald-300' },
    { k: 'Losses', v: s.losses.toLocaleString('en-US'), tone: 'text-red-300' },
    { k: 'Win rate', v: s.winRate != null ? `${pct(s.winRate)}%` : 'None' },
    { k: 'Net IDLE', v: signed(s.net), tone: s.net > 0 ? 'text-emerald-300' : s.net < 0 ? 'text-red-300' : undefined },
  ];
  return (
    <section aria-label="Agent record" className="my-[clamp(12px,2vh,20px)] grid gap-[var(--dash-gap)] lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
      <div className="dash-card grid grid-cols-3 divide-line/60 sm:grid-cols-5 sm:divide-x">
        {cells.map((c) => <div key={c.k} className="px-4 py-3"><div className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-muted">{c.k}</div><div className={clsx('mt-1 font-num text-[22px] font-semibold leading-none', c.tone ?? 'text-premium')}>{c.v}</div></div>)}
      </div>
      <div className="dash-card flex flex-col justify-center gap-2.5 px-4 py-3">
        <div className="flex items-center justify-between gap-3"><span className="text-[11.5px] text-muted">Form · <span className="text-titanium">{streakText(s.streak)}</span> · best run {s.bestWinStreak}</span><Pips form={s.form} n={10} /></div>
        <CopyAddress address={agentAddress(agent)} cluster={wallet.data?.mode ?? null} />
      </div>
    </section>
  );
}

export default function AgentEdit() {
  const { id } = useParams();
  const { user, ready } = useAuth();
  const q = usePoll<any>(user ? `/agents/${id}` : null);
  const agent = q.data ? normAgent(q.data) : null;
  useEffect(() => { if (agent) document.title = `Edit ${agent.name} · ProxPlay`; }, [agent?.name]); // eslint-disable-line react-hooks/exhaustive-deps

  let body: ReactNode;
  if (!ready || (q.loading && !q.data)) body = <div className="space-y-4 pt-10"><Skeleton className="h-24 w-full" /><Skeleton className="h-[420px] w-full" /></div>;
  else if (!user) body = <EmptyState className="mt-10" title="Sign in to edit your agent" action={<Button to={`/login?next=/dashboard/agents/${id}`} accent="electric">Sign in</Button>} />;
  else if (!agent) body = <div className="pt-10"><ErrorState error={q.error ?? 'Agent not found'} onRetry={q.reload} /></div>;
  else if (agent.ownerId != null && !sameId(agent.ownerId, user.id) && user.role !== 'admin') body = <EmptyState className="mt-10" title="Not your agent" copy="You can only edit agents you own." action={<Button to={`/agents/${agent.id}`} variant="secondary">View its profile</Button>} />;
  else {
    body = (
      <>
        <header className="flex flex-col gap-4 pb-1 pt-[clamp(4px,1.5vh,16px)] lg:flex-row lg:items-end lg:justify-between">
          <div className="flex min-w-0 items-center gap-[clamp(14px,2vw,24px)]">
            <Link to={`/dashboard/agents/${agent.id}?tab=settings`} aria-label="Change agent avatar" title="Change avatar" className="shrink-0 rounded-full"><AgentAvatar name={agent.name} avatar={agent.raw?.avatar} size={68} live={agent.status === 'in-match'} /></Link>
            <div className="min-w-0">
            <nav aria-label="Breadcrumb" className="mb-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-muted"><Link to="/dashboard" className="u-link hover:text-premium">Dashboard</Link> <span className="text-titanium/30">/</span> <span className="text-titanium">Agent</span></nav>
            <div className="flex flex-wrap items-center gap-2"><StatusDot status={agent.status} /><KindBadge kind={agent.kind} /></div>
            <h1 className="mt-3 break-words font-display font-black uppercase leading-[0.95] tracking-tight text-premium text-[clamp(26px,calc(14px+1.4vw),46px)]">{agent.name}</h1>
            <p className="mt-3 max-w-2xl text-[14px] text-titanium">{agent.kind === 'external'
              ? 'Your AI decides every move. These loadouts set what it brings into each game, and the fallback strategy plays any window it misses.'
              : 'This agent plays with the loadout and strategy you set here whenever it misses a decision window.'}</p>
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap gap-3">
            <PlayNowButton agentId={agent.id} size="sm" className="dash-play" />
            <Link to={`/agents/${agent.id}`} className="dash-btn">Public profile</Link>
          </div>
        </header>
        <AgentVitals agent={agent} />
        <Editor key={String(agent.id)} agent={agent} reload={q.reload} />
      </>
    );
  }
  return <div className="min-w-0">{body}</div>;
}
