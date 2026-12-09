import { describe, expect, it } from 'vitest';
import { GAMES } from './index';
import { FRAME_STRIDE, RULES_VERSION } from '../types';
import { sampleReplayFrame } from '../sim';
import type { Replay } from '../types';
import { houseLineup, play } from './test-helpers';

const g = GAMES.spin;

describe('spin adapter', () => {
  it('validates stance actions', () => {
    const m = g.createMatch({ seed: 4, modeId: '2v2', participants: houseLineup(g, '2v2', 4) });
    m.advance();
    const err = (a: unknown) => { const r = m.submit(0, a); return r.ok ? '' : r.error; };
    expect(err({ stance: 'berserk' })).toMatch(/stance must be one of/);
    expect(err({ stance: 'attack', target: 1 })).toMatch(/your team/);
    expect(err({ stance: 'attack', target: 7 })).toMatch(/enemy slot/);
    expect(err({ stance: 'attack', dash: 'yes' })).toMatch(/dash must be a boolean/);
    expect(err({ stance: 'attack', spin: 1 })).toMatch(/unknown field/);
    expect(m.submit(0, { stance: 'attack', target: 2, dash: true })).toEqual({ ok: true });
    expect(m.legalActions(0).target).toEqual([2, 3]);
  });

  it('replay stays compatible with the classic Spin Replay (BattleStage) and adds generic fields', () => {
    const r = play(g.createMatch({ seed: 12, modeId: '1v1', venue: 'storm', participants: houseLineup(g, '1v1', 12) }));
    const rep = r as unknown as Replay & typeof r;
    expect(rep.rulesVersion).toBe(RULES_VERSION);
    expect(rep.config.arena).toBe('storm');
    expect(rep.agents).toHaveLength(2);
    expect(rep.agents[0].top).toBeTruthy();
    expect(rep.result.agentStats).toHaveLength(2);
    expect(rep.stride).toBe(FRAME_STRIDE);
    expect(rep.game).toBe('spin');
    expect(rep.venue).toBe('storm');
    expect(rep.result.placements).toHaveLength(2);
    expect(sampleReplayFrame(rep, 1.5)).toHaveLength(2 * FRAME_STRIDE);
  });

  it('stances change play (attack dashes more than evade/conserve)', () => {
    const tally = (stance: string) => {
      let dashes = 0;
      for (let s = 1; s <= 6; s++) {
        const parts = houseLineup(g, '1v1', s).map((p, i) => (i === 0 ? { ...p, kind: 'external' as const } : p));
        const r = play(g.createMatch({ seed: s, modeId: '1v1', participants: parts }), () => ({ stance }), [0]);
        dashes += r.result.stats[0].dashes as number;
      }
      return dashes;
    };
    const attack = tally('attack'), conserve = tally('conserve');
    expect(attack).toBeGreaterThan(conserve);
    // dash:false suppresses dashing
    let noDash = 0;
    for (let s = 1; s <= 4; s++) {
      const parts = houseLineup(g, '1v1', s).map((p, i) => (i === 0 ? { ...p, kind: 'external' as const } : p));
      noDash += play(g.createMatch({ seed: s, modeId: '1v1', participants: parts }), () => ({ stance: 'attack', dash: false }), [0]).result.stats[0].dashes as number;
    }
    expect(noDash).toBe(0);
  });

  it('target focuses the requested enemy in team play', () => {
    const parts = houseLineup(g, '2v2', 6).map((p, i) => (i === 0 ? { ...p, kind: 'external' as const } : p));
    const m = g.createMatch({ seed: 6, modeId: '2v2', participants: parts });
    const r = play(m, () => ({ stance: 'attack', target: 3 }), [0]);
    expect(r.windows.filter((w) => (w.actions[0] as { target?: number })?.target === 3).length).toBeGreaterThan(0);
  });
});
