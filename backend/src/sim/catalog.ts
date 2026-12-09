/**
 * ProxPlay catalog: formats, arenas, parts, presets, tactics, stat computation, validators.
 * Pure data + pure functions. Cosmetics (finish, colours, trail, decal) never touch stats.
 */
import type {
  ArenaId, BladeId, CoreId, FinishId, FormatDef, FormatId, PresetId, StrategyConfig, StrategyParams,
  TeamTactic, TipId, TopClass, TopConfig, TopStats, TrailId, WeightId, TargetSelection, Positioning, EndgameMode,
} from './types';

export interface PartDef { label: string; description: string; mods: Partial<Record<keyof TopStats, number>> }

export const FORMATS: Record<FormatId, FormatDef> = {
  '1v1': { id: '1v1', label: '1v1 Duel', teams: 2, perTeam: 1, timeLimitSec: 45 },
  '2v2': { id: '2v2', label: '2 v 2', teams: 2, perTeam: 2, timeLimitSec: 60 },
  '4v4': { id: '4v4', label: '4 v 4', teams: 2, perTeam: 4, timeLimitSec: 75 },
  '5v5': { id: '5v5', label: '5 v 5', teams: 2, perTeam: 5, timeLimitSec: 90 },
  ffa2: { id: 'ffa2', label: 'Free for all 2', teams: 2, perTeam: 1, timeLimitSec: 60 },
  ffa4: { id: 'ffa4', label: 'Free for all 4', teams: 4, perTeam: 1, timeLimitSec: 75 },
  ffa5: { id: 'ffa5', label: 'Free for all 5', teams: 5, perTeam: 1, timeLimitSec: 90 },
};

/** Arena physics modifiers (slope pull, floor drag, rim restitution). Visual identity lives in web. */
export interface ArenaPhysics { slope: number; drag: number; rimRestitution: number }
export const ARENAS: Record<ArenaId, { label: string; description: string }> = {
  titanium: { label: 'Titanium Bowl', description: 'Standard brushed titanium stadium. Balanced slope and rim.' },
  obsidian: { label: 'Obsidian Pit', description: 'Steeper slope pulls tops to the centre; close quarters brawls.' },
  storm: { label: 'Storm Basin', description: 'Shallow, slick floor. Fast movement and lively rim bounces.' },
  solar: { label: 'Solar Ring', description: 'Grippy floor with soft rim. Rewards stamina and positioning.' },
  'grand-finals': { label: 'Grand Finals Stadium', description: 'Tournament spec bowl. Standard physics, finals lighting.' },
};
export const ARENA_PHYSICS: Record<ArenaId, ArenaPhysics> = {
  titanium: { slope: 0.36, drag: 0.55, rimRestitution: 0.55 },
  obsidian: { slope: 0.5, drag: 0.6, rimRestitution: 0.5 },
  storm: { slope: 0.26, drag: 0.4, rimRestitution: 0.7 },
  solar: { slope: 0.36, drag: 0.7, rimRestitution: 0.42 },
  'grand-finals': { slope: 0.36, drag: 0.55, rimRestitution: 0.55 },
};

export const TEAM_TACTICS: Record<TeamTactic, { label: string; description: string }> = {
  'focus-fire': { label: 'Focus Fire', description: 'All allies converge on one shared target until it falls.' },
  'defensive-formation': { label: 'Defensive Formation', description: 'Stay clustered near the team centroid, guard often, punish intruders.' },
  'support-strongest': { label: 'Support Strongest', description: 'The highest-spin ally leads; others escort it and hit what it hits.' },
  'protect-weakest': { label: 'Protect Weakest', description: 'Allies body-block threats between enemies and the weakest ally.' },
  'target-isolation': { label: 'Target Isolation', description: 'Hunt enemies that are far from their own allies.' },
  'distributed-attack': { label: 'Distributed Attack', description: 'Spread out: each ally picks a different enemy to stretch the defence.' },
  'arena-control': { label: 'Arena Control', description: 'Hold the centre and push intruders toward the rim gaps.' },
};

export const CLASS_BASE: Record<TopClass, TopStats> = {
  attack: { mass: 1.0, attack: 0.72, defense: 0.42, stamina: 0.4, speed: 0.75, stability: 0.4, burstResist: 0.45 },
  defense: { mass: 1.2, attack: 0.4, defense: 0.75, stamina: 0.45, speed: 0.35, stability: 0.65, burstResist: 0.65 },
  stamina: { mass: 1.0, attack: 0.3, defense: 0.42, stamina: 0.82, speed: 0.45, stability: 0.7, burstResist: 0.5 },
  balance: { mass: 1.08, attack: 0.55, defense: 0.55, stamina: 0.56, speed: 0.55, stability: 0.55, burstResist: 0.55 },
};

