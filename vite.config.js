import { defineConfig } from 'vite'

// GitHub Pages hosts the repo at https://stellanjoh2.github.io/Baja/
export default defineConfig({
  base: process.env.GITHUB_PAGES ? '/Baja/' : '/',
  // No auto-reload: every save by anyone would restart the game mid-load. Refresh the page to get new code.
  server: { port: 5173, strictPort: true, hmr: false },
})
