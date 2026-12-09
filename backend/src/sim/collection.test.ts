import { describe, expect, it } from 'vitest';
import { COLLECTION, PARTS, PRESETS, computeStats, validateTop, presetStrategy, runMatch, RULES_VERSION } from './index';
import type { AgentSpec } from './index';

describe('signature collection', () => {
  it('has 15 unique, valid tops', () => {
    expect(COLLECTION.length).toBe(15);
    expect(new Set(COLLECTION.map((c) => c.id)).size).toBe(15);
    expect(new Set(COLLECTION.map((c) => c.name)).size).toBe(15);
    for (const c of COLLECTION) {
      const v = validateTop(c.top);
      expect(v.errors, c.id).toEqual([]);
      expect(c.id).toMatch(/^[a-z0-9-]+$/);
      expect(c.recommendedPreset in PRESETS).toBe(true);
      expect(['Signature', 'Elite', 'Champion']).toContain(c.rarityTier);
      expect(c.lore.length).toBeGreaterThan(20);
      const s = computeStats(c.top);
      expect(s.attack).toBeGreaterThan(0);
    }
  });

  it('spreads across classes and uses every part and finish', () => {
    const count = (k: string) => COLLECTION.filter((c) => c.top.topClass === k).length;
    for (const k of ['attack', 'defense', 'stamina', 'balance']) expect(count(k)).toBeGreaterThanOrEqual(3);
    const used = (f: 'blade' | 'core' | 'tip' | 'finish' | 'weight' | 'trail') => new Set(COLLECTION.map((c) => c.top[f]));
    expect(used('blade').size).toBe(Object.keys(PARTS.blades).length);
    expect(used('core').size).toBe(Object.keys(PARTS.cores).length);
    expect(used('tip').size).toBe(Object.keys(PARTS.tips).length);
    expect(used('finish').size).toBe(Object.keys(PARTS.finishes).length);
    expect(used('weight').size).toBe(Object.keys(PARTS.weights).length);
    expect(used('trail').size).toBe(Object.keys(PARTS.trails).length);
    // colour schemes are distinct
    expect(new Set(COLLECTION.map((c) => c.top.colorPrimary.toLowerCase())).size).toBe(15);
  });

  it('signature tops can duel deterministically', () => {
    const mk = (i: number, team: number): AgentSpec => ({
      id: COLLECTION[i].id, name: COLLECTION[i].name, ownerId: 'collection', ownerName: 'ProxPlay', team,
      top: COLLECTION[i].top, strategy: presetStrategy(COLLECTION[i].recommendedPreset), policy: { kind: 'rule' },
    });
    const cfg = { seed: 42, format: '1v1' as const, arena: 'titanium' as const, rulesVersion: RULES_VERSION };
    const a = runMatch(cfg, [mk(0, 0), mk(4, 1)]);
    const b = runMatch(cfg, [mk(0, 0), mk(4, 1)]);
    expect(a.result.checksum).toBe(b.result.checksum);
  });
});