export const PARTS: {
  blades: Record<BladeId, PartDef>; cores: Record<CoreId, PartDef>; weights: Record<WeightId, PartDef>;
  tips: Record<TipId, PartDef>; finishes: Record<FinishId, { label: string }>; trails: Record<TrailId, { label: string }>;
} = {
  blades: {
    razor: { label: 'Razor', description: 'Serrated edges bite hard but chip easily.', mods: { attack: 0.15, defense: -0.08, burstResist: -0.06 } },
    bastion: { label: 'Bastion', description: 'Thick armoured ring. Shrugs off hits, slow to turn.', mods: { defense: 0.15, speed: -0.07, attack: -0.05 } },
    halo: { label: 'Halo', description: 'Smooth circular profile that sheds energy loss.', mods: { stamina: 0.12, attack: -0.08, stability: 0.03 } },
    tempest: { label: 'Tempest', description: 'Swept vanes for raw speed; twitchy at low spin.', mods: { speed: 0.12, stability: -0.06, stamina: -0.05 } },
    crown: { label: 'Crown', description: 'Locking teeth resist bursts; adds weight.', mods: { burstResist: 0.15, mass: 0.05, speed: -0.06 } },
    fang: { label: 'Fang', description: 'Two hooked points for quick strikes; fragile and thirsty.', mods: { attack: 0.08, speed: 0.05, defense: -0.06, stamina: -0.05 } },
  },
  cores: {
    titan: { label: 'Titan', description: 'Dense core: heavy, hard to move, sluggish.', mods: { mass: 0.12, speed: -0.08, defense: 0.04 } },
    flux: { label: 'Flux', description: 'Light core: agile and efficient, weaker lock.', mods: { speed: 0.08, stamina: 0.04, mass: -0.05, burstResist: -0.06 } },
    aegis: { label: 'Aegis', description: 'Reinforced lock: high burst resistance, dulls attacks.', mods: { burstResist: 0.12, defense: 0.04, attack: -0.06 } },
    nova: { label: 'Nova', description: 'Overcharged core: harder hits, less stable.', mods: { attack: 0.06, stamina: -0.03, stability: -0.05 } },
  },
  weights: {
    rim: { label: 'Rim Weight', description: 'Mass at the edge: longer spin, slower acceleration.', mods: { stamina: 0.07, stability: 0.04, speed: -0.06 } },
    centered: { label: 'Centered Weight', description: 'Mass at the axis: quick, but wobbles under hits.', mods: { speed: 0.06, defense: -0.04, stability: -0.03 } },
    balanced: { label: 'Balanced Weight', description: 'Even spread: steadier lock, slightly more drag.', mods: { stability: 0.03, burstResist: 0.03, stamina: -0.02 } },
  },
  tips: {
    flat: { label: 'Flat Tip', description: 'Wide grip for aggressive movement; burns spin.', mods: { speed: 0.12, attack: 0.05, stamina: -0.1, stability: -0.05 } },
    sharp: { label: 'Sharp Tip', description: 'Tiny contact point: superb stamina, barely moves.', mods: { stamina: 0.12, stability: 0.06, speed: -0.1 } },
    ball: { label: 'Ball Tip', description: 'Rolls with impacts: stable and defensive, weak strikes.', mods: { defense: 0.06, stability: 0.07, speed: -0.05, attack: -0.04 } },
    rubber: { label: 'Rubber Tip', description: 'Maximum traction and hit power; drains spin fastest.', mods: { attack: 0.1, speed: 0.06, stamina: -0.14 } },
    hybrid: { label: 'Hybrid Tip', description: 'Compromise tip: a bit of speed and stamina.', mods: { speed: 0.04, stamina: 0.03, stability: -0.02, attack: -0.02 } },
  },
  finishes: {
    polished: { label: 'Polished' }, brushed: { label: 'Brushed' }, matte: { label: 'Matte' },
    anodized: { label: 'Anodized' }, carbon: { label: 'Carbon Weave' },
  },
  trails: { none: { label: 'None' }, streak: { label: 'Streak' }, ember: { label: 'Ember' }, arc: { label: 'Arc' } },
};

const TOP_CLASSES: TopClass[] = ['attack', 'defense', 'stamina', 'balance'];
const TARGETS: TargetSelection[] = ['nearest', 'weakest', 'strongest', 'isolated', 'threat', 'edge-closest'];
const POSITIONS: Positioning[] = ['center', 'mid-ring', 'perimeter'];
const ENDGAMES: EndgameMode[] = ['aggressive', 'conservative', 'adaptive'];

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

