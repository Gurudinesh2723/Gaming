/**
 * Venue themes: every game id has a family of variants (architecture features, time of day, palette, crowd look).
 * Pure data, no three.js, so pages can list venues without loading the 3D chunk.
 */
export type StadiumLayout = 'bowl' | 'hall' | 'table' | 'track' | 'field' | 'oval';

export interface VenueTheme {
  id: string;
  label: string;
  description: string;
  /** sky / backdrop (only used when the stadium owns the backdrop) */
  sky: { top: string; horizon: string; glow: string; stars: number };
  fog: string;
  /** stand concrete, seat sector colours, metal trim */
  stand: string;
  seats: string[];
  trim: string;
  /** LED ribbons / neon accents */
  led: string[];
  ledI: number;
  /** robot spectators: body paints, visor glows */
  bodies: string[];
  visors: string[];
  /** 0..1 seat occupancy, fraction of robots with glow sticks / signs */
  density: number;
  props: number;
  /** crowd self light at night (keeps silhouettes readable) and rim colour */
  ambient: number;
  rim: string;
  /** architecture features */
  roof?: boolean;
  towers?: boolean;
  pillars?: boolean;
  balcony?: boolean;
  screens?: boolean;
  arches?: boolean;
  spot?: string;
  /** stand rows multiplier (1 = layout default) */
  rows?: number;
}

const T = (t: VenueTheme) => t;

const ROBOT_STEEL = ['#c9ced8', '#8e96a6', '#5b6372', '#2e3440', '#e8ebf0', '#3a4252'];
const ROBOT_POP = ['#e8ebf0', '#2e3440', '#ff6a3d', '#2a7bff', '#f5c542', '#8a5cff', '#3fd3a8', '#c9ced8'];
const ROBOT_LUX = ['#1c1f26', '#d9ad59', '#e8e2d4', '#2c2f38', '#8a7350', '#5a1f2a', '#0f3a2e'];
const ROBOT_NEON = ['#1a1c26', '#2a2e3d', '#e6e8f0', '#3a1f4d', '#12303d', '#4a4f60'];
const ROBOT_WARM = ['#d8d2c4', '#9a8f7e', '#4b4540', '#c96a3a', '#2d4a6b', '#e8e4da', '#6a7a5a'];

