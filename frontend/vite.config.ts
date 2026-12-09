import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: [
      { find: '@vortrix/sim/metadata', replacement: path.resolve(__dirname, '../backend/src/sim/metadata.ts') },
      { find: '@vortrix/sim', replacement: path.resolve(__dirname, '../backend/src/sim/index.ts') },
    ],
  },
  server: {
    port: 5173,
    // VITE_API_TARGET lets the v2 dev stack talk to the dev API (8788) while the client build uses 8787.
    proxy: {
      '/api': { target: process.env.VITE_API_TARGET ?? 'http://localhost:8787', changeOrigin: true },
      '/skill.md': { target: process.env.VITE_API_TARGET ?? 'http://localhost:8787', changeOrigin: true },
    },
  },
  build: { chunkSizeWarningLimit: 2500 },
});
