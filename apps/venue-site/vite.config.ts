import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, path.resolve(__dirname, '../..'), '');
  const apiBase = env.VITE_API_BASE_URL || env.PUBLIC_API_BASE_URL || 'http://127.0.0.1:8787';
  const outDir = env.VENUE_SITE_OUTDIR
    ? path.resolve(env.VENUE_SITE_OUTDIR)
    : path.resolve(__dirname, '../../sites/museum/staff');

  return {
    plugins: [react()],
    envDir: '../../',
    base: '/staff/',
    build: {
      outDir,
      emptyOutDir: true,
    },
    server: {
      host: '127.0.0.1',
      port: 5181,
      strictPort: true,
      allowedHosts: ['localhost', '127.0.0.1', '.localtest.me'],
    },
    define: {
      'import.meta.env.VITE_API_BASE_URL': JSON.stringify(apiBase),
      'import.meta.env.VITE_VENUE_ID': JSON.stringify(env.VITE_VENUE_ID || 'museum-demo'),
    },
  };
});
