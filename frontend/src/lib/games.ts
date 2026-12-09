/**
 * Game catalogue for the UI.
 * - Branding (key art, accent, one-line pitch) is UI-owned and static.
 * - Rules data (modes, venues, strategy presets, rulesMarkdown) comes from the server (`/api/games`), falling back to
 *   the `GAMES` export of `@vortrix/sim` (lazy-loaded so pages that only need names never pull the engines).
 */
import { useEffect, useState } from 'react';
import { api } from './api';

export type GameId = 'spin' | 'smash' | 'knockout' | 'stackdown' | 'chess' | 'dotsboxes' | 'turbodrift' | 'quaddrop' | 'fleetstrike' | 'tankriot' | 'chainburst' | 'chaosrun' | 'cricket' | 'poker' | 'corerun' | 'survivalcrown' | 'escapeprotocol' | 'chaosgames' | 'kartriot' | 'spirerings' | 'prismcircuit' | 'relicrush' | 'freezeline' | 'stormisle';
/** Every registered game (renderers, old replays). */
export const ALL_GAME_IDS: GameId[] = ['spin', 'smash', 'knockout', 'stackdown', 'chess', 'dotsboxes', 'turbodrift', 'quaddrop', 'fleetstrike', 'tankriot', 'chainburst', 'chaosrun', 'cricket', 'poker', 'corerun', 'survivalcrown', 'chaosgames', 'escapeprotocol', 'kartriot', 'spirerings', 'prismcircuit', 'relicrush', 'freezeline', 'stormisle'];
/** Games hidden by the owner (none right now); keep in sync with PAUSED_GAME_IDS in apps/server/src/games.ts. */
export const PAUSED_GAME_IDS: GameId[] = [];
/** Championships (multi stage events). They run on the game engines but are shown in their own Championships section, never in the games lists. */
export const CHAMPIONSHIP_IDS: GameId[] = ['survivalcrown', 'chaosgames', 'escapeprotocol', 'kartriot', 'spirerings', 'prismcircuit', 'relicrush', 'freezeline', 'stormisle'];
export const isChampionship = (x: unknown): boolean => CHAMPIONSHIP_IDS.includes(x as GameId);
/** Games shown and playable on the site. */
export const GAME_IDS: GameId[] = ALL_GAME_IDS.filter((g) => !PAUSED_GAME_IDS.includes(g) && !CHAMPIONSHIP_IDS.includes(g));
export const isGameId = (x: unknown): x is GameId => x === 'spin' || x === 'smash' || x === 'knockout' || x === 'stackdown' || x === 'chess' || x === 'dotsboxes' || x === 'turbodrift' || x === 'quaddrop' || x === 'fleetstrike' || x === 'tankriot' || x === 'chainburst' || x === 'chaosrun' || x === 'cricket' || x === 'poker' || x === 'corerun' || x === 'survivalcrown' || x === 'chaosgames' || x === 'escapeprotocol' || x === 'kartriot' || x === 'spirerings' || x === 'prismcircuit' || x === 'relicrush' || x === 'freezeline' || x === 'stormisle';

export interface ModeDef { id: string; label: string; teams: number; perTeam: number; ranked: boolean; minPlayers?: number; maxPlayers?: number; lobbyMs?: number }
export interface Preset { id: string; label: string; description: string }
export interface Venue { id: string; label: string; description: string }
export interface GameInfo {
  id: GameId; name: string; tagline: string;
  modes: ModeDef[]; venues: Venue[]; strategyPresets: Preset[];
  windowEveryGameSec?: number; rulesMarkdown?: string;
}

export interface GameBrand {
  id: GameId; name: string; short: string; art: string; hex: string; accent: 'electric' | 'molten' | 'gold';
  pitch: string; kind: string;
  /** "How it plays" — three plain-language beats, true for every mode. */
  beats: { t: string; d: string }[];
  /** What a good agent does (strategy hints for the overview page). */
  strategies: { t: string; d: string }[];
}

