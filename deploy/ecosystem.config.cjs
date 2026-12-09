/**
 * Live server process (pm2): ONE program serves the React website (frontend/dist) and the API on PORT (live: 1360).
 * nginx in front gives the domain and https.
 *
 *   npm run check          (settings and database, read only)
 *   pm2 start deploy/ecosystem.config.cjs && pm2 save
 *
 * Every setting (port, passwords, database address, wallet keys) lives in `backend/.env`, which the
 * program loads at start. Nothing secret or environment specific is written here.
 * Template: .env.example. Full guide: DEPLOY_SERVER.md
 */
const path = require('node:path');

module.exports = {
  apps: [
    {
      name: 'proxplay',
      script: 'backend/dist/index.js',
      cwd: path.resolve(__dirname, '..'),
      node_args: '--enable-source-maps --disable-warning=ExperimentalWarning',
      kill_timeout: 30000, // lets live matches save and live streams close (graceful shutdown)
      max_memory_restart: '3G',
    },
  ],
};
