import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig(({ command, mode }) => {
  if (command === 'build') {
    const apiUrl = loadEnv(mode, '.', 'VITE_').VITE_API_URL?.trim() ?? '';
    if (!/^(https:\/\/[^/\s]+|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$))/.test(apiUrl)) {
      throw new Error('Build stopped: set VITE_API_URL to an https:// URL.');
    }
  }
  return {
    plugins: [react(), tailwindcss()],
    build: {
      rollupOptions: {
        output: {
          manualChunks: {
            'react-vendor': ['react', 'react-dom'],
            'motion-vendor': ['framer-motion'],
            'realtime-vendor': ['socket.io-client'],
            'icons-vendor': ['lucide-react'],
          },
        },
      },
    },
  };
});