/**
 * Loads the settings file before anything reads `process.env`: ports, passwords, database address, wallet keys.
 * File: ENV_FILE if set, otherwise `.env` in the repository root. Missing file = nothing to load (a hosting panel or Docker may set
 * real environment variables instead). Values already present in the environment always win over the file, so a
 * hosting panel or `KEY=value node ...` can still override a single setting. Empty values count as not set.
 * Nothing from the file is ever logged; only the file path and how many settings were applied.
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';

export function loadEnvFile(repoRoot: string, env: NodeJS.ProcessEnv = process.env): { file: string; applied: number } | null {
  const file = path.resolve(repoRoot, env.ENV_FILE || '.env');
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  const values = parseEnv(text);
  let applied = 0;
  for (const [k, v] of Object.entries(values)) {
    if (env[k] !== undefined) continue;
    if (v === undefined || v.trim() === '') continue; // an empty line in the template means "not set": keep the code's default
    env[k] = v;
    applied++;
  }
  return { file, applied };
}

/**
 * Secrets that may come from a file instead of the environment: set `<NAME>_FILE=/path` (Docker / Kubernetes secrets, a
 * secret manager agent that writes a file, a root only 0400 file) and leave `<NAME>` unset. A value already in the
 * environment wins. A `_FILE` that cannot be read or is empty stops the boot: silently running without the key would be worse.
 * Only names and paths are ever reported, never the contents.
 */
export const SECRET_FILE_KEYS = ['WALLET_MASTER_SEED', 'TREASURY_WALLET_PRIVATE_KEY', 'MID_WALLET_PRIVATE_KEY', 'WITHDRAWAL_AUTHORITY_SEED', 'DATABASE_URL'] as const;

export function loadSecretFiles(env: NodeJS.ProcessEnv = process.env): string[] {
  const loaded: string[] = [];
  for (const k of SECRET_FILE_KEYS) {
    const file = env[`${k}_FILE`]?.trim();
    if (!file) continue;
    if (env[k]?.trim()) continue;
    let v: string;
    try {
      v = fs.readFileSync(file, 'utf8').trim();
    } catch {
      throw new Error(`${k}_FILE points at ${file}, which cannot be read`);
    }
    if (!v) throw new Error(`${k}_FILE points at ${file}, which is empty`);
    env[k] = v;
    loaded.push(k);
  }
  return loaded;
}
