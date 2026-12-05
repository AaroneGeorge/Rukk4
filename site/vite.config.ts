import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@sdk': new URL('../sdk/src', import.meta.url).pathname,
      react: 'preact/compat',
      'react-dom/client': 'preact/compat/client',
      'react-dom': 'preact/compat',
      'react/jsx-runtime': 'preact/jsx-runtime',
    },
    dedupe: ['viem'],
  },
  server: { fs: { allow: ['..'] } },
  build: { target: 'es2022', sourcemap: false },
});
