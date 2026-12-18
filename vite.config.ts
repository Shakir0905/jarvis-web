import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Served from https://shakir0905.github.io/jarvis-web/ (gh-pages branch, see tools/deploy.sh)
export default defineConfig({
  base: '/jarvis-web/',
  plugins: [react()],
  build: { target: 'es2022', assetsInlineLimit: 0 },
});
