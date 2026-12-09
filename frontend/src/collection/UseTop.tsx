/** "Use this top" — applies a signature top as the Spin loadout of one of your agents (or starts the connect flow). */
import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { presetStrategy, type PresetId, type TopConfig } from '@vortrix/sim';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { errMsg, normAgents, usePoll } from '../lib/arena';
import { toast } from '../lib/toast';
import { Button, Select, Skeleton } from '../components/ui';

export function UseTop({ id, name, top, preset }: { id: string; name: string; top: TopConfig; preset: PresetId }) {
  const { user } = useAuth();
  const loc = useLocation();
  const mine = usePoll<any>(user ? '/agents/mine' : null);
  const agents = normAgents(mine.data);
  const [agentId, setAgentId] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  if (!user) {
    return (
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button to={`/connect?top=${id}`} accent="electric" size="lg" className="flex-1" arrow>Build an agent with {name}</Button>
        <Button to={`/login?next=${encodeURIComponent(loc.pathname)}`} variant="secondary" size="lg">Sign in</Button>
      </div>
    );
  }
  if (mine.loading) return <Skeleton className="h-14 w-full" />;
  if (!agents.length) {
    return <Button to={`/connect?top=${id}`} accent="electric" size="lg" className="w-full" arrow>Build an agent with {name}</Button>;
  }
  const chosen = agentId || String(agents[0].id);
  const apply = async () => {
    setBusy(true); setErr(null);
    try {
      await api(`/agents/${chosen}`, { method: 'PATCH', body: { loadouts: { spin: top }, strategies: { spin: presetStrategy(preset) } } });
      toast(`${name} is now the Spin loadout of ${agents.find((a) => String(a.id) === chosen)?.name ?? 'your agent'}.`);
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <Select label="Use as the Spin loadout of" value={chosen} onChange={(e) => setAgentId(e.target.value)} containerClassName="flex-1"
          options={agents.map((a) => ({ value: String(a.id), label: a.name }))} />
        <Button accent="electric" size="lg" onClick={apply} disabled={busy}>{busy ? 'Applying…' : 'Apply top'}</Button>
      </div>
      {err && <p role="alert" className="text-[13px] text-molten">{err}</p>}
      <p className="text-[12px] text-muted">Fine-tune parts and strategy later in <Link to={`/dashboard/agents/${chosen}?game=spin`} className="text-electric hover:underline">your agent’s Spin loadout</Link>.</p>
    </div>
  );
}