export const VENUE_FAMILIES: Record<string, VenueTheme[]> = {
  spin: [
    T({ id: 'titanium', label: 'Titanium Championship', description: 'Steel bowl under white rig lights, cool blue LED rings.',
      sky: { top: '#05070c', horizon: '#0d1522', glow: '#2478FF', stars: 0 }, fog: '#06070a', stand: '#1a1e26', seats: ['#232a36', '#1c2230', '#2a3242'], trim: '#5b6372',
      led: ['#2478FF', '#C8D0DC', '#FF632D'], ledI: 1.6, bodies: ROBOT_STEEL, visors: ['#7fd4ff', '#ffffff', '#2478FF'], density: 0.9, props: 0.18, ambient: 0.22, rim: '#7fa8ff', roof: true }),
    T({ id: 'obsidian', label: 'Obsidian Vault', description: 'Black glass tiers with warm gold trim, hushed and exclusive.',
      sky: { top: '#040405', horizon: '#0c0a08', glow: '#D9AD59', stars: 0 }, fog: '#040405', stand: '#0f0f12', seats: ['#16151a', '#1d1b20', '#24201a'], trim: '#8a7350',
      led: ['#D9AD59', '#fff3dc'], ledI: 1.3, bodies: ROBOT_LUX, visors: ['#ffd27a', '#fff3dc'], density: 0.75, props: 0.1, ambient: 0.2, rim: '#d9ad59', roof: true, pillars: true }),
    T({ id: 'storm', label: 'Stormfront', description: 'Electric blue arena, crackling LED bands and a restless crowd.',
      sky: { top: '#03060c', horizon: '#0a1830', glow: '#4f95ff', stars: 0.3 }, fog: '#04070d', stand: '#0e1420', seats: ['#132036', '#0f1a2c', '#1a2a46'], trim: '#3a4a66',
      led: ['#4f95ff', '#79b0ff', '#c8e0ff'], ledI: 2, bodies: ROBOT_STEEL, visors: ['#79b0ff', '#c8f0ff'], density: 0.92, props: 0.3, ambient: 0.24, rim: '#4f95ff', roof: true, screens: true }),
    T({ id: 'solar', label: 'Solar Forge', description: 'Copper stands glowing like a furnace, ember orange lights.',
      sky: { top: '#0a0605', horizon: '#2a120a', glow: '#FF632D', stars: 0 }, fog: '#0a0605', stand: '#1a120d', seats: ['#2a1810', '#3a2014', '#24140c'], trim: '#8c6c55',
      led: ['#FF632D', '#ffb067'], ledI: 1.8, bodies: ROBOT_WARM, visors: ['#ffb067', '#ff7a2d'], density: 0.88, props: 0.22, ambient: 0.22, rim: '#ff8a4a', roof: true, towers: false }),
    T({ id: 'grand-finals', label: 'Grand Finals', description: 'Sold out championship bowl, gold and blue, light sticks everywhere.',
      sky: { top: '#05060a', horizon: '#101a2c', glow: '#D9AD59', stars: 0.2 }, fog: '#05060a', stand: '#14171d', seats: ['#1b2232', '#222838', '#2a2416'], trim: '#D9AD59',
      led: ['#D9AD59', '#2478FF', '#ffffff'], ledI: 2.2, bodies: ROBOT_POP, visors: ['#ffffff', '#7fd4ff', '#ffd27a'], density: 1, props: 0.45, ambient: 0.26, rim: '#9ab8ff', roof: true, screens: true, rows: 1.15 }),
  ],
  smash: [
    T({ id: 'mudpit', label: 'Mudpit', description: 'Rowdy dusk bowl with rust coloured stands.',
      sky: { top: '#2a2f52', horizon: '#ff8a4c', glow: '#ffb070', stars: 0 }, fog: '#7a4a4c', stand: '#4a4446', seats: ['#5a3a3a', '#3a3f52', '#6b5a48'], trim: '#2a2c32',
      led: ['#ffb070', '#ff6a3d'], ledI: 1.1, bodies: ROBOT_WARM, visors: ['#ffd27a', '#7fd4ff'], density: 0.85, props: 0.2, ambient: 0.18, rim: '#ffb27a', roof: true }),
    T({ id: 'dunes', label: 'Dunes', description: 'Sun bleached desert grandstand, sand coloured seats.',
      sky: { top: '#3d6aa8', horizon: '#ffd08a', glow: '#fff0c0', stars: 0 }, fog: '#e0b07a', stand: '#b8a088', seats: ['#c84a30', '#e0a040', '#3a5a8a'], trim: '#6a5a48',
      led: ['#ffd08a', '#ffffff'], ledI: 0.6, bodies: ROBOT_POP, visors: ['#2a7bff', '#1a1a1a'], density: 0.8, props: 0.25, ambient: 0.05, rim: '#fff0c0', roof: true }),
    T({ id: 'ice', label: 'Ice Bowl', description: 'Frosted arena with cold white light and blue seats.',
      sky: { top: '#1a2a44', horizon: '#c8d8f0', glow: '#e0f0ff', stars: 0 }, fog: '#9ab0cc', stand: '#8a98ac', seats: ['#1a2a44', '#3a5a8a', '#c8d8f0'], trim: '#5a6a80',
      led: ['#9fd8ff', '#ffffff'], ledI: 1, bodies: ROBOT_STEEL, visors: ['#7fd4ff', '#ffffff'], density: 0.82, props: 0.2, ambient: 0.1, rim: '#cfe6ff', roof: true }),
    T({ id: 'scrapyard', label: 'Scrapyard', description: 'Rusty yard stands, hazard lights and a rough crowd.',
      sky: { top: '#1d2228', horizon: '#8a7a5a', glow: '#ffcf70', stars: 0 }, fog: '#4a4438', stand: '#3a3a3a', seats: ['#6a4a2a', '#2a3a4a', '#8a6a3a'], trim: '#5a4a30',
      led: ['#ffb000', '#ff4a2d'], ledI: 1.2, bodies: ROBOT_WARM, visors: ['#ffb000', '#ff4a2d', '#7fd4ff'], density: 0.78, props: 0.15, ambient: 0.15, rim: '#ffcf70', roof: true }),
    T({ id: 'asphalt', label: 'Neon Asphalt', description: 'Night stadium in neon, glow sticks waving.',
      sky: { top: '#05040c', horizon: '#2a1040', glow: '#ff2ad4', stars: 0.4 }, fog: '#120a20', stand: '#1a1a24', seats: ['#2a2a40', '#1a1a2a', '#3a2a50'], trim: '#3a3a50',
      led: ['#ff2ad4', '#21e6ff', '#7a5cff'], ledI: 2.2, bodies: ROBOT_NEON, visors: ['#21e6ff', '#ff2ad4'], density: 0.95, props: 0.5, ambient: 0.25, rim: '#c05cff', roof: true, screens: true }),
  ],
  knockout: [
    T({ id: 'arena', label: 'Neon Arena', description: 'Dark fight hall, blue and orange corners, steep tiers.',
      sky: { top: '#06070c', horizon: '#0c1020', glow: '#2478FF', stars: 0 }, fog: '#06070c', stand: '#0c0e14', seats: ['#141a28', '#1a1420', '#101420'], trim: '#2a2f3d',
      led: ['#2478FF', '#FF632D'], ledI: 1.8, bodies: ROBOT_STEEL, visors: ['#7fd4ff', '#ff8a4a', '#ffffff'], density: 0.95, props: 0.35, ambient: 0.22, rim: '#8aa8ff', balcony: true }),
    T({ id: 'title', label: 'Title Night', description: 'Sold out title fight, gold trim and a roaring upper balcony.',
      sky: { top: '#07060a', horizon: '#14100a', glow: '#ffb02d', stars: 0 }, fog: '#07060a', stand: '#0e0c10', seats: ['#1d1820', '#241c14', '#16141c'], trim: '#8a6a30',
      led: ['#3a8bff', '#ffb02d', '#ffffff'], ledI: 2, bodies: ROBOT_LUX, visors: ['#ffd27a', '#ffffff', '#3a8bff'], density: 1, props: 0.45, ambient: 0.24, rim: '#ffcf8a', balcony: true, rows: 1.1 }),
    T({ id: 'garage', label: 'Garage Gym', description: 'Gritty warehouse gym, bare bulbs, a few loyal regulars.',
      sky: { top: '#0a0a0a', horizon: '#15140f', glow: '#ffcf70', stars: 0 }, fog: '#0a0a0a', stand: '#171614', seats: ['#2a2622', '#22201c', '#302a22'], trim: '#3a3428',
      led: ['#ffcf70', '#3aa0ff'], ledI: 0.9, bodies: ROBOT_WARM, visors: ['#ffcf70', '#7fd4ff'], density: 0.6, props: 0.1, ambient: 0.18, rim: '#ffcf70', pillars: true, rows: 0.7 }),
  ],
  stackdown: [
    T({ id: 'obsidian', label: 'Obsidian Club', description: 'Private card club, rings of balconies over a single spotlight.',
      sky: { top: '#05060a', horizon: '#0c0e16', glow: '#7a5cff', stars: 0 }, fog: '#05060a', stand: '#101218', seats: ['#1a1d28', '#22202c', '#16141c'], trim: '#5a5f70',
      led: ['#7a5cff', '#21e6ff'], ledI: 1.5, bodies: ROBOT_NEON, visors: ['#21e6ff', '#c8a8ff'], density: 0.85, props: 0.25, ambient: 0.24, rim: '#9a7cff', balcony: true, spot: '#e8e0ff' }),
    T({ id: 'neon-parlor', label: 'Neon Parlor', description: 'Arcade parlor in hot pink and cyan, loud and playful.',
      sky: { top: '#08040c', horizon: '#200a24', glow: '#ff2ad4', stars: 0 }, fog: '#0a0610', stand: '#16101c', seats: ['#2a1430', '#14243a', '#2a2040'], trim: '#40304a',
      led: ['#ff2ad4', '#21e6ff', '#f5c542'], ledI: 2.1, bodies: ROBOT_POP, visors: ['#21e6ff', '#ff2ad4', '#f5c542'], density: 0.92, props: 0.5, ambient: 0.26, rim: '#ff6ad8', balcony: true }),
    T({ id: 'sky-lounge', label: 'Sky Lounge', description: 'Glass penthouse lounge at night above a glittering city.',
      sky: { top: '#030712', horizon: '#1a2a4a', glow: '#ffd27a', stars: 0.8 }, fog: '#060a14', stand: '#141a26', seats: ['#1c2638', '#26201a', '#1a2230'], trim: '#c8b080',
      led: ['#ffd27a', '#7fd4ff'], ledI: 1.3, bodies: ROBOT_LUX, visors: ['#ffd27a', '#ffffff'], density: 0.7, props: 0.15, ambient: 0.22, rim: '#ffd9a0', balcony: true, pillars: true }),
  ],
  chess: [
    T({ id: 'grand-hall', label: 'Grand Hall', description: 'Marble columns, warm gold light and one bright spotlight on the board.',
      sky: { top: '#0a0806', horizon: '#1c150c', glow: '#ffd9a0', stars: 0 }, fog: '#0a0806', stand: '#2a2420', seats: ['#5a1f2a', '#4a1a22', '#3a1418'], trim: '#c8a060',
      led: ['#ffd9a0', '#fff3dc'], ledI: 1.1, bodies: ROBOT_LUX, visors: ['#ffd9a0', '#ffffff'], density: 0.8, props: 0.05, ambient: 0.22, rim: '#ffd9a0', pillars: true, balcony: true, spot: '#fff1d6' }),
    T({ id: 'ice-palace', label: 'Ice Palace', description: 'Cold white hall of glass and frost, calm blue light.',
      sky: { top: '#0a1220', horizon: '#2a3c58', glow: '#cfe6ff', stars: 0 }, fog: '#0c1424', stand: '#c8d4e4', seats: ['#3a5a8a', '#2a4a7a', '#4a6a9a'], trim: '#e8f0ff',
      led: ['#9fd8ff', '#ffffff'], ledI: 1.2, bodies: ROBOT_STEEL, visors: ['#7fd4ff', '#ffffff'], density: 0.75, props: 0.05, ambient: 0.16, rim: '#cfe6ff', pillars: true, spot: '#e8f4ff' }),
    T({ id: 'midnight-library', label: 'Midnight Library', description: 'Dark wood galleries lined with books, amber lamps, quiet focus.',
      sky: { top: '#060403', horizon: '#120c06', glow: '#ffb060', stars: 0 }, fog: '#070504', stand: '#2a1c12', seats: ['#3a2416', '#2e1c10', '#1f3a2e'], trim: '#8a5a30',
      led: ['#ffb060', '#ffd9a0'], ledI: 0.9, bodies: ROBOT_WARM, visors: ['#ffb060', '#ffe0b0'], density: 0.7, props: 0.03, ambient: 0.2, rim: '#ffb060', balcony: true, spot: '#ffe2b8' }),
  ],
  dotsboxes: [
    T({ id: 'prism', label: 'Prism Arena', description: 'Bright white futuristic arena with cyan light lines.',
      sky: { top: '#1a2230', horizon: '#3a4a60', glow: '#21e6ff', stars: 0 }, fog: '#1a2230', stand: '#d8dee8', seats: ['#e8ecf2', '#c8d0dc', '#21a0c0'], trim: '#ffffff',
      led: ['#21e6ff', '#ffffff'], ledI: 1.6, bodies: ROBOT_POP, visors: ['#21e6ff', '#2a7bff'], density: 0.85, props: 0.3, ambient: 0.14, rim: '#bff4ff', roof: true, screens: true }),
    T({ id: 'synth-grid', label: 'Synth Grid', description: 'Purple neon grid stadium, retro future glow.',
      sky: { top: '#06030c', horizon: '#2a0a3a', glow: '#ff2ad4', stars: 0.6 }, fog: '#0a0612', stand: '#140c1e', seats: ['#2a1440', '#1a0c2a', '#3a1a50'], trim: '#5a2a7a',
      led: ['#ff2ad4', '#7a5cff', '#21e6ff'], ledI: 2.2, bodies: ROBOT_NEON, visors: ['#ff2ad4', '#21e6ff'], density: 0.92, props: 0.5, ambient: 0.26, rim: '#c05cff', roof: true, arches: true }),
    T({ id: 'orbital', label: 'Orbital Deck', description: 'Space station stands under a ring of stars.',
      sky: { top: '#010208', horizon: '#0a1430', glow: '#7fd4ff', stars: 1 }, fog: '#02040a', stand: '#1a1e28', seats: ['#222838', '#2a3040', '#1a2030'], trim: '#6a7a90',
      led: ['#7fd4ff', '#f5c542'], ledI: 1.4, bodies: ROBOT_STEEL, visors: ['#7fd4ff', '#f5c542'], density: 0.8, props: 0.25, ambient: 0.22, rim: '#7fd4ff', pillars: true }),
  ],
  quaddrop: [
    T({ id: 'aurora-dome', label: 'Aurora Dome', description: 'Glass dome at night with green and violet aurora light.',
      sky: { top: '#020814', horizon: '#0a3a3a', glow: '#3fffb0', stars: 0.9 }, fog: '#030a12', stand: '#141c24', seats: ['#16303a', '#1a2440', '#24183a'], trim: '#4a6a70',
      led: ['#3fffb0', '#8a5cff'], ledI: 1.8, bodies: ROBOT_NEON, visors: ['#3fffb0', '#c8a8ff'], density: 0.88, props: 0.4, ambient: 0.24, rim: '#5affc0', roof: true }),
    T({ id: 'citrus-cube', label: 'Citrus Cube', description: 'Bold daylight arena in orange, yellow and white.',
      sky: { top: '#4a8ad0', horizon: '#ffe8c0', glow: '#fff4d0', stars: 0 }, fog: '#e8d8c0', stand: '#f0ece4', seats: ['#ff8a1d', '#f5c542', '#ffffff'], trim: '#c8c0b0',
      led: ['#ff8a1d', '#f5c542'], ledI: 0.9, bodies: ROBOT_POP, visors: ['#1a1a1a', '#2a7bff'], density: 0.85, props: 0.35, ambient: 0.04, rim: '#fff4d0', screens: true }),
    T({ id: 'deep-current', label: 'Deep Current', description: 'Submarine blue arena, rippling teal light bands.',
      sky: { top: '#010610', horizon: '#06283a', glow: '#21c8ff', stars: 0 }, fog: '#021018', stand: '#0c1a24', seats: ['#0e2a3a', '#103040', '#0a2030'], trim: '#2a5a6a',
      led: ['#21c8ff', '#3fd3a8'], ledI: 1.7, bodies: ROBOT_STEEL, visors: ['#21c8ff', '#3fd3a8'], density: 0.85, props: 0.3, ambient: 0.24, rim: '#21c8ff', roof: true, arches: true }),
  ],
  fleetstrike: [
    T({ id: 'naval-command', label: 'Naval Command', description: 'Dark operations hall with radar green consoles and navy stands.',
      sky: { top: '#02060a', horizon: '#06202a', glow: '#3fffa0', stars: 0 }, fog: '#030a10', stand: '#0e1820', seats: ['#14283a', '#102030', '#1a3040'], trim: '#2a4a5a',
      led: ['#3fffa0', '#21c8ff'], ledI: 1.6, bodies: ROBOT_STEEL, visors: ['#3fffa0', '#21c8ff'], density: 0.85, props: 0.2, ambient: 0.22, rim: '#3fffa0', balcony: true, screens: true }),
    T({ id: 'harbor-dusk', label: 'Harbor Dusk', description: 'Open air harbour stands at sunset, orange sky over steel.',
      sky: { top: '#1a2448', horizon: '#ff8a4c', glow: '#ffc080', stars: 0 }, fog: '#5a3a44', stand: '#4a4c54', seats: ['#2a4a7a', '#c84a30', '#e8e4da'], trim: '#2a2c32',
      led: ['#ffc080', '#ffffff'], ledI: 1, bodies: ROBOT_WARM, visors: ['#ffd27a', '#7fd4ff'], density: 0.85, props: 0.3, ambient: 0.12, rim: '#ffb27a', towers: true }),
    T({ id: 'arctic-base', label: 'Arctic Base', description: 'Polar base stands in white and orange under a pale sky.',
      sky: { top: '#5a7aa0', horizon: '#e0ecf8', glow: '#ffffff', stars: 0 }, fog: '#c8d8e8', stand: '#d8e0ea', seats: ['#ff6a1d', '#e8ecf2', '#3a5a8a'], trim: '#8a98ac',
      led: ['#ff6a1d', '#ffffff'], ledI: 0.8, bodies: ROBOT_POP, visors: ['#1a1a1a', '#ff6a1d'], density: 0.8, props: 0.25, ambient: 0.04, rim: '#ffffff', roof: true }),
  ],
  cricket: [
    T({ id: 'floodlit-night', label: 'Floodlit Night', description: 'Packed stadium under four giant floodlight towers.',
      sky: { top: '#02040c', horizon: '#0e1a34', glow: '#cfe0ff', stars: 0.5 }, fog: '#050a16', stand: '#1c2230', seats: ['#1a3a7a', '#7a1a2a', '#e8b030', '#1a5a3a'], trim: '#3a4252',
      led: ['#ffffff', '#f5c542', '#2a7bff'], ledI: 1.6, bodies: ROBOT_POP, visors: ['#ffffff', '#7fd4ff', '#f5c542'], density: 0.95, props: 0.4, ambient: 0.2, rim: '#cfe0ff', towers: true, roof: true, screens: true, rows: 1.1 }),
    T({ id: 'golden-dusk', label: 'Golden Dusk', description: 'Sunset test match, warm gold sky behind the pavilion.',
      sky: { top: '#24305a', horizon: '#ffb060', glow: '#ffd890', stars: 0 }, fog: '#8a6a5a', stand: '#c8bca8', seats: ['#2a4a7a', '#e8e0d0', '#8a2a2a'], trim: '#6a5a48',
      led: ['#ffd890', '#ffffff'], ledI: 0.9, bodies: ROBOT_WARM, visors: ['#ffd27a', '#2a7bff'], density: 0.85, props: 0.3, ambient: 0.1, rim: '#ffd890', towers: true, roof: true }),
    T({ id: 'monsoon-day', label: 'Monsoon Day', description: 'Bright overcast afternoon, green seats and colourful flags.',
      sky: { top: '#7a8aa0', horizon: '#d8dde4', glow: '#ffffff', stars: 0 }, fog: '#b8c0c8', stand: '#a8aeb6', seats: ['#2a7a4a', '#f5c542', '#2a5ac8', '#e8e8e8'], trim: '#5a626e',
      led: ['#f5c542', '#ffffff'], ledI: 0.6, bodies: ROBOT_POP, visors: ['#1a1a1a', '#2a7bff'], density: 0.9, props: 0.45, ambient: 0.02, rim: '#ffffff', towers: true, screens: true }),
  ],
  poker: [
    T({ id: 'high-roller', label: 'High Roller Lounge', description: 'Emerald and gold lounge with tiered private balconies.',
      sky: { top: '#030604', horizon: '#0a1a12', glow: '#d9ad59', stars: 0 }, fog: '#040806', stand: '#0e1a14', seats: ['#0f3a2e', '#123a30', '#2a2416'], trim: '#d9ad59',
      led: ['#d9ad59', '#fff3dc'], ledI: 1.3, bodies: ROBOT_LUX, visors: ['#ffd27a', '#fff3dc'], density: 0.75, props: 0.1, ambient: 0.22, rim: '#ffd27a', balcony: true, pillars: true, spot: '#fff1d6' }),
    T({ id: 'velvet-noir', label: 'Velvet Noir', description: 'Crimson velvet booths in a smoky black room.',
      sky: { top: '#060203', horizon: '#1a0608', glow: '#ff3a4a', stars: 0 }, fog: '#070304', stand: '#140808', seats: ['#5a0f1a', '#3a0a12', '#2a0a10'], trim: '#8a6a40',
      led: ['#ff3a4a', '#ffb07a'], ledI: 1.2, bodies: ROBOT_LUX, visors: ['#ff6a6a', '#ffd9a0'], density: 0.7, props: 0.08, ambient: 0.2, rim: '#ff7a7a', balcony: true, spot: '#ffe8d8' }),
    T({ id: 'penthouse', label: 'Penthouse', description: 'Sky high penthouse with blue city glow and glass rails.',
      sky: { top: '#020510', horizon: '#14244a', glow: '#7fd4ff', stars: 0.7 }, fog: '#040814', stand: '#121828', seats: ['#1a2440', '#141c30', '#22283a'], trim: '#a8c8e8',
      led: ['#7fd4ff', '#ffffff'], ledI: 1.4, bodies: ROBOT_STEEL, visors: ['#7fd4ff', '#ffffff'], density: 0.72, props: 0.12, ambient: 0.22, rim: '#9fd8ff', balcony: true, pillars: true }),
  ],
  turbodrift: [
    T({ id: 'neon-circuit', label: 'Neon Circuit', description: 'Night circuit with magenta and cyan grandstands and neon gates.',
      sky: { top: '#03020a', horizon: '#200a30', glow: '#ff2ad4', stars: 0.6 }, fog: '#0a0614', stand: '#16141e', seats: ['#2a1440', '#0e2a3a', '#2a2a40'], trim: '#40405a',
      led: ['#ff2ad4', '#21e6ff'], ledI: 2.3, bodies: ROBOT_NEON, visors: ['#21e6ff', '#ff2ad4'], density: 0.95, props: 0.55, ambient: 0.26, rim: '#c05cff', arches: true, roof: true, screens: true }),
    T({ id: 'sunset-strip', label: 'Sunset Strip', description: 'Desert strip at sunset, orange haze over open grandstands.',
      sky: { top: '#2a1e48', horizon: '#ff7a3a', glow: '#ffc080', stars: 0 }, fog: '#6a3a40', stand: '#4a3a3a', seats: ['#c84a30', '#e0a040', '#2a3a6a'], trim: '#2a2028',
      led: ['#ff7a3a', '#ffd08a'], ledI: 1.2, bodies: ROBOT_WARM, visors: ['#ffd08a', '#7fd4ff'], density: 0.85, props: 0.35, ambient: 0.12, rim: '#ffb27a', towers: true, arches: true }),
    T({ id: 'midnight-rain', label: 'Midnight Rain', description: 'Wet blue night track, cold light and a soaked loyal crowd.',
      sky: { top: '#02040a', horizon: '#0a1830', glow: '#7fb4ff', stars: 0 }, fog: '#060c18', stand: '#121a26', seats: ['#132036', '#1a2a46', '#0f1a2c'], trim: '#3a4a66',
      led: ['#7fb4ff', '#ffffff'], ledI: 1.5, bodies: ROBOT_STEEL, visors: ['#7fb4ff', '#c8f0ff'], density: 0.85, props: 0.35, ambient: 0.22, rim: '#7fb4ff', roof: true, towers: true }),
  ],
  tankriot: [
    T({ id: 'proving-ground', label: 'Proving Ground', description: 'Military test range stands in olive and steel under hazy floodlights.',
      sky: { top: '#1a2028', horizon: '#8a8a70', glow: '#ffe0a0', stars: 0 }, fog: '#4a4a40', stand: '#4a4c44', seats: ['#4a5a3a', '#3a4030', '#6a6a50'], trim: '#2a2c28',
      led: ['#ffb000', '#ffffff'], ledI: 1.1, bodies: ROBOT_WARM, visors: ['#ffb000', '#7fd4ff'], density: 0.85, props: 0.3, ambient: 0.12, rim: '#ffe0a0', towers: true, screens: true }),
    T({ id: 'crater-colosseum', label: 'Crater Colosseum', description: 'Night arena built in an old crater, ember red lights and a roaring bowl.',
      sky: { top: '#060304', horizon: '#3a1208', glow: '#ff5a2d', stars: 0.5 }, fog: '#140806', stand: '#1e1412', seats: ['#3a1a14', '#2a1a1a', '#4a2a18'], trim: '#5a3a28',
      led: ['#ff5a2d', '#ffb067'], ledI: 1.9, bodies: ROBOT_STEEL, visors: ['#ff8a4a', '#ffd27a'], density: 0.92, props: 0.4, ambient: 0.24, rim: '#ff7a4a', roof: true, towers: true }),
    T({ id: 'tundra-range', label: 'Tundra Range', description: 'Bright frozen range, white stands and crisp blue daylight.',
      sky: { top: '#4a6a98', horizon: '#dde8f4', glow: '#ffffff', stars: 0 }, fog: '#c0d0e0', stand: '#d0d8e2', seats: ['#2a5ac8', '#e8ecf2', '#c84a30'], trim: '#7a8898',
      led: ['#7fd4ff', '#ffffff'], ledI: 0.8, bodies: ROBOT_POP, visors: ['#1a1a1a', '#2a7bff'], density: 0.8, props: 0.3, ambient: 0.04, rim: '#ffffff', screens: true }),
  ],
  escapeprotocol: [
    T({ id: 'blacksite', label: 'Blacksite', description: 'Steel observation galleries over an underground facility, midnight blue and teal light.',
      sky: { top: '#02040a', horizon: '#0a1a2a', glow: '#19e39a', stars: 0 }, fog: '#050c14', stand: '#101822', seats: ['#0e2a2a', '#12203a', '#0a1a22'], trim: '#19e39a',
      led: ['#19e39a', '#2478ff', '#ffffff'], ledI: 1.8, bodies: ROBOT_NEON, visors: ['#19e39a', '#21e6ff'], density: 0.9, props: 0.4, ambient: 0.22, rim: '#21e6ff', roof: true, screens: true }),
    T({ id: 'neon-vault', label: 'Neon Vault', description: 'Vault galleries in electric green and laser red, a tense watching crowd.',
      sky: { top: '#020604', horizon: '#0a2a1a', glow: '#3dffb0', stars: 0 }, fog: '#04100a', stand: '#0e1a14', seats: ['#123a24', '#0e2a1e', '#2a0e12'], trim: '#3dffb0',
      led: ['#3dffb0', '#ff2e5b'], ledI: 2.1, bodies: ROBOT_STEEL, visors: ['#3dffb0', '#ff2e5b'], density: 0.92, props: 0.45, ambient: 0.24, rim: '#3dffb0', roof: true, arches: true }),
    T({ id: 'skyline-dusk', label: 'Skyline at Dusk', description: 'Rooftop stands above the city at dusk, orange sky and blue steel.',
      sky: { top: '#1a1438', horizon: '#ff7a4a', glow: '#ffb067', stars: 0.2 }, fog: '#2a1a2e', stand: '#20283a', seats: ['#2a3450', '#1a2236', '#5a3a20'], trim: '#19e39a',
      led: ['#19e39a', '#ffb067'], ledI: 1.5, bodies: ROBOT_POP, visors: ['#19e39a', '#2478ff'], density: 0.88, props: 0.4, ambient: 0.16, rim: '#ffb067', towers: true, screens: true }),
  ],
  chaosgames: [
    T({ id: 'candy-carnival', label: 'Candy Carnival', description: 'Sunny carnival stands in candy pink, gold and cyan with a bouncing crowd.',
      sky: { top: '#3a8ae8', horizon: '#ffe0f2', glow: '#ffffff', stars: 0 }, fog: '#c8dcf4', stand: '#f0e4f4', seats: ['#ff4fa8', '#ffd23f', '#21e6ff'], trim: '#b45cff',
      led: ['#ff4fa8', '#ffd23f', '#21e6ff'], ledI: 0.9, bodies: ROBOT_POP, visors: ['#ff4fa8', '#21e6ff'], density: 0.94, props: 0.6, ambient: 0.05, rim: '#ffffff', screens: true, towers: true }),
    T({ id: 'neon-funhouse', label: 'Neon Funhouse', description: 'Night funhouse stands glowing magenta and cyan, glow sticks in every row.',
      sky: { top: '#0a0420', horizon: '#3a0a5a', glow: '#ff4fd8', stars: 0.7 }, fog: '#120626', stand: '#1a1030', seats: ['#4a1470', '#0e3a4a', '#5a1040'], trim: '#ff4fd8',
      led: ['#ff4fd8', '#21e6ff', '#ffd23f'], ledI: 2.3, bodies: ROBOT_NEON, visors: ['#21e6ff', '#ff4fd8'], density: 0.95, props: 0.7, ambient: 0.26, rim: '#b05cff', arches: true, screens: true }),
    T({ id: 'sky-playground', label: 'Sky Playground', description: 'Golden hour stands above the clouds, pastel seats and a cheering crowd.',
      sky: { top: '#5a7ad8', horizon: '#ffc8a0', glow: '#fff0d0', stars: 0 }, fog: '#e8c8c0', stand: '#e8dcd4', seats: ['#ff9ad8', '#9ad8ff', '#ffe08a'], trim: '#ffb067',
      led: ['#ffd23f', '#ff9ad8'], ledI: 0.9, bodies: ROBOT_POP, visors: ['#ff4fa8', '#2a7bff'], density: 0.9, props: 0.5, ambient: 0.06, rim: '#fff0d0', towers: true, screens: true }),
  ],
  kartriot: [
    T({ id: 'neon-docks', label: 'Neon Docks', description: 'Container port stands at night, crane silhouettes, amber hazard light and cyan neon.',
      sky: { top: '#03050c', horizon: '#0e2236', glow: '#21e6ff', stars: 0.35 }, fog: '#060a14', stand: '#141a26', seats: ['#1a2a40', '#13202e', '#3a2a10'], trim: '#ffc21a',
      led: ['#ffc21a', '#21e6ff', '#ff4a1c'], ledI: 2.1, bodies: ROBOT_NEON, visors: ['#21e6ff', '#ffc21a'], density: 0.94, props: 0.55, ambient: 0.26, rim: '#21e6ff', towers: true, screens: true }),
    T({ id: 'dune-quarry', label: 'Dune Quarry', description: 'Sandstone terraces at golden hour, sun shades and a cheering desert crowd.',
      sky: { top: '#3a5a8a', horizon: '#ffb070', glow: '#ffe0a0', stars: 0 }, fog: '#d8a878', stand: '#b89a78', seats: ['#c86a2a', '#e8d4b4', '#8a4a20'], trim: '#6a4a2a',
      led: ['#ffc21a', '#ffffff'], ledI: 0.9, bodies: ROBOT_WARM, visors: ['#ff8a3a', '#2a2a2a'], density: 0.9, props: 0.45, ambient: 0.06, rim: '#ffd8a0', screens: true, pillars: true }),
    T({ id: 'frost-rink', label: 'Frost Rink', description: 'Ice arena under cold floodlights, white and electric blue stands.',
      sky: { top: '#0a1424', horizon: '#3a5a7a', glow: '#bfe8ff', stars: 0.2 }, fog: '#1a2a3c', stand: '#2a3a4e', seats: ['#2a5a9a', '#dfe8f2', '#1a3a6a'], trim: '#9fe8ff',
      led: ['#9fe8ff', '#ffffff', '#2478ff'], ledI: 1.6, bodies: ROBOT_STEEL, visors: ['#7fe8ff', '#ffffff'], density: 0.92, props: 0.4, ambient: 0.2, rim: '#dff2ff', roof: true, screens: true }),
    T({ id: 'sky-foundry', label: 'Sky Foundry', description: 'Rooftop foundry stands at dusk, molten orange glow, steel girders and a roaring crowd.',
      sky: { top: '#1a1030', horizon: '#ff6a2a', glow: '#ffb067', stars: 0.15 }, fog: '#2a1418', stand: '#2a2228', seats: ['#5a2a14', '#2a2228', '#8a3a10'], trim: '#ff6a1c',
      led: ['#ff6a1c', '#ffc21a', '#ff3b3b'], ledI: 1.9, bodies: ROBOT_WARM, visors: ['#ff8a3a', '#ffd27a'], density: 0.95, props: 0.5, ambient: 0.22, rim: '#ff8a4a', towers: true, arches: true, screens: true }),
  ],
  survivalcrown: [
    T({ id: 'citadel-dusk', label: 'Citadel at Dusk', description: 'Fortress stands of dark stone and crimson banners under a violet sunset.',
      sky: { top: '#1a1030', horizon: '#ff7a4a', glow: '#ffb067', stars: 0.3 }, fog: '#2a1a2e', stand: '#2a2430', seats: ['#5a1a1a', '#2a2430', '#8a2a20'], trim: '#ffb020',
      led: ['#ffb020', '#ff3b3b', '#ffffff'], ledI: 1.6, bodies: ROBOT_STEEL, visors: ['#ff3b3b', '#ffb020'], density: 0.92, props: 0.45, ambient: 0.2, rim: '#ffb067', towers: true, pillars: true, screens: true }),
    T({ id: 'ember-colosseum', label: 'Ember Colosseum', description: 'Night colosseum of braziers and red danger light, a roaring robot crowd.',
      sky: { top: '#050203', horizon: '#3a0c08', glow: '#ff3b1d', stars: 0.4 }, fog: '#140605', stand: '#1c1210', seats: ['#3a1210', '#2a1410', '#5a1a10'], trim: '#ff5a2d',
      led: ['#ff3b3b', '#ffb020'], ledI: 2.1, bodies: ROBOT_WARM, visors: ['#ff5a2d', '#ffd27a'], density: 0.95, props: 0.5, ambient: 0.26, rim: '#ff7a4a', roof: true, arches: true, towers: true }),
    T({ id: 'storm-bastion', label: 'Storm Bastion', description: 'Cliff top bastion under a lightning sky, cold steel stands and electric amber.',
      sky: { top: '#0a0e1a', horizon: '#2a3a5a', glow: '#9fd8ff', stars: 0 }, fog: '#121a28', stand: '#20283a', seats: ['#2a3450', '#1a2236', '#5a4a20'], trim: '#ffb020',
      led: ['#ffb020', '#9fd8ff'], ledI: 1.7, bodies: ROBOT_NEON, visors: ['#ffb020', '#9fd8ff'], density: 0.9, props: 0.4, ambient: 0.22, rim: '#9fd8ff', towers: true, screens: true }),
  ],
  chaosrun: [
    T({ id: 'sky-arena', label: 'Sky Arena', description: 'Daylight grandstands around a course floating high above the clouds, white and cobalt.',
      sky: { top: '#2f64b8', horizon: '#dbe9fa', glow: '#ffffff', stars: 0 }, fog: '#b9cde6', stand: '#d6dde8', seats: ['#2a5ac8', '#eef2f7', '#ff4fd8'], trim: '#8a98ac',
      led: ['#7fd4ff', '#ffffff', '#ff4fd8'], ledI: 0.8, bodies: ROBOT_POP, visors: ['#1a1a1a', '#2a7bff', '#ff4fd8'], density: 0.9, props: 0.45, ambient: 0.04, rim: '#ffffff', screens: true, towers: true }),
    T({ id: 'volcano-gauntlet', label: 'Volcano Gauntlet', description: 'Basalt stands over a glowing lava floor, ember light and a roaring crowd.',
      sky: { top: '#080303', horizon: '#3a1006', glow: '#ff5a1d', stars: 0.2 }, fog: '#1a0805', stand: '#1c1412', seats: ['#3a1a10', '#2a1612', '#4a2412'], trim: '#6a3a22',
      led: ['#ff5a1d', '#ffb067', '#ff2a2a'], ledI: 2, bodies: ROBOT_WARM, visors: ['#ff8a3a', '#ffd27a'], density: 0.92, props: 0.4, ambient: 0.24, rim: '#ff7a3a', roof: true, towers: true }),
    T({ id: 'neon-night', label: 'Neon Night Course', description: 'Night course of light strips, magenta and cyan rails, glow sticks in every row.',
      sky: { top: '#02010a', horizon: '#160a2e', glow: '#ff4fd8', stars: 0.7 }, fog: '#07041a', stand: '#13111e', seats: ['#2a1440', '#0e2a3a', '#241a40'], trim: '#3a3a5a',
      led: ['#ff4fd8', '#21e6ff', '#9a5cff'], ledI: 2.3, bodies: ROBOT_NEON, visors: ['#21e6ff', '#ff4fd8'], density: 0.95, props: 0.6, ambient: 0.26, rim: '#b05cff', arches: true, screens: true }),
    T({ id: 'glacier-fortress', label: 'Glacier Fortress', description: 'Ice bastion stands above a frozen crevasse field, snow squalls and cold blue light.',
      sky: { top: '#3c5a86', horizon: '#d6e4f2', glow: '#eaf6ff', stars: 0 }, fog: '#b8cadf', stand: '#9aaabe', seats: ['#2a4a7a', '#dfe8f2', '#5a7aa8'], trim: '#5a6a80',
      led: ['#9fe8ff', '#ffffff', '#4fb8ff'], ledI: 1.1, bodies: ROBOT_STEEL, visors: ['#7fe8ff', '#ffffff'], density: 0.9, props: 0.35, ambient: 0.12, rim: '#dff2ff', towers: true }),
    T({ id: 'jungle-temple', label: 'Jungle Temple', description: 'Carved stone terraces over a misty jungle canopy, golden hour and jade lanterns.',
      sky: { top: '#3a5a4a', horizon: '#f2c88a', glow: '#ffe2a0', stars: 0 }, fog: '#9aa874', stand: '#6a6450', seats: ['#4a5a3a', '#7a6a48', '#3a4a3a'], trim: '#8a7350',
      led: ['#5affc0', '#ffd27a', '#ff9a4a'], ledI: 1.2, bodies: ROBOT_WARM, visors: ['#5affc0', '#ffd27a'], density: 0.9, props: 0.4, ambient: 0.1, rim: '#ffe2a0', towers: true }),
    T({ id: 'orbital-station', label: 'Orbital Station', description: 'Pressurised galleries in low orbit, a blue planet below and a sunrise on its rim.',
      sky: { top: '#010208', horizon: '#0a1430', glow: '#7fc0ff', stars: 1 }, fog: '#04070f', stand: '#1a1e28', seats: ['#e8ebf0', '#2a3242', '#ff7a2d'], trim: '#5b6372',
      led: ['#7fc0ff', '#ffffff', '#ff7a2d'], ledI: 1.9, bodies: ROBOT_STEEL, visors: ['#7fc0ff', '#ffb067'], density: 0.92, props: 0.4, ambient: 0.24, rim: '#7fc0ff', screens: true }),
  ],
  corerun: [
    T({ id: 'temple', label: 'Sun Temple', description: 'Sandstone terraces and gold banners around an ivory board, warm late sun.',
      sky: { top: '#2a3f66', horizon: '#f2c88a', glow: '#ffe2a0', stars: 0 }, fog: '#6a5a48', stand: '#c9b48e', seats: ['#e9b949', '#8a5a2e', '#efe5d0'], trim: '#c9a24a',
      led: ['#ffd27a', '#ffffff'], ledI: 1, bodies: ROBOT_WARM, visors: ['#ffd27a', '#ffe8c0'], density: 0.9, props: 0.4, ambient: 0.1, rim: '#ffe2a0', pillars: true, spot: '#fff1d6' }),
    T({ id: 'spiral', label: 'Star Spiral', description: 'Observatory stands under a deep night sky full of stars.',
      sky: { top: '#02030c', horizon: '#161c44', glow: '#8fb3ff', stars: 1 }, fog: '#04050d', stand: '#141a3a', seats: ['#2c3566', '#3b2c5e', '#24456b'], trim: '#5a6aa8',
      led: ['#8fb3ff', '#a855f7', '#ffe7a3'], ledI: 1.8, bodies: ROBOT_STEEL, visors: ['#8fb3ff', '#ffe7a3'], density: 0.9, props: 0.45, ambient: 0.26, rim: '#8fb3ff', arches: true }),
    T({ id: 'circuit', label: 'Neon Circuit', description: 'Server hall stands with cyan traces and humming rack lights.',
      sky: { top: '#010607', horizon: '#0b2226', glow: '#22d3ee', stars: 0 }, fog: '#020707', stand: '#0a1a1d', seats: ['#1f4f5a', '#24405e', '#1c5a52'], trim: '#c08a3e',
      led: ['#22d3ee', '#f0c27a', '#ffffff'], ledI: 2.1, bodies: ROBOT_NEON, visors: ['#22d3ee', '#f0c27a'], density: 0.92, props: 0.5, ambient: 0.26, rim: '#22d3ee', roof: true, screens: true }),
    T({ id: 'garden', label: 'Jade Garden', description: 'Wooden pavilions and paper lanterns around a quiet lily pond.',
      sky: { top: '#3a5a4a', horizon: '#f2d8a8', glow: '#ffe2b0', stars: 0 }, fog: '#7a8a6a', stand: '#6a5a44', seats: ['#4f6a52', '#7a4f2c', '#d9d1b8'], trim: '#7a4f2c',
      led: ['#ffb070', '#5affc0', '#f6a5bd'], ledI: 1.1, bodies: ROBOT_WARM, visors: ['#5affc0', '#ffd27a'], density: 0.88, props: 0.45, ambient: 0.12, rim: '#ffe2b0', balcony: true }),
    T({ id: 'hive', label: 'Honey Hive', description: 'Amber wax galleries glowing like the inside of a giant hive.',
      sky: { top: '#0c0703', horizon: '#3a2408', glow: '#f2b632', stars: 0 }, fog: '#120a03', stand: '#3a2810', seats: ['#6b4a1e', '#a8741e', '#4f3a22'], trim: '#f2b632',
      led: ['#f2b632', '#ffd76a', '#ff9a2a'], ledI: 1.9, bodies: ROBOT_LUX, visors: ['#f2b632', '#ffe0a0'], density: 0.9, props: 0.4, ambient: 0.24, rim: '#f2b632', roof: true, towers: true }),
  ],
  chainburst: [
    T({ id: 'reactor-core', label: 'Reactor Core', description: 'Energy reactor bowl, cyan plasma rings and humming steel tiers.',
      sky: { top: '#010409', horizon: '#06243a', glow: '#21e6ff', stars: 0 }, fog: '#020810', stand: '#0e161e', seats: ['#10283a', '#0c1e2c', '#16324a'], trim: '#3a5a70',
      led: ['#21e6ff', '#7afcff', '#ffffff'], ledI: 2.2, bodies: ROBOT_STEEL, visors: ['#21e6ff', '#7afcff'], density: 0.92, props: 0.45, ambient: 0.24, rim: '#21e6ff', roof: true, arches: true, screens: true }),
    T({ id: 'fusion-hall', label: 'Fusion Hall', description: 'Hot magenta fusion chamber with violet balconies.',
      sky: { top: '#06020a', horizon: '#2a0a30', glow: '#ff3ad8', stars: 0 }, fog: '#0a0410', stand: '#160c1c', seats: ['#2a1036', '#341440', '#20102a'], trim: '#5a2a6a',
      led: ['#ff3ad8', '#9a5cff', '#ffd27a'], ledI: 2.1, bodies: ROBOT_NEON, visors: ['#ff3ad8', '#ffd27a'], density: 0.9, props: 0.5, ambient: 0.26, rim: '#ff6ae0', balcony: true, pillars: true }),
    T({ id: 'solar-array', label: 'Solar Array', description: 'Daylight power station arena, white panels and gold light.',
      sky: { top: '#3a6aa8', horizon: '#f0e4c8', glow: '#fff0c0', stars: 0 }, fog: '#d8d0c0', stand: '#e4e6ea', seats: ['#f5c542', '#2a5ac8', '#e8ecf2'], trim: '#a8b0bc',
      led: ['#f5c542', '#ffffff'], ledI: 0.9, bodies: ROBOT_POP, visors: ['#1a1a1a', '#2a7bff'], density: 0.85, props: 0.4, ambient: 0.04, rim: '#fff0c0', roof: true, screens: true }),
  ],
  spirerings: [
    T({ id: 'temple-valley', label: 'Temple Valley', description: 'Carved stone valley terraces around the spire plaza, jade and gold lanterns, a full robot crowd. Used by the championships, where the spires change stage by stage.',
      sky: { top: '#2a3a4a', horizon: '#d8b07a', glow: '#ffe2a0', stars: 0.2 }, fog: '#4a4a40', stand: '#6a6450', seats: ['#4a5a3a', '#8a6a40', '#3a4a48'], trim: '#E8B04A',
      led: ['#E8B04A', '#3FD0B4', '#ffffff'], ledI: 1.5, bodies: ROBOT_WARM, visors: ['#3FD0B4', '#ffd27a'], density: 0.94, props: 0.5, ambient: 0.16, rim: '#ffe2a0', pillars: true, towers: true, screens: true }),
    T({ id: 'jungle-spire', label: 'Jungle Stone Spire', description: 'Carved temple valley terraces in the jungle, mossy stone, jade lanterns and torch light at golden hour.',
      sky: { top: '#2f5a52', horizon: '#f2c88a', glow: '#ffe2a0', stars: 0 }, fog: '#7a8a66', stand: '#6e6a54', seats: ['#4f6a3a', '#8a7350', '#3a5040'], trim: '#E8B04A',
      led: ['#3FD0B4', '#ffd27a', '#ff9a4a'], ledI: 1.2, bodies: ROBOT_WARM, visors: ['#3FD0B4', '#ffd27a'], density: 0.92, props: 0.45, ambient: 0.1, rim: '#ffe2a0', pillars: true, towers: true, spot: '#fff1d6' }),
    T({ id: 'frozen-spire', label: 'Frozen Crystal Spire', description: 'Ice carved valley terraces under an aurora night, frost blue stands and cold crystal light.',
      sky: { top: '#050b1e', horizon: '#1d3a5a', glow: '#8ff0ff', stars: 0.8 }, fog: '#14263c', stand: '#3a5672', seats: ['#1f3f66', '#3a6a96', '#2a4a7a'], trim: '#bfeaff',
      led: ['#8ff0ff', '#ffffff', '#9a7cff'], ledI: 1.8, bodies: ROBOT_STEEL, visors: ['#8ff0ff', '#ffffff'], density: 0.92, props: 0.45, ambient: 0.24, rim: '#8ff0ff', arches: true, screens: true }),
    T({ id: 'volcanic-temple', label: 'Volcanic Sky Temple', description: 'Basalt temple terraces floating over a lava sea, ember light, gold trims and a roaring crowd.',
      sky: { top: '#120608', horizon: '#5a1a10', glow: '#ff7a2a', stars: 0.3 }, fog: '#2a0e0a', stand: '#2a1e1c', seats: ['#5a2010', '#2a1e1c', '#8a3a12'], trim: '#E8B04A',
      led: ['#ff6a1c', '#E8B04A', '#ff3b2b'], ledI: 2.0, bodies: ROBOT_WARM, visors: ['#ff8a3a', '#ffd27a'], density: 0.95, props: 0.5, ambient: 0.24, rim: '#ff8a4a', towers: true, arches: true, screens: true }),
  ],
};

