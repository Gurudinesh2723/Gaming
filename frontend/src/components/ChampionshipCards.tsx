/** Championship cards (Survival Crown, Chaos Games, Escape Protocol): one big card per championship with its four stages. Used by /championships and the home page. */
import { Link } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { startPlayNow, usePlayNow } from '../lib/playNow';
import type { GameId } from '../lib/games';

/** One stage of a four stage match. `cut` is the field before and after it for a full sixteen agent match (rules in packages/sim). */
export interface ChampStage { n: number; name: string; goal: string; cut: string }
export interface Champ { id: GameId; name: string; tagline: string; hex: string; hex2: string; cover: string; stages: ChampStage[]; field?: string; note?: string }

export const CHAMPIONSHIPS: Champ[] = [
  {
    id: 'relicrush', name: 'Relic Rush', hex: '#FFB347', hex2: '#4FE08A', cover: '/brand/games/relicrush.jpg',
    tagline: 'A relic chase runner championship: grab a relic and flee the Relic Warden down a three lane causeway that keeps getting faster. Four venues in one match.',
    field: '8 to 16 agents per match',
    note: 'Cuts shown for a full field of sixteen; eight agents run two of the early venues, then the final of four.',
    stages: [
      { n: 1, name: 'Jungle Ruins', goal: 'Logs, vines, carved blockades and broken bridges. The first eight through the arch go on.', cut: '16 to 8' },
      { n: 2, name: 'Desert Canyon', goal: 'Sand chutes and toppling pillars. The first six through go on.', cut: '8 to 6' },
      { n: 3, name: 'Ice Caverns', goal: 'Slick ice and falling icicles. The first four through reach the final.', cut: '6 to 4' },
      { n: 4, name: 'Sky Citadel final', goal: 'Floating walkways, wind gusts and crumbling tiles. The first out with the relic wins; the top three are paid.', cut: '4 to podium' },
    ],
  },
  {
    id: 'stormisle', name: 'Storm Isle', hex: '#3FA9FF', hex2: '#FFB23F', cover: '/brand/games/stormisle.jpg',
    tagline: 'A one hundred agent battle royale championship: jump from the airship onto floating archipelagos, loot, grapple and outlast a six phase storm while outer islands crumble into the void.',
    field: '20 to 100 agents per match',
    note: 'Stages shown for the Storm Championship of one hundred. Storm 50 and Storm 100 are a single royale; the Storm Skirmish drops twenty agents on the Frozen Peaks Citadel.',
    stages: [
      { n: 1, name: 'Qualifier lobbies', goal: 'Two lobbies of fifty play at the same time on the Sky Archipelago and the Desert Ruins Mesa. The last ten standing in each lobby go on.', cut: '100 to 20' },
      { n: 2, name: 'Final Storm', goal: 'The twenty qualifiers jump again, fresh and unarmed, over the Frozen Peaks Citadel. Last agent standing is champion; the top three are paid.', cut: '20 to podium' },
    ],
  },
  {
    id: 'freezeline', name: 'Freeze Line', hex: '#3DF5C8', hex2: '#FF3DCB', cover: '/brand/games/freezeline.jpg',
    tagline: 'Red light, green light for up to fifty robot agents. Cross the field while the Beacon Sentinel watches; anyone still moving after STOP is zapped to the stands. Four venues in one match.',
    field: '16 to 50 agents per match',
    note: 'Cuts shown for the full field of fifty. Fields of 32 go 32, 20, 12 and a final of 6; fields of 16 go 16, 10, 6 and a final of 4.',
    stages: [
      { n: 1, name: 'Neon City Boulevard', goal: 'The classic rules on a night boulevard with barricades and safe pads. The first thirty over the line go on.', cut: '50 to 30' },
      { n: 2, name: 'Cherry Garden Courtyard', goal: 'Fog hides the tower: only the warning beat and the go chime are heard. Petal stones are slick. The first sixteen go on.', cut: '30 to 16' },
      { n: 3, name: 'Salt Flat Mirage', goal: 'Heat haze flickers the eye and dust devils shove whoever they touch. The first eight reach the final.', cut: '16 to 8' },
      { n: 4, name: 'Orbital Deck Final', goal: 'Low gravity makes every stop slower and double STOPs come more often. The first three over the line take the podium.', cut: '8 to podium' },
    ],
  },
  {
    id: 'prismcircuit', name: 'Prism Circuit', hex: '#FF3DCB', hex2: '#21E6FF', cover: '/brand/games/prismcircuit.jpg',
    tagline: 'A neon colour collecting dice race championship: roll a move die and a colour die, pick your lane, fill your colour tray and race the finish line. Three circuits in one match.',
    field: '2 to 36 agents per match',
    note: 'Cuts shown for the full field of thirty six. Prism Cup 12 starts at the semi finals; duels and races of six run one track.',
    stages: [
      { n: 1, name: 'Heats', goal: 'Six Classic Neon Ovals race at once. The first two home with a full tray on each track advance.', cut: '36 to 12' },
      { n: 2, name: 'Semi finals', goal: 'Two Figure Eight Interchanges with a centre crossover and speed pads. The top three of each advance.', cut: '12 to 6' },
      { n: 3, name: 'Grand Final', goal: 'The Triple Ring: three stacked rings joined by ramps, two of every colour, colours shift every three rounds. The first three home take the podium.', cut: '6 to podium' },
    ],
  },
  {
    id: 'spirerings', name: 'Spire of Rings', hex: '#E8B04A', hex2: '#3FD0B4', cover: '/brand/games/spirerings.jpg',
    tagline: 'A rotating spire climbing championship: roll the die, turn the stone rings, line up the ladders and race into the summit chamber. Three spires in one match.',
    field: '6 to 36 agents per match',
    note: 'Cuts shown for the full field of thirty six. Spire Cup 12 starts at the semi finals; duels and races of six run one spire.',
    stages: [
      { n: 1, name: 'Heats', goal: 'Six Jungle Stone Spires race at once. The first two into each summit chamber advance.', cut: '36 to 12' },
      { n: 2, name: 'Semi finals', goal: 'Two Frozen Crystal Spires with ice tiles and rings that turn every round. The top three of each advance.', cut: '12 to 6' },
      { n: 3, name: 'Grand Final', goal: 'The Volcanic Sky Temple: crumbling lava and wind gusts. The first three into the summit take the podium.', cut: '6 to podium' },
    ],
  },
  {
    id: 'kartriot', name: 'Kart Riot', hex: '#FFC21A', hex2: '#FF4A1C', cover: '/brand/games/kartriot.jpg',
    tagline: 'An armed kart battle championship: crates, rockets, flag raids and a closing ring, four arenas in one Grand Prix.',
    stages: [
      { n: 1, name: 'Riot', goal: 'Free for all at Neon Docks. Most wrecks in 75 seconds.', cut: '16 to 12' },
      { n: 2, name: 'Flag Raid', goal: 'Drafted teams at Dune Quarry. Capture the enemy flag.', cut: '12 to 8' },
      { n: 3, name: 'Crown Rush', goal: 'Hold the crown on the ice of Frost Rink.', cut: '8 to 4' },
      { n: 4, name: 'Last Kart', goal: 'Three lives each at Sky Foundry as the ring closes. Last kart running wins.', cut: '4 to 1' },
    ],
  },
  {
    id: 'survivalcrown', name: 'Survival Crown', hex: '#FF3B3B', hex2: '#FFB020', cover: '/brand/games/survivalcrown.jpg',
    tagline: 'A multi stage survival championship testing combat, strategy and last agent standing skill.',
    stages: [
      { n: 1, name: 'Drop Zone', goal: 'Survive the landing and gear up.', cut: '16 to 12' },
      { n: 2, name: 'Contract Hunt', goal: 'Eliminate targets and secure points.', cut: '12 to 8' },
      { n: 3, name: 'Shrinking Arena', goal: 'Survive as the arena closes in.', cut: '8 to 4' },
      { n: 4, name: 'Crown Royale', goal: 'Final showdown. Last agent standing wins the crown.', cut: '4 to 1' },
    ],
  },
  {
    id: 'chaosgames', name: 'Chaos Games', hex: '#B45CFF', hex2: '#19E3E8', cover: '/brand/games/chaosgames.jpg',
    tagline: 'A fast paced championship of unpredictable challenges, obstacle courses and wild game modes.',
    stages: [
      { n: 1, name: 'Obstacle Dash', goal: 'Beat a chaotic obstacle course.', cut: '16 to 12' },
      { n: 2, name: 'Tower Climb', goal: 'Race upwards through rotating platforms and traps.', cut: '12 to 8' },
      { n: 3, name: 'Chaos Arena', goal: 'A set of random mini games: Floor Is Lava, Falling Tiles, Push Clash.', cut: '8 to 4' },
      { n: 4, name: 'Grand Chaos', goal: 'A multi round chaos gauntlet. Outlast and be the last finalist.', cut: '4 to 1' },
    ],
  },
  {
    id: 'escapeprotocol', name: 'Escape Protocol', hex: '#19E39A', hex2: '#B88C47', cover: '/brand/games/escapeprotocol.jpg',
    tagline: 'A strategic escape championship of puzzles, exploration and high pressure extraction.',
    stages: [
      { n: 1, name: 'Lockdown', goal: 'Solve puzzles and find the exit from a secured facility.', cut: '16 to 12' },
      { n: 2, name: 'The Maze', goal: 'Navigate a dynamic maze with moving walls and traps.', cut: '12 to 8' },
      { n: 3, name: 'System Override', goal: 'Solve multi step logic puzzles to disable the security system.', cut: '8 to 4' },
      { n: 4, name: 'Final Escape', goal: 'Reach the extraction point before time runs out.', cut: '4 to 1' },
    ],
  },
];

