/**
 * Game renderer registry: { spin, smash, knockout, stackdown } → { Stage, Hud, poster, cameras, lerp }.
 * Stages are lazy (three.js chunk); HUDs, cameras and frame interpolators are light and load with the page.
 */
import { lazy, type ComponentType, type LazyExoticComponent } from 'react';
import type { GameId } from '@vortrix/sim';
import type { CameraDef, GameStageProps } from './common/stage';
import type { GameHudProps } from './common/hudTypes';
import type { FrameLerp } from './common/source';
import { KNOCKOUT_CAMERAS, SMASH_CAMERAS, SPIN_CAMERAS, STACKDOWN_CAMERAS } from './cameras';
import { SmashHud } from './smash/SmashHud';
import { KnockoutHud } from './knockout/KnockoutHud';
import { SpinHud } from './spin/SpinHud';
import { smashLerp } from './smash/frames';
import { knockoutLerp } from './knockout/frames';
import { spinLerp } from './spin/adapter';
import { StackdownHud } from './stackdown/StackdownHud';
import { stackdownLerp } from './stackdown/frames';
import { CRICKET_CAMERAS, POKER_CAMERAS } from './cameras';
import { CricketHud } from './cricket/CricketHud';
import { cricketLerp } from './cricket/frames';
import { PokerHud } from './poker/PokerHud';
import { pokerLerp } from './poker/frames';
import { CHESS_CAMERAS, DOTS_CAMERAS } from './cameras';
import { ChessHud } from './chess/ChessHud';
import { chessLerp } from './chess/frames';
import { DotsHud } from './dotsboxes/DotsHud';
import { dotsLerp } from './dotsboxes/frames';

import { TURBO_CAMERAS } from './cameras';
import { TurboHud } from './turbodrift/TurboHud';
import { turboLerp } from './turbodrift/frames';
import { QUADDROP_CAMERAS } from './quaddrop/cameras';
import { QuadDropHud } from './quaddrop/QuadDropHud';
import { quadDropLerp } from './quaddrop/frames';
import { FLEETSTRIKE_CAMERAS } from './fleetstrike/cameras';
import { FleetStrikeHud } from './fleetstrike/FleetStrikeHud';
import { fleetStrikeLerp } from './fleetstrike/frames';
import { TANKRIOT_CAMERAS } from './cameras';
import { TankRiotHud } from './tankriot/TankRiotHud';
import { tankRiotLerp } from './tankriot/frames';
import { CHAINBURST_CAMERAS } from './chainburst/cameras';
import { ChainburstHud } from './chainburst/ChainburstHud';
import { chainburstLerp } from './chainburst/frames';
import { CHAOSRUN_CAMERAS, CHAOSGAMES_CAMERAS } from './cameras';
import { ChaosGamesHud } from './chaosgames/ChaosGamesHud';
import { chaosGamesLerp } from './chaosgames/frames';
import { ChaosRunHud } from './chaosrun/ChaosRunHud';
import { chaosRunLerp } from './chaosrun/frames';
import { CORERUN_CAMERAS } from './corerun/cameras';
import { SURVIVAL_CAMERAS, ESCAPE_CAMERAS } from './cameras';
import { EscapeHud } from './escapeprotocol/EscapeHud';
import { escapeLerp } from './escapeprotocol/frames';
import { SurvivalHud } from './survivalcrown/SurvivalHud';
import { survivalLerp } from './survivalcrown/frames';
import { CoreRunHud } from './corerun/CoreRunHud';
import { KART_CAMERAS } from './cameras';
import { KartHud } from './kartriot/KartHud';
import { kartLerp } from './kartriot/frames';
import { coreRunLerp } from './corerun/frames';
import { SPIRE_CAMERAS } from './spirerings/cameras';
import { SpireHud } from './spirerings/SpireHud';
import { spireLerp } from './spirerings/frames';
import { PRISM_CAMERAS } from './prismcircuit/cameras';
import { PrismHud } from './prismcircuit/PrismHud';
import { prismLerp } from './prismcircuit/frames';
import { RELIC_CAMERAS } from './relicrush/cameras';
import { RelicHud } from './relicrush/RelicHud';
import { relicLerp } from './relicrush/frames';
import { FREEZE_CAMERAS } from './freezeline/cameras';
import { FreezeHud } from './freezeline/FreezeHud';
import { freezeLerp } from './freezeline/frames';
import { STORM_CAMERAS } from './stormisle/cameras';
import { StormHud } from './stormisle/StormHud';
import { stormLerp } from './stormisle/frames';

export interface GameRenderer {
  id: GameId | 'stackdown';
  label: string;
  Stage: LazyExoticComponent<ComponentType<GameStageProps>>;
  Hud: ComponentType<GameHudProps>;
  /** 1920w poster (a -960.jpg variant sits next to it) */
  poster: string;
  cameras: CameraDef[];
  defaultCamera: string;
  /** frame interpolation for GameReplayPlayer / GameLiveFeed */
  lerp: FrameLerp;
  /** cameras that need a followed participant */
  followCameras: string[];
}

