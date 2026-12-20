import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

const root = dirname(fileURLToPath(import.meta.url))
const fixture = resolve(root, 'tests/fixtures/library')
const navigationFixture = resolve(root, 'tests/fixtures/navigation-library')

function json(res: import('node:http').ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body)
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(text)
}

function visualApi(): Plugin {
  return {
    name: 'dsh-visual-api',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = req.url ?? ''
        const path = url.split('?')[0]
        const scenario = new URL(url, 'http://visual.local').searchParams.get('scenario')
        if (!path.startsWith('/dsh-learning-tutor/')) return next()
        void (async () => {
          try {
            if (path === '/dsh-learning-tutor/diagnostics') {
              json(res, 200, {
                pluginVersion: '0.2.0',
                hostBuildId: 'visual-build',
                protocolVersion: 'm1.3-final-1',
                profileKey: 'abababababab',
                tutorPreset: 'learning-tutor',
                runtime: 'host',
              })
              return
            }
            if (path === '/dsh-learning-tutor/library.json') {
              const module = await server.ssrLoadModule('/src/host/library.ts') as {
                readLibrary: (root: string) => Promise<unknown>
              }
              json(res, 200, await module.readLibrary(scenario === 'navigation' ? navigationFixture : fixture))
              return
            }
            if (path === '/dsh-learning-tutor/import/preview') {
              if (scenario === 'preview' || scenario === 'stale') {
                const module = await server.ssrLoadModule('/src/host/import-legacy.ts') as {
                  previewLegacyImport: (legacyRoot: string, libraryRoot: string) => Promise<unknown>
                }
                const preview = await module.previewLegacyImport(resolve(root, 'tests/fixtures/sample-course'), resolve(root, 'tests/fixtures/library')) as { available: boolean; preview?: { source: string } }
                if (preview.available && preview.preview !== undefined) preview.preview.source = 'tests/fixtures/sample-course'
                json(res, 200, preview)
                return
              }
              json(res, 200, { available: false })
              return
            }
            if (path === '/dsh-learning-tutor/import' && scenario === 'stale') {
              json(res, 409, { error: 'preview-stale', code: 'preview-stale', message: 'legacy source changed' })
              return
            }
            json(res, 404, { error: 'visual-route-missing', code: 'visual-route-missing', message: path })
          } catch (error) {
            json(res, 500, { error: 'visual-api-failed', message: error instanceof Error ? error.message : String(error) })
          }
        })()
      })
    },
  }
}

export default defineConfig({
  root,
  plugins: [react(), visualApi()],
  resolve: { alias: { '@': resolve(root, 'src') } },
  server: { host: '127.0.0.1', strictPort: false },
  logLevel: 'error',
})
