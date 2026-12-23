import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { RUNTIME_ROUTE } from '../../src/shared/constants.js'
import { apply, RUNTIME_ASSETS, RUNTIME_ASSET_NAMES, resolveRuntimeDir, runtimeAssetResponse } from '../../src/host/index.js'

interface TestRoute {
  kind: string
  path: string
  auth?: string
  resource?: (request: Request, peer?: unknown) => Promise<Response> | Response
  handler?: (req: IncomingMessage, res: ServerResponse, peer?: unknown) => void | Promise<void>
}

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const tempDirs: string[] = []

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

function install(): Map<string, TestRoute> {
  const routes = new Map<string, TestRoute>()
  apply({
    effect: (callback: () => void | (() => void)) => {
      const dispose = callback()
      return () => { if (typeof dispose === 'function') dispose() }
    },
    webServer: {
      register: (route: TestRoute) => {
        routes.set(route.path, route)
        return () => { routes.delete(route.path) }
      },
    },
  } as Parameters<typeof apply>[0])
  return routes
}

const expectedNames = [
  'pyodide.js',
  'pyodide.asm.js',
  'pyodide.asm.wasm',
  'python_stdlib.zip',
  'pyodide-lock.json',
  'numpy-2.0.2-cp312-cp312-pyodide_2024_0_wasm32.whl',
  'frame-bridge.js',
  'worker.js',
]

describe('browser Python runtime Host routes', () => {
  it('registers exactly the allowlisted runtime files as exact authenticated read-only routes', () => {
    const routes = install()
    expect([...RUNTIME_ASSET_NAMES].sort()).toEqual([...expectedNames].sort())
    for (const name of expectedNames) {
      expect(name).not.toContain('/')
      expect(name).not.toContain('..')
      const path = RUNTIME_ROUTE + '/' + name
      const route = routes.get(path)
      expect(route, 'missing runtime route: ' + path).toBeDefined()
      expect(route?.kind).toBe('exact')
      expect(route?.auth).toBe('required')
      expect(route?.resource).toBeTypeOf('function')
      expect(route?.handler).toBeUndefined()
    }
    expect(routes.has(RUNTIME_ROUTE + '/../index.js')).toBe(false)
    expect(routes.has(RUNTIME_ROUTE + '/pyodide/pyodide.asm.wasm')).toBe(false)
    expect(routes.has(RUNTIME_ROUTE + '/frame-bridge.js/extra')).toBe(false)
    expect(routes.has(RUNTIME_ROUTE + '/*')).toBe(false)
  })

  it('serves every asset with cache revalidation headers, HEAD support and no write path', async () => {
    const routes = install()
    for (const [name, asset] of Object.entries(RUNTIME_ASSETS)) {
      const route = routes.get(RUNTIME_ROUTE + '/' + name)
      if (route?.resource === undefined) throw new Error('missing route resource: ' + name)
      const response = await route.resource(new Request('http://127.0.0.1' + RUNTIME_ROUTE + '/' + name))
      expect(response.status, name).toBe(200)
      expect(response.headers.get('content-type')).toBe(asset.type)
      expect(response.headers.get('cache-control')).toBe('private, no-cache')
      expect(response.headers.get('x-content-type-options')).toBe('nosniff')
      expect(response.headers.get('cross-origin-resource-policy')).toBe('same-origin')
      const etag = response.headers.get('etag')
      expect(typeof etag).toBe('string')
      expect((etag ?? '').length).toBeGreaterThan(4)
      const bytes = new Uint8Array(await response.arrayBuffer())
      expect(String(bytes.length)).toBe(response.headers.get('content-length'))
      expect(bytes.length).toBeGreaterThan(0)
      if (name === 'pyodide.asm.wasm') {
        expect([...bytes.subarray(0, 4)]).toEqual([0x00, 0x61, 0x73, 0x6d])
      }
      const revalidated = await route.resource(new Request('http://127.0.0.1' + RUNTIME_ROUTE + '/' + name, {
        headers: { 'if-none-match': etag ?? '' },
      }))
      expect(revalidated.status).toBe(304)
      expect((await revalidated.arrayBuffer()).byteLength).toBe(0)
      const head = await route.resource(new Request('http://127.0.0.1' + RUNTIME_ROUTE + '/' + name, { method: 'HEAD' }))
      expect(head.status).toBe(200)
      expect(head.headers.get('content-length')).toBe(String(bytes.length))
      expect((await head.arrayBuffer()).byteLength).toBe(0)
      const post = await route.resource(new Request('http://127.0.0.1' + RUNTIME_ROUTE + '/' + name, { method: 'POST' }))
      expect(post.status).toBe(405)
      expect(post.headers.get('allow')).toBe('GET, HEAD')
    }
  })

  it('reports unknown or missing allowlisted assets without reading outside runtime/', async () => {
    const unknown = await runtimeAssetResponse(new Request('http://127.0.0.1' + RUNTIME_ROUTE + '/unknown.js'), 'unknown.js')
    expect(unknown.status).toBe(404)
    expect(await unknown.json()).toMatchObject({ error: 'runtime-asset-not-known' })

    const empty = await mkdtemp(join(tmpdir(), 'dsh-lt-runtime-empty-'))
    tempDirs.push(empty)
    const missing = await runtimeAssetResponse(new Request('http://127.0.0.1' + RUNTIME_ROUTE + '/worker.js'), 'worker.js', empty)
    expect(missing.status).toBe(404)
    expect(await missing.json()).toMatchObject({ error: 'runtime-asset-not-found' })
  })

  it('ships pinned Pyodide 0.27.7 and NumPy 2.0.2 assets with matching checksums in the package', () => {
    const packageJson = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { files?: string[] }
    expect(packageJson.files).toContain('runtime')
    const runtimeDir = resolveRuntimeDir()
    expect(runtimeDir).toBe(join(root, 'runtime'))
    const pyodideDir = join(runtimeDir, 'pyodide')
    const sums = new Map(readFileSync(join(pyodideDir, 'SHA256SUMS'), 'utf8')
      .trim()
      .split('\n')
      .map(line => line.trim().split(/\s+/))
      .map(parts => [parts[1], parts[0]]))
    for (const [name, expected] of sums) {
      const path = join(pyodideDir, name ?? '')
      expect(existsSync(path), name).toBe(true)
      expect(createHash('sha256').update(readFileSync(path)).digest('hex')).toBe(expected)
    }
    const lock = JSON.parse(readFileSync(join(pyodideDir, 'pyodide-lock.json'), 'utf8')) as {
      info: { version: string }
      packages: Record<string, { file_name: string; version: string; sha256: string; depends: string[] }>
    }
    expect(lock.info.version).toBe('0.27.7')
    const wheel = 'numpy-2.0.2-cp312-cp312-pyodide_2024_0_wasm32.whl'
    expect(lock.packages.numpy?.file_name).toBe(wheel)
    expect(lock.packages.numpy?.version).toBe('2.0.2')
    expect(lock.packages.numpy?.depends).toEqual([])
    expect(lock.packages.numpy?.sha256).toBe(sums.get(wheel))
    expect(RUNTIME_ASSETS[wheel]?.file).toBe('pyodide/' + wheel)
    for (const asset of Object.values(RUNTIME_ASSETS)) {
      expect(existsSync(join(runtimeDir, asset.file))).toBe(true)
    }
  })
})
