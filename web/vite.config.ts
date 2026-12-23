import { defineConfig } from 'vite';
import { versioned } from './tools/history.ts';

export default defineConfig(({ command, mode }) => ({
  // Packed art and the site's headers belong to development and to play.atrinik.com (docs/DEPLOYMENT.md).
  // Other builds leave the art out: some of it has no settled licence record yet.
  publicDir: command === 'serve' || mode === 'site' ? 'public' : false,
  // The renderer finds its WebAssembly beside its own files, which bundling for development would move.
  optimizeDeps: { exclude: ['@seraphinastudios/tilewright-render'] },
  plugins: [versioned()],
  build: { target: 'es2023' },
}));
