/**
 * Data-driven game list for the landing page and global nav.
 * Order + availability come from `/api/games` (falls back to the UI's known games); branding merges `GAME_BRAND`
 * when the UI knows the id, otherwise a local brand entry, otherwise a neutral one built from the API's name/tagline.
 */
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { GAME_BRAND, GAME_IDS, fallbackGame, isChampionship, isGameId, type GameBrand, type ModeDef } from '../../lib/games';

export interface ArenaGame {
  id: string; name: string; short: string; kind: string; pitch: string; hex: string;
  accent: 'electric' | 'molten' | 'gold' | 'neutral';
  modes: ModeDef[];
  art: string; art960: string;
}

const EXTRA: Record<string, Pick<ArenaGame, 'short' | 'kind' | 'pitch' | 'hex' | 'accent'>> = {
  stackdown: {
    short: 'Stackdown', kind: 'Colour matching card game', hex: '#9B5CFF', accent: 'neutral',
    pitch: 'An original colour matching card game. Read the table, stack your plays and empty your hand first.',
  },
};
const TAIL_HEX = ['#2BD9A0', '#E0218A', '#7FD3FF'];

function build(id: string, raw: any, i: number): ArenaGame {
  const b = (GAME_BRAND as Record<string, GameBrand | undefined>)[id];
  const x = EXTRA[id];
  const name = b?.name ?? (typeof raw?.name === 'string' ? raw.name : `ProxPlay ${id}`);
  const short = b?.short ?? x?.short ?? name.replace(/^ProxPlay\s*/i, '') ?? id;
  const modes: ModeDef[] = Array.isArray(raw?.modes) && raw.modes.length ? raw.modes : isGameId(id) ? fallbackGame(id).modes : [];
  return {
    id, name, short,
    kind: b?.kind ?? x?.kind ?? 'Arena game',
    pitch: b?.pitch ?? x?.pitch ?? (typeof raw?.tagline === 'string' ? raw.tagline : ''),
    hex: b?.hex ?? x?.hex ?? TAIL_HEX[i % TAIL_HEX.length],
    accent: b?.accent ?? x?.accent ?? 'neutral',
    modes,
    art: `/brand/games/${id}-hero.jpg`, art960: `/brand/games/${id}-hero-960.jpg`,
  };
}

const FALLBACK: ArenaGame[] = GAME_IDS.map((id, i) => build(id, null, i));
let cache: ArenaGame[] | null = null;
let p: Promise<ArenaGame[]> | null = null;
function load() {
  if (!p) {
    p = api<any>('/games').then((r) => {
      const list: any[] = Array.isArray(r) ? r : Array.isArray(r?.games) ? r.games : [];
      const ok = list.filter((g) => g && typeof g.id === 'string' && g.available !== false && !isChampionship(g.id));
      cache = ok.length ? ok.map((g, i) => build(g.id, g, i)) : FALLBACK;
      return cache;
    }).catch(() => (cache = FALLBACK));
  }
  return p;
}

/** All arena games in server order. Never empty; renders the known games immediately (no loading flash). */
export function useArenaGames(): ArenaGame[] {
  const [list, setList] = useState<ArenaGame[]>(cache ?? FALLBACK);
  useEffect(() => { let alive = true; load().then((l) => alive && setList(l)); return () => { alive = false; }; }, []);
  return list;
}

const WORDS = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];
export const countWord = (n: number) => WORDS[n] ?? String(n);
