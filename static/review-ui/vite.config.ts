import { cpSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const root = fileURLToPath(new URL('.', import.meta.url));
const demo = resolve(root, '../../demo-assets/out');

export default defineConfig({
  base: './',
  plugins: [
    react(),
    {
      name: 'framemark-demo-media',
      configureServer(server) {
        server.middlewares.use('/demo', (req, res, next) => {
          const filename = req.url?.split('?')[0];
          if (!filename || !/^\/(?:coverline-desk|lumo)-v[123]\.(mp4|webm|png|vtt)$/.test(filename)) return next();
          req.url = '/@fs/' + resolve(demo, filename.slice(1)).replaceAll('\\', '/');
          server.middlewares(req, res, next);
        });
      },
      writeBundle(options) {
        if (options.dir && existsSync(demo)) cpSync(demo, resolve(root, options.dir, 'demo'), {
          recursive: true, filter: (path) => path === demo || /\.(webm|png|vtt)$/.test(path),
        });
      },
    },
  ],
  resolve: { alias: { '@framemark/core': resolve(root, '../../packages/core/src/index.ts') } },
  build: {
    rolldownOptions: {
      input: {
        project: resolve(root, 'index.html'),
        issue: resolve(root, 'issue-panel.html'),
      },
    },
  },
});
