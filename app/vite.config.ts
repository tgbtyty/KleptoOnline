import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In dev, /ws and /health are proxied to the relay server (node ../server/server.js).
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/ws': { target: 'ws://localhost:8080', ws: true },
      '/health': 'http://localhost:8080',
    },
  },
});