VENUE_FAMILIES.prismcircuit = [
  T({ id: 'neon-city', label: 'Neon City Arena', description: 'A night city arena under light towers, magenta and cyan LED ribbons and a full robot crowd. Used by the championships, where the circuit changes stage by stage.',
    sky: { top: '#02030a', horizon: '#2a0f3e', glow: '#ff3dcb', stars: 0.3 }, fog: '#0b0a1c', stand: '#141626', seats: ['#2a1040', '#102a44', '#1c1c34'], trim: '#3a3f5a',
    led: ['#ff3dcb', '#21e6ff', '#ffd25a'], ledI: 2.2, bodies: ROBOT_NEON, visors: ['#ff3dcb', '#21e6ff'], density: 0.95, props: 0.55, ambient: 0.26, rim: '#ff6ae0', roof: true, towers: true, screens: true }),
  T({ id: 'neon-oval', label: 'Classic Neon Oval', description: 'A night city arena with light towers around a neon oval floating over a mirror floor.',
    sky: { top: '#02030a', horizon: '#2a0f3e', glow: '#ff3dcb', stars: 0.45 }, fog: '#0b0a1c', stand: '#141626', seats: ['#2a1040', '#1a1c34', '#341448'], trim: '#3a3f5a',
    led: ['#ff3dcb', '#21e6ff'], ledI: 2.1, bodies: ROBOT_NEON, visors: ['#ff3dcb', '#21e6ff', '#ffffff'], density: 0.93, props: 0.5, ambient: 0.26, rim: '#ff6ae0', towers: true, screens: true }),
  T({ id: 'neon-interchange', label: 'Figure Eight Interchange', description: 'Rooftop stands around a neon interchange in the rain, cyan signs and wet steel.',
    sky: { top: '#02050b', horizon: '#0e2638', glow: '#21e6ff', stars: 0.05 }, fog: '#0c1624', stand: '#121a26', seats: ['#10283a', '#1a2234', '#0c3040'], trim: '#3a4a60',
    led: ['#21e6ff', '#3d7bff', '#ff3dcb'], ledI: 2.0, bodies: ROBOT_STEEL, visors: ['#21e6ff', '#c8f0ff'], density: 0.9, props: 0.45, ambient: 0.26, rim: '#21e6ff', arches: true, screens: true }),
  T({ id: 'holo-megadome', label: 'Triple Ring Megadome', description: 'A skyline megadome of holo light over violet tiers and a roaring robot crowd.',
    sky: { top: '#04020b', horizon: '#261848', glow: '#b88cff', stars: 0.8 }, fog: '#140c26', stand: '#181428', seats: ['#2a1a4a', '#1a1a3a', '#3a2050'], trim: '#5a4a7a',
    led: ['#b88cff', '#21e6ff', '#ffd25a'], ledI: 2.2, bodies: ROBOT_NEON, visors: ['#b88cff', '#ffd25a'], density: 0.95, props: 0.55, ambient: 0.28, rim: '#b88cff', roof: true, pillars: true, screens: true }),
];

