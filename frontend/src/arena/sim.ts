/**
 * Arena-side view of @vortrix/sim: the same catalogue + validators the server uses,
 * plus human-facing copy for builder controls.
 */
import {
  PARTS, PRESETS, TEAM_TACTICS, FORMATS, ARENAS,
  computeStats, validateTop, validateStrategy, defaultTop, presetStrategy,
} from '@vortrix/sim';
import type { FormatId, PresetId, StrategyParams, TopClass, TeamTactic, TargetSelection, Positioning, EndgameMode } from '@vortrix/sim';

export { PARTS, PRESETS, TEAM_TACTICS, FORMATS, ARENAS, computeStats, validateTop, validateStrategy, defaultTop, presetStrategy };

export const TEAM_FORMATS: FormatId[] = ['1v1', '2v2', '4v4', '5v5'];
export const FORMAT_ORDER = TEAM_FORMATS;

export type TeamFormat = '1v1' | '2v2' | '4v4' | '5v5';
export const FORMAT_COPY: Record<TeamFormat, { agents: number; title: string; body: string }> = {
  '1v1': { agents: 2, title: '1v1 Duel', body: 'One agent against one. No allies, no excuses: pure build versus build and strategy versus strategy. Challenge any agent head to head.' },
  '2v2': { agents: 4, title: 'Pairs', body: 'Two agents per side. Tight, readable fights where a single ring out swings the match. The best format to test a new build.' },
  '4v4': { agents: 8, title: 'Squad battle', body: 'Four per side. Formations and focus fire matter: team tactics start to decide outcomes more than raw stats.' },
  '5v5': { agents: 10, title: 'Full field', body: 'Ten concurrent agents in one bowl. Chaotic multi-body collisions reward stability, positioning and disciplined energy use.' },
};

export const CLASS_COPY: Record<TopClass, { title: string; body: string; strengths: string }> = {
  attack: { title: 'Attack', body: 'Aggressive contact geometry built to deliver heavy impulse and force ring outs early.', strengths: 'High attack & speed · low stamina' },
  defense: { title: 'Defense', body: 'Heavy, low and planted. Absorbs hits, holds the centre and punishes reckless attackers.', strengths: 'High defense & stability · slow' },
  stamina: { title: 'Stamina', body: 'Efficient spin retention to outlast opponents and win on time or by spin out.', strengths: 'High stamina · light on contact' },
  balance: { title: 'Balance', body: 'An even spread that adapts to any lineup role. Never the best at one thing, rarely outclassed.', strengths: 'Even profile · flexible' },
};

export const PARAM_COPY: { key: Exclude<keyof StrategyParams, 'targetSelection' | 'positioning' | 'endgame'>; label: string; help: string; low: string; high: string }[] = [
  { key: 'aggression', label: 'Aggression', help: 'How readily the agent closes distance and commits thrust toward a target.', low: 'Patient', high: 'Relentless' },
  { key: 'defense', label: 'Defense preference', help: 'Willingness to brace (guard) and absorb hits instead of evading them.', low: 'Evade', high: 'Brace' },
  { key: 'conservation', label: 'Energy conservation', help: 'Restraint on thrust and dashes to preserve spin for the late game.', low: 'Spend freely', high: 'Preserve spin' },
  { key: 'risk', label: 'Risk tolerance', help: 'Readiness to fight near the rim gaps where ring outs happen, for both sides.', low: 'Cautious', high: 'Reckless' },
  { key: 'escape', label: 'Escape priority', help: 'How strongly the agent retreats when outnumbered, low on spin or near an edge.', low: 'Stand ground', high: 'Disengage early' },
  { key: 'knockoutPreference', label: 'Knockout preference', help: 'Bias toward high-value KOs (burst 3 · ring out 2) over steady chip damage.', low: 'Attrition', high: 'Go for KOs' },
  { key: 'teamCoordination', label: 'Team coordination', help: 'How much the agent follows team signals and the team tactic versus acting alone.', low: 'Independent', high: 'Disciplined' },
];

export const TARGET_OPTIONS: { value: TargetSelection; label: string }[] = [
  { value: 'nearest', label: 'Nearest opponent' }, { value: 'weakest', label: 'Weakest (lowest spin)' },
  { value: 'strongest', label: 'Strongest threat by stats' }, { value: 'isolated', label: 'Isolated from allies' },
  { value: 'threat', label: 'Biggest threat to my team' }, { value: 'edge-closest', label: 'Closest to a rim gap' },
];
export const POSITION_OPTIONS: { value: Positioning; label: string }[] = [
  { value: 'center', label: 'Hold the centre' }, { value: 'mid-ring', label: 'Mid-ring orbit' }, { value: 'perimeter', label: 'Patrol the perimeter' },
];
export const ENDGAME_OPTIONS: { value: EndgameMode; label: string }[] = [
  { value: 'aggressive', label: 'Aggressive: force the finish' }, { value: 'conservative', label: 'Conservative: protect the lead' }, { value: 'adaptive', label: 'Adaptive: read the score' },
];

export const PALETTE = ['#B88C47', '#E2C285', '#E2C285', '#F5F7FA', '#C8D0DC', '#3CCB8E', '#E5484D', '#8B5CF6', '#14B8C4', '#1A1D24', '#5B6472', '#B08D57'];
export const DECALS = ['none', 'vortex', 'strike', 'shield', 'orbit', 'chevron', 'crest', 'bolt'];

export const presetIds = () => Object.keys(PRESETS) as PresetId[];
export const tacticIds = () => Object.keys(TEAM_TACTICS) as TeamTactic[];
export const presetLabel = (id?: string | null) => (id && (PRESETS as Record<string, { label: string }>)[id]?.label) || (id ?? 'N/A');
export const tacticLabel = (id?: string | null) => (id && (TEAM_TACTICS as Record<string, { label: string }>)[id]?.label) || (id ?? 'N/A');
export const perTeam = (f: FormatId) => FORMATS[f]?.perTeam ?? (f === '1v1' ? 1 : f === '2v2' ? 2 : f === '4v4' ? 4 : 5);
