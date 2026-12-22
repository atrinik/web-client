import { defineConfig } from 'vite';

export default defineConfig(({ command }) => ({
  // Packed art is for development only: some of it has no settled licence, so a build leaves it out.
  publicDir: command === 'serve' ? 'public' : false,
  // The renderer finds its WebAssembly beside its own files, which bundling for development would move.
  optimizeDeps: { exclude: ['@seraphinastudios/tilewright-render'] },
  build: { target: 'es2023' },
}));
