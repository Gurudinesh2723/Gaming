/**
 * ProxPlay Spin loadout editor (formerly the Agent Builder): top parts + cosmetics + fallback strategy, with a live 3D
 * preview and computed stats. Controlled component — the caller saves via PATCH /api/agents/:id.
 */
import { useMemo, useState, type ReactNode } from 'react';
import clsx from 'clsx';
import type { BladeId, CoreId, FinishId, PresetId, SignatureTop, StrategyConfig, StrategyParams, TipId, TopClass, TopConfig, TopStats, TrailId, WeightId } from '@vortrix/sim';
import { TopShowcase } from '../../three';
import { SignaturePicker } from '../../collection/SignaturePicker';
import { ArenaStyles, Badge, Btn, SelectField, SliderField, Swatch, classColor } from '../../arena/ui';
import { StatBars, StatRadar, STAT_KEYS } from '../../arena/charts';
import {
  CLASS_COPY, DECALS, ENDGAME_OPTIONS, PALETTE, PARAM_COPY, PARTS, POSITION_OPTIONS, PRESETS, TARGET_OPTIONS, TEAM_TACTICS,
  computeStats, defaultTop, presetIds, presetStrategy, tacticIds, validateStrategy, validateTop,
} from '../../arena/sim';

export interface SpinLoadout { top: TopConfig; strategy: StrategyConfig }
export const defaultSpinLoadout = (): SpinLoadout => ({ top: defaultTop('balance'), strategy: presetStrategy('balanced-tactician') });
export function spinIssues(l: SpinLoadout): string[] {
  return [...validateTop(l.top).errors, ...validateStrategy(l.strategy).errors];
}

type PartDef = { label: string; description: string; mods: Partial<Record<keyof TopStats, number>> };

function Section({ id, n, title, lead, children }: { id: string; n: string; title: string; lead?: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="scroll-mt-44 border-t border-line pt-10 pb-12">
      <div className="flex items-baseline gap-4 mb-2">
        <span className="font-num text-[15px] font-semibold text-electric">{n}</span>
        <h2 id={`${id}-h`} className="font-display font-bold text-[32px] text-premium">{title}</h2>
      </div>
      {lead && <p className="text-[14px] text-muted mb-6 max-w-2xl">{lead}</p>}
      {children}
    </section>
  );
}

function ModChips({ mods }: { mods: PartDef['mods'] }) {
  const entries = Object.entries(mods ?? {}).filter(([, v]) => typeof v === 'number' && v !== 0) as [keyof TopStats, number][];
  if (!entries.length) return <span className="text-[11px] text-muted">Neutral</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {entries.map(([k, v]) => {
        const lbl = k === 'mass' ? 'Mass' : STAT_KEYS.find((s) => s.key === k)?.label ?? k;
        const shown = k === 'mass' ? v.toFixed(2) : Math.round(v * 100);
        return (
          <span key={k} className={clsx('font-num text-[12px] px-1.5 rounded-[2px] border', v > 0 ? 'text-emerald-300 border-emerald-300/25' : 'text-molten border-molten/30')}>
            {lbl} {v > 0 ? '+' : '−'}{String(shown).replace('-', '')}
          </span>
        );
      })}
    </span>
  );
}

