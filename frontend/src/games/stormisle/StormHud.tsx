/** ProxPlay Storm Isle broadcast HUD: agents left, storm timer, mini maps, killfeed, featured agent, stage strip, banners, results. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { GameTitle, StatusPill, cleanName } from '../common/hudkit';
import type { GameHudProps } from '../common/hudTypes';
import { stormSetOf } from './boards';
import { MAP_META, SB, SF, SG, SP, ST, agentColors, frameOk, sBoard, sField, sGlobal } from './frames';
import { MiniMap } from './hudMap';
import { AliveCounter, FeaturedCard, Killfeed, StageStrip, StormTimer } from './hudParts';
import { Tracker } from './track';

interface Banner { key: string; text: string; sub?: string; color: string }

export function StormHud({ source, tick, follow, small, status }: GameHudProps) {
  const parts = source.participants;
  const n = parts.length;
  const names = useMemo(() => parts.map((p) => p.name), [parts]);
  const colors = useMemo(() => agentColors(source), [source]);
  const set = useMemo(() => stormSetOf(source), [source]);
  const track = useMemo(() => new Tracker(set), [set]);
  track.sync(source);
  const f = tick.frame;
  const slow = Math.floor(performance.now() / 200);
  const ok = frameOk(f, n);
  const stage = ok ? sGlobal(f, n, SG.Stage) : 0;
  const phase = ok ? sGlobal(f, n, SG.Phase) : SP.Intro;
  const alive = ok ? sGlobal(f, n, SG.Alive) : n;
  const show = set.show[stage] ?? [0];
  const fb = follow != null && follow >= 0 && follow < n && ok ? sField(f, follow, SF.Board) : -1;
  const mainB = show.includes(fb) ? fb : show[Math.floor(tick.t / 10) % show.length] ?? 0;
  const info = set.boards[mainB];
  const kind = info?.kind ?? 'sky-archipelago';
  const meta = MAP_META[kind];
  const hex = meta.hex;
  const sp = ok ? sBoard(f, n, mainB, SB.StormPhase) : 0;
  // featured: the followed agent, else the bounty, else the kill leader on a shown board
  let feat = follow != null && follow >= 0 && follow < n ? follow : -1;
  let tag = 'FOLLOWING';
  if (feat < 0 && ok) {
    const bo = sBoard(f, n, mainB, SB.Bounty);
    if (bo >= 0) { feat = bo; tag = 'BOUNTY TARGET'; }
    else { let bk = -1; for (let s = 0; s < n; s++) { const st = sField(f, s, SF.State); if (st !== ST.Out && st !== ST.Down && show.includes(sField(f, s, SF.Board)) && sField(f, s, SF.Kills) > bk) { bk = sField(f, s, SF.Kills); feat = s; } } tag = 'KILL LEADER'; }
  }
  const evs = source.eventsUntilNow();
  const [banner, setBanner] = useState<Banner | null>(null);
  const seen = useRef(0);
  useEffect(() => {
    if (evs.length < seen.current) seen.current = 0;
    for (let k = seen.current; k < evs.length; k++) {
      const e = evs[k];
      if (tick.t - e.t > 1.5) continue;
      const nm = (s: unknown) => cleanName(parts[s as number]?.name ?? '');
      if (e.type === 'supply') setBanner({ key: `s${e.t}`, text: 'Supply drop incoming', sub: 'gold gear lands in 15 s', color: '#FFB23F' });
      else if (e.type === 'vault') setBanner({ key: `v${e.t}`, text: 'The vault is open', sub: 'the best loot on the map', color: '#FFD36A' });
      else if (e.type === 'bounty') setBanner({ key: `b${e.t}${e.slot}`, text: 'Bounty marked', sub: nm(e.slot), color: '#FFB23F' });
      else if (e.type === 'bounty_claim') setBanner({ key: `c${e.t}`, text: 'Bounty claimed', sub: nm(e.slot), color: '#FFB23F' });
      else if (e.type === 'island_collapse') setBanner({ key: `i${e.t}${e.island}`, text: 'Island collapse', sub: (e.fallen as number[] | undefined)?.length ? `${(e.fallen as number[]).length} fell into the void` : 'into the void', color: '#ff4d6d' });
      else if (e.type === 'storm' && e.closing) setBanner({ key: `z${e.t}${e.board}`, text: Number(e.phase) >= 7 ? 'Final collapse' : Number(e.phase) >= 6 ? 'Final circle' : `Storm ${e.phase} closing`, color: '#B07CFF' });
      else if (e.type === 'cut') setBanner({ key: `q${e.t}${e.board}`, text: `${set.titles[e.board as number] ?? 'Lobby'} decided`, sub: `${(e.qualified as number[] | undefined)?.length ?? 10} agents go to the Final Storm`, color: '#5CF2A0' });
    }
    seen.current = evs.length;
  }, [evs.length, evs, tick.t, parts, set]);
  useEffect(() => { if (!banner) return; const id = setTimeout(() => setBanner(null), 2200); return () => clearTimeout(id); }, [banner]);

  const placements = source.result?.placements;
  const podium = phase === SP.Ended && placements ? [0, 1, 2].map((k) => placements.indexOf(k + 1)).filter((s) => s >= 0) : [];
  const winner = track.winner;
  const mapSize = small ? 96 : show.length > 1 ? 150 : 190;
  const fs = feat >= 0 && ok ? feat : -1;
  const fPlace = fs >= 0 && placements && phase === SP.Ended ? placements[fs] : null;
  return (
    <div className="absolute inset-0 pointer-events-none select-none">
      <style>{'@keyframes siIn{from{opacity:0;transform:translateX(12px)}to{opacity:1;transform:none}}@keyframes siFade{from{opacity:0;transform:translateY(10px) scale(.97)}to{opacity:1;transform:none}}'}</style>
      <div className="absolute top-2 sm:top-3 left-1/2 -translate-x-1/2">
        <GameTitle game="STORM ISLE" sub={
          <div className="mt-1 flex flex-col items-center gap-1">
            <div className="flex items-center gap-2.5 bg-[var(--px-ink)]/85 px-3 py-1" style={{ borderBottom: `2px solid ${hex}` }}>
              <span className="text-[10px] font-bold tracking-[0.2em] text-[var(--px-muted)] whitespace-nowrap">{set.cup ? (stage === 0 ? 'QUALIFIERS' : 'FINAL STORM') : (info?.title ?? 'STORM').toUpperCase()}</span>
              <span className="text-[11px] sm:text-[12px] font-black italic tracking-[0.12em] uppercase whitespace-nowrap" style={{ color: hex }}>{small ? meta.label.split(' ').slice(0, 2).join(' ') : meta.label}</span>
              {!small && <StatusPill status={status} />}
            </div>
            {ok && phase === SP.Play && <StormTimer phase={sp} closing={sBoard(f, n, mainB, SB.Closing) === 1} timer={sBoard(f, n, mainB, SB.Timer)} dps={sBoard(f, n, mainB, SB.Dps)} small={small} />}
          </div>
        } />
      </div>
      <div className={`absolute left-2 sm:left-3 ${small ? 'top-[112px]' : 'top-3'} flex flex-col gap-1.5 items-start`}>
        <AliveCounter alive={alive} total={n} small={small} />
        {set.cup && <StageStrip stage={stage} titles={set.titles} small={small} />}
      </div>
      <div className={`absolute right-2 sm:right-3 ${small ? 'top-[112px]' : 'top-3'} flex flex-col gap-1.5 items-end`}>
        <div className="flex gap-1.5">
          {(small ? [mainB] : show).map((b) => set.boards[b] && (
            <div key={b} className="bg-[var(--px-ink)]/80 p-1">
              {show.length > 1 && !small && <div className="text-[9px] font-bold tracking-[0.18em] text-[var(--px-text-2)] px-0.5 pb-0.5 uppercase">{set.titles[b] ?? ''} · {ok ? sBoard(f, n, b, SB.Alive) : 0} left</div>}
              <MiniMap slow={slow} info={set.boards[b]} b={b} T={track.boards[b]} f={f} n={n} colors={colors} follow={follow} size={mapSize} t={tick.t} hex={MAP_META[set.boards[b].kind].hex} />
            </div>
          ))}
        </div>
        <Killfeed slow={slow} count={track.kills.length} kills={track.kills} names={names} colors={colors} t={tick.t} small={small} />
      </div>
      {fs >= 0 && phase !== SP.Ended && (
        <div className={`absolute left-2 sm:left-3 ${small ? 'bottom-[118px]' : 'bottom-[150px]'}`}>
          <FeaturedCard name={names[fs] ?? ''} color={colors[fs]} hp={Math.round(sField(f, fs, SF.Hp))} shield={Math.round(sField(f, fs, SF.Shield))} weapon={sField(f, fs, SF.Weapon)} kills={sField(f, fs, SF.Kills)}
            state={sField(f, fs, SF.State)} flags={sField(f, fs, SF.Flags)} items={track.items.get(fs)} ik={(track.items.get(fs) ?? []).join()} place={fPlace} small={small} tag={tag} />
        </div>
      )}
      {(phase === SP.Intro || phase === SP.Interlude) && info && (
        <div key={`intro${stage}${phase}`} className="absolute left-1/2 top-[32%] -translate-x-1/2 w-[min(580px,88vw)]">
          <div className="animate-[siFade_0.45s_ease-out] bg-[var(--px-ink)]/88 backdrop-blur-sm px-5 py-4" style={{ borderLeft: `4px solid ${hex}`, clipPath: 'polygon(0 0, 100% 0, 100% calc(100% - 16px), calc(100% - 16px) 100%, 0 100%)' }}>
            <div className="text-[10px] font-bold tracking-[0.3em] text-[var(--px-muted)]">{phase === SP.Interlude ? 'NEXT UP' : set.cup ? (stage === 0 ? 'STORM CHAMPIONSHIP · QUALIFIERS' : 'STORM CHAMPIONSHIP · FINAL') : 'BATTLE ROYALE'}</div>
            <div className="mt-1 font-display font-black italic uppercase text-3xl sm:text-5xl leading-none" style={{ color: hex, textShadow: `0 0 28px ${hex}66` }}>{phase === SP.Interlude ? 'Final Storm' : show.length > 1 ? 'Two lobbies, one storm' : meta.label}</div>
            <div className="mt-2 text-[12px] sm:text-[13px] text-[var(--px-text-2)]">{phase === SP.Interlude ? 'The last ten of each lobby jump again over the Frozen Peaks Citadel, fresh and unarmed.' : show.length > 1 ? 'Sky Archipelago and Desert Ruins Mesa play at the same time. The last ten standing in each lobby reach the Final Storm.' : meta.blurb}</div>
            <div className="mt-3 flex items-center gap-3 text-[11px] tracking-[0.16em] uppercase">
              <span className="text-white font-semibold">{phase === SP.Interlude ? set.boards.reduce((a, bi) => a + (bi.board < 2 ? bi.keep : 0), 0) || 20 : show.reduce((a, b) => a + (set.boards[b]?.slots.length ?? 0), 0) || n} agents</span>
              <span className="text-[var(--px-muted)]">last agent standing wins</span>
            </div>
          </div>
        </div>
      )}
      {phase === SP.Ended && (podium.length > 0 || winner >= 0) && (
        <div className="absolute left-1/2 bottom-[150px] sm:bottom-[170px] -translate-x-1/2 text-center w-[min(580px,90vw)] bg-gradient-to-b from-transparent via-[var(--px-ink)]/80 to-[var(--px-ink)]/80 px-4 pt-6 pb-3">
          <div className="text-[11px] font-bold tracking-[0.34em] text-[var(--px-text-2)]">{set.cup ? 'STORM ISLE CHAMPION' : 'LAST AGENT STANDING'}</div>
          <div className="mt-1 font-display font-black italic uppercase text-4xl sm:text-6xl leading-none truncate" style={{ color: colors[podium[0] ?? winner], textShadow: `0 0 36px ${colors[podium[0] ?? winner]}aa` }}>{cleanName(parts[podium[0] ?? winner]?.name ?? '')}</div>
          <div className="mt-2 flex justify-center gap-4 text-[12px] text-[var(--px-text-2)]">
            {podium.slice(1).map((s, k) => <span key={s}><span className="font-bold text-white">{k === 0 ? '2nd' : '3rd'}</span> {cleanName(parts[s]?.name ?? '')}</span>)}
          </div>
        </div>
      )}
      {banner && phase === SP.Play && (
        <div key={banner.key} className={`absolute left-1/2 ${small ? 'top-[34%]' : 'bottom-[150px] sm:bottom-[168px]'} -translate-x-1/2 text-center whitespace-nowrap animate-[siFade_0.3s_ease-out]`}>
          <div className="font-display font-black italic uppercase text-2xl sm:text-4xl tracking-wide" style={{ color: banner.color, textShadow: `0 0 22px ${banner.color}aa` }}>{banner.text}</div>
          {banner.sub && <div className="text-[12px] sm:text-[13px] font-semibold text-white/90">{banner.sub}</div>}
        </div>
      )}
    </div>
  );
}

export default StormHud;