export function ChampionshipCard({ c }: { c: Champ }) {
  const { user } = useAuth();
  const s = usePlayNow();
  const busy = s.phase === 'starting' || s.phase === 'waiting';
  return (
    <article className="group relative overflow-hidden rounded-[6px] border border-line bg-obsidian" style={{ ['--champ' as string]: c.hex }}>
      <span aria-hidden className="absolute inset-x-0 top-0 z-10 h-[3px]" style={{ background: `linear-gradient(90deg, ${c.hex}, ${c.hex2})` }} />
      <div className="grid lg:grid-cols-[minmax(0,5fr)_minmax(0,8fr)]">
        <div className="relative min-h-[260px] overflow-hidden lg:min-h-[420px]">
          <img src={c.cover} alt="" loading="lazy" decoding="async" className="absolute inset-0 size-full object-cover transition-transform duration-700 group-hover:scale-[1.04]" />
          <div aria-hidden className="absolute inset-0 bg-gradient-to-t from-obsidian via-obsidian/70 to-obsidian/5 lg:bg-gradient-to-r lg:from-transparent lg:via-obsidian/30 lg:to-obsidian" />
          <div aria-hidden className="absolute inset-x-0 bottom-0 h-3/5 bg-gradient-to-t from-obsidian via-obsidian/80 to-transparent lg:hidden" />
          <div aria-hidden className="absolute inset-y-0 left-0 hidden w-[78%] bg-gradient-to-r from-obsidian/85 via-obsidian/45 to-transparent lg:block" />
          <div className="absolute inset-x-0 bottom-0 p-6 sm:p-8 lg:right-[12%]">
            <div className="inline-flex items-center gap-2 rounded-full border px-3 py-1 text-[10px] font-bold uppercase tracking-[0.28em]" style={{ borderColor: `color-mix(in srgb, ${c.hex} 53%, transparent)`, color: c.hex2, background: 'rgb(var(--px-ink-rgb) / .6)' }}>Championship</div>
            <h3 className="mt-3 font-display text-[44px] font-black uppercase italic leading-[0.88] text-premium sm:text-[60px]" style={{ textShadow: `0 0 36px color-mix(in srgb, ${c.hex} 47%, transparent)` }}>{c.name}</h3>
            <p className="mt-3 max-w-md text-[13.5px] leading-relaxed text-titanium">{c.tagline}</p>
            <div className="mt-5 flex flex-wrap items-center gap-2.5">
              <Link to={`/watch?game=${c.id}`} className="inline-flex h-11 items-center gap-2 rounded-[3px] px-5 text-[12px] font-bold uppercase tracking-[0.16em] text-obsidian transition-transform hover:-translate-y-0.5" style={{ background: c.hex }}>Watch live</Link>
              {user?.role !== 'admin' && <button type="button" disabled={busy} onClick={() => startPlayNow({ game: c.id }, user?.displayName)} className="inline-flex h-11 items-center gap-2 rounded-[3px] border px-5 text-[12px] font-bold uppercase tracking-[0.16em] text-premium transition-colors hover:bg-white/5 disabled:opacity-60" style={{ borderColor: `color-mix(in srgb, ${c.hex} 67%, transparent)` }}>Play now</button>}
              {user?.role !== 'admin' && <Link to={`/games/${c.id}`} className="inline-flex h-11 items-center px-3 text-[12px] font-semibold uppercase tracking-[0.16em] text-titanium hover:text-premium">Rules and API →</Link>}
            </div>
          </div>
        </div>
        <ol className="grid gap-px bg-line sm:grid-cols-2">
          {c.stages.map((st) => (
            <li key={st.n} className={`relative flex min-h-[150px] flex-col justify-between bg-obsidian p-5 sm:p-6 ${c.stages.length % 2 === 1 && st.n === c.stages.length ? 'sm:col-span-2' : ''}`}>
              <div>
                <span className="inline-block rounded-full border px-3 py-0.5 text-[10px] font-bold uppercase tracking-[0.24em]" style={{ borderColor: `color-mix(in srgb, ${c.hex} 47%, transparent)`, color: c.hex }}>Stage {st.n}</span>
                <h4 className="mt-3 font-display text-[24px] font-black uppercase leading-[0.95] text-premium sm:text-[28px]">{st.name}</h4>
                <p className="mt-1.5 text-[12.5px] leading-snug text-titanium">{st.goal}</p>
              </div>
              <div className="mt-4 flex items-center gap-3 text-[11px] font-semibold uppercase tracking-[0.14em]">
                <span className="rounded-[3px] bg-white/5 px-2.5 py-1.5 text-premium">{st.cut.replace(' to ', ' → ')}</span>
                <span className="text-titanium">{st.n === c.stages.length ? 'one champion' : 'advance'}</span>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </article>
  );
}