VENUE_FAMILIES.freezeline = [
  T({ id: 'neon-boulevard', label: 'Neon City Boulevard', description: 'Night city grandstands along a neon boulevard, holo billboards, magenta and teal light and a buzzing robot crowd.',
    sky: { top: '#03020a', horizon: '#2a0c3a', glow: '#ff3dcb', stars: 0.25 }, fog: '#0d0820', stand: '#151422', seats: ['#2a1040', '#0e2a3a', '#241a40'], trim: '#3a3f5a',
    led: ['#ff3dcb', '#3df5c8', '#ffd25a'], ledI: 2.2, bodies: ROBOT_NEON, visors: ['#3df5c8', '#ff3dcb'], density: 0.96, props: 0.6, ambient: 0.26, rim: '#ff6ae0', towers: true, screens: true }),
  T({ id: 'cherry-courtyard', label: 'Cherry Garden Courtyard', description: 'Lacquered wooden galleries round a stone courtyard in morning mist, paper lantern rails and a soft pink glow.',
    sky: { top: '#5a5e7a', horizon: '#f2d6dc', glow: '#ffe6ee', stars: 0 }, fog: '#d8c8d2', stand: '#5a3a36', seats: ['#8a2a30', '#d8c8b0', '#4a3a40'], trim: '#c8a060',
    led: ['#ff9ab8', '#ffe2b0', '#ffffff'], ledI: 1.1, bodies: ROBOT_WARM, visors: ['#ff9ab8', '#ffe2b0'], density: 0.9, props: 0.35, ambient: 0.1, rim: '#ffe6ee', arches: true }),
  T({ id: 'salt-mirage', label: 'Salt Flat Mirage', description: 'Sun bleached stands on a white salt flat under a hard blue sky, shimmering heat and a sun hatted robot crowd.',
    sky: { top: '#2a6ac8', horizon: '#f6efe0', glow: '#fff6d8', stars: 0 }, fog: '#efe6d4', stand: '#d8ccb8', seats: ['#e0703a', '#f2ece0', '#2a5a9a'], trim: '#8a7a60',
    led: ['#ffd27a', '#ffffff'], ledI: 0.6, bodies: ROBOT_POP, visors: ['#1a1a1a', '#2a7bff'], density: 0.88, props: 0.3, ambient: 0.04, rim: '#fff6d8', towers: true }),
  T({ id: 'orbital-deck', label: 'Orbital Deck', description: 'Pressurised galleries round a station deck in low orbit, the blue planet below and a sunrise on its rim.',
    sky: { top: '#010208', horizon: '#0a1430', glow: '#7fc0ff', stars: 1 }, fog: '#04070f', stand: '#1a1e28', seats: ['#e8ebf0', '#2a3242', '#3df5c8'], trim: '#5b6372',
    led: ['#7fc0ff', '#ffffff', '#3df5c8'], ledI: 2, bodies: ROBOT_STEEL, visors: ['#7fc0ff', '#3df5c8'], density: 0.95, props: 0.45, ambient: 0.24, rim: '#7fc0ff', screens: true, roof: true }),
];

