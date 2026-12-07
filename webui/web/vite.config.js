import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
const page = f => fileURLToPath(new URL(f, import.meta.url));
export default defineConfig({
  plugins: [react()],
  base: './', // relative asset URLs, so the UI also works under a path prefix like /stats/
  server: { proxy: { '/api': 'http://127.0.0.1:3000' } },
  // flags stay separate files (loaded only when a country shows up) instead of being inlined into the bundle
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 4500, // the API reference page (Scalar) is one 4 MB bundle, loaded only there assetsInlineLimit: file => (file.endsWith('.svg') ? false : undefined),
    // two pages: the interface and the API reference (/api-docs)
    rollupOptions: { input: { main: page('index.html'), 'api-docs': page('api-docs.html') } } },
});
