import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/**
 * The window's Content-Security-Policy: only the app's own files, pictures from data:/blob: and screenshots from
 * co-img: (served by the main process). Added to the built page only: the dev server's React refresh needs an inline
 * script, which this policy forbids.
 */
const CSP = [
  "default-src 'self'",
  "img-src 'self' data: blob: co-img:",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "script-src 'self'",
].join('; ');

function contentSecurityPolicy(): Plugin {
  return {
    name: 'chatterops-csp',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        const meta = `<meta http-equiv="Content-Security-Policy" content="${CSP}" />`;
        // Right after the charset, before anything that loads.
        return html.replace(/(<meta charset="[^"]*"\s*\/?>)/i, `$1\n    ${meta}`);
      },
    },
  };
}

// The window's page (src/renderer), built into dist/renderer and loaded from disk by the main process.
export default defineConfig({
  root: path.resolve(import.meta.dirname, 'src/renderer'),
  base: './',
  plugins: [react(), tailwindcss(), contentSecurityPolicy()],
  build: {
    outDir: path.resolve(import.meta.dirname, 'dist/renderer'),
    emptyOutDir: true,
    target: 'chrome130',
    chunkSizeWarningLimit: 2000,
  },
  server: { port: 5173, strictPort: true },
});
