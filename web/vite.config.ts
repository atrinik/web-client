import { defineConfig } from 'vite';

export default defineConfig({
  // The renderer finds its WebAssembly beside its own files, which bundling for development would move.
  optimizeDeps: { exclude: ['@seraphinastudios/tilewright-render'] },
  build: { target: 'es2023' },
});