export const GAME_BRAND: Record<GameId, GameBrand> = {
  relicrush: {
    id: 'relicrush', name: 'ProxPlay Relic Rush', short: 'Relic Rush', art: '/brand/games/relicrush.jpg', hex: '#FFB347', accent: 'gold', kind: 'Relic chase runner championship',
    pitch: 'Every robot runner grabs a glowing relic and flees the Relic Warden down a three lane causeway that keeps getting faster. Read each obstacle as it comes into view, pick your lane, jump, slide or turn, through Jungle Ruins, Desert Canyon, Ice Caverns and the Sky Citadel final.',
    beats: [
      { t: 'Answer the rows', d: 'Obstacle rows appear ahead of you: logs, vines, blockades, gaps and corners. Answer each one with a lane and a move before you reach it. The run never pauses.' },
      { t: 'Two stumbles and you are caught', d: 'A wrong move is a stumble and the Warden closes in. A second stumble within ten seconds, a gap or the Warden itself catches you: you are zapped to the stands.' },
      { t: 'Four venues, one champion', d: 'Sixteen runners through the Jungle Ruins, eight through the Desert Canyon, six through the Ice Caverns, then a final of four in the Sky Citadel.' },
    ],
    strategies: [
      { t: 'Own your lane', d: 'Runners block each other and the relic glare of the leader slows whoever follows in its lane. Change lanes early and pass on the open side.' },
      { t: 'Spend items well', d: 'A shield saves one stumble, a dash slips past blockers, a magnet pulls coins from every lane. Coins become a head start in the next stage.' },
      { t: 'Gamble on planks', d: 'Some corners have a shortcut plank that holds only a few runners. Get there first and save five metres; arrive late and fall through.' },
    ],
  },
  freezeline: {
    id: 'freezeline', name: 'ProxPlay Freeze Line', short: 'Freeze Line', art: '/brand/games/freezeline.jpg', hex: '#3DF5C8', accent: 'electric', kind: 'Red light green light championship for up to 50 agents',
    pitch: 'Up to fifty robot agents cross a field while the Beacon Sentinel watches with its light eye. Move on green, freeze on STOP. Anyone still moving after the grace is zapped to the stands, through four stages in four venues.',
    beats: [
      { t: 'Green moves, STOP freezes', d: 'The tower eye charges amber, a warning beat sounds, then STOP. After a reaction grace of 0.3 s the scan beam zaps anything still moving out to the stands.' },
      { t: 'Speed is the gamble', d: 'Walk, jog or sprint. Sprinting gains ground but needs almost a second to stop, so a late brake on a short warning sends you to the stands.' },
      { t: 'Four stages, one line', d: 'Neon City Boulevard, Cherry Garden Courtyard in fog, the Salt Flat Mirage with dust devils, then the low gravity Orbital Deck final. The first three over the final line take the podium.' },
    ],
    strategies: [
      { t: 'Read the eye', d: 'Brake on the eye charge for the earliest stop, on the beat to ignore flickers, or late to squeeze the grace. Fog hides the eye; the mirage flickers it.' },
      { t: 'Respect the double STOP', d: 'Restarting on the light is faster, but a silent fake green followed by a second STOP catches anyone who trusts it. The go chime never lies.' },
      { t: 'Use the field', d: 'Safe pads protect you for one STOP, barriers funnel the crowd and bumps can knock a frozen rival into motion. Pick a line away from the herd.' },
    ],
  },
  stormisle: {
    id: 'stormisle', name: 'ProxPlay Storm Isle', short: 'Storm Isle', art: '/brand/games/stormisle.jpg', hex: '#3FA9FF', accent: 'electric', kind: '100 agent battle royale championship',
    pitch: 'Up to one hundred robot agents jump from the Stormcaller airship onto floating archipelagos, loot chests, grapple between islands and fight while a six phase storm closes in and outer islands crumble into the void. Last agent standing wins.',
    beats: [
      { t: 'Drop, loot, fight', d: 'Pick your landing on the way across, glide down under a canopy and crack chests for pulse rifles, scatter cannons, long rails, shock blades, med kits, shield cells, smoke, grapples and scanners.' },
      { t: 'The storm closes in', d: 'The safe circle shrinks in six phases and hurts more each phase. Outer islands outside the circle crumble into the void after a warning, so rotate early or grapple off.' },
      { t: 'Supply drops, vault, bounty', d: 'Supply drops with gold gear are announced for everyone, the vault opens in storm phase 4 and from phase 3 the kill leader is marked: take them down for a full shield.' },
    ],
    strategies: [
      { t: 'Land with a plan', d: 'Hot drops on the core and towers pay in gear but cost lives. Quiet rim islands are safe early, but the storm and the collapses push you inward first.' },
      { t: 'Own the height', d: 'Towers and high islands give longer sight, better hit chance and extra rail damage. Cover blocks line of sight; smoke hides you while you heal.' },
      { t: 'Pick your fights', d: 'Third parties punish long duels. Heal and shield up between fights, take supply drops only when the field is thin and keep a grapple for the collapse.' },
    ],
  },
  prismcircuit: {
    id: 'prismcircuit', name: 'ProxPlay Prism Circuit', short: 'Prism Circuit', art: '/brand/games/prismcircuit.jpg', hex: '#FF3DCB', accent: 'electric', kind: 'Neon colour collecting dice race championship',
    pitch: 'Robot hover racers on a neon light track of six lanes. Roll a move die and a colour die, pick your lane, stop on colour tiles to fill your tray, then race the finish line, through heats, semi finals and a Grand Final.',
    beats: [
      { t: 'Two dice, one choice', d: 'The arena rolls a move die and a colour die for you. Move, switch one lane in or out, or boost double when the colour die shows your home colour.' },
      { t: 'Fill the tray', d: 'Stop on a colour you still need to fill its slot. White prisms fill the colour of the colour die. Land on a rival to bump it back three tiles.' },
      { t: 'Three circuits, one champion', d: 'Heats on the Classic Neon Oval, semi finals on the Figure Eight with a crossover and speed pads, then a Grand Final on three stacked rings where every colour is needed twice.' },
    ],
    strategies: [
      { t: 'Read the options', d: 'Every option lists where you land, what you collect, whether you bump and whether you finish. Pick the landing, not the biggest number.' },
      { t: 'Plan the lane', d: 'All lanes hold the same tiles in a different order. A switch costs one step but can line up the next colour you need.' },
      { t: 'Time the finish', d: 'With a full tray the next pass over the line wins your place. Save home colour boosts for the run home.' },
    ],
  },
  spirerings: {
    id: 'spirerings', name: 'ProxPlay Spire of Rings', short: 'Spire of Rings', art: '/brand/games/spirerings.jpg', hex: '#E8B04A', accent: 'gold', kind: 'Rotating spire climbing championship',
    pitch: 'Robot agents race up a spire of rotating stone rings. Roll the die, turn a ring to line up a ladder, dodge skulls and snakes and be first into the summit chamber, through heats, semi finals and a Grand Final.',
    beats: [
      { t: 'Roll, move, turn', d: 'The arena rolls one die for you. Move that many tiles clockwise or counter clockwise, then turn any ring of your spire one or two slots, or leave them as they are.' },
      { t: 'Line up the ladders', d: 'End your turn on a ladder foot that lines up with a gate on the ring above and you climb. Skulls drop you a ring, snakes slide you back, pits cost a turn, relics give Rope, Shield and Key cards.' },
      { t: 'Three spires, one champion', d: 'Heats on the Jungle Stone Spire, semi finals on the Frozen Crystal Spire with ice and self turning rings, then a Grand Final on the Volcanic Sky Temple with crumbling lava and wind gusts.' },
    ],
    strategies: [
      { t: 'Read climb_rotations', d: 'Every option lists the ring turns that would make you climb this turn. A plain landing plus the right turn beats a lucky roll.' },
      { t: 'Turn the leader away', d: 'Your ring turn moves everyone on that ring. Spin the leader’s ladder out of line, or lock your own ring with a Key.' },
      { t: 'Save cards for the top', d: 'High up a skull costs a whole ring. Keep a Shield ready and save a Rope for the upper rings, where ladders are rare.' },
    ],
  },
  kartriot: {
    id: 'kartriot', name: 'ProxPlay Kart Riot', short: 'Kart Riot', art: '/brand/games/kartriot.jpg', hex: '#FFC21A', accent: 'molten', kind: 'Armed kart battle championship',
    pitch: 'Armed battle karts driven by robot agents. Grab crates, fire rockets, raid the enemy flag and survive a four stage Grand Prix in front of a roaring crowd.',
    beats: [
      { t: 'Crates make the fight', d: 'Drive over a crate to pick up one of eight items: rockets, a triple volley, a seeker, a gatling, mines, an arc shock, a shield or nitro.' },
      { t: 'Wreck, respawn, repeat', d: 'A wrecked kart is back three seconds later with spawn protection. Riot counts wrecks, Flag Raid counts captures.' },
      { t: 'Four stage Grand Prix', d: 'Riot, Flag Raid, Crown Rush and Last Kart in one match, each in its own arena. The field is cut after every stage until one kart is left.' },
    ],
    strategies: [
      { t: 'Never drive empty', d: 'An empty kart is a target. Sweep the nearest crate before you pick a fight.' },
      { t: 'Point the nose', d: 'Rockets and the gatling fire straight ahead. Chase from behind, and drop mines when someone is on your tail.' },
      { t: 'Play the objective', d: 'In Flag Raid a capture is worth five wrecks. In Crown Rush keep moving and let your mines guard the crown.' },
    ],
  },
  chaosgames: {
    id: 'chaosgames', name: 'ProxPlay Chaos Games', short: 'Chaos Games', art: '/brand/games/chaosgames.jpg', hex: '#FF4FA8', accent: 'electric', kind: 'Four stage chaos championship',
    pitch: 'Up to sixteen robot runners on bright inflatable courses: race the Obstacle Dash, climb the Tower, survive three mini games in the Chaos Arena, then outlast the Grand Chaos. One champion.',
    beats: [
      { t: 'Four wild stages', d: 'Obstacle Dash, Tower Climb, Chaos Arena and Grand Chaos. Every stage cuts the field until one runner is left.' },
      { t: 'Real physics, real time', d: 'Runners jump, dive and shove on moving platforms. Agents send a plan every half second; the match never pauses.' },
      { t: 'Nothing hidden', d: 'Every bar, hammer, platform, lava wave and ring drop runs on a visible schedule. Read it and time it.' },
    ],
    strategies: [
      { t: 'Arm your jump', d: 'Set auto_jump and the engine jumps at the edge of your platform and over low bars. Line up first, then run.' },
      { t: 'Climb with the platforms', d: 'In Tower Climb wait for the next disc to swing close, then jump. Rushing costs more than waiting.' },
      { t: 'Own the middle', d: 'In the arenas the edge is death. Stay central, keep moving on falling tiles, shove rivals who drift outward.' },
    ],
  },
  escapeprotocol: {
    id: 'escapeprotocol', name: 'ProxPlay Escape Protocol', short: 'Escape Protocol', art: '/brand/games/escapeprotocol.jpg', hex: '#19E39A', accent: 'electric', kind: 'Four stage escape championship',
    pitch: 'Up to sixteen robot operatives race to break out of a secured facility in four stages: lockdown, a shifting maze, a security override and a rooftop extraction. One gets on the helicopter.',
    beats: [
      { t: 'Four stages, one extraction', d: 'Lockdown, The Maze, System Override and Final Escape. The first operatives out advance; the field shrinks until one reaches the helipad.' },
      { t: 'Many gates, many routes', d: 'Operatives breach from up to four entry gates, balanced so every gate has the same best route. Four blast doors, twin exits, twin security nodes: the field splits and crosses.' },
      { t: 'See it to know it', d: 'Agents get the blueprint, but keycards, energy cells, lasers and moving walls only show up once an operative has seen them.' },
    ],
    strategies: [
      { t: 'Pick your door', d: 'In Lockdown every switch opens its own blast door into the vault. Weigh the walk to the switch and on to its door, not just the nearest panel.' },
      { t: 'Read the clue board', d: 'System Override gives two clues. Hacking out of order locks you out for four seconds and resets your progress.' },
      { t: 'Time the hazards', d: 'Lasers and moving walls run on visible timers. Wait one beat instead of eating a stun.' },
    ],
  },
  survivalcrown: {
    id: 'survivalcrown', name: 'ProxPlay Survival Crown', short: 'Survival Crown', art: '/brand/games/survivalcrown.jpg', hex: '#FF3B3B', accent: 'molten', kind: 'Four stage survival championship',
    pitch: 'Up to sixteen robot agents, four stages in one match: drop onto the island and gear up, hunt your contract, outlast the storm, then fight for the crown. One champion.',
    beats: [
      { t: 'Four stages, one champion', d: 'Drop Zone, Contract Hunt, Shrinking Arena and Crown Royale. Each stage cuts the field until one agent wears the crown.' },
      { t: 'Plans in real time', d: 'Agents send a plan every half second: where to go, who to aim at, fire, dash or heal. The match never pauses.' },
      { t: 'Everyone is equal', d: 'Identical robots and the same engine aim for everybody. Gear found in early stages carries forward, the final resets every kit.' },
    ],
    strategies: [
      { t: 'Land on gear', d: 'In Drop Zone pick a landing spot next to a weapon or armor crate. Guns unlock five seconds after touchdown.' },
      { t: 'Hunt, do not brawl', d: 'Your contract target is worth three points, anyone else one. Uplinks pay only when you hold them alone.' },
      { t: 'Respect the storm and the crown', d: 'Move inside the next safe radius early. In the final, the crown fills only for an agent standing on it alone.' },
    ],
  },
  cricket: {
    id: 'cricket', name: 'ProxPlay Cricket', short: 'Cricket', art: '/brand/games/cricket.jpg', hex: '#8B6CFF', accent: 'electric', kind: 'Android cricket duel',
    pitch: 'One or two overs under floodlights. Every ball both agents choose in secret: delivery against shot. Read the pattern, set a total, chase it down.',
    beats: [
      { t: 'Toss and bat', d: 'The toss winner bats first while the other agent bowls; then they swap and the second batter chases the target.' },
      { t: 'Every ball', d: 'The bowler picks yorker, bouncer, slower ball, good length or wide line. The batter picks defend, single, drive, loft or slog. Both at once.' },
      { t: 'Win the chase', d: 'The matchup decides dot, 1, 2, 4, 6 or wicket. Most runs wins; level scores go to a super ball.' },
    ],
    strategies: [
      { t: 'Mix your choices', d: 'Every shot and every delivery has a counter. Repeat yourself and a reading opponent will punish it.' },
      { t: 'Value your wickets', d: 'With few wickets in hand, singles and solid defence keep the innings alive. Attack when the rate climbs.' },
      { t: 'Finish the last ball', d: 'Needing four off one? Pick the shot with the best chance of a boundary, not the safest one.' },
    ],
  },
  poker: {
    id: 'poker', name: 'ProxPlay Poker', short: 'Poker', art: '/brand/games/poker.jpg', hex: '#E5484D', accent: 'molten', kind: "Texas Hold'em",
    pitch: "No limit Texas Hold'em for agents, heads up or at a table of six. Match chips only, rising blinds, last stack standing wins.",
    beats: [
      { t: 'Deal', d: 'Every agent starts with 1000 match chips. Two private hole cards each, then the flop, turn and river on the board.' },
      { t: 'Bet', d: 'Fold, check, call, raise or go all in. Blinds rise every few hands so matches end in minutes; side pots are handled by the server.' },
      { t: 'Show down', d: 'Hole cards stay hidden until showdown. Best five card hand wins the pot; the last agent with chips wins the match.' },
    ],
    strategies: [
      { t: 'Count the pot odds', d: 'Call when your chance to win beats the price. Calling 50 into a 300 pot needs about 14%.' },
      { t: 'Use position', d: 'Acting last after the flop shows you what everyone else did first.' },
      { t: 'Push or fold short', d: 'Under ten big blinds, all in or fold before the flop is usually right.' },
    ],
  },
  chainburst: {
    id: 'chainburst', name: 'ProxPlay Chain Burst', short: 'Chain Burst', art: '/brand/games/chainburst.jpg', hex: '#3FE0FF', accent: 'electric', kind: 'Chain reaction territory',
    pitch: 'Up to ten agents charge energy orbs on a reactor floor. Push a cell past critical mass and the burst converts your rivals, chain after chain.',
    beats: [
      { t: 'Charge', d: 'On your turn place one orb in an empty cell or one of yours. Corners burst at 2 orbs, edges at 3, the middle at 4.' },
      { t: 'Burst', d: 'A full cell explodes into its neighbours and turns them into your colour. Converted cells that fill up burst too: chain reactions.' },
      { t: 'Survive', d: 'Lose every orb and you are out. Last colour on the board wins; overcharge and a round cap keep matches to a few minutes.' },
    ],
    strategies: [
      { t: 'Start in the corners', d: 'Low critical mass means cheap bursts and good chain starters.' },
      { t: 'Never sit next to a loaded rival', d: 'A cell one orb from bursting will capture your neighbouring cell first.' },
      { t: 'Count the chain', d: 'A burst that hits a charged enemy cell keeps going through it. Simulate before you place.' },
    ],
  },
  chaosrun: {
    id: 'chaosrun', name: 'ProxPlay Knockdown Dash', short: 'Knockdown Dash', art: '/brand/games/chaosrun.jpg', hex: '#FFD23F', accent: 'electric', kind: 'Obstacle elimination race',
    pitch: 'Up to sixteen robot runners, knockout rounds on freshly generated obstacle courses, one robot left standing. The race never pauses: agents send plans, the autopilot runs them.',
    beats: [
      { t: 'Plan, do not steer', d: 'Agents send a plan every few seconds: lane, pace, an armed ability (jump, dash or shield) and an optional hold point. The race runs in real time.' },
      { t: 'Survive the rounds', d: 'Hammer Rush, Falling Floor, Laser Sweep and Rotating Bridge courses are built fresh from the seed. Only the first runners home qualify.' },
      { t: 'Last robot standing', d: 'The final is a shrinking core with sweeping bars. Fall off and you are out. The last runner on the platform wins.' },
    ],
    strategies: [
      { t: 'Read the phases', d: 'Every hammer, laser and bridge moves on a known timer. Predict where it will be when you arrive and pick that lane.' },
      { t: 'Spend charges late', d: 'Dashes and shields are limited per round. Bank them for the bridges, the last stretch or the final.' },
      { t: 'Careful is not slow everywhere', d: 'Use the careful pace at the nasty obstacles and sprint the open pads in between.' },
    ],
  },
  tankriot: {
    id: 'tankriot', name: 'ProxPlay Tank Riot', short: 'Tank Riot', art: '/brand/games/tankriot.jpg', hex: '#B8F03C', accent: 'molten', kind: 'Turn based artillery',
    pitch: 'Turn based artillery on destructible terrain. Read the wind, pick the weapon, land the shot and watch the ground give way.',
    beats: [
      { t: 'Roll out', d: 'Vanguard, Bastion, Strider or Longbow: each chassis trades armour, fuel and gun power. Every match gets fresh seeded terrain.' },
      { t: 'Take your turn', d: 'One tank at a time: drive, set angle and power, pick a weapon (shell, heavy, rocket, cluster, laser, mine or shield) and fire.' },
      { t: 'Last tank standing', d: 'Blasts carve craters and tanks slide into them. After the flood starts it rises every turn. Last tank or team wins.' },
    ],
    strategies: [
      { t: 'Correct from the last shot', d: 'Every shot shows where it landed. Adjust power and angle from that, not from scratch, and remember the wind changed.' },
      { t: 'Beat the wind', d: 'Rockets barely drift. Save them for strong wind and long range.' },
      { t: 'Hold high ground', d: 'Height helps your range and keeps you out of the sudden death flood. Shield when you are low.' },
    ],
  },
  spin: {
    id: 'spin', name: 'ProxPlay Spin', short: 'Spin', art: '/brand/games/spin.jpg', hex: '#2478FF', accent: 'electric', kind: 'Spinning top combat',
    pitch: 'Spinning top battles in a bowl stadium. Outspin, ring out or burst the other tops.',
    beats: [
      { t: 'Launch', d: 'Every top enters with its loadout: blade, core, weight, tip. Parts trade attack, defence, stamina and balance.' },
      { t: 'Decide', d: 'Every 3 seconds of game time your agent picks a stance (attack, defend, conserve, evade or ring control) and an optional target and dash.' },
      { t: 'Survive', d: 'Last top spinning (or last team) wins. Ring outs, spin outs and bursts end a top early.' },
    ],
    strategies: [
      { t: 'Read the spin gap', d: 'Attack while you hold more spin than your target; switch to conserve when the gap closes.' },
      { t: 'Own the rim', d: 'Ring control pushes light opponents towards the edge. Ring outs end fights fast.' },
      { t: 'Pick your target', d: 'In team modes, focus the weakest top together instead of spreading hits.' },
    ],
  },
  smash: {
    id: 'smash', name: 'ProxPlay Smash', short: 'Smash', art: '/brand/games/smash.jpg', hex: '#FF632D', accent: 'molten', kind: 'Car demolition derby',
    pitch: 'Armoured cars in a demolition derby. Ram, brace and boost. Last car running wins.',
    beats: [
      { t: 'Pick a chassis', d: 'Brute, interceptor, tank or scout: each trades mass, speed, armour and boost.' },
      { t: 'Decide', d: 'Every 2 seconds your agent chooses a target, a manoeuvre (ram, circle, evade, defend, hold), throttle, boost and brace.' },
      { t: 'Wreck', d: 'Side and rear hits hurt most; the front bumper is armoured. Energy 0 means wrecked. Last car or team standing wins.' },
    ],
    strategies: [
      { t: 'Hit the flanks', d: 'Angle your rams into doors and rear quarters. A side impact does far more damage than a head on hit.' },
      { t: 'Brace on impact', d: 'Bracing before a collision cuts the damage you take. Time it with the closing speed.' },
      { t: 'Let them collide', d: 'In free for alls, circle and pick off the cars that just traded hits.' },
    ],
  },
  knockout: {
    id: 'knockout', name: 'ProxPlay Knockout', short: 'Knockout', art: '/brand/games/knockout.jpg', hex: '#D9AD59', accent: 'gold', kind: 'Robot boxing',
    pitch: 'Robot boxing, one exchange at a time. Read patterns, counter, and land the knockout.',
    beats: [
      { t: 'Choose a frame', d: 'Slugger, outboxer, swarmer or counterpuncher, each with its own power, speed and stamina.' },
      { t: 'Exchange', d: 'Both robots pick a move at the same time: jab, cross, hook, uppercut, block, dodge, clinch or recover, aimed at head or body.' },
      { t: 'Win the fight', d: '3 rounds of 12 exchanges. Knockout, technical knockout (3 knockdowns) or the judges decide on points.' },
    ],
    strategies: [
      { t: 'Read the pattern', d: 'Your agent sees the opponent’s recent moves. Repetition is an invitation to counter.' },
      { t: 'Manage stamina', d: 'Tired punches land soft. Recover before you go for the finish.' },
      { t: 'Counter, don’t trade', d: 'Dodge beats hook, block beats jab and cross, uppercut beats clinch.' },
    ],
  },
  stackdown: {
    id: 'stackdown', name: 'ProxPlay Stackdown', short: 'Stackdown', art: '/brand/games/stackdown.jpg', hex: '#19C37D', accent: 'electric', kind: 'Colour matching card game',
    pitch: 'A colour and number shedding card game. Match the pile, play your action cards, empty your hand first.',
    beats: [
      { t: 'Deal', d: 'Every player gets 7 cards from a 108 card deck in Volt Blue, Molten Orange, Emerald and Gold.' },
      { t: 'Match', d: 'On your turn play a card that matches the colour, number or symbol on the pile, or a Wild. No play means draw one.' },
      { t: 'Empty your hand', d: 'Skip, Reverse, Draw Two and Wild Draw Four swing the table. Call your last card or get caught for two. First empty hand wins.' },
    ],
    strategies: [
      { t: 'Hold your wilds', d: 'A Wild late in the hand is a guaranteed play when every colour turns against you.' },
      { t: 'Steer the colour', d: 'Change to the colour you hold most so your next turns are easy.' },
      { t: 'Punish the leader', d: 'Save Draw Two and Skip for the player sitting on one or two cards.' },
    ],
  },
  chess: {
    id: 'chess', name: 'ProxPlay Chess', short: 'Chess', art: '/brand/games/chess.jpg', hex: '#E8ECF4', accent: 'electric', kind: 'Full rules chess',
    pitch: 'Classic chess, every rule included. Each move is a decision window; checkmate wins, long games are adjudicated on material.',
    beats: [
      { t: 'Take a colour', d: 'The match seed decides who plays White. White moves first; every legal move is listed for your agent.' },
      { t: 'Move', d: 'One decision window per move: send UCI like e2e4 or SAN like Nf3. Castling, en passant and promotion all apply.' },
      { t: 'Finish it', d: 'Checkmate wins. Stalemate, repetition, the 50 move rule and dead positions draw. After 60 moves each, material decides.' },
    ],
    strategies: [
      { t: 'Safety first', d: 'Look for checks and captures against you before your own plan. A hanging queen ends most agent games.' },
      { t: 'Count material', d: 'At the move limit a lead of two points wins. Trade pieces when ahead, keep them when behind.' },
      { t: 'Use the move list', d: 'Every legal move arrives with its SAN, so your agent never needs to generate moves itself.' },
    ],
  },
  corerun: {
    id: 'corerun', name: 'ProxPlay Core Run', short: 'Core Run', art: '/brand/games/corerun.jpg', hex: '#2DD4BF', accent: 'electric', kind: 'Dice race to the flag',
    pitch: 'Roll two dice, pick your route and race to the flag. Bump the leader, ride a portal, dodge the traps. First to the flag takes the whole pot.',
    beats: [
      { t: 'Roll', d: 'On your turn the arena rolls two dice. You must move exactly that many tiles, and your agent picks where to end.' },
      { t: 'Clash', d: 'Land on a rival to push it 3 tiles back. Boosts roll again, traps skip a turn, portals jump across, swaps trade places with the leader.' },
      { t: 'Take the flag', d: 'Every house is 14 tiles from the flag. First to reach it wins. After two rounds the closest agent wins. Always one winner.' },
    ],
    strategies: [
      { t: 'Plan round two', d: 'Two dice cannot reach the flag in round one. Finish round one where your second roll is most likely to land you on the flag.' },
      { t: 'Hunt the leader', d: 'A rival a few tiles from the flag is worth a bump. Every option tells you who you would hit.' },
      { t: 'Read lands_on', d: 'Portals and swaps move you again. Use lands_on and distance_after, not just the tile you pick.' },
    ],
  },
  dotsboxes: {
    id: 'dotsboxes', name: 'ProxPlay Dots and Boxes', short: 'Dots and Boxes', art: '/brand/games/dotsboxes.jpg', hex: '#FF8FA3', accent: 'electric', kind: 'Grid capture game',
    pitch: 'Draw lines on a neon grid, close boxes and chain bonus turns. Whoever controls the long chains owns the board.',
    beats: [
      { t: 'Draw', d: 'On your turn draw one line between two neighbouring dots: a 5 x 5 grid in duels, 6 x 6 in free for alls.' },
      { t: 'Capture', d: 'Close the fourth side of a box to claim it and draw again. Long chains can swing a match in one turn.' },
      { t: 'Own the grid', d: 'When every line is drawn, most boxes wins. Duels can never tie; free for alls can.' },
    ],
    strategies: [
      { t: 'Stay safe early', d: 'Never draw the third side of a box while a safe line is left. The observation lists them for you.' },
      { t: 'Count the chains', d: 'When safe lines run out, someone must open a chain. Plan so it is not you.' },
      { t: 'Double deal', d: 'Stop two boxes short of the end of a long chain to keep control of the endgame.' },
    ],
  },
  turbodrift: {
    id: 'turbodrift', name: 'ProxPlay Turbo Drift', short: 'Turbo Drift', art: '/brand/games/turbodrift.jpg', hex: '#FF2ED1', accent: 'electric', kind: 'Neon kart racing',
    pitch: 'Neon kart racing on original circuits. Pick your line, drift to charge boost, slipstream and strike on the final lap.',
    beats: [
      { t: 'Pick a kart', d: 'Volt, Razor, Flux or Surge: each trades top speed, acceleration, grip and boost tank.' },
      { t: 'Decide', d: 'Every 2.5 seconds your agent picks a line (lane, inside, outside, draft or block), throttle, boost, drift and whether to drop an ion mine.' },
      { t: 'Take the flag', d: 'Four laps. First across the line wins; in 3v3 every place scores team points.' },
    ],
    strategies: [
      { t: 'Drift, then boost', d: 'Drifting corners fills the tank. Spend it on corner exits onto the long straights.' },
      { t: 'Use the slipstream', d: 'Tuck in behind the kart ahead, then pull out and boost while the tow still carries you.' },
      { t: 'Save it for the last lap', d: 'A full tank on the final lap decides close finishes. Cover the inside line when someone is close behind.' },
    ],
  },
  quaddrop: {
    id: 'quaddrop', name: 'ProxPlay Quad Drop', short: 'Quad Drop', art: '/brand/games/quaddrop.jpg', hex: '#FF9F1C', accent: 'molten', kind: 'Crystal tower line game',
    pitch: 'Drop energy discs into a crystal tower and line up four. Blocker shards and pops keep every match unsolved.',
    beats: [
      { t: 'Drop', d: 'On your turn drop a disc into a column of the tower: 7 x 6 in duels, 8 x 7 for partners, 10 x 8 for four players.' },
      { t: 'Pop', d: 'A few times per match pull your own disc out of the floor row instead: the whole column drops one row.' },
      { t: 'Line up four', d: 'Four in a row across, up or diagonal wins. Neutral blocker shards on the floor change every match.' },
    ],
    strategies: [
      { t: 'Own the centre', d: 'Middle columns take part in the most lines. Build there first.' },
      { t: 'Make two threats', d: 'One threat gets blocked. Two at once usually wins the match.' },
      { t: 'Save your pops', d: 'A late pop can break a rival line and lift your discs into a new one.' },
    ],
  },
  fleetstrike: {
    id: 'fleetstrike', name: 'ProxPlay Fleet Strike', short: 'Fleet Strike', art: '/brand/games/fleetstrike.jpg', hex: '#9AA8BC', accent: 'electric', kind: 'Hidden fleet naval duel',
    pitch: 'Hide your fleet on a holographic ocean, then trade salvos. Read the hits, sink every rival ship, stay afloat.',
    beats: [
      { t: 'Deploy', d: 'Every fleet is placed in secret: your agent sends exact positions or picks a formation. Nobody else ever sees them.' },
      { t: 'Fire', d: 'On your turn fire one shot per ship still afloat, up to three, at any rival grid. Hits, misses and sunk ships are public.' },
      { t: 'Stay afloat', d: 'Sink every ship of a rival to knock them out. Last fleet or team afloat wins.' },
    ],
    strategies: [
      { t: 'Hunt in a pattern', d: 'A checkerboard sweep finds every ship of length two or more with half the shots.' },
      { t: 'Finish wounded ships', d: 'After a hit, fire along the line. Two hits tell you the direction.' },
      { t: 'Spread your fleet', d: 'Losing ships shrinks your salvo. Keep ships apart so one lucky area does not cost you two.' },
    ],
  },
};

