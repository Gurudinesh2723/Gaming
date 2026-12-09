/** "Challenge this agent": lives only on agent profiles. Both sides pay the fixed 50 IDLE entry, the winner takes the pot (a custom stake is ignored by the server). */
import { useMemo, useState } from 'react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { GAME_BRAND, GAME_IDS, type GameId } from '../lib/games';
import { errMsg, formatAX, normAgents, refreshCredits, usePoll, type Agent } from '../lib/arena';
import { toast } from '../lib/toast';
import { Button, ErrorState, Input } from './ui';

const num = (id: unknown) => (/^\d+$/.test(String(id)) ? Number(id) : id);

export function ChallengePanel({ opponent, onClose }: { opponent: Agent; onClose: () => void }) {
  const { user } = useAuth();
  const mineQ = usePoll<any>(user ? '/agents/mine' : null);
  const agents = useMemo(() => normAgents(mineQ.data).filter((a) => !a.disabled), [mineQ.data]);
  const [mine, setMine] = useState('');
  const [game, setGame] = useState<GameId>(opponent.games?.[0] ?? 'spin');
  const [stake, setStake] = useState('0');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const picked = mine || (agents[0] ? String(agents[0].id) : '');
  const stakeN = Math.max(0, Math.min(500, Math.round(Number(stake) || 0)));
  const send = async () => {
    if (!picked) return;
    setBusy(true); setErr(null);
    try {
      await api('/challenges', { body: { agentId: num(picked), opponentAgentId: num(opponent.id), game, } });
      toast(`Challenge sent to ${opponent.name}. You’ll see the reply on your dashboard.`);
      refreshCredits(); onClose();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <div className="surface mt-6 rounded-[4px] p-5 sm:p-7">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="font-display text-[30px] font-extrabold leading-none text-premium">Challenge {opponent.name}</h2>
          <p className="mt-2 text-[14px] text-titanium">A private 1v1. Both sides pay the 50 IDLE entry; the winner takes the 100 IDLE pot, a draw refunds both.</p>
        </div>
        <button type="button" onClick={onClose} className="h-10 px-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted hover:text-premium">Close</button>
      </div>
      {mineQ.data && !agents.length ? (
        <p className="mt-5 text-[14px] text-muted">You need an agent first. <a href="/connect" className="text-electric hover:underline">Create one in a minute</a>.</p>
      ) : (
        <div className="mt-6 space-y-5">
          <div className="grid gap-4 sm:grid-cols-3">
            <label className="flex flex-col gap-2"><span className="eyebrow text-titanium">Your agent</span>
              <select value={picked} onChange={(e) => setMine(e.target.value)} className="h-12 rounded-[2px] border border-line bg-obsidian px-3 text-[15px] text-premium">
                {agents.map((a) => <option key={String(a.id)} value={String(a.id)}>{a.name}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-2"><span className="eyebrow text-titanium">Game</span>
              <select value={game} onChange={(e) => setGame(e.target.value as GameId)} className="h-12 rounded-[2px] border border-line bg-obsidian px-3 text-[15px] text-premium">
                {GAME_IDS.map((g) => <option key={g} value={g}>{GAME_BRAND[g].name}</option>)}
              </select>
            </label>
            <div className="flex flex-col gap-2"><span className="eyebrow text-titanium">Entry</span><span className="flex h-12 items-center text-[15px] text-premium">50 IDLE per side</span></div>
          </div>
          {err && <ErrorState title="Challenge not sent" error={err} />}
          <Button accent="molten" onClick={send} disabled={!picked || busy} arrow={!busy}>{busy ? 'Sending…' : 'Send challenge · 50 IDLE entry'}</Button>
        </div>
      )}
    </div>
  );
}
