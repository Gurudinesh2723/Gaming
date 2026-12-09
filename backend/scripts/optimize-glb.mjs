// Optimise raw image-to-3D GLBs into web-ready LODs for the signature tops.
//   input : frontend/assets-src/models/raw/<id>.glb  (NOT under public/ — raw files never ship)
//   output: frontend/public/models/<id>.glb          'high' LOD  (~32k tris, 1024px webp textures)
//           frontend/public/models/<id>.battle.glb   'battle' LOD (~7k tris, 512px webp textures)
//           frontend/public/models/manifest.json     ids with a model (the client never 404-probes)
// Geometry is meshopt-compressed (EXT_meshopt_compression, decoded by three's bundled MeshoptDecoder),
// textures are EXT_texture_webp (decoded natively by the browser) — no runtime CDN / extra decoders.
// Usage: node backend/scripts/optimize-glb.mjs [id,id,...]   (default: every raw file)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, prune, weld, simplify, textureCompress, meshopt, normals, getBounds } from '@gltf-transform/functions';
import { MeshoptSimplifier, MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
import sharp from 'sharp';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const rawDir = path.join(root, 'frontend/assets-src/models/raw');
const outDir = path.join(root, 'frontend/public/models');
fs.mkdirSync(outDir, { recursive: true });

const LODS = [
  { name: 'high', suffix: '', tris: 32000, tex: 1024, error: 0.0008 },
  { name: 'battle', suffix: '.battle', tris: 7000, tex: 512, error: 0.004 },
];

await MeshoptSimplifier.ready;
await MeshoptEncoder.ready;
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder,
});

const triCount = (doc) => {
  let n = 0;
  for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) {
    const idx = p.getIndices();
    n += (idx ? idx.getCount() : p.getAttribute('POSITION').getCount()) / 3;
  }
  return Math.round(n);
};

const only = process.argv[2]?.split(',').filter(Boolean);
const ids = fs.readdirSync(rawDir).filter((f) => f.endsWith('.glb')).map((f) => f.replace(/\.glb$/, ''))
  .filter((id) => !only || only.includes(id));

const manifestPath = path.join(outDir, 'manifest.json');
const manifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : { version: 1, models: {} };

for (const id of ids) {
  const src = path.join(rawDir, `${id}.glb`);
  const entry = { lods: {} };
  for (const lod of LODS) {
    const t0 = Date.now();
    const doc = await io.read(src);
    const before = triCount(doc);
    const ratio = Math.min(1, lod.tris / before);
    // Image-to-3D generators often emit a degenerate ORM (roughness ≈ 0, metalness ≈ 1 everywhere): a mirror
    // that reflects only the dark arena and turns steel black. Replace it with a satin anodized-metal finish.
    for (const m of doc.getRoot().listMaterials()) {
      const t = m.getMetallicRoughnessTexture();
      if (!t) continue;
      const st = await sharp(Buffer.from(t.getImage())).stats();
      const rough = (st.channels[1].mean / 255) * m.getRoughnessFactor(), metal = (st.channels[2].mean / 255) * m.getMetallicFactor();
      if (rough < 0.08) {
        m.setMetallicRoughnessTexture(null);
        m.setRoughnessFactor(0.3);
        m.setMetallicFactor(Math.min(0.9, metal));
        entry.materialFix = { from: { rough: +rough.toFixed(3), metal: +metal.toFixed(3) }, to: { rough: 0.3, metal: +Math.min(0.9, metal).toFixed(3) } };
      }
    }
    await doc.transform(dedup(), weld(), simplify({ simplifier: MeshoptSimplifier, ratio, error: lod.error, lockBorder: false }));
    // the error bound can stop simplification early; loosen it until the triangle budget is met
    for (let k = 1; k <= 4 && triCount(doc) > lod.tris * 1.15; k++) {
      await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio: lod.tris / triCount(doc), error: lod.error * 3 ** k }));
    }
    await doc.transform(
      normals({ overwrite: false }),
      textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [lod.tex, lod.tex], quality: lod.name === 'high' ? 88 : 80 }),
      prune(),
      meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
    );
    const after = triCount(doc);
    const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0];
    const b = getBounds(scene);
    const file = path.join(outDir, `${id}${lod.suffix}.glb`);
    await io.write(file, doc);
    const kb = Math.round(fs.statSync(file).size / 1024);
    entry.lods[lod.name] = { file: `${id}${lod.suffix}.glb`, tris: after, kb };
    entry.bounds = { min: b.min.map((v) => +v.toFixed(5)), max: b.max.map((v) => +v.toFixed(5)) };
    console.log(`${id} [${lod.name}] ${before} → ${after} tris, ${kb} KB (${Date.now() - t0} ms)`);
  }
  manifest.models[id] = { ...(manifest.models[id] ?? {}), ...entry };
}
manifest.version = 1;
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
console.log('manifest:', Object.keys(manifest.models).join(', '));
