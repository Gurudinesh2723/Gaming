/**
 * ProxPlay Signature Collection — 15 original, free-to-use reference tops.
 * Every top is an ordinary TopConfig (validated by validateTop); rarityTier is purely cosmetic.
 * All names, factions and designs are original to ProxPlay.
 */
import type { PresetId, TopConfig } from './types';

export type RarityTier = 'Signature' | 'Elite' | 'Champion';

export interface SignatureTop {
  id: string;
  name: string;
  series: string;
  tagline: string;
  lore: string;
  top: TopConfig;
  recommendedPreset: PresetId;
  rarityTier: RarityTier;
}

const T = (t: TopConfig) => t;

export const COLLECTION: SignatureTop[] = [
  // ---------------------------------------------------------------- attack
  {
    id: 'crimson-tempest', name: 'Crimson Tempest', series: 'Solar Dynasty', rarityTier: 'Champion',
    tagline: 'Twelve gilded vanes. One relentless storm.',
    lore: 'Forged for the opening second of a match, its swept vanes turn every collision into a gust of raw impulse. Pilots call the gold flare along its rim "the last thing you see".',
    recommendedPreset: 'aggressive-hunter',
    top: T({ topClass: 'attack', blade: 'tempest', core: 'nova', weight: 'centered', tip: 'flat', finish: 'polished', colorPrimary: '#D7263D', colorSecondary: '#F2B632', trail: 'streak', decal: 'bolt' }),
  },
  {
    id: 'magma-forge', name: 'Magma Forge', series: 'Iron Caldera', rarityTier: 'Elite',
    tagline: 'Dense core, serrated edge, molten intent.',
    lore: 'A heavy titan core drives four serrated razors that glow like slag in the arena lights. It angles every hit toward the rim gaps and rarely needs a second try.',
    recommendedPreset: 'ring-controller',
    top: T({ topClass: 'attack', blade: 'razor', core: 'titan', weight: 'balanced', tip: 'rubber', finish: 'brushed', colorPrimary: '#FF6A13', colorSecondary: '#3A3F48', trail: 'ember', decal: 'talon' }),
  },
  {
    id: 'emerald-viper', name: 'Emerald Viper', series: 'Verdant Circuit', rarityTier: 'Signature',
    tagline: 'Three hooked fangs on a carbon spine.',
    lore: 'Light, quick and patient, the Viper waits for a clean line before it strikes. Its carbon-weave fangs are built for precision rather than brute force.',
    recommendedPreset: 'precision-striker',
    top: T({ topClass: 'attack', blade: 'fang', core: 'flux', weight: 'centered', tip: 'flat', finish: 'carbon', colorPrimary: '#12C774', colorSecondary: '#0B0D10', trail: 'arc', decal: 'fang' }),
  },
  {
    id: 'magenta-shrike', name: 'Magenta Shrike', series: 'Neon Aviary', rarityTier: 'Signature',
    tagline: 'Circles high. Dives on the wounded.',
    lore: 'An anodized razor on a rim-weighted frame lets the Shrike orbit far longer than most attackers, then dive onto any opponent that runs low on spin.',
    recommendedPreset: 'opportunistic-finisher',
    top: T({ topClass: 'attack', blade: 'razor', core: 'flux', weight: 'rim', tip: 'hybrid', finish: 'anodized', colorPrimary: '#E0218A', colorSecondary: '#9EA8B5', trail: 'streak', decal: 'wing' }),
  },
  // ---------------------------------------------------------------- defense
  {
    id: 'glacier-bastion', name: 'Glacier Bastion', series: 'Polar Order', rarityTier: 'Champion',
    tagline: 'An octagon of ice that does not move.',
    lore: 'Mirror-polished armour plates and a titan core make it the heaviest top in the collection. Attackers arrive at full speed and leave in pieces.',
    recommendedPreset: 'defensive-guardian',
    top: T({ topClass: 'defense', blade: 'bastion', core: 'titan', weight: 'rim', tip: 'ball', finish: 'polished', colorPrimary: '#79CFFF', colorSecondary: '#F5F7FA', trail: 'none', decal: 'flake' }),
  },
  {
    id: 'ivory-paladin', name: 'Ivory Paladin', series: 'Gilded Vow', rarityTier: 'Elite',
    tagline: 'Six gold teeth. A vow never to burst.',
    lore: 'A crown of locking teeth over a reinforced aegis core gives it the best burst resistance in the field. It absorbs the first strike and answers the second.',
    recommendedPreset: 'counter-attacker',
    top: T({ topClass: 'defense', blade: 'crown', core: 'aegis', weight: 'balanced', tip: 'ball', finish: 'matte', colorPrimary: '#EDE5D3', colorSecondary: '#D4A537', trail: 'arc', decal: 'crest' }),
  },
  {
    id: 'jade-colossus', name: 'Jade Colossus', series: 'Verdant Circuit', rarityTier: 'Signature',
    tagline: 'Temple armour on a needle point.',
    lore: 'Brushed jade plating and bronze inlays sit on a sharp tip, so the Colossus holds the centre for the whole match and shoves intruders toward the gaps.',
    recommendedPreset: 'ring-controller',
    top: T({ topClass: 'defense', blade: 'bastion', core: 'aegis', weight: 'balanced', tip: 'sharp', finish: 'brushed', colorPrimary: '#1FA67A', colorSecondary: '#B9813F', trail: 'none', decal: 'lotus' }),
  },
  {
    id: 'sapphire-warden', name: 'Sapphire Warden', series: 'Polar Order', rarityTier: 'Elite',
    tagline: 'Sapphire crown, amber watch fires.',
    lore: 'Anodized sapphire teeth and a heavy core make the Warden a patient guardian. Its amber inlays are the last light many attackers see before they bounce off.',
    recommendedPreset: 'defensive-guardian',
    top: T({ topClass: 'defense', blade: 'crown', core: 'titan', weight: 'balanced', tip: 'hybrid', finish: 'anodized', colorPrimary: '#1F5BFF', colorSecondary: '#FFB020', trail: 'none', decal: 'shield' }),
  },
  // ---------------------------------------------------------------- stamina
  {
    id: 'violet-eclipse', name: 'Violet Eclipse', series: 'Nightfall Syndicate', rarityTier: 'Champion',
    tagline: 'Spins on long after the light goes out.',
    lore: 'A smooth halo ring, rim weights and a needle tip shed almost no energy. The Eclipse simply outlasts. Most of its wins come on the clock.',
    recommendedPreset: 'stamina-master',
    top: T({ topClass: 'stamina', blade: 'halo', core: 'flux', weight: 'rim', tip: 'sharp', finish: 'anodized', colorPrimary: '#7B3FF2', colorSecondary: '#C8D0DC', trail: 'arc', decal: 'eclipse' }),
  },
  {
    id: 'rose-seraph', name: 'Rose Seraph', series: 'Gilded Vow', rarityTier: 'Elite',
    tagline: 'Graceful, untouchable, still spinning.',
    lore: 'A polished rose crown over a titanium aegis core keeps the Seraph upright through glancing blows while it drifts along the perimeter, refusing to be caught.',
    recommendedPreset: 'evasive-survivor',
    top: T({ topClass: 'stamina', blade: 'crown', core: 'aegis', weight: 'rim', tip: 'ball', finish: 'polished', colorPrimary: '#F2789F', colorSecondary: '#AEB6C2', trail: 'streak', decal: 'seraph' }),
  },
  {
    id: 'arctic-halo', name: 'Arctic Halo', series: 'Polar Order', rarityTier: 'Signature',
    tagline: 'Silver frost with a cyan heartbeat.',
    lore: 'Brushed arctic silver and an overcharged nova core give the Halo surprising bite for a stamina top. It conserves early and strikes when rivals tire.',
    recommendedPreset: 'stamina-master',
    top: T({ topClass: 'stamina', blade: 'halo', core: 'nova', weight: 'rim', tip: 'sharp', finish: 'brushed', colorPrimary: '#D3DCE6', colorSecondary: '#00C8F0', trail: 'arc', decal: 'orbit' }),
  },
  // ---------------------------------------------------------------- balance
  {
    id: 'tidal-sovereign', name: 'Tidal Sovereign', series: 'Tidal Accord', rarityTier: 'Elite',
    tagline: 'Teal tides, copper crown, perfect poise.',
    lore: 'An all-rounder with a burst-proof crown and a hybrid tip, it reads the flow of a match and moves with it, pressing when ahead and holding when behind.',
    recommendedPreset: 'balanced-tactician',
    top: T({ topClass: 'balance', blade: 'crown', core: 'aegis', weight: 'balanced', tip: 'hybrid', finish: 'brushed', colorPrimary: '#0FB5AE', colorSecondary: '#C8743A', trail: 'arc', decal: 'wave' }),
  },
  {
    id: 'obsidian-reaper', name: 'Obsidian Reaper', series: 'Nightfall Syndicate', rarityTier: 'Champion',
    tagline: 'Black glass. Red edge. No mercy.',
    lore: 'A matte obsidian fang ring over an overcharged core, tuned to switch between hunting and holding. When the red edge starts to glow, the match is usually over.',
    recommendedPreset: 'adaptive-fighter',
    top: T({ topClass: 'balance', blade: 'fang', core: 'nova', weight: 'balanced', tip: 'rubber', finish: 'matte', colorPrimary: '#1A1C22', colorSecondary: '#E3262E', trail: 'ember', decal: 'scythe' }),
  },
  {
    id: 'cobalt-surge', name: 'Cobalt Surge', series: 'Neon Aviary', rarityTier: 'Signature',
    tagline: 'Electric cobalt, lime voltage.',
    lore: 'Carbon-weave vanes on a light flux core make the Surge the quickest balance top in the collection. It waits for an opponent to commit, then counters at full voltage.',
    recommendedPreset: 'counter-attacker',
    top: T({ topClass: 'balance', blade: 'tempest', core: 'flux', weight: 'centered', tip: 'flat', finish: 'carbon', colorPrimary: '#1E46FF', colorSecondary: '#B6FF2E', trail: 'streak', decal: 'chevron' }),
  },
  {
    id: 'solar-wraith', name: 'Solar Wraith', series: 'Solar Dynasty', rarityTier: 'Signature',
    tagline: 'A sunburst that never sets.',
    lore: 'Polished sunburst razors over a deep-navy titan core: heavy enough to take a hit, sharp enough to punish one. It picks off whoever the battle has already weakened.',
    recommendedPreset: 'opportunistic-finisher',
    top: T({ topClass: 'balance', blade: 'razor', core: 'titan', weight: 'rim', tip: 'hybrid', finish: 'polished', colorPrimary: '#FFC21A', colorSecondary: '#14213D', trail: 'ember', decal: 'sun' }),
  },
];

export const COLLECTION_BY_ID: Record<string, SignatureTop> = Object.fromEntries(COLLECTION.map((c) => [c.id, c]));
