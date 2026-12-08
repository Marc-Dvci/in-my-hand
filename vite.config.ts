import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  // Amplify sets both variables for its builds; a local .env.local can point at a deployed backend.
  const env = { ...loadEnv(mode, process.cwd(), 'AMPLIFY_'), ...process.env };
  return {
    plugins: [react()],
    define: {
      'import.meta.env.AMPLIFY_BACKEND_URL': JSON.stringify(env.AMPLIFY_BACKEND_URL ?? ''),
      'import.meta.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY': JSON.stringify(env.AMPLIFY_BACKEND_PUBLISHABLE_KEY ?? ''),
    },
    server: {
      proxy: { '/api': 'http://127.0.0.1:8787' },
    },
    build: { target: 'es2022', chunkSizeWarningLimit: 900 },
  };
});