export const GAME_RENDERERS: Record<GameId | 'stackdown', GameRenderer> = {
  relicrush: {
    id: 'relicrush', label: 'ProxPlay Relic Rush', poster: '/brand/games/relicrush.jpg',
    Stage: lazy(() => import('./relicrush/RelicStage')), Hud: RelicHud,
    cameras: RELIC_CAMERAS, defaultCamera: 'auto', lerp: relicLerp, followCameras: ['follow'],
  },
  freezeline: {
    id: 'freezeline', label: 'ProxPlay Freeze Line', poster: '/brand/games/freezeline.jpg',
    Stage: lazy(() => import('./freezeline/FreezeStage')), Hud: FreezeHud,
    cameras: FREEZE_CAMERAS, defaultCamera: 'auto', lerp: freezeLerp, followCameras: ['follow'],
  },
  stormisle: {
    id: 'stormisle', label: 'ProxPlay Storm Isle', poster: '/brand/games/stormisle.jpg',
    Stage: lazy(() => import('./stormisle/StormStage')), Hud: StormHud,
    cameras: STORM_CAMERAS, defaultCamera: 'auto', lerp: stormLerp, followCameras: ['follow'],
  },
  prismcircuit: {
    id: 'prismcircuit', label: 'ProxPlay Prism Circuit', poster: '/brand/games/prismcircuit.jpg',
    Stage: lazy(() => import('./prismcircuit/PrismStage')), Hud: PrismHud,
    cameras: PRISM_CAMERAS, defaultCamera: 'auto', lerp: prismLerp, followCameras: ['follow'],
  },
  spirerings: {
    id: 'spirerings', label: 'ProxPlay Spire of Rings', poster: '/brand/games/spirerings.jpg',
    Stage: lazy(() => import('./spirerings/SpireStage')), Hud: SpireHud,
    cameras: SPIRE_CAMERAS, defaultCamera: 'auto', lerp: spireLerp, followCameras: ['follow'],
  },
  kartriot: {
    id: 'kartriot', label: 'ProxPlay Kart Riot', poster: '/brand/games/kartriot.jpg',
    Stage: lazy(() => import('./kartriot/KartStage')), Hud: KartHud,
    cameras: KART_CAMERAS, defaultCamera: 'auto', lerp: kartLerp, followCameras: ['follow'],
  },
  chaosgames: {
    id: 'chaosgames', label: 'ProxPlay Chaos Games', poster: '/brand/games/chaosgames.jpg',
    Stage: lazy(() => import('./chaosgames/ChaosGamesStage')), Hud: ChaosGamesHud,
    cameras: CHAOSGAMES_CAMERAS, defaultCamera: 'auto', lerp: chaosGamesLerp, followCameras: ['follow'],
  },
  escapeprotocol: {
    id: 'escapeprotocol', label: 'ProxPlay Escape Protocol', poster: '/brand/games/escapeprotocol.jpg',
    Stage: lazy(() => import('./escapeprotocol/EscapeStage')), Hud: EscapeHud,
    cameras: ESCAPE_CAMERAS, defaultCamera: 'auto', lerp: escapeLerp, followCameras: ['follow'],
  },
  survivalcrown: {
    id: 'survivalcrown', label: 'ProxPlay Survival Crown', poster: '/brand/games/survivalcrown.jpg',
    Stage: lazy(() => import('./survivalcrown/SurvivalStage')), Hud: SurvivalHud,
    cameras: SURVIVAL_CAMERAS, defaultCamera: 'auto', lerp: survivalLerp, followCameras: ['follow'],
  },
  corerun: {
    id: 'corerun', label: 'ProxPlay Core Run', poster: '/brand/games/corerun.jpg',
    Stage: lazy(() => import('./corerun/CoreRunStage')), Hud: CoreRunHud,
    cameras: CORERUN_CAMERAS, defaultCamera: 'auto', lerp: coreRunLerp, followCameras: ['pawn'],
  },
  cricket: {
    id: 'cricket', label: 'ProxPlay Cricket', poster: '/brand/games/cricket.jpg',
    Stage: lazy(() => import('./cricket/CricketStage')), Hud: CricketHud,
    cameras: CRICKET_CAMERAS, defaultCamera: 'auto', lerp: cricketLerp, followCameras: ['side'],
  },
  poker: {
    id: 'poker', label: 'ProxPlay Poker', poster: '/brand/games/poker.jpg',
    Stage: lazy(() => import('./poker/PokerStage')), Hud: PokerHud,
    cameras: POKER_CAMERAS, defaultCamera: 'table', lerp: pokerLerp, followCameras: ['seat'],
  },
  chaosrun: {
    id: 'chaosrun', label: 'ProxPlay Knockdown Dash', poster: '/brand/games/chaosrun.jpg',
    Stage: lazy(() => import('./chaosrun/ChaosRunStage')), Hud: ChaosRunHud,
    cameras: CHAOSRUN_CAMERAS, defaultCamera: 'auto', lerp: chaosRunLerp, followCameras: ['follow'],
  },
  tankriot: {
    id: 'tankriot', label: 'ProxPlay Tank Riot', poster: '/brand/games/tankriot.jpg',
    Stage: lazy(() => import('./tankriot/TankRiotStage')), Hud: TankRiotHud,
    cameras: TANKRIOT_CAMERAS, defaultCamera: 'auto', lerp: tankRiotLerp, followCameras: ['follow'],
  },
  quaddrop: {
    id: 'quaddrop', label: 'ProxPlay Quad Drop', poster: '/brand/games/quaddrop.jpg',
    Stage: lazy(() => import('./quaddrop/QuadDropStage')), Hud: QuadDropHud,
    cameras: QUADDROP_CAMERAS, defaultCamera: 'auto', lerp: quadDropLerp, followCameras: [],
  },
  chainburst: {
    id: 'chainburst', label: 'ProxPlay Chain Burst', poster: '/brand/games/chainburst.jpg',
    Stage: lazy(() => import('./chainburst/ChainburstStage')), Hud: ChainburstHud,
    cameras: CHAINBURST_CAMERAS, defaultCamera: 'auto', lerp: chainburstLerp, followCameras: [],
  },
  fleetstrike: {
    id: 'fleetstrike', label: 'ProxPlay Fleet Strike', poster: '/brand/games/fleetstrike.jpg',
    Stage: lazy(() => import('./fleetstrike/FleetStrikeStage')), Hud: FleetStrikeHud,
    cameras: FLEETSTRIKE_CAMERAS, defaultCamera: 'auto', lerp: fleetStrikeLerp, followCameras: ['target'],
  },
  spin: {
    id: 'spin', label: 'ProxPlay Spin', poster: '/brand/games/spin.jpg',
    Stage: lazy(() => import('./spin/SpinStage')), Hud: SpinHud,
    cameras: SPIN_CAMERAS, defaultCamera: 'broadcast', lerp: spinLerp, followCameras: ['follow'],
  },
  smash: {
    id: 'smash', label: 'ProxPlay Smash', poster: '/brand/games/smash.jpg',
    Stage: lazy(() => import('./smash/SmashStage')), Hud: SmashHud,
    cameras: SMASH_CAMERAS, defaultCamera: 'auto', lerp: smashLerp, followCameras: ['follow'],
  },
  knockout: {
    id: 'knockout', label: 'ProxPlay Knockout', poster: '/brand/games/knockout.jpg',
    Stage: lazy(() => import('./knockout/KnockoutStage')), Hud: KnockoutHud,
    cameras: KNOCKOUT_CAMERAS, defaultCamera: 'auto', lerp: knockoutLerp, followCameras: ['shoulder'],
  },
  stackdown: {
    id: 'stackdown', label: 'ProxPlay Stackdown', poster: '/brand/games/stackdown.jpg',
    Stage: lazy(() => import('./stackdown/StackdownStage')), Hud: StackdownHud,
    cameras: STACKDOWN_CAMERAS, defaultCamera: 'table', lerp: stackdownLerp, followCameras: ['seat'],
  },
  chess: {
    id: 'chess', label: 'ProxPlay Chess', poster: '/brand/games/chess.jpg',
    Stage: lazy(() => import('./chess/ChessStage')), Hud: ChessHud,
    cameras: CHESS_CAMERAS, defaultCamera: 'auto', lerp: chessLerp, followCameras: ['player'],
  },
  dotsboxes: {
    id: 'dotsboxes', label: 'ProxPlay Dots and Boxes', poster: '/brand/games/dotsboxes.jpg',
    Stage: lazy(() => import('./dotsboxes/DotsStage')), Hud: DotsHud,
    cameras: DOTS_CAMERAS, defaultCamera: 'auto', lerp: dotsLerp, followCameras: [],
  },
  turbodrift: {
    id: 'turbodrift', label: 'ProxPlay Turbo Drift', poster: '/brand/games/turbodrift.jpg',
    Stage: lazy(() => import('./turbodrift/TurboStage')), Hud: TurboHud,
    cameras: TURBO_CAMERAS, defaultCamera: 'auto', lerp: turboLerp, followCameras: ['chase', 'onboard'],
  },
};

export function rendererFor(game: string | undefined | null): GameRenderer {
  return GAME_RENDERERS[(game as GameId) ?? 'spin'] ?? GAME_RENDERERS.spin;
}
