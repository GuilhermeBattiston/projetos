import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
  base: process.env.WEBFORGE_BASE || './',
  build: {
    rollupOptions: {
      input: ['index.html', '404.html'].map((entry) =>
        fileURLToPath(new URL(entry, import.meta.url)),
      ),
    },
  },
});
