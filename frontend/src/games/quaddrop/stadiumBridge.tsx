/**
 * STADIUM INTEGRATION POINT (single spot): the shared stadium + robot audience from games/common/stadium, packed
 * with crowd cards behind the robot rows (games/common/denseStadium). The stage renders <StadiumMount> around its
 * play area and fires crowd cues on the bus.
 */
export { createCrowdBus, matchSeed, DEFAULT_LAYOUT, type CrowdBus, type CrowdCue } from '../common/stadium';
export { DenseStadium as StadiumMount } from '../common/denseStadium';
