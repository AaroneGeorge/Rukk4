import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/** Puts the one stylesheet inside index.html, so the static board shell paints without a second round trip. */
function inlineCss(): Plugin {
  return {
    name: 'rukka-inline-css',
    apply: 'build',
    enforce: 'post',
    generateBundle(_, bundle) {
      const html = bundle['index.html'];
      if (!html || html.type !== 'asset') return;
      let source = String(html.source);
      for (const [file, chunk] of Object.entries(bundle)) {
        if (chunk.type !== 'asset' || !file.endsWith('.css')) continue;
        const link = new RegExp(`<link rel="stylesheet" crossorigin href="/${file.replace('.', '\\.')}">`);
        if (!link.test(source)) continue;
        source = source.replace(link, () => `<style>${String(chunk.source)}</style>`);
        delete bundle[file];
      }
      html.source = source;
    },
  };
}

export default defineConfig({
  plugins: [react(), inlineCss()],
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