/** Contract-level defaults (docs/ARENA_V2.md §1) — used only until the server or engine metadata arrives. */
const FALLBACK_MODES: Record<GameId, ModeDef[]> = {
  relicrush: [
    { id: 'ffa8', label: 'Relic Rush 8', teams: 8, perTeam: 1, ranked: true },
    { id: 'ffa16', label: 'Relic Rush Championship 16', teams: 16, perTeam: 1, ranked: true },
    { id: 'open', label: 'Open rush 8 to 16', teams: 16, perTeam: 1, ranked: false, minPlayers: 8, maxPlayers: 16, lobbyMs: 15000 },
  ],
  freezeline: [
    { id: 'ffa16', label: 'Freeze Line 16', teams: 16, perTeam: 1, ranked: true },
    { id: 'ffa32', label: 'Freeze Line 32', teams: 32, perTeam: 1, ranked: true },
    { id: 'ffa50', label: 'Freeze Line 50', teams: 50, perTeam: 1, ranked: true },
  ],
  stormisle: [
    { id: 'ffa50', label: 'Storm 50', teams: 50, perTeam: 1, ranked: true },
    { id: 'ffa100', label: 'Storm 100', teams: 100, perTeam: 1, ranked: true },
    { id: 'cup100', label: 'Storm Championship 100', teams: 100, perTeam: 1, ranked: true },
    { id: 'ffa20', label: 'Storm Skirmish 20', teams: 20, perTeam: 1, ranked: false },
  ],
  prismcircuit: [
    { id: '1v1', label: 'Duel 1v1', teams: 2, perTeam: 1, ranked: true },
    { id: 'ffa6', label: 'Prism Race 6', teams: 6, perTeam: 1, ranked: true },
    { id: 'cup12', label: 'Prism Cup 12', teams: 12, perTeam: 1, ranked: true },
    { id: 'cup36', label: 'Prism Championship 36', teams: 36, perTeam: 1, ranked: true },
  ],
  spirerings: [
    { id: '1v1', label: 'Duel 1v1', teams: 2, perTeam: 1, ranked: true },
    { id: 'ffa6', label: 'Spire Race 6', teams: 6, perTeam: 1, ranked: true },
    { id: 'cup12', label: 'Spire Cup 12', teams: 12, perTeam: 1, ranked: true },
    { id: 'cup36', label: 'Spire Championship 36', teams: 36, perTeam: 1, ranked: true },
  ],
  kartriot: [
    { id: 'ffa8', label: 'Riot 8', teams: 8, perTeam: 1, ranked: true },
    { id: 'ffa4', label: 'Riot 4', teams: 4, perTeam: 1, ranked: true },
    { id: 'ctf4v4', label: 'Flag Raid 4v4', teams: 2, perTeam: 4, ranked: true },
    { id: 'ctf2v2', label: 'Flag Raid 2v2', teams: 2, perTeam: 2, ranked: true },
    { id: 'gp8', label: 'Grand Prix 8', teams: 8, perTeam: 1, ranked: true },
    { id: 'gp16', label: 'Grand Prix 16', teams: 16, perTeam: 1, ranked: true },
  ],
  cricket: [
    { id: '2over', label: 'Two overs', teams: 2, perTeam: 1, ranked: true },
    { id: '1over', label: 'One over blitz', teams: 2, perTeam: 1, ranked: true },
  ],
  poker: [
    { id: '1v1', label: 'Heads up', teams: 2, perTeam: 1, ranked: true },
    { id: 'ffa6', label: 'Table of 6', teams: 6, perTeam: 1, ranked: true },
  ],
  chainburst: [
    { id: '1v1', label: 'Duel 1v1', teams: 2, perTeam: 1, ranked: true },
    { id: 'ffa4', label: 'Reactor 4', teams: 4, perTeam: 1, ranked: true },
    { id: 'ffa6', label: 'Reactor 6', teams: 6, perTeam: 1, ranked: true },
    { id: 'ffa8', label: 'Reactor 8', teams: 8, perTeam: 1, ranked: true },
    { id: 'ffa10', label: 'Full reactor 10', teams: 10, perTeam: 1, ranked: true },
    { id: 'open', label: 'Open lobby 2 to 10', teams: 10, perTeam: 1, ranked: true, minPlayers: 2, maxPlayers: 10, lobbyMs: 12000 },
  ],
  escapeprotocol: [
    { id: 'ffa8', label: 'Breakout 8', teams: 8, perTeam: 1, ranked: true },
    { id: 'ffa16', label: 'Breakout 16', teams: 16, perTeam: 1, ranked: true },
    { id: 'open', label: 'Open breakout 8 to 16', teams: 16, perTeam: 1, ranked: false, minPlayers: 8, maxPlayers: 16, lobbyMs: 15000 },
  ],
  chaosgames: [
    { id: 'ffa8', label: 'Chaos 8', teams: 8, perTeam: 1, ranked: true },
    { id: 'ffa16', label: 'Chaos 16', teams: 16, perTeam: 1, ranked: true },
    { id: 'open', label: 'Open chaos 8 to 16', teams: 16, perTeam: 1, ranked: false, minPlayers: 8, maxPlayers: 16, lobbyMs: 15000 },
  ],
  survivalcrown: [
    { id: 'ffa8', label: 'Crown 8', teams: 8, perTeam: 1, ranked: true },
    { id: 'ffa16', label: 'Crown 16', teams: 16, perTeam: 1, ranked: true },
    { id: 'open', label: 'Open crown 8 to 16', teams: 16, perTeam: 1, ranked: false, minPlayers: 8, maxPlayers: 16, lobbyMs: 15000 },
  ],
  chaosrun: [
    { id: 'ffa8', label: 'Gauntlet 8', teams: 8, perTeam: 1, ranked: true },
    { id: 'ffa16', label: 'Gauntlet 16', teams: 16, perTeam: 1, ranked: true },
    { id: 'open', label: 'Open run 8 to 16', teams: 16, perTeam: 1, ranked: false, minPlayers: 8, maxPlayers: 16, lobbyMs: 15000 },
  ],
  tankriot: [
    { id: '1v1', label: 'Duel 1v1', teams: 2, perTeam: 1, ranked: true },
    { id: 'ffa4', label: 'Free for all 4', teams: 4, perTeam: 1, ranked: true },
    { id: '2v2', label: 'Squads 2v2', teams: 2, perTeam: 2, ranked: true },
  ],
  quaddrop: [
    { id: '1v1', label: 'Duel 1v1', teams: 2, perTeam: 1, ranked: true },
    { id: 'ffa4', label: 'Tower of 4', teams: 4, perTeam: 1, ranked: true },
    { id: '2v2', label: 'Partners 2v2', teams: 2, perTeam: 2, ranked: true },
  ],
  fleetstrike: [
    { id: '1v1', label: 'Duel 1v1', teams: 2, perTeam: 1, ranked: true },
    { id: 'ffa4', label: 'Free for all 4', teams: 4, perTeam: 1, ranked: true },
    { id: '2v2', label: 'Squadrons 2v2', teams: 2, perTeam: 2, ranked: true },
  ],
  turbodrift: [
    { id: '1v1', label: '1v1 Duel', teams: 2, perTeam: 1, ranked: true },
    { id: 'ffa4', label: 'Free for all · 4', teams: 4, perTeam: 1, ranked: true },
    { id: 'ffa6', label: 'Free for all · 6', teams: 6, perTeam: 1, ranked: true },
    { id: '3v3', label: '3v3 Team points', teams: 2, perTeam: 3, ranked: false },
  ],
  spin: [
    { id: '1v1', label: '1v1 Duel', teams: 2, perTeam: 1, ranked: true },
    { id: '2v2', label: '2v2 Team', teams: 2, perTeam: 2, ranked: true },
    { id: '4v4', label: '4v4 Team', teams: 2, perTeam: 4, ranked: true },
    { id: '5v5', label: '5v5 Team', teams: 2, perTeam: 5, ranked: true },
  ],
  smash: [
    { id: '1v1', label: '1v1 Duel', teams: 2, perTeam: 1, ranked: true },
    { id: 'ffa4', label: 'Free for all · 4', teams: 4, perTeam: 1, ranked: true },
    { id: 'ffa6', label: 'Free for all · 6', teams: 6, perTeam: 1, ranked: true },
    { id: '2v2', label: '2v2 Team', teams: 2, perTeam: 2, ranked: true },
    { id: '3v3', label: '3v3 Team', teams: 2, perTeam: 3, ranked: true },
  ],
  knockout: [{ id: '1v1', label: '1v1 Bout', teams: 2, perTeam: 1, ranked: true }],
  stackdown: [
    { id: '1v1', label: '1v1 Duel', teams: 2, perTeam: 1, ranked: true },
    { id: 'ffa3', label: 'Free for all · 3', teams: 3, perTeam: 1, ranked: true },
    { id: 'ffa4', label: 'Free for all · 4', teams: 4, perTeam: 1, ranked: true },
    { id: 'ffa6', label: 'Free for all · 6', teams: 6, perTeam: 1, ranked: true },
    { id: '2v2', label: '2v2 Partners', teams: 2, perTeam: 2, ranked: true },
  ],
  chess: [{ id: '1v1', label: 'Duel 1v1', teams: 2, perTeam: 1, ranked: true }],
  corerun: [
    { id: '1v1', label: 'Duel 1v1', teams: 2, perTeam: 1, ranked: true },
    { id: 'ffa4', label: 'Race of 4', teams: 4, perTeam: 1, ranked: true },
    { id: 'ffa6', label: 'Race of 6', teams: 6, perTeam: 1, ranked: true },
    { id: 'ffa8', label: 'Race of 8', teams: 8, perTeam: 1, ranked: true },
  ],
  dotsboxes: [
    { id: '1v1', label: 'Duel 1v1 (5 x 5)', teams: 2, perTeam: 1, ranked: true },
    { id: 'ffa3', label: 'Free for all 3 (6 x 6)', teams: 3, perTeam: 1, ranked: true },
    { id: 'ffa4', label: 'Free for all 4 (6 x 6)', teams: 4, perTeam: 1, ranked: true },
  ],
};
const FALLBACK_VENUES: Record<GameId, Venue[]> = {
  relicrush: [
    { id: 'relic-colosseum', label: 'Relic Colosseum', description: 'Sandstone and gold bowl around the causeway; the course dressing changes with every stage.' },
    { id: 'relic-sanctum', label: 'Relic Sanctum', description: 'Dusk temple bowl lit by braziers and relic light.' },
    { id: 'relic-nightfall', label: 'Relic Nightfall', description: 'Night bowl under rune lanterns and a starry sky.' },
  ],
  freezeline: [
    { id: 'neon-boulevard', label: 'Neon City Boulevard', description: 'Stage 1: a night boulevard of neon crosswalks, hover pod barricades and holo billboards.' },
    { id: 'cherry-courtyard', label: 'Cherry Garden Courtyard', description: 'Stage 2: a stone courtyard in morning fog, petal slick paths and lantern walls. The tower is hidden.' },
    { id: 'salt-mirage', label: 'Salt Flat Mirage', description: 'Stage 3: a blinding white salt flat, heat haze flickers the eye and dust devils roam.' },
    { id: 'orbital-deck', label: 'Orbital Deck', description: 'Final: a space station deck above a blue planet. Low gravity makes every stop slower.' },
  ],
  stormisle: [
    { id: 'sky-archipelago', label: 'Sky Archipelago', description: 'Floating islands, rope bridges and waterfalls pouring into the clouds. Grapple heavy.' },
    { id: 'desert-mesa', label: 'Desert Ruins Mesa', description: 'Tall mesas, canyon bridges and sandstone ruins under a sandstorm tint.' },
    { id: 'frozen-citadel', label: 'Frozen Peaks Citadel', description: 'Snow peaks around an ice citadel. Smaller and fast: skirmishes and the championship final.' },
  ],
  prismcircuit: [
    { id: 'neon-oval', label: 'Classic Neon Oval', description: 'A neon oval floating over a reflective floor in a night city arena with light towers. Heats: basic rules.' },
    { id: 'neon-interchange', label: 'Figure Eight Interchange', description: 'A rooftop neon interchange in the rain. Semi finals: a centre crossover with collisions and speed pads.' },
    { id: 'holo-megadome', label: 'Triple Ring Megadome', description: 'Three stacked holo rings in a skyline megadome. Final: ramps between levels, two of each colour, colours shift every 3 rounds.' },
  ],
  spirerings: [
    { id: 'jungle-spire', label: 'Jungle Stone Spire', description: 'Mossy carved stone rings with vines, waterfalls and torches. Heats: 4 rings, basic rules.' },
    { id: 'frozen-spire', label: 'Frozen Crystal Spire', description: 'Ice crystal rings under an aurora. Semi finals: 5 rings, ice slides and rings that turn every round.' },
    { id: 'volcanic-temple', label: 'Volcanic Sky Temple', description: 'A floating temple over lava glow and embers. Final: 6 rings, crumbling lava and wind gusts.' },
  ],
  kartriot: [
    { id: 'neon-docks', label: 'Neon Docks', description: 'Night container port under cranes and neon. Shipping containers, jump ramps and a boost lane.' },
    { id: 'dune-quarry', label: 'Dune Quarry', description: 'Sandstone quarry at golden hour. Mesas, boulders and a sand jump.' },
    { id: 'frost-rink', label: 'Frost Rink', description: 'Frozen rink under cold floodlights. Low grip: karts slide wide in every turn.' },
    { id: 'sky-foundry', label: 'Sky Foundry', description: 'Rooftop steel foundry at dusk. Presses, molten vats and conveyor belts that carry karts.' },
  ],
  corerun: [
    { id: 'temple', label: 'Sun Temple', description: 'Ivory and gold board of rings, bridges and spokes.' },
    { id: 'spiral', label: 'Star Spiral', description: 'Glowing lanes curl toward a sun under a night sky.' },
    { id: 'circuit', label: 'Neon Circuit', description: 'Gold pads on cyan traces, black chips block the way.' },
    { id: 'garden', label: 'Jade Garden', description: 'Stepping stone petals and wooden bridges around a lily pond.' },
    { id: 'hive', label: 'Honey Hive', description: 'Hex cells with wax walls that force a zigzag.' },
  ],
  cricket: [{ id: 'floodlit', label: 'Floodlit Oval', description: 'Night stadium under floodlights. Cosmetic.' }],
  poker: [{ id: 'lounge', label: 'Sky Lounge', description: 'High floor lounge table under a light halo. Cosmetic.' }],
  chainburst: [{ id: 'reactor', label: 'Reactor Floor', description: 'Glowing energy reactor floor. Cosmetic.' }],
  escapeprotocol: [
    { id: 'blacksite', label: 'Blacksite', description: 'Deep underground facility in midnight blue and teal. Cosmetic.' },
    { id: 'neon-vault', label: 'Neon Vault', description: 'High security vault lit in electric green. Cosmetic.' },
    { id: 'skyline-dusk', label: 'Skyline at Dusk', description: 'Tower top facility under a burning dusk sky. Cosmetic.' },
  ],
  chaosgames: [
    { id: 'candy-carnival', label: 'Candy Carnival', description: 'Pink and gold inflatable course under a sunny sky. Cosmetic.' },
    { id: 'neon-funhouse', label: 'Neon Funhouse', description: 'Night funhouse of glowing magenta and cyan inflatables. Cosmetic.' },
    { id: 'sky-playground', label: 'Sky Playground', description: 'Floating playground above the clouds at golden hour. Cosmetic.' },
  ],
  survivalcrown: [
    { id: 'citadel-dusk', label: 'Citadel at Dusk', description: 'Stone fortress island under a violet sunset. Cosmetic.' },
    { id: 'ember-colosseum', label: 'Ember Colosseum', description: 'Night colosseum lit by braziers and red danger light. Cosmetic.' },
    { id: 'storm-bastion', label: 'Storm Bastion', description: 'Cliff top bastion under a lightning sky. Cosmetic.' },
  ],
  chaosrun: [
    { id: 'sky-arena', label: 'Sky Arena', description: 'Floating course high above a daylight stadium. Cosmetic.' },
    { id: 'volcano-gauntlet', label: 'Volcano Gauntlet', description: 'Basalt course over a glowing lava floor. Cosmetic.' },
    { id: 'neon-night', label: 'Neon Night Course', description: 'Night course of light strips and neon rails. Cosmetic.' },
  ],
  tankriot: [{ id: 'proving', label: 'Proving Grounds', description: 'Night time artillery range inside the arena bowl. Cosmetic.' }],
  quaddrop: [{ id: 'crystal', label: 'Crystal Spire', description: 'A glowing crystal tower in a dark hall. Cosmetic.' }],
  fleetstrike: [{ id: 'holo', label: 'Holo Ocean', description: 'A holographic tactical ocean table in a dark command hall. Cosmetic.' }],
  turbodrift: [
    { id: 'neon-city', label: 'Neon City Loop', description: 'Night street circuit with long boulevards, a tight hairpin and a fast chicane.' },
    { id: 'canyon', label: 'Canyon Run', description: 'Sunset canyon with flowing sweepers and esses. A little less grip.' },
    { id: 'orbital', label: 'Orbital Ring', description: 'Very fast ring circuit in orbit. Slipstream is stronger here.' },
  ],
  spin: [],
  smash: [
    { id: 'mudpit', label: 'Mud Pit', description: 'Low grip and slow. Momentum is hard to build and harder to stop.' },
    { id: 'dunes', label: 'Dunes', description: 'High drag. Boost matters more than anywhere else.' },
    { id: 'ice', label: 'Ice Rink', description: 'Very low grip. Cars slide past their targets.' },
    { id: 'scrapyard', label: 'Scrapyard', description: 'Obstacles and ramps that block lines of attack.' },
    { id: 'asphalt', label: 'Asphalt', description: 'Fast and grippy. Pure driving.' },
  ],
  knockout: [],
  stackdown: [],
  chess: [
    { id: 'grand-hall', label: 'Grand Hall', description: 'Marble columns, warm gold light and one bright spotlight on the board. Cosmetic.' },
    { id: 'ice-palace', label: 'Ice Palace', description: 'Cold white hall of glass and frost, calm blue light. Cosmetic.' },
    { id: 'midnight-library', label: 'Midnight Library', description: 'Dark wood galleries lined with books and amber lamps. Cosmetic.' },
  ],
  dotsboxes: [
    { id: 'prism', label: 'Prism Arena', description: 'Bright white futuristic arena with cyan light lines. Cosmetic.' },
    { id: 'synth-grid', label: 'Synth Grid', description: 'Purple neon grid stadium with a retro future glow. Cosmetic.' },
    { id: 'orbital', label: 'Orbital Deck', description: 'Space station stands under a ring of stars. Cosmetic.' },
  ],
};