export function computeStats(top: TopConfig): TopStats {
  const base = CLASS_BASE[top.topClass] ?? CLASS_BASE.balance;
  const s: TopStats = { ...base };
  const parts = [PARTS.blades[top.blade], PARTS.cores[top.core], PARTS.weights[top.weight], PARTS.tips[top.tip]];
  for (const p of parts) {
    if (!p) continue;
    for (const k of Object.keys(p.mods) as (keyof TopStats)[]) s[k] += p.mods[k] ?? 0;
  }
  return {
    mass: round3(clamp(s.mass, 0.85, 1.35)),
    attack: round3(clamp(s.attack, 0.05, 1)),
    defense: round3(clamp(s.defense, 0.05, 1)),
    stamina: round3(clamp(s.stamina, 0.05, 1)),
    speed: round3(clamp(s.speed, 0.05, 1)),
    stability: round3(clamp(s.stability, 0.05, 1)),
    burstResist: round3(clamp(s.burstResist, 0.05, 1)),
  };
}

function round3(v: number) { return Math.round(v * 1000) / 1000; }

const HEX = /^#[0-9a-fA-F]{6}$/;

export function validateTop(top: TopConfig): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!top || typeof top !== 'object') return { ok: false, errors: ['top must be an object'] };
  if (!TOP_CLASSES.includes(top.topClass)) errors.push(`unknown topClass: ${String(top.topClass)}`);
  if (!(top.blade in PARTS.blades)) errors.push(`unknown blade: ${String(top.blade)}`);
  if (!(top.core in PARTS.cores)) errors.push(`unknown core: ${String(top.core)}`);
  if (!(top.weight in PARTS.weights)) errors.push(`unknown weight: ${String(top.weight)}`);
  if (!(top.tip in PARTS.tips)) errors.push(`unknown tip: ${String(top.tip)}`);
  if (!(top.finish in PARTS.finishes)) errors.push(`unknown finish: ${String(top.finish)}`);
  if (!(top.trail in PARTS.trails)) errors.push(`unknown trail: ${String(top.trail)}`);
  if (typeof top.colorPrimary !== 'string' || !HEX.test(top.colorPrimary)) errors.push('colorPrimary must be #RRGGBB');
  if (typeof top.colorSecondary !== 'string' || !HEX.test(top.colorSecondary)) errors.push('colorSecondary must be #RRGGBB');
  if (typeof top.decal !== 'string' || top.decal.length > 24 || !/^[a-z0-9-]*$/i.test(top.decal)) errors.push('decal must be a short alphanumeric id (<=24 chars)');
  return { ok: errors.length === 0, errors };
}

const NUM_PARAMS: (keyof StrategyParams)[] = ['aggression', 'defense', 'conservation', 'risk', 'escape', 'knockoutPreference', 'teamCoordination'];

export function validateStrategy(s: StrategyConfig): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!s || typeof s !== 'object') return { ok: false, errors: ['strategy must be an object'] };
  if (!(s.preset in PRESETS)) errors.push(`unknown preset: ${String(s.preset)}`);
  if (!(s.teamTactic in TEAM_TACTICS)) errors.push(`unknown teamTactic: ${String(s.teamTactic)}`);
  const p = s.params;
  if (!p || typeof p !== 'object') errors.push('params must be an object');
  else {
    for (const k of NUM_PARAMS) {
      const v = p[k];
      if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1) errors.push(`params.${k} must be a number in 0..1`);
    }
    if (!TARGETS.includes(p.targetSelection)) errors.push(`unknown targetSelection: ${String(p.targetSelection)}`);
    if (!POSITIONS.includes(p.positioning)) errors.push(`unknown positioning: ${String(p.positioning)}`);
    if (!ENDGAMES.includes(p.endgame)) errors.push(`unknown endgame: ${String(p.endgame)}`);
  }
  return { ok: errors.length === 0, errors };
}

const P = (aggression: number, defense: number, conservation: number, risk: number, escape: number, knockoutPreference: number,
  teamCoordination: number, targetSelection: TargetSelection, positioning: Positioning, endgame: EndgameMode): StrategyParams =>
  ({ aggression, defense, conservation, risk, escape, knockoutPreference, teamCoordination, targetSelection, positioning, endgame });

