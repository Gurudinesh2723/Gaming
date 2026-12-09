/** Spin renderer adapter: the existing BattleStage, fed through a GameSource → BattleSource adapter. */
import { useMemo } from 'react';
import type { ArenaId } from '@vortrix/sim';
import { BattleStage } from '../../three/battle/BattleStage';
import type { CameraMode } from '../../three/battle/constants';
import type { GameStageProps } from '../common/stage';
import { SpinBattleSource } from './adapter';
import { createCrowdBus, matchSeed } from '../common/stadium';
import type { SpinCrowd } from '../../three/battle/BattleStage';

export { SPIN_CAMERAS } from '../cameras';

const ARENAS = ['titanium', 'obsidian', 'storm', 'solar', 'grand-finals'];

export function SpinStage({ source, camera, follow, onSelect, muted, className, active, lite }: GameStageProps) {
  const bs = useMemo(() => new SpinBattleSource(source), [source]);
  const arena = (ARENAS.includes(source.venue ?? '') ? source.venue : 'titanium') as ArenaId;
  const crowd = useMemo<SpinCrowd>(() => ({
    bus: createCrowdBus(),
    seed: matchSeed(source as never),
    winner: () => (source.result && source.t >= source.duration - 0.05 ? source.result.winnerTeam : undefined),
  }), [source]);
  return (
    <BattleStage className={className} source={bs} arena={arena} camera={camera as CameraMode} follow={follow} muted={muted}
      onSelectAgent={onSelect} active={active} lite={lite} crowd={crowd} />
  );
}
export default SpinStage;