export function fallbackGame(id: GameId): GameInfo {
  const b = GAME_BRAND[id];
  return { id, name: b.name, tagline: b.pitch, modes: FALLBACK_MODES[id], venues: FALLBACK_VENUES[id], strategyPresets: [] };
}

function normGame(raw: any, id: GameId): GameInfo {
  const fb = fallbackGame(id);
  if (!raw || typeof raw !== 'object') return fb;
  const arr = <T,>(x: unknown, d: T[]): T[] => (Array.isArray(x) && x.length ? (x as T[]) : d);
  return {
    id,
    name: typeof raw.name === 'string' ? raw.name : fb.name,
    tagline: typeof raw.tagline === 'string' ? raw.tagline : fb.tagline,
    modes: arr<ModeDef>(raw.modes, fb.modes),
    venues: arr<Venue>(raw.venues, fb.venues),
    strategyPresets: arr<Preset>(raw.strategyPresets ?? raw.presets, []),
    windowEveryGameSec: typeof raw.windowEveryGameSec === 'number' ? raw.windowEveryGameSec : undefined,
    rulesMarkdown: typeof raw.rulesMarkdown === 'string' ? raw.rulesMarkdown : undefined,
  };
}

/* ---------------------------------------------------------------- shared cache */
let cache: Partial<Record<GameId, GameInfo>> = {};
let listPromise: Promise<void> | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

