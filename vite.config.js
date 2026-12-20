import { defineConfig } from 'vite'

// GitHub Pages hosts the repo at https://stellanjoh2.github.io/Baja/
export default defineConfig({
  base: process.env.GITHUB_PAGES ? '/Baja/' : '/',
  server: { port: 5173, strictPort: true },
})
