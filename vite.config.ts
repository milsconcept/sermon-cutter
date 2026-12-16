import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { localStudioPlugin } from './server/localStudioPlugin.ts';

export default defineConfig({
  plugins: [react(), tailwindcss(), localStudioPlugin(process.cwd())],
  server: {
    port: 5175,
  },
  preview: {
    port: 5175,
  },
  build: {
    target: 'esnext',
  },
  test: {
    environment: 'jsdom',
    globals: true,
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
  },
});
