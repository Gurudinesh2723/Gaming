import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { configDefaults, defineConfig } from 'vitest/config';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      { find: '@vortrix/sim/metadata', replacement: path.resolve(__dirname, 'src/sim/metadata.ts') },
      { find: '@vortrix/sim', replacement: path.resolve(__dirname, 'src/sim/index.ts') },
    ],
  },
  test: {
    exclude: [...configDefaults.exclude, 'contracts/**'],
  },
});
