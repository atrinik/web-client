import { defineConfig } from 'vite';

/** Builds `src/classic/watch.ts` by itself, as files that another page serves and imports (docs/WATCH.md). */
export default defineConfig({
  // No art: whoever shows a game gives the pictures.
  publicDir: false,
  // The files find each other wherever they are served from.
  base: './',
  worker: { rolldownOptions: { output: { entryFileNames: '[name]-[hash].js' } } },
  build: {
    target: 'es2023', outDir: 'dist-watch', assetsInlineLimit: 0, modulePreload: false,
    rolldownOptions: {
      input: { watch: 'src/classic/watch.ts' },
      preserveEntrySignatures: 'exports-only',
      output: { entryFileNames: '[name].js', chunkFileNames: '[name]-[hash].js', assetFileNames: ({ names }) => (names.some((name) => name.endsWith('.css')) ? '[name][extname]' : '[name]-[hash][extname]') },
    },
  },
});
