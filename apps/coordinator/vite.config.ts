import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, path.resolve(__dirname, '../..'), '');
  const museum = env.VITE_MUSEUM_ORIGIN || env.PUBLIC_MUSEUM_ORIGIN || 'http://localhost:8081';
  const cafes = env.VITE_CAFES_ORIGIN || env.PUBLIC_CAFES_ORIGIN || 'http://127.0.0.1:8082';
  const outDir = env.COORDINATOR_OUTDIR
    ? path.resolve(env.COORDINATOR_OUTDIR)
    : path.resolve(__dirname, 'dist');

  return {
    plugins: [react()],
    envDir: '../../',
    build: {
      outDir,
      // Agent protocol files live beside the SPA in sites/coordinator; never wipe them.
      emptyOutDir: !env.COORDINATOR_OUTDIR,
    },
    server: {
      host: '127.0.0.1',
      port: 8080,
      strictPort: true,
      allowedHosts: ['plan.localtest.me', '.localtest.me', 'localhost', '127.0.0.1'],
    },
    preview: {
      host: '127.0.0.1',
      port: 8080,
      strictPort: true,
      allowedHosts: ['plan.localtest.me', '.localtest.me', 'localhost', '127.0.0.1'],
    },
    define: {
      'import.meta.env.VITE_MUSEUM_ORIGIN': JSON.stringify(museum),
      'import.meta.env.VITE_CAFES_ORIGIN': JSON.stringify(cafes),
      'import.meta.env.VITE_API_BASE_URL': JSON.stringify(
        env.VITE_API_BASE_URL || env.PUBLIC_API_BASE_URL || 'http://127.0.0.1:8787',
      ),
    },
  };
});
