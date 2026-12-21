import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import pages from './vite.pages.config'

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url))
export default defineConfig({
  ...pages,
  build: {
    ...pages.build,
    outDir: path('./work/speech/site/'),
    rollupOptions: { input: [path('./static-site/index.html'), path('./static-site/local.html')] },
  },
})
