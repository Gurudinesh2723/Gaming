/**
 * Shared stadium + robot audience for every game (contract used by all game stages).
 *
 *   const bus = useMemo(createCrowdBus, []);
 *   bus.cue('cheer', 0.8, team); bus.setTension(0.6); bus.cue('victory', 1, winnerTeam);
 *   <Stadium bus={bus} game="chess" seed={seed} venue={venueId} layout="hall" bounds={{ w: 10, d: 10 }} teamColors={[a, b]} muted={muted} lite={lite} />
 *
 * Pages that only need labels (no three.js) can import from './stadium/venues' directly.
 */
export type { CrowdCue, CrowdBus } from './bus';
export { createCrowdBus } from './bus';
export type { StadiumLayout, VenueTheme } from './venues';
export { venueVariants, pickVenue, DEFAULT_LAYOUT } from './venues';
export type { StadiumProps } from './Stadium';
export { Stadium, stadiumFootprint, defaultStadiumScale } from './Stadium';
export { matchSeed } from './seed';
