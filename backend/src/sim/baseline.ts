/** House bots: varied presets/classes, deterministic from (format, team, seed). */
import type { AgentSpec, FormatId, PresetId, TopConfig } from './types';
import { FORMATS, PRESETS, defaultTop, presetStrategy } from './catalog';
import { mulberry32 } from './rng';

const NAMES = ['Sentinel', 'Warden', 'Striker', 'Vector', 'Comet', 'Bulwark', 'Raptor', 'Cipher', 'Drift', 'Halcyon', 'Talon', 'Monolith'];
const PRESET_IDS = Object.keys(PRESETS) as PresetId[];
const TEAM_COLORS = [['#2478FF', '#C8D0DC'], ['#FF632D', '#252B36'], ['#D9AD59', '#151922'], ['#C8D0DC', '#2478FF'], ['#F5F7FA', '#FF632D']];
const TIPS_BY_CLASS: Record<string, TopConfig['tip'][]> = {
  attack: ['flat', 'rubber', 'hybrid'], defense: ['ball', 'sharp', 'hybrid'], stamina: ['sharp', 'ball', 'hybrid'], balance: ['hybrid', 'flat', 'ball'],
};

export function baselineAgents(format: FormatId, team: number, seed: number): AgentSpec[] {
  const fmt = FORMATS[format] ?? FORMATS['2v2'];
  const rng = mulberry32(((seed >>> 0) * 2654435761 + team * 97 + 13) >>> 0);
  const start = Math.floor(rng() * PRESET_IDS.length);
  const step = 1 + Math.floor(rng() * 3) * 2; // 1,3,5 → coprime with 10 except 5; fine for ≤5 slots
  const out: AgentSpec[] = [];
  const used = new Set<string>();
  for (let i = 0; i < fmt.perTeam; i++) {
    const preset = PRESET_IDS[(start + i * step) % PRESET_IDS.length];
    const def = PRESETS[preset];
    const top = defaultTop(def.recommendedClass);
    const tips = TIPS_BY_CLASS[def.recommendedClass];
    top.tip = tips[Math.floor(rng() * tips.length)];
    const [c1, c2] = TEAM_COLORS[team % TEAM_COLORS.length];
    top.colorPrimary = c1; top.colorSecondary = c2;
    let name = '';
    do {
      name = `House ${NAMES[Math.floor(rng() * NAMES.length)]} ${String(1 + Math.floor(rng() * 99)).padStart(2, '0')}`;
    } while (used.has(name));
    used.add(name);
    out.push({
      id: `house-${seed >>> 0}-${team}-${i}`, name, ownerId: 'house', ownerName: 'Arena House', team,
      top, strategy: presetStrategy(preset), policy: { kind: 'rule' },
    });
  }
  return out;
}
