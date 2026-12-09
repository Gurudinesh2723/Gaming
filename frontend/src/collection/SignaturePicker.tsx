/** Thumbnail row of the 15 signature tops (static data from the sim — instant, no fetch). */
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { ScrollStrip } from '../components/ScrollStrip';
import type { SignatureTop } from '@vortrix/sim';
import { TopPortrait } from './TopPortrait';
import { LOCAL_COLLECTION, accentOf } from './data';

export function SignaturePicker({ onPick, selectedId, label = 'Start from a signature top' }: { onPick: (s: SignatureTop) => void; selectedId?: string | null; label?: string }) {
  return (
    <div>
      <div className="flex items-end justify-between gap-3 mb-3">
        <div className="eyebrow">{label}</div>
        <Link to="/games/spin/collection" className="text-[11px] font-semibold uppercase tracking-[0.14em] text-electric hover:underline underline-offset-4">Rankings →</Link>
      </div>
      <ScrollStrip activeKey={selectedId} scrollerClassName="pb-2">
      <ul role="listbox" aria-label={label} className="flex shrink-0 gap-2">
        {LOCAL_COLLECTION.map((s) => {
          const on = selectedId === s.id;
          const acc = accentOf(s.top);
          return (
            <li key={s.id} className="snap-start shrink-0" role="option" aria-selected={on}>
              <button type="button" onClick={() => onPick(s)} title={`${s.name} · ${s.top.topClass}`}
                className={clsx('w-[112px] text-left rounded-[3px] border bg-obsidian transition-colors', on ? 'border-premium' : 'border-line hover:border-titanium/40')}
                style={on ? { boxShadow: `0 0 0 1px ${acc}, 0 10px 30px -12px ${acc}` } : undefined}>
                <TopPortrait id={s.id} top={s.top} name={s.name} glow={0.4} className="h-[92px] w-full" />
                <span className="block px-2 pb-2">
                  <span className="block font-display font-bold text-[13px] leading-tight text-premium uppercase truncate">{s.name}</span>
                  <span className="block text-[10px] uppercase tracking-[0.12em] text-muted">{s.top.topClass}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      </ScrollStrip>
    </div>
  );
}

/** Prominent entry card linking to the collection (used on the Garage). */
export function CollectionEntryCard() {
  const feature = ['crimson-tempest', 'glacier-bastion', 'violet-eclipse', 'tidal-sovereign', 'magenta-shrike'].map((id) => LOCAL_COLLECTION.find((c) => c.id === id)!).filter(Boolean);
  return (
    <Link to="/games/spin/collection" className="group relative mb-8 flex flex-col md:flex-row md:items-center gap-4 md:gap-8 border border-line rounded-[4px] bg-graphite/50 overflow-hidden p-5 hover:border-titanium/40 transition-colors">
      <div aria-hidden className="absolute inset-y-0 left-0 w-[3px]" style={{ background: 'linear-gradient(180deg,#D7263D,#F2B632,#12C774,#1F5BFF,#7B3FF2,#E0218A)' }} />
      <div className="min-w-0 md:max-w-sm">
        <div className="eyebrow mb-2">Signature Collection</div>
        <div className="font-display font-black text-[30px] leading-none text-premium uppercase">15 ranked originals</div>
        <p className="mt-2 text-[13px] text-titanium/75">Pick a benchmarked signature top and use it as your agent’s Spin loadout. It’s free.</p>
        <span className="mt-3 inline-block text-[11px] font-semibold uppercase tracking-[0.14em] text-electric group-hover:underline underline-offset-4">Browse the collection →</span>
      </div>
      <div className="flex -space-x-6 md:ml-auto">
        {feature.map((s, i) => (
          <TopPortrait key={s.id} id={s.id} top={s.top} name={s.name} glow={0.35} className={clsx('h-24 w-24 sm:h-28 sm:w-28 transition-transform duration-500 group-hover:-translate-y-1', i % 2 && 'mt-3')} />
        ))}
      </div>
    </Link>
  );
}
