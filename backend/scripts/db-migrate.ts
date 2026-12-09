import { loadConfig } from '../src/config.js';
import { openDb } from '../src/db.js';

const cfg = loadConfig();
const db = openDb(cfg.dbPath);
db.close();
console.log(`Database migrated (${cfg.databaseUrl ? 'postgres' : cfg.dbPath})`);
