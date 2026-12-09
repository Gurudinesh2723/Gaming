/** Signature Collection data layer (server: GET /api/collection, /api/collection/:id, POST /api/collection/:id/adopt). */
import { COLLECTION, type PresetId, type RarityTier, type TopClass, type TopConfig, type TopStats } from '@vortrix/sim';

export interface BenchRecord {
  id: string; rank: number; rating: number; games: number; wins: number; losses: number; draws: number;
  winRate: number; koRate: number; avgSpinLeft: number; kos: { 'ring-out': number; 'spin-out': number; burst: number }; matchIds: number[];
}
export interface H2H { opponentId: string; wins: number; losses: number; draws: number; matchId: number | null }
export interface SigTop {
  id: string; name: string; series: string; tagline: string; lore: string; rarityTier: RarityTier;
  top: TopConfig; recommendedPreset: PresetId; presetLabel: string; stats: TopStats; image: string;
  benchmark: BenchRecord | null; h2h?: H2H[];
}
export interface BenchMeta { format: string; seeds: number; totalMatches: number; rulesVersion: string; computedAt: string; method: string }
export interface CollectionResponse { benchmark: BenchMeta | null; tops: SigTop[] }
export type SigDetail = SigTop & { benchmarkMeta: BenchMeta | null };

export const imageOf = (id: string) => `/tops/${id}.png`;
/** Static (client-side) collection — used for instant thumbnails in pickers; ranks always come from the server. */
export const LOCAL_COLLECTION = COLLECTION;

export const CLASS_TONE: Record<TopClass, string> = { attack: '#FF632D', defense: '#2478FF', stamina: '#3CCB8E', balance: '#D9AD59' };
export const TIER_TONE: Record<RarityTier, string> = { Champion: '#D9AD59', Elite: '#C8D0DC', Signature: '#8A93A3' };

/** Readable accent from a colourway (very dark primaries fall back to the secondary). */
export function accentOf(top: TopConfig) {
  const h = top.colorPrimary.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.2 ? top.colorSecondary : top.colorPrimary;
}