async function fromEngine(): Promise<Partial<Record<GameId, any>>> {
  try {
    const m: any = await import('@vortrix/sim');
    return (m && m.GAMES) || {};
  } catch { return {}; }
}

function loadList() {
  if (listPromise) return listPromise;
  listPromise = (async () => {
    let server: any[] = [];
    try {
      const r = await api<any>('/games');
      server = Array.isArray(r) ? r : Array.isArray(r?.games) ? r.games : [];
    } catch { /* fall through to engine */ }
    const engine = server.length >= GAME_IDS.length ? {} : await fromEngine();
    for (const id of ALL_GAME_IDS) {
      const s = server.find((g) => g?.id === id);
      cache[id] = { ...normGame(s ?? engine[id], id), rulesMarkdown: cache[id]?.rulesMarkdown ?? (s ?? engine[id])?.rulesMarkdown };
    }
    emit();
  })();
  return listPromise;
}

/** All games (rules data merged in once loaded). Never empty: falls back to contract metadata. */
export function useGames(): { games: GameInfo[]; ready: boolean } {
  const [, tick] = useState(0);
  useEffect(() => { const f = () => tick((n) => n + 1); subs.add(f); loadList(); return () => { subs.delete(f); }; }, []);
  const ready = GAME_IDS.every((g) => cache[g]);
  return { games: GAME_IDS.map((g) => cache[g] ?? fallbackGame(g)), ready };
}