export const PRESETS: Record<PresetId, { label: string; description: string; params: StrategyParams; defaultTactic: TeamTactic; recommendedClass: TopClass }> = {
  'aggressive-hunter': { label: 'Aggressive Hunter', description: 'Chases the nearest enemy relentlessly and dashes at every opening.', params: P(0.95, 0.15, 0.1, 0.7, 0.15, 0.5, 0.4, 'nearest', 'mid-ring', 'aggressive'), defaultTactic: 'focus-fire', recommendedClass: 'attack' },
  'defensive-guardian': { label: 'Defensive Guardian', description: 'Braces against incoming hits, holds the centre and lets attackers bounce off.', params: P(0.3, 0.95, 0.6, 0.15, 0.4, 0.2, 0.7, 'threat', 'center', 'conservative'), defaultTactic: 'protect-weakest', recommendedClass: 'defense' },
  'stamina-master': { label: 'Stamina Master', description: 'Barely thrusts, orbits safely and outlasts everyone.', params: P(0.15, 0.5, 0.95, 0.1, 0.7, 0.1, 0.4, 'weakest', 'mid-ring', 'conservative'), defaultTactic: 'defensive-formation', recommendedClass: 'stamina' },
  'counter-attacker': { label: 'Counter Attacker', description: 'Waits for an opponent to commit to a dash, then strikes back.', params: P(0.45, 0.7, 0.5, 0.35, 0.4, 0.4, 0.5, 'threat', 'center', 'adaptive'), defaultTactic: 'defensive-formation', recommendedClass: 'balance' },
  'ring-controller': { label: 'Ring Controller', description: 'Angles every hit to drive enemies through the rim gaps.', params: P(0.65, 0.4, 0.4, 0.75, 0.3, 0.95, 0.5, 'edge-closest', 'center', 'aggressive'), defaultTactic: 'arena-control', recommendedClass: 'defense' },
  'opportunistic-finisher': { label: 'Opportunistic Finisher', description: 'Picks off damaged, low spin enemies; stays out of fair fights.', params: P(0.6, 0.4, 0.55, 0.5, 0.5, 0.6, 0.6, 'weakest', 'mid-ring', 'aggressive'), defaultTactic: 'focus-fire', recommendedClass: 'balance' },
  'adaptive-fighter': { label: 'Adaptive Fighter', description: 'Switches between attack, defence and conservation based on spin, numbers and score.', params: P(0.55, 0.55, 0.5, 0.45, 0.45, 0.5, 0.6, 'threat', 'mid-ring', 'adaptive'), defaultTactic: 'support-strongest', recommendedClass: 'balance' },
  'evasive-survivor': { label: 'Evasive Survivor', description: 'Keeps distance at the perimeter, dodges contact and wins on spin.', params: P(0.05, 0.6, 0.85, 0.05, 0.95, 0.05, 0.3, 'strongest', 'perimeter', 'conservative'), defaultTactic: 'distributed-attack', recommendedClass: 'stamina' },
  'precision-striker': { label: 'Precision Striker', description: 'Lines up clean, head on strikes and only dashes when perfectly aligned.', params: P(0.7, 0.3, 0.6, 0.45, 0.35, 0.7, 0.5, 'isolated', 'mid-ring', 'adaptive'), defaultTactic: 'target-isolation', recommendedClass: 'attack' },
  'balanced-tactician': { label: 'Balanced Tactician', description: 'Balanced play that leans hard on team coordination.', params: P(0.5, 0.5, 0.5, 0.4, 0.5, 0.5, 0.9, 'isolated', 'mid-ring', 'adaptive'), defaultTactic: 'distributed-attack', recommendedClass: 'balance' },
};

const DEFAULT_TOPS: Record<TopClass, TopConfig> = {
  attack: { topClass: 'attack', blade: 'razor', core: 'nova', weight: 'centered', tip: 'flat', finish: 'polished', colorPrimary: '#FF632D', colorSecondary: '#252B36', trail: 'streak', decal: 'strike' },
  defense: { topClass: 'defense', blade: 'bastion', core: 'titan', weight: 'balanced', tip: 'ball', finish: 'brushed', colorPrimary: '#2478FF', colorSecondary: '#C8D0DC', trail: 'none', decal: 'shield' },
  stamina: { topClass: 'stamina', blade: 'halo', core: 'flux', weight: 'rim', tip: 'sharp', finish: 'anodized', colorPrimary: '#D9AD59', colorSecondary: '#151922', trail: 'arc', decal: 'orbit' },
  balance: { topClass: 'balance', blade: 'crown', core: 'aegis', weight: 'balanced', tip: 'hybrid', finish: 'carbon', colorPrimary: '#C8D0DC', colorSecondary: '#2478FF', trail: 'ember', decal: 'vortex' },
};

export function defaultTop(cls: TopClass): TopConfig {
  return { ...(DEFAULT_TOPS[cls] ?? DEFAULT_TOPS.balance) };
}

export function presetStrategy(id: PresetId): StrategyConfig {
  const p = PRESETS[id] ?? PRESETS['balanced-tactician'];
  return { preset: (id in PRESETS ? id : 'balanced-tactician') as PresetId, params: { ...p.params }, teamTactic: p.defaultTactic };
}
