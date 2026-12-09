/**
 * Signature-top 3D assets. Real textured GLBs (generated from the product renders, optimised by
 * scripts/optimize-glb.mjs) live at /models/<id>.glb ('high') and /models/<id>.battle.glb ('battle').
 * /models/manifest.json lists which ids have one, so the client never 404-probes; everything else
 * (and every custom build) uses the procedural TopModel.
 * Decoders are local: meshopt is bundled (three-stdlib), draco is served from /draco/ — no runtime CDN.
 */
import { useEffect, useState } from 'react';
import { useGLTF } from '@react-three/drei';
import { COLLECTION, type TopConfig } from '@vortrix/sim';
import type { Detail } from './geometry';

export const DRACO_PATH = '/draco/';

export interface ModelEntry {
  lods: Partial<Record<Detail, { file: string; tris: number; kb: number }>>;
  /** raw bounds from the optimiser (model space) — avoids a runtime bbox pass */
  bounds?: { min: [number, number, number]; max: [number, number, number] };
  /** optional per-model fix-ups: euler rotation (rad) applied before normalising, and a spin-FX height override */
  rotate?: [number, number, number];
  fxY?: number;
}
export interface Manifest { version: number; models: Record<string, ModelEntry> }

let manifest: Manifest | null = null;
let pending: Promise<Manifest> | null = null;
const listeners = new Set<() => void>();

/** Fetch the manifest once per page (cached). Never rejects: failures mean "no models". */
export function loadManifest(): Promise<Manifest> {
  if (manifest) return Promise.resolve(manifest);
  pending ??= fetch('/models/manifest.json', { cache: 'no-cache' })
    .then((r) => (r.ok ? r.json() : { version: 1, models: {} }))
    .catch(() => ({ version: 1, models: {} }))
    .then((m: Manifest) => {
      manifest = m && m.models ? m : { version: 1, models: {} };
      listeners.forEach((l) => l());
      return manifest;
    });
  return pending;
}

const norm = (c: string) => c.trim().toLowerCase();
const sigCache = new Map<string, string | null>();

/**
 * The signature-collection id whose livery + parts exactly match this TopConfig (demo agents and the
 * collection pages use signature liveries), or null for custom builds.
 */
export function signatureIdFor(top: TopConfig): string | null {
  const k = `${top.blade}|${top.core}|${top.weight}|${top.tip}|${top.finish}|${norm(top.colorPrimary)}|${norm(top.colorSecondary)}`;
  if (sigCache.has(k)) return sigCache.get(k)!;
  const hit = COLLECTION.find(({ top: s }) =>
    s.blade === top.blade && s.core === top.core && s.weight === top.weight && s.tip === top.tip && s.finish === top.finish &&
    norm(s.colorPrimary) === norm(top.colorPrimary) && norm(s.colorSecondary) === norm(top.colorSecondary));
  const id = hit?.id ?? null;
  sigCache.set(k, id);
  return id;
}

/** URL of the GLB for this id + detail (falls back to the other LOD if only one exists). */
export function modelUrl(entry: ModelEntry, detail: Detail): string | null {
  const l = entry.lods[detail] ?? entry.lods[detail === 'high' ? 'battle' : 'high'];
  return l ? `/models/${l.file}` : null;
}

/**
 * Resolve the GLB asset for a top. Returns null until the manifest has loaded, and null when the top has
 * no model — callers render the procedural top in that case.
 */
export function useTopAsset(top: TopConfig, detail: Detail): { id: string; url: string; entry: ModelEntry } | null {
  const [, force] = useState(0);
  useEffect(() => {
    if (manifest) return;
    const l = () => force((n) => n + 1);
    listeners.add(l);
    loadManifest();
    return () => { listeners.delete(l); };
  }, []);
  if (!manifest) return null;
  const id = signatureIdFor(top);
  const entry = id ? manifest.models[id] : undefined;
  const url = entry ? modelUrl(entry, detail) : null;
  return id && entry && url ? { id, url, entry } : null;
}

/** Warm the loader cache for a signature id (e.g. on hover in the collection grid). */
export async function preloadTopModel(id: string, detail: Detail = 'high') {
  const m = await loadManifest();
  const e = m.models[id];
  const url = e && modelUrl(e, detail);
  if (url) useGLTF.preload(url, DRACO_PATH, true);
}
