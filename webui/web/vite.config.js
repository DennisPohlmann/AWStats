import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({
  plugins: [react()],
  base: './', // relative asset URLs, so the UI also works under a path prefix like /stats/
  server: { proxy: { '/api': 'http://127.0.0.1:3000' } },
  // flags stay separate files (loaded only when a country shows up) instead of being inlined into the bundle
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 1500, assetsInlineLimit: file => (file.endsWith('.svg') ? false : undefined) },
});