/** generic family for game ids we do not know yet */
const DEFAULT_FAMILY = VENUE_FAMILIES.dotsboxes;

export function venueFamily(game: string): VenueTheme[] {
  return VENUE_FAMILIES[game] ?? DEFAULT_FAMILY;
}

export function venueVariants(game: string): { id: string; label: string; description: string }[] {
  return venueFamily(game).map(({ id, label, description }) => ({ id, label, description }));
}

export function hashStr(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** explicit variant id wins; unknown ids and seeds pick deterministically so a match always gets the same venue */
export function pickVenue(game: string, venue?: string, seed?: number): VenueTheme {
  const fam = venueFamily(game);
  if (venue) {
    const hit = fam.find((v) => v.id === venue);
    if (hit) return hit;
  }
  if (venue == null && seed == null) return fam[0];
  const h = hashStr(`${game}|${venue ?? ''}|${seed ?? 0}`);
  return fam[h % fam.length];
}

VENUE_FAMILIES.relicrush = [
  T({ id: 'relic-colosseum', label: 'Relic Colosseum', description: 'A sandstone and gold bowl around the relic causeway, carved banners and warm sun. The course dressing changes with every stage.',
    sky: { top: '#2f5c8a', horizon: '#f0c27a', glow: '#ffd890', stars: 0 }, fog: '#c8a878', stand: '#5a4a38', seats: ['#8a5a30', '#6a4a2a', '#a87040'], trim: '#c89a4a',
    led: ['#FFB347', '#ffd66a', '#4FE08A'], ledI: 1.8, bodies: ROBOT_WARM, visors: ['#FFB347', '#ffe08a'], density: 0.95, props: 0.5, ambient: 0.3, rim: '#ffcf7a', pillars: true, screens: true }),
  T({ id: 'relic-sanctum', label: 'Relic Sanctum', description: 'A dusk temple bowl of dark stone lit by braziers and relic light, amber LED ribbons and a packed robot crowd.',
    sky: { top: '#1a1830', horizon: '#c86a3a', glow: '#ff9a4a', stars: 0.2 }, fog: '#3a2a2a', stand: '#2a2420', seats: ['#4a2a1a', '#3a2a22', '#5a3420'], trim: '#a8743a',
    led: ['#FFB347', '#ff6a2a', '#ffd66a'], ledI: 2.1, bodies: ROBOT_LUX, visors: ['#FFB347', '#ff8a3a'], density: 0.95, props: 0.55, ambient: 0.26, rim: '#ff9a4a', arches: true, screens: true }),
  T({ id: 'relic-nightfall', label: 'Relic Nightfall', description: 'A night bowl under rune lanterns and a starry sky, jade and gold light over the causeway.',
    sky: { top: '#040812', horizon: '#1a2a3a', glow: '#4FE08A', stars: 0.9 }, fog: '#0e1620', stand: '#161a20', seats: ['#1a2a24', '#22242c', '#2a2418'], trim: '#6a5a3a',
    led: ['#4FE08A', '#FFB347', '#7FE8FF'], ledI: 2.2, bodies: ROBOT_STEEL, visors: ['#4FE08A', '#FFD36A'], density: 0.93, props: 0.55, ambient: 0.28, rim: '#4FE08A', towers: true, screens: true }),
];

VENUE_FAMILIES.stormisle = [
  T({ id: 'sky-archipelago', label: 'Sky Archipelago', description: 'Floating sky stands high above a cloud sea, storm blue banners, waterfalls in the distance and a full robot crowd looking down on the islands.',
    sky: { top: '#2f7fd8', horizon: '#bfe4ff', glow: '#fff4d8', stars: 0 }, fog: '#cfe8fb', stand: '#2a3446', seats: ['#3FA9FF', '#e8ecf2', '#22304a'], trim: '#FFB23F',
    led: ['#3FA9FF', '#FFB23F', '#ffffff'], ledI: 1.2, bodies: ROBOT_POP, visors: ['#3FA9FF', '#FFB23F'], density: 0.95, props: 0.4, ambient: 0.08, rim: '#fff4d8', towers: true, screens: true }),
  T({ id: 'desert-mesa', label: 'Desert Ruins Mesa', description: 'Sandstone sky stands over a canyon of mesas and ruins, warm haze, amber banners and a sun hatted robot crowd.',
    sky: { top: '#3a6fb8', horizon: '#f2c48c', glow: '#ffe2a8', stars: 0 }, fog: '#e9c597', stand: '#6a4a34', seats: ['#FFB23F', '#c97a44', '#3a2a22'], trim: '#e8cf9e',
    led: ['#FFB23F', '#ff6a2a', '#3FA9FF'], ledI: 1.0, bodies: ROBOT_WARM, visors: ['#FFB23F', '#1a1a1a'], density: 0.93, props: 0.35, ambient: 0.06, rim: '#ffdcae', arches: true, screens: true }),
  T({ id: 'frozen-citadel', label: 'Frozen Peaks Citadel', description: 'Ice crystal sky stands round the snow peaks under a rippling aurora, violet and teal light on a cheering robot crowd.',
    sky: { top: '#060c24', horizon: '#284a78', glow: '#5cf2a0', stars: 0.9 }, fog: '#20345a', stand: '#1a2438', seats: ['#9FE8FF', '#B07CFF', '#22304a'], trim: '#9FE8FF',
    led: ['#9FE8FF', '#B07CFF', '#5cf2a0'], ledI: 2.0, bodies: ROBOT_STEEL, visors: ['#9FE8FF', '#B07CFF'], density: 0.95, props: 0.5, ambient: 0.26, rim: '#9FE8FF', pillars: true, screens: true }),
];

/** default layout per game, for callers that want it */
export const DEFAULT_LAYOUT: Record<string, StadiumLayout> = {
  spin: 'bowl', smash: 'bowl', knockout: 'hall', stackdown: 'table', chess: 'hall', dotsboxes: 'bowl', quaddrop: 'bowl',
  fleetstrike: 'hall', cricket: 'field', poker: 'table', turbodrift: 'track', tankriot: 'field', chainburst: 'bowl', chaosrun: 'track', corerun: 'bowl', survivalcrown: 'bowl', kartriot: 'bowl', chaosgames: 'track', escapeprotocol: 'hall', spirerings: 'bowl', prismcircuit: 'bowl', relicrush: 'bowl', freezeline: 'track', stormisle: 'bowl',
};
