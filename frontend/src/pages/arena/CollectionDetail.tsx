import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import clsx from 'clsx';
import { TopShowcase } from '../../three';
import { ArenaFrame, Btn, BtnLink, ErrorBlock, LoadingBlock } from '../../arena/ui';
import { useApi } from '../../arena/data';
import { PARTS, PRESETS } from '../../arena/sim';
import { ColorBars, ClassMark, TierMark } from '../../collection/TopCard';
import { TopPortrait } from '../../collection/TopPortrait';
import { accentOf, imageOf, type CollectionResponse, type SigDetail } from '../../collection/data';
import { UseTop } from '../../collection/UseTop';

function Fact({ k, v, sub, color }: { k: string; v: React.ReactNode; sub?: React.ReactNode; color?: string }) {
  return (
    <div className="min-w-0">
      <div className="eyebrow !text-[10px] mb-1">{k}</div>
      <div className="font-num text-[30px] font-semibold leading-none tabular-nums" style={{ color: color ?? 'var(--px-text)' }}>{v}</div>
      {sub && <div className="text-[11px] text-muted mt-1">{sub}</div>}
    </div>
  );
}

export default function CollectionDetail() {
  const { id = '' } = useParams();
  const q = useApi<SigDetail>(`/collection/${id}`);
  const all = useApi<CollectionResponse>('/collection');
  const [exploded, setExploded] = useState(false);
  const t = q.data;
  useEffect(() => { document.title = `${t?.name ?? 'Signature top'} · ProxPlay Collection`; }, [t?.name]);
  const byId = useMemo(() => new Map((all.data?.tops ?? []).map((x) => [x.id, x])), [all.data]);

  if (q.loading && !t) return <ArenaFrame><LoadingBlock label="Loading signature top" /></ArenaFrame>;
  if (q.error || !t) return <ArenaFrame><div className="pt-10"><ErrorBlock message={q.error ?? 'Not found'} onRetry={q.reload} /></div></ArenaFrame>;

  const accent = accentOf(t.top);
  const b = t.benchmark;
  const preset = PRESETS[t.recommendedPreset];
  const parts: [string, { label: string; description?: string } | undefined][] = [
    ['Blade', PARTS.blades[t.top.blade]], ['Core', PARTS.cores[t.top.core]], ['Weight', PARTS.weights[t.top.weight]],
    ['Tip', PARTS.tips[t.top.tip]], ['Finish', { label: PARTS.finishes[t.top.finish].label, description: 'Cosmetic surface finish. Never affects physics.' }],
  ];
  const h2h = [...(t.h2h ?? [])].sort((x, y) => (byId.get(x.opponentId)?.benchmark?.rank ?? 99) - (byId.get(y.opponentId)?.benchmark?.rank ?? 99));

  return (
    <ArenaFrame>
      <div className="pt-6 pb-2 text-[12px]"><Link to="/games/spin/collection" className="text-muted hover:text-premium">← Signature Collection</Link></div>
      <article aria-labelledby="sig-name">
        <div className="grid lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] gap-6 lg:gap-10 items-start">
          {/* live 3D */}
          <div className="relative border border-line rounded-[4px] overflow-hidden" style={{ boxShadow: `0 30px 80px -40px color-mix(in srgb, ${accent} 53%, transparent)` }}>
            <TopShowcase key={t.id} config={t.top} exploded={exploded ? 1 : 0} autoRotate spinning={!exploded} poster={imageOf(t.id)} className="relative aspect-square w-full" />
            <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[3px]" style={{ background: `linear-gradient(90deg, ${t.top.colorPrimary}, ${t.top.colorSecondary})` }} />
            <div className="absolute left-4 top-4 flex items-center gap-2"><ClassMark cls={t.top.topClass} /><TierMark tier={t.rarityTier} /></div>
            <div className="absolute right-3 bottom-3 flex gap-2">
              <Btn size="sm" variant={exploded ? 'primary' : 'secondary'} onClick={() => setExploded((v) => !v)} aria-pressed={exploded}>{exploded ? 'Assemble' : 'Exploded view'}</Btn>
            </div>
          </div>

          {/* identity + CTA */}
          <div className="min-w-0 flex flex-col gap-6">
            <div>
              <div className="eyebrow mb-2" style={{ color: accent }}>{t.series}</div>
              <h1 id="sig-name" className="font-display font-black text-[52px] sm:text-[72px] leading-[0.88] text-premium uppercase">{t.name}</h1>
              <p className="mt-3 text-[17px] text-titanium">{t.tagline}</p>
              <div className="mt-3 flex items-center gap-2">
                <span className="h-4 w-4 rounded-[2px] ring-1 ring-black/40" style={{ background: t.top.colorPrimary }} />
                <span className="h-4 w-4 rounded-[2px] ring-1 ring-black/40" style={{ background: t.top.colorSecondary }} />
                <span className="font-num text-[13px] text-muted uppercase">{t.top.colorPrimary} / {t.top.colorSecondary}</span>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-4 border-y border-line py-5">
              <Fact k="Benchmark rank" v={b ? `#${b.rank}` : 'N/A'} sub={`of ${byId.size || 15}`} color={accent} />
              <Fact k="Rating" v={b ? b.rating : 'N/A'} sub="Elo scale" />
              <Fact k="Win rate" v={b ? `${Math.round(b.winRate * 100)}%` : 'N/A'} sub={b ? `${b.wins}W ${b.losses}L ${b.draws}D` : undefined} />
            </div>

            <UseTop id={t.id} name={t.name} top={t.top} preset={t.recommendedPreset} />
            <p className="text-[12px] text-muted -mt-3">Recommended strategy: <span className="text-titanium">{preset?.label ?? t.presetLabel}</span>.</p>

            <p className="text-[15px] leading-relaxed text-titanium/85">{t.lore}</p>
          </div>
        </div>

        <div className="mt-12 grid lg:grid-cols-3 gap-8">
          <section aria-labelledby="stats-h">
            <h2 id="stats-h" className="font-display font-bold text-[28px] text-premium mb-4">Performance</h2>
            <ColorBars stats={t.stats} color={accent} />
            <div className="mt-4 flex justify-between text-[12px] border-t border-line pt-3"><span className="text-muted">Mass</span><span className="font-num text-[16px] text-premium">{t.stats.mass.toFixed(2)}</span></div>
          </section>
          <section aria-labelledby="parts-h">
            <h2 id="parts-h" className="font-display font-bold text-[28px] text-premium mb-4">Build sheet</h2>
            <dl className="divide-y divide-[color:var(--line)] border-y border-line">
              {parts.map(([k, p]) => (
                <div key={k} className="py-2.5 grid grid-cols-[72px_minmax(0,1fr)] gap-3">
                  <dt className="eyebrow !text-[10px] pt-1">{k}</dt>
                  <dd><div className="font-display font-bold text-[18px] text-premium uppercase leading-tight">{p?.label ?? 'N/A'}</div><div className="text-[12px] text-muted leading-snug">{p?.description}</div></dd>
                </div>
              ))}
            </dl>
          </section>
          <section aria-labelledby="bench-h">
            <h2 id="bench-h" className="font-display font-bold text-[28px] text-premium mb-4">Benchmark record</h2>
            {b ? (
              <>
                <div className="grid grid-cols-3 gap-4 mb-4">
                  <Fact k="KO rate" v={`${Math.round(b.koRate * 100)}%`} />
                  <Fact k="Avg spin left" v={`${Math.round(b.avgSpinLeft * 100)}%`} />
                  <Fact k="Duels" v={b.games} />
                </div>
                <div className="text-[12px] text-muted mb-4">KOs dealt: ring out {b.kos['ring-out']} · spin out {b.kos['spin-out']} · burst {b.kos.burst}</div>
                <div className="flex flex-col gap-2">
                  {b.matchIds.map((m, i) => (
                    <BtnLink key={m} to={`/match/${m}`} size="sm" variant={i === 0 ? 'primary' : 'secondary'}>▶ Watch benchmark duel #{m}</BtnLink>
                  ))}
                </div>
                {q.data?.benchmarkMeta && <p className="mt-3 text-[11px] text-muted">{q.data.benchmarkMeta.totalMatches} duels · {q.data.benchmarkMeta.seeds} seeds per pairing · rules {q.data.benchmarkMeta.rulesVersion}</p>}
              </>
            ) : <p className="text-muted text-[13px]">Benchmark not available yet.</p>}
          </section>
        </div>

        {h2h.length > 0 && (
          <section aria-labelledby="h2h-h" className="mt-12">
            <h2 id="h2h-h" className="font-display font-bold text-[28px] text-premium mb-4">Head to head</h2>
            <ul className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {h2h.map((h) => {
                const o = byId.get(h.opponentId);
                const n = h.wins + h.losses + h.draws;
                const lead = h.wins > h.losses ? 'win' : h.wins < h.losses ? 'loss' : 'even';
                return (
                  <li key={h.opponentId} className="border border-line rounded-[3px] bg-graphite/40 flex items-center gap-3 pr-3">
                    <Link to={`/games/spin/collection/${h.opponentId}`} className="flex items-center gap-3 min-w-0 flex-1 p-2 hover:bg-white/[0.03]">
                      {o ? <TopPortrait id={o.id} top={o.top} name={o.name} glow={0.35} className="h-12 w-12 shrink-0" /> : <span className="h-12 w-12" />}
                      <span className="min-w-0">
                        <span className="block font-display font-bold text-[16px] text-premium uppercase truncate">{o?.name ?? h.opponentId}</span>
                        <span className="block text-[11px] text-muted">#{o?.benchmark?.rank ?? 'N/A'} · {o?.top.topClass}</span>
                      </span>
                    </Link>
                    <span className={clsx('font-num text-[18px] font-semibold tabular-nums', lead === 'win' ? 'text-emerald-300' : lead === 'loss' ? 'text-molten' : 'text-titanium')} title={`${n} duels`}>
                      {h.wins}W {h.losses}L{h.draws ? ` ${h.draws}D` : ''}
                    </span>
                    {h.matchId != null && <Link to={`/match/${h.matchId}`} className="text-[11px] font-semibold uppercase tracking-[0.12em] text-electric hover:underline underline-offset-4 shrink-0">Watch</Link>}
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </article>
    </ArenaFrame>
  );
}
