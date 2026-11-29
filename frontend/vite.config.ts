import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    // Local-only studio: loopback keeps the app off the LAN and avoids the
    // Windows Firewall prompt that a 0.0.0.0 bind triggers for node.exe.
    host: '127.0.0.1',
    port: 5173,
    // Never silently move to 5174 — that is what makes a browser tab pointed at
    // localhost:5173 show ERR_CONNECTION_REFUSED while the server is "running".
    strictPort: true,
    proxy: {
      '/api': {
        target: process.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000',
        changeOrigin: true,
      },
    },
  },
});
