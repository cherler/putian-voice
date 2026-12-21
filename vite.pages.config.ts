import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url))

export default defineConfig({
  root: path('./static-site/'),
  base: './',
  publicDir: false,
  envDir: false,
  envPrefix: [],
  resolve: {
    alias: {
      '/coast.webp': path('./public/coast.webp'),
    },
  },
  plugins: [
    react(),
    {
      name: 'github-pages',
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: '.nojekyll', source: '' })
      },
    },
  ],
  build: {
    outDir: path('./dist-pages/'), emptyOutDir: true, assetsInlineLimit: 0, sourcemap: false,
    rollupOptions: { input: { index: path('./static-site/index.html'), book: path('./static-site/book.html') } },
  },
})
