import { copyFile, mkdir, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const ROUTE = '/__dev/loading-screen'
const MAX_BYTES = 8 * 1024 * 1024

// Dev server only: photo mode's USE AS LOADING SCREEN posts a JPG here, and it becomes
// public/textures/loading.jpg. The picture it replaces is kept in originals/loading_screens.
export function loadingScreenSaver() {
  return {
    name: 'loading-screen-saver',
    apply: 'serve',
    configureServer(server) {
      const file = join(server.config.publicDir, 'textures/loading.jpg')
      const archive = join(server.config.root, 'originals/loading_screens')

      server.middlewares.use(ROUTE, async (req, res) => {
        const reply = (code, text) => {
          res.statusCode = code
          res.end(text)
        }
        // Only the game's own page may write here, not another site open in the browser.
        const { origin, host } = req.headers
        if (req.method !== 'POST' || !origin?.endsWith(`://${host}`)) return reply(403, 'Not allowed')
        try {
          const chunks = []
          let size = 0
          for await (const chunk of req) {
            size += chunk.length
            if (size > MAX_BYTES) return reply(413, 'Picture is too large')
            chunks.push(chunk)
          }
          const picture = Buffer.concat(chunks)
          if (picture.length < 3 || picture.readUIntBE(0, 3) !== 0xffd8ff) return reply(400, 'Not a JPG')

          const old = await stat(file).catch(() => null)
          if (old) {
            await mkdir(archive, { recursive: true })
            const stamp = old.mtime.toISOString().slice(0, 19).replace('T', '-').replaceAll(':', '')
            await copyFile(file, join(archive, `loading-${stamp}.jpg`))
          }
          await writeFile(file, picture)
          reply(200, 'Saved')
        } catch (error) {
          server.config.logger.error(`loading screen: ${error.message}`)
          reply(500, error.message)
        }
      })
    },
  }
}
