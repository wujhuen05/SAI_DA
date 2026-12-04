import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(fileURLToPath(import.meta.url));
const apiTarget = process.env.API_PROXY_TARGET || 'http://localhost:3000';
const proxy = { '/api': apiTarget, '^/assets/(brand|mascot)/': apiTarget };

export default defineConfig({
  root: path.join(root, 'client'),
  base: '/',
  plugins: [tailwindcss()],
  server: {
    port: 5173,
    strictPort: true,
    proxy,
  },
  preview: { proxy },
  build: {
    outDir: path.join(root, 'dist'),
    emptyOutDir: true,
    assetsDir: 'app-assets',
    sourcemap: false,
  },
});
