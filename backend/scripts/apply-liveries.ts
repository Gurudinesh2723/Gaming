/** One-off, idempotent: move existing demo agents onto signature-collection tops (new agent version each). */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../src/db.js';
import { applySignatureLiveries } from '../src/collection.js';

const dbPath = process.env.DB_PATH ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../data/vortrix.db');
const db = openDb(dbPath);
const n = applySignatureLiveries(db);
console.log(`Signature liveries applied to ${n} demo agent(s) in ${dbPath}`);
db.close();
