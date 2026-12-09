/**
 * Side effect module: imported FIRST by every server entry (index.ts, web.ts) so the settings file is loaded before any
 * other module reads `process.env` at import time. `<NAME>_FILE` secrets (see loadSecretFiles) are read right after.
 */
import { BACKEND_ROOT } from './config.js';
import { loadEnvFile, loadSecretFiles } from './loadEnv.js';

export const envFile = loadEnvFile(BACKEND_ROOT);
export const secretFiles = loadSecretFiles();