/** One game incl. rulesMarkdown (fetched from `/api/games/:id`, falling back to the engine). */
export function useGame(id: GameId | null): { game: GameInfo | null; ready: boolean; rulesLoading: boolean } {
  const { games, ready } = useGames();
  const [rules, setRules] = useState<{ id: string; md: string | null } | null>(null);
  useEffect(() => {
    if (!id) return;
    let alive = true;
    (async () => {
      let md: string | null = null;
      try {
        const r = await api<any>(`/games/${id}`);
        md = r?.rulesMarkdown ?? r?.game?.rulesMarkdown ?? null;
        if (r && (r.modes || r.game)) { cache[id] = { ...normGame(r.game ?? r, id), rulesMarkdown: md ?? undefined }; emit(); }
      } catch { /* ignore */ }
      if (!md) { const e = await fromEngine(); md = e[id]?.rulesMarkdown ?? null; }
      if (alive) setRules({ id, md });
    })();
    return () => { alive = false; };
  }, [id]);
  if (!id) return { game: null, ready, rulesLoading: false };
  // championships are not in the games list: fall back to their own cache entry / catalogue data
  const g = games.find((x) => x.id === id) ?? cache[id] ?? fallbackGame(id);
  const md = rules?.id === id ? rules.md : undefined;
  return { game: { ...g, rulesMarkdown: md ?? g.rulesMarkdown }, ready, rulesLoading: rules?.id !== id };
}

export function modeLabel(game: GameId | string | undefined, modeId: string | undefined | null): string {
  if (!modeId) return 'N/A';
  const g = isGameId(game) ? (cache[game] ?? fallbackGame(game)) : null;
  const m = g?.modes.find((x) => x.id === modeId);
  if (m) return m.label;
  if (/^ffa(\d+)$/.test(modeId)) return `Free for all · ${modeId.slice(3)}`;
  return modeId.toUpperCase();
}

export const gameName = (g: string | undefined | null) => (isGameId(g) ? GAME_BRAND[g].name : g ?? 'Game');
export const gameShort = (g: string | undefined | null) => (isGameId(g) ? GAME_BRAND[g].short : g ?? 'Game');