function PartPicker<T extends string>({ label, defs, value, onChange }: { label: string; defs: Record<T, PartDef>; value: T; onChange: (v: T) => void }) {
  const ids = Object.keys(defs) as T[];
  return (
    <fieldset className="mb-8">
      <legend className="eyebrow mb-3">{label}</legend>
      <div role="radiogroup" aria-label={label} className="grid sm:grid-cols-2 xl:grid-cols-3 gap-2">
        {ids.map((id) => {
          const d = defs[id]; const on = id === value;
          return (
            <button key={id} type="button" role="radio" aria-checked={on} onClick={() => onChange(id)}
              className={clsx('text-left p-3.5 rounded-[3px] border transition-colors min-h-[104px] flex flex-col gap-1.5',
                on ? 'border-electric bg-electric/[0.07]' : 'border-line hover:border-titanium/30 bg-obsidian')}>
              <span className="flex items-center justify-between gap-2">
                <span className="font-display font-bold text-[19px] text-premium">{d.label}</span>
                {on && <span className="h-2 w-2 rotate-45 bg-electric" aria-hidden />}
              </span>
              <span className="text-[12px] text-titanium/70 leading-snug flex-1">{d.description}</span>
              <ModChips mods={d.mods} />
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

function ChipPicker<T extends string>({ label, options, value, onChange }: { label: string; options: { id: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <fieldset>
      <legend className="eyebrow mb-3">{label}</legend>
      <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2">
        {options.map((o) => (
          <button key={o.id} type="button" role="radio" aria-checked={o.id === value} onClick={() => onChange(o.id)}
            className={clsx('h-9 px-3.5 rounded-[3px] border text-[13px] transition-colors',
              o.id === value ? 'border-electric text-premium bg-electric/10' : 'border-line text-titanium hover:border-titanium/30')}>
            {o.label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function ColorPicker({ label, value, onChange, id }: { label: string; value: string; onChange: (v: string) => void; id: string }) {
  return (
    <fieldset>
      <legend className="eyebrow mb-3">{label}</legend>
      <div className="flex flex-wrap items-center gap-2">
        {PALETTE.map((c) => (
          <button key={c} type="button" onClick={() => onChange(c)} aria-label={`${label} ${c}`} aria-pressed={value.toLowerCase() === c.toLowerCase()}
            className={clsx('h-8 w-8 rounded-[3px] border-2 transition-transform', value.toLowerCase() === c.toLowerCase() ? 'border-premium scale-105' : 'border-transparent hover:scale-105')}
            style={{ background: c }} />
        ))}
        <label htmlFor={id} className="ml-1 flex items-center gap-2 h-8 px-2 border border-line rounded-[3px] cursor-pointer text-[12px] text-titanium">
          <input id={id} type="color" value={value} onChange={(e) => onChange(e.target.value)} className="h-5 w-6 bg-transparent border-0 p-0 cursor-pointer" />
          Custom <span className="font-num text-muted uppercase">{value}</span>
        </label>
      </div>
    </fieldset>
  );
}

export function SpinLoadoutEditor({ value, onChange }: { value: SpinLoadout; onChange: (v: SpinLoadout) => void }) {
  const { top, strategy } = value;
  const [prev, setPrev] = useState<TopStats | null>(null);
  const [exploded, setExploded] = useState(false);
  const [sigId, setSigId] = useState<string | null>(null);
  const stats = useMemo(() => computeStats(top), [top]);
  const issues = useMemo(() => [...validateTop(top).errors, ...validateStrategy(strategy).errors], [top, strategy]);

  const setTop = (t: TopConfig) => onChange({ top: t, strategy });
  const setStrategy = (s: StrategyConfig) => onChange({ top, strategy: s });
  const updateTop = (patch: Partial<TopConfig>, affectsStats = true) => {
    if (affectsStats) setPrev(computeStats(top));
    setTop({ ...top, ...patch });
  };
  const pickClass = (cls: TopClass) => {
    setPrev(computeStats(top));
    const d = defaultTop(cls);
    setTop({ ...d, colorPrimary: top.colorPrimary, colorSecondary: top.colorSecondary, trail: top.trail, decal: top.decal, finish: top.finish });
  };
  const setParam = <K extends keyof StrategyParams>(k: K, v: StrategyParams[K]) => setStrategy({ ...strategy, params: { ...strategy.params, [k]: v } });
  const pickPreset = (id: PresetId) => setStrategy(presetStrategy(id));
  const pickSignature = (s: SignatureTop) => {
    setPrev(computeStats(top));
    onChange({ top: { ...s.top }, strategy: presetStrategy(s.recommendedPreset) });
    setSigId(s.id);
  };

  const blades = PARTS.blades as Record<BladeId, PartDef>;
  const cores = PARTS.cores as Record<CoreId, PartDef>;
  const weights = PARTS.weights as Record<WeightId, PartDef>;
  const tips = PARTS.tips as Record<TipId, PartDef>;
  const preset = PRESETS[strategy.preset];

  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_380px]">
      <ArenaStyles />
      <div className="order-2 min-w-0 lg:order-1">
        <Section id="class" n="A" title="Class" lead="The class sets a starting chassis. You can change every part afterwards. Class is a starting point, not a lock.">
          <div className="mb-8"><SignaturePicker onPick={pickSignature} selectedId={sigId} /></div>
          <div role="radiogroup" aria-label="Top class" className="grid gap-3 sm:grid-cols-2">
            {(Object.keys(CLASS_COPY) as TopClass[]).map((c) => {
              const on = top.topClass === c;
              return (
                <button key={c} type="button" role="radio" aria-checked={on} onClick={() => pickClass(c)}
                  className={clsx('relative overflow-hidden rounded-[3px] border p-5 text-left transition-colors', on ? 'border-electric bg-electric/[0.06]' : 'border-line bg-obsidian hover:border-titanium/30')}>
                  <span className="absolute bottom-0 left-0 top-0 w-[3px]" style={{ background: on ? classColor(c) : 'transparent' }} aria-hidden />
                  <span className="font-display text-[28px] font-black text-premium">{CLASS_COPY[c].title}</span>
                  <span className="mt-2 block text-[13px] leading-relaxed text-titanium/75">{CLASS_COPY[c].body}</span>
                  <span className="mt-3 block text-[11px] uppercase tracking-[0.14em] text-muted">{CLASS_COPY[c].strengths}</span>
                </button>
              );
            })}
          </div>
        </Section>

        <Section id="parts" n="B" title="Top parts" lead="Each part trades one property for another. Green/red values show what a part adds or costs.">
          <PartPicker label="Blade" defs={blades} value={top.blade} onChange={(blade) => updateTop({ blade })} />
          <PartPicker label="Core" defs={cores} value={top.core} onChange={(core) => updateTop({ core })} />
          <PartPicker label="Weight distribution" defs={weights} value={top.weight} onChange={(weight) => updateTop({ weight })} />
          <PartPicker label="Tip" defs={tips} value={top.tip} onChange={(tip) => updateTop({ tip })} />
          <div className="mt-2 border-t border-line pt-8">
            <div className="mb-6 flex items-center gap-2"><Badge>Cosmetic</Badge><span className="text-[12px] text-muted">Finish, colours, trail and decal never affect physics.</span></div>
            <div className="grid gap-7">
              <ChipPicker label="Finish" value={top.finish} onChange={(finish: FinishId) => updateTop({ finish }, false)}
                options={(Object.keys(PARTS.finishes) as FinishId[]).map((id) => ({ id, label: PARTS.finishes[id].label }))} />
              <ColorPicker id="c1" label="Primary colour" value={top.colorPrimary} onChange={(colorPrimary) => updateTop({ colorPrimary }, false)} />
              <ColorPicker id="c2" label="Secondary colour" value={top.colorSecondary} onChange={(colorSecondary) => updateTop({ colorSecondary }, false)} />
              <ChipPicker label="Trail" value={top.trail} onChange={(trail: TrailId) => updateTop({ trail }, false)}
                options={(Object.keys(PARTS.trails) as TrailId[]).map((id) => ({ id, label: PARTS.trails[id].label }))} />
              <ChipPicker label="Decal" value={top.decal} onChange={(decal: string) => updateTop({ decal }, false)}
                options={Array.from(new Set([...DECALS, top.decal])).filter(Boolean).map((id) => ({ id, label: id === 'none' ? 'None' : id[0].toUpperCase() + id.slice(1) }))} />
            </div>
          </div>
        </Section>

        <Section id="strategy" n="C" title="Fallback strategy" lead="Plays for your connected agent whenever it misses a decision window, so matches never stall.">
          <div role="radiogroup" aria-label="Strategy preset" className="mb-10 grid gap-2 sm:grid-cols-2">
            {presetIds().map((id) => {
              const p = PRESETS[id]; const on = strategy.preset === id;
              return (
                <button key={id} type="button" role="radio" aria-checked={on} onClick={() => pickPreset(id)}
                  className={clsx('rounded-[3px] border p-4 text-left transition-colors', on ? 'border-electric bg-electric/[0.07]' : 'border-line bg-obsidian hover:border-titanium/30')}>
                  <span className="flex items-center justify-between gap-2">
                    <span className="font-display text-[20px] font-bold text-premium">{p.label}</span>
                    <span className="text-[10px] uppercase tracking-[0.14em] text-muted">best on {p.recommendedClass}</span>
                  </span>
                  <span className="mt-1.5 block text-[12px] leading-snug text-titanium/70">{p.description}</span>
                </button>
              );
            })}
          </div>
          <details className="group rounded-[4px] border border-line bg-graphite/40">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-5 sm:p-6">
              <span>
                <span className="eyebrow">Advanced parameters</span>
                <span className="mt-1 block text-[13px] text-titanium">Based on <span className="text-premium">{preset?.label ?? strategy.preset}</span></span>
              </span>
              <span aria-hidden className="text-muted transition-transform group-open:rotate-180">▾</span>
            </summary>
            <div className="border-t border-line p-5 sm:p-6">
              <div className="mb-6 flex justify-end"><Btn size="sm" variant="ghost" onClick={() => pickPreset(strategy.preset)}>Reset to preset</Btn></div>
              <div className="grid gap-x-10 gap-y-7 md:grid-cols-2">
                {PARAM_COPY.map((p) => (
                  <SliderField key={p.key} id={`p-${p.key}`} label={p.label} help={p.help} low={p.low} high={p.high} value={strategy.params[p.key]} onChange={(v) => setParam(p.key, v)} />
                ))}
              </div>
              <div className="mt-8 grid gap-5 border-t border-line pt-6 md:grid-cols-3">
                <SelectField id="target" label="Target selection" value={strategy.params.targetSelection} options={TARGET_OPTIONS} onChange={(v) => setParam('targetSelection', v)} help="Who the agent picks to engage." />
                <SelectField id="pos" label="Arena positioning" value={strategy.params.positioning} options={POSITION_OPTIONS} onChange={(v) => setParam('positioning', v)} help="Where the agent rests between engagements." />
                <SelectField id="endgame" label="Endgame behaviour" value={strategy.params.endgame} options={ENDGAME_OPTIONS} onChange={(v) => setParam('endgame', v)} help="Behaviour in the final 25% of the clock." />
              </div>
              <div className="mt-6 border-t border-line pt-6">
                <SelectField id="tactic" label="Team tactic" value={strategy.teamTactic} options={tacticIds().map((t) => ({ value: t, label: TEAM_TACTICS[t].label }))}
                  onChange={(v) => setStrategy({ ...strategy, teamTactic: v })} help={TEAM_TACTICS[strategy.teamTactic]?.description} />
              </div>
            </div>
          </details>
          <div className="mt-6 space-y-1 text-[13px]" aria-live="polite">
            {issues.length === 0 ? <span className="text-emerald-300">✓ Loadout and strategy are valid</span> : issues.map((e) => <div key={e} className="text-molten">! {e}</div>)}
          </div>
        </Section>
      </div>

      <aside className="order-1 self-start lg:sticky lg:top-[96px] lg:order-2" aria-label="Live preview">
        <div className="overflow-hidden rounded-[4px] border border-line bg-graphite/50">
          <div className="relative aspect-[4/3] bg-graphite lg:aspect-square">
            <TopShowcase config={top} exploded={exploded ? 0.8 : 0} autoRotate spinning className="absolute inset-0 h-full w-full" />
            <div className="absolute left-3 top-3 flex gap-2"><Badge tone="blue">{CLASS_COPY[top.topClass].title}</Badge><Badge>{preset?.label ?? strategy.preset}</Badge></div>
            <div className="absolute right-3 top-3 flex gap-1.5"><Swatch color={top.colorPrimary} size={14} /><Swatch color={top.colorSecondary} size={14} /></div>
            <button type="button" onClick={() => setExploded((x) => !x)} aria-pressed={exploded}
              className="absolute bottom-3 right-3 h-9 rounded-[3px] border border-line bg-obsidian/80 px-3 text-[11px] font-semibold uppercase tracking-[0.12em] text-titanium hover:text-premium">
              {exploded ? 'Assemble' : 'Exploded view'}
            </button>
          </div>
          <div className="border-t border-line p-5">
            <div className="mb-4 flex items-center justify-between">
              <div className="eyebrow">Computed stats</div>
              {prev && <button type="button" onClick={() => setPrev(null)} className="text-[11px] text-muted hover:text-premium">Clear deltas</button>}
            </div>
            <div className="mb-3 hidden justify-center xl:flex"><StatRadar stats={stats} prev={prev} size={200} /></div>
            <StatBars stats={stats} prev={prev} />
          </div>
        </div>
      </aside>
    </div>
  );
}
