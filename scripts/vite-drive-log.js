import { execFile } from 'node:child_process'
import { appendFile, mkdir, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const ROUTE = '/__dev/drive-log'
const MAX_BYTES = 1024 * 1024

// Dev server only: src/driveLog.js posts each race here as it is driven, and it is kept in recordings/, which git
// ignores. A race is <id>.json, what it was and how it ended, and <id>.f32, the rows. scripts/drive_log.mjs reads them.
export function driveLogSaver() {
  return {
    name: 'drive-log-saver',
    apply: 'serve',
    configureServer(server) {
      const { root } = server.config
      const folder = join(root, 'recordings')
      const commit = () => new Promise((done) => {
        execFile('git', ['describe', '--always', '--dirty'], { cwd: root }, (error, out) => done(error ? null : out.trim()))
      })

      server.middlewares.use(ROUTE, async (req, res) => {
        const reply = (code, text) => {
          res.statusCode = code
          res.end(text)
        }
        try {
          if (req.method === 'GET') {
            const files = await readdir(folder).catch(() => [])
            return reply(200, String(files.filter((name) => name.endsWith('.json')).length))
          }
          // Only the game's own page may write here, not another site open in the browser.
          const { origin, host } = req.headers
          if (req.method !== 'POST' || !origin?.endsWith(`://${host}`)) return reply(403, 'Not allowed')
          const query = new URL(req.url, 'http://localhost').searchParams
          const id = query.get('id') ?? ''
          if (!/^[\w-]{1,60}$/.test(id)) return reply(400, 'Bad name')
          const chunks = []
          let size = 0
          for await (const chunk of req) {
            size += chunk.length
            if (size > MAX_BYTES) return reply(413, 'Too large')
            chunks.push(chunk)
          }
          const data = Buffer.concat(chunks)
          await mkdir(folder, { recursive: true })
          if (query.get('part') === 'rows') await appendFile(join(folder, `${id}.f32`), data)
          else await writeFile(join(folder, `${id}.json`), `${JSON.stringify({ ...JSON.parse(data), commit: await commit() }, null, 1)}\n`)
          reply(200, 'Saved')
        } catch (error) {
          server.config.logger.error(`drive log: ${error.message}`)
          reply(500, error.message)
        }
      })
    },
  }
}
