import type { GameSource } from './source';

export interface GameHudProps {
  source: GameSource;
  tick: { t: number; frame: number[]; rate: number; n: number };
  follow: number | null;
  onSelect: (slot: number) => void;
  /** phone-sized layout */
  small: boolean;
  status: 'live' | 'replay' | 'final' | 'deciding' | 'connecting';
}
