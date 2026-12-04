import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import type { HtmlTagDescriptor } from 'vite';
import brand from './src/app/brand.json' with { type: 'json' };

export default defineConfig(({ command, mode }) => ({
  base: './',
  build: {
    modulePreload: { polyfill: false },
    license: { fileName: 'THIRD-PARTY-LICENSES.md' },
  },
  plugins: [
    react(),
    {
      name: 'workstation-metadata',
      transformIndexHtml() {
        const tags: HtmlTagDescriptor[] = [
          { tag: 'title', children: brand.name.replaceAll('&', '&amp;').replaceAll('<', '&lt;') },
          { tag: 'meta', attrs: { name: 'description', content: brand.description } },
          { tag: 'meta', attrs: { name: 'application-name', content: brand.name } },
          { tag: 'meta', attrs: { property: 'og:title', content: brand.name } },
          { tag: 'meta', attrs: { property: 'og:description', content: brand.tagline + ' ' + brand.description } },
          { tag: 'meta', attrs: { name: 'workstation-build', content: mode } },
          { tag: 'link', attrs: { rel: 'icon', type: 'image/svg+xml', href: './' + brand.icon } },
        ];
        if (command === 'build') {
          tags.push(
            { tag: 'link', attrs: { rel: 'license', href: './LICENSE.txt' } },
            {
              tag: 'meta',
              injectTo: 'head-prepend',
              attrs: {
                'http-equiv': 'Content-Security-Policy',
                content: "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'",
              },
            },
          );
        }
        return tags;
      },
      generateBundle() {
        this.emitFile({
          type: 'asset',
          fileName: 'LICENSE.txt',
          source: readFileSync(new URL('./LICENSE', import.meta.url)),
        });
      },
    },
  ],
  server: {
    fs: {
      strict: true,
      allow: ['src', 'data/synthetic', 'public', 'index.html', 'node_modules']
        .map((path) => fileURLToPath(new URL('./' + path, import.meta.url))),
      deny: ['.env', '.env.*', '*.{crt,pem,key,p12,pfx,cer,der}', '.npmrc', '.yarnrc.yml', '**/.git/**', '**/.agents/**',
        '**/data/{local,historical,raw,cache,imports}/**', '**/{local-data,historical-data,provider-cache,imported-sessions}/**'],
    },
  },
}));
