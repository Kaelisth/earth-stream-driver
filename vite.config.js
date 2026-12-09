import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    outDir: 'dist',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('/three/build/three.core.js')) return 'three-core';
          if (id.includes('/three/build/three.module.js')) return 'three-module';
          if (id.includes('/three/examples/')) return 'three-addons';
          return undefined;
        },
      },
    },
  },
  worker: { format: 'es' },
});
