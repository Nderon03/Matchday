import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { existsSync } from 'node:fs'
import type { IncomingMessage } from 'node:http'
import { defineConfig, loadEnv, type Plugin, type ViteDevServer } from 'vite'

// Serves netlify/functions/<name>.ts at /api/<name> during `npm run dev`, so the whole app (including
// server functions) runs locally without the Netlify CLI. Production uses Netlify Functions directly.
function netlifyFunctionsDev(): Plugin {
  return {
    name: 'letproof-dev-functions',
    configureServer(server: ViteDevServer) {
      Object.assign(process.env, loadEnv('development', process.cwd(), ''))
      server.middlewares.use(async (req, res, next) => {
        const m = req.url?.match(/^\/api\/([a-z0-9-]+)/)
        if (!m) return next()
        const file = `${process.cwd()}/netlify/functions/${m[1]}.ts`
        if (!existsSync(file)) return next()
        try {
          const mod = await server.ssrLoadModule(file)
          const body = await readBody(req)
          const request = new Request(`http://${req.headers.host}${req.url}`, {
            method: req.method,
            headers: req.headers as Record<string, string>,
            body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body,
          })
          const response: Response = await mod.default(request)
          res.statusCode = response.status
          response.headers.forEach((v, k) => res.setHeader(k, v))
          res.end(Buffer.from(await response.arrayBuffer()))
        } catch (e) {
          console.error(e)
          res.statusCode = 500
          res.end(JSON.stringify({ error: String(e) }))
        }
      })
    },
  }
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

export default defineConfig({
  plugins: [react(), tailwindcss(), netlifyFunctionsDev()],
  build: { chunkSizeWarningLimit: 900 },
})
