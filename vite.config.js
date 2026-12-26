import { defineConfig } from 'vite'
import { driveLogSaver } from './scripts/vite-drive-log.js'
import { loadingScreenSaver } from './scripts/vite-loading-screen.js'

// GitHub Pages hosts the repo at https://stellanjoh2.github.io/Baja/
export default defineConfig({
  base: process.env.GITHUB_PAGES ? '/Baja/' : '/',
  plugins: [loadingScreenSaver(), driveLogSaver()],
  // No auto-reload: every save by anyone would restart the game mid-load. Refresh the page to get new code.
  server: { port: 5173, strictPort: true, hmr: false },
})
