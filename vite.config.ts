import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  base: './',
  plugins: [react()],
  server: {
    fs: {
      strict: true,
      allow: ['src', 'data/synthetic', 'public', 'index.html', 'node_modules']
        .map((path) => fileURLToPath(new URL('./' + path, import.meta.url))),
      deny: ['.env', '.env.*', '*.{crt,pem,key,p12,pfx,cer,der}', '.npmrc', '.yarnrc.yml', '**/.git/**', '**/.agents/**',
        '**/data/{local,historical,raw,cache,imports}/**', '**/{local-data,historical-data,provider-cache,imported-sessions}/**'],
    },
  },
});
