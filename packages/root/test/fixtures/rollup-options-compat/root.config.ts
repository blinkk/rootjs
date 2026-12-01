import {defineConfig} from '../../../dist/core';

export default defineConfig({
  vite: {
    build: {
      // Deprecated in Vite 8, but `root build` should still apply it.
      rollupOptions: {
        output: {
          entryFileNames: 'legacy/assets/[name].min.js',
          chunkFileNames: 'legacy/chunks/[name].min.js',
          assetFileNames: 'legacy/assets/[name][extname]',
        },
      },
    },
  },
  jsxRenderer: {
    mode: 'pretty',
  },
});
