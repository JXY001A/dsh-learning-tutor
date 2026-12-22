/**
 * Authenticated, read-only Host routes for the bundled browser Python runtime.
 *
 * Every asset is an exact same-origin GET/HEAD route mapped to one vendored
 * file. There is no wildcard route, path parameter, directory listing, upload
 * or write path, and the Host never executes Python or spawns processes for
 * the runtime: it only reads the pinned Pyodide/NumPy bytes from `runtime/`.
 */
import { readFile, stat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export interface RuntimeAsset {
  readonly file: string
  readonly type: string
}

/**
 * Complete allowlist of browser-loadable runtime files. Keep this in sync with
 * `PYODIDE_ASSET_NAMES` in the browser runtime and `runtime/pyodide/SHA256SUMS`.
 */
export const RUNTIME_ASSETS: Readonly<Record<string, RuntimeAsset>> = Object.freeze({
  'pyodide.js': { file: 'pyodide/pyodide.js', type: 'text/javascript; charset=utf-8' },
  'pyodide.asm.js': { file: 'pyodide/pyodide.asm.js', type: 'text/javascript; charset=utf-8' },
  'pyodide.asm.wasm': { file: 'pyodide/pyodide.asm.wasm', type: 'application/wasm' },
  'python_stdlib.zip': { file: 'pyodide/python_stdlib.zip', type: 'application/zip' },
  'pyodide-lock.json': { file: 'pyodide/pyodide-lock.json', type: 'application/json; charset=utf-8' },
  'numpy-2.0.2-cp312-cp312-pyodide_2024_0_wasm32.whl': {
    file: 'pyodide/numpy-2.0.2-cp312-cp312-pyodide_2024_0_wasm32.whl',
    type: 'application/zip',
  },
  'frame-bridge.js': { file: 'frame-bridge.js', type: 'text/javascript; charset=utf-8' },
  'worker.js': { file: 'worker.js', type: 'text/javascript; charset=utf-8' },
})

export type RuntimeAssetName = keyof typeof RUNTIME_ASSETS

export const RUNTIME_ASSET_NAMES: ReadonlyArray<string> = Object.freeze(Object.keys(RUNTIME_ASSETS))

/**
 * Resolve the package-level `runtime/` directory from either the TypeScript
 * source (`src/host/`) or the compiled Host (`dist/host/`). Both are two levels
 * below the package root.
 */
export function resolveRuntimeDir(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'runtime')
}

function errorResponse(status: number, value: Record<string, unknown>): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  })
}

/** Build a bounded, cache-revalidated response for one allowlisted runtime asset. */
export async function runtimeAssetResponse(
  request: Request,
  name: string,
  runtimeDir: string = resolveRuntimeDir(),
): Promise<Response> {
  const asset = Object.prototype.hasOwnProperty.call(RUNTIME_ASSETS, name) ? RUNTIME_ASSETS[name] : undefined
  if (asset === undefined) return errorResponse(404, { error: 'runtime-asset-not-known' })
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(JSON.stringify({ error: 'method-not-allowed' }), {
      status: 405,
      headers: {
        allow: 'GET, HEAD',
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      },
    })
  }
  const target = join(runtimeDir, asset.file)
  try {
    const info = await stat(target)
    const etag = '"' + info.size.toString(16) + '-' + Math.floor(info.mtimeMs).toString(16) + '"'
    const baseHeaders = {
      'content-type': asset.type,
      'cache-control': 'private, no-cache',
      etag,
      'x-content-type-options': 'nosniff',
      'cross-origin-resource-policy': 'same-origin',
    }
    if (request.headers.get('if-none-match') === etag) {
      return new Response(null, { status: 304, headers: baseHeaders })
    }
    const headers = { ...baseHeaders, 'content-length': String(info.size) }
    if (request.method === 'HEAD') return new Response(null, { status: 200, headers })
    const bytes = await readFile(target)
    return new Response(bytes, { status: 200, headers })
  } catch (error) {
    const code = error !== null && typeof error === 'object' ? (error as { code?: unknown }).code : undefined
    const message = error instanceof Error ? error.message : String(error)
    return errorResponse(code === 'ENOENT' ? 404 : 500, {
      error: code === 'ENOENT' ? 'runtime-asset-not-found' : 'runtime-asset-unavailable',
      message,
    })
  }
}
