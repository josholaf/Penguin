import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

export default defineConfig({
  plugins: [react()],
  base: './',
  resolve: {
    alias: {
      '@shared': resolve(__dirname, 'shared'),
      '@': resolve(__dirname, 'src'),
      // word-extractor (legacy .doc) uses Node's stream/Buffer APIs.
      stream: resolve(__dirname, 'node_modules/stream-browserify/index.js'),
      buffer: resolve(__dirname, 'node_modules/buffer/index.js'),
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 3000,
    rollupOptions: {
      output: {
        manualChunks: {
          pdfjs: ['pdfjs-dist'],
          react: ['react', 'react-dom'],
        },
      },
    },
  },
  server: { port: 5173, strictPort: true },
});
