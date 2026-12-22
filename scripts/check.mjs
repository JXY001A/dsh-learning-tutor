/**
 * Offline package checks for the lesson tutor bundle:
 * manifest/exports, patch shape, locale parity, icon presence, Host route and
 * collected lesson shape. It never writes to the lessons directory and never
 * installs or changes a profile.
 *
 * Run with: node scripts/check.mjs
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const packageJson = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

assert.equal(packageJson.name, 'dsh-learning-tutor')
assert.equal(typeof packageJson.version, 'string')
assert.equal(packageJson.dsh.bundle.patch, './cordis.patch.yml')
assert.equal(packageJson.dsh.client.platform, 'web')
assert.equal(packageJson.exports['.'], './index.js')
assert.equal(packageJson.exports['./client'], './client.js')
assert.ok(packageJson.files.includes('client.js') && packageJson.files.includes('index.js'))
assert.ok(packageJson.files.includes('cordis.patch.yml') && packageJson.files.includes('locale/*.json'))
assert.ok(packageJson.files.includes('icon.svg'))
assert.ok(packageJson.files.includes('runtime'), 'runtime assets must be packaged')

for (const key of ['index.js', 'client.js', 'cordis.patch.yml', 'icon.svg', 'locale/zh.json', 'locale/en.json']) {
  assert.ok(existsSync(join(root, key)), `missing file: ${key}`)
}
for (const [key, target] of Object.entries(packageJson.exports)) {
  if (target.includes('*')) continue
  assert.ok(existsSync(join(root, target)), `export ${key} points at missing ${target}`)
}

// Loading a local directory must not depend on a symlink leaving the package.
const checkTree = (dir) => {
  for (const name of readdirSync(dir)) {
    const absolute = join(dir, name)
    const info = lstatSync(absolute)
    if (info.isSymbolicLink()) throw new Error(`symlink not expected: ${relative(root, absolute)}`)
    if (info.isDirectory()) checkTree(absolute)
  }
}
checkTree(root)

// Patch shape: a plain array of one insert operation, only package-prefixed ids.
const patchText = readFileSync(join(root, 'cordis.patch.yml'), 'utf8').trim()
assert.ok(patchText.startsWith('- insert:'), 'patch is a plain insert array')
const ids = [...patchText.matchAll(/^\s+- id:\s+['"]?([^'"\s]+)['"]?\s*$/gm)].map(match => match[1])
assert.ok(ids.length >= 1, 'at least one inserted id')
for (const id of ids) assert.ok(id.startsWith(packageJson.name + ':'), `inserted id must be package-prefixed: ${id}`)
const names = [...patchText.matchAll(/^\s+name:\s+['"]?([^'"\s]+)['"]?\s*$/gm)].map(match => match[1])
assert.ok(names.length >= 1)
for (const name of names) {
  assert.ok(name === packageJson.name || name.startsWith(packageJson.name + '/'), `module name must be this package: ${name}`)
}
for (const line of patchText.split('\n')) {
  if (line.trim() === '' || line.startsWith(' ')) continue
  assert.match(line, /^- insert:\s*$/, `unexpected top-level patch entry: ${line}`)
}

// Locale metadata parity.
const zh = JSON.parse(readFileSync(join(root, 'locale/zh.json'), 'utf8'))
const en = JSON.parse(readFileSync(join(root, 'locale/en.json'), 'utf8'))
assert.equal(typeof zh.meta.title, 'string')
assert.equal(typeof en.meta.title, 'string')
assert.equal(typeof zh.meta.description, 'string')
assert.equal(typeof en.meta.description, 'string')
assert.equal(zh.meta.detail, undefined)
assert.equal(en.meta.detail, undefined)

// Icon: a bounded, self-contained SVG.
const icon = readFileSync(join(root, 'icon.svg'), 'utf8')
assert.ok(icon.startsWith('<svg') && icon.includes('</svg>'))
assert.ok(statSync(join(root, 'icon.svg')).size < 256 * 1024)
assert.ok(!/<script|<foreignObject|<style/i.test(icon))

// Syntax of both runtime entries.
for (const file of ['index.js', 'client.js', 'runtime/worker.js', 'runtime/frame-bridge.js']) {
  execFileSync(process.execPath, ['--check', join(root, file)], { stdio: 'pipe' })
}

// Runtime: pinned Pyodide assets are present and match their recorded SHA-256 sums.
const runtimePyodideDir = join(root, 'runtime/pyodide')
const runtimeSums = new Map(readFileSync(join(runtimePyodideDir, 'SHA256SUMS'), 'utf8')
  .trim()
  .split('\n')
  .map(line => line.trim().split(/\s+/))
  .map(parts => [parts[1], parts[0]]))
const numpyWheelName = 'numpy-2.0.2-cp312-cp312-pyodide_2024_0_wasm32.whl'
for (const name of ['pyodide.js', 'pyodide.asm.js', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json', 'LICENSE', 'NUMPY_LICENSE.txt', numpyWheelName]) {
  assert.ok(existsSync(join(runtimePyodideDir, name)), `missing Pyodide asset: ${name}`)
  assert.equal(
    createHash('sha256').update(readFileSync(join(runtimePyodideDir, name))).digest('hex'),
    runtimeSums.get(name),
    `Pyodide asset checksum mismatch: ${name}`,
  )
}
assert.ok(statSync(join(runtimePyodideDir, 'pyodide.asm.wasm')).size > 1024 * 1024)
const wasmHeader = readFileSync(join(runtimePyodideDir, 'pyodide.asm.wasm')).subarray(0, 4)
assert.deepEqual([...wasmHeader], [0x00, 0x61, 0x73, 0x6d], 'Pyodide wasm magic header')
const pyodideLock = JSON.parse(readFileSync(join(runtimePyodideDir, 'pyodide-lock.json'), 'utf8'))
assert.equal(pyodideLock.info.version, '0.27.7')
assert.equal(pyodideLock.packages.numpy.file_name, numpyWheelName)
assert.equal(runtimeSums.get(numpyWheelName), pyodideLock.packages.numpy.sha256)
assert.equal(pyodideLock.packages.numpy.version, '2.0.2')
assert.deepEqual(pyodideLock.packages.numpy.depends, [])
assert.match(readFileSync(join(root, 'runtime/worker.js'), 'utf8'), /Network access is disabled in the Python runtime/)
assert.match(readFileSync(join(root, 'runtime/worker.js'), 'utf8'), /packages: \['numpy'\]/)
assert.match(readFileSync(join(root, 'runtime/frame-bridge.js'), 'utf8'), /worker\.terminate\(\)/)

// Client runtime boundary invariants: sandboxed opaque-origin iframe, strict CSP,
// no host execution APIs, and no eager execution in the reader.
const clientSource = readFileSync(join(root, 'client.js'), 'utf8')
assert.match(clientSource, /setAttribute\('sandbox', 'allow-scripts'\)/)
assert.ok(!clientSource.includes('allow-same-origin'), 'runtime iframe must not allow same-origin')
assert.match(clientSource, /default-src 'none'/)
assert.match(clientSource, /connect-src 'none'/)
assert.match(clientSource, /worker-src blob:/)
assert.match(clientSource, /wasm-unsafe-eval/)
assert.match(clientSource, /script-src 'nonce-/)
assert.match(clientSource, /const PYODIDE_PACKAGES = Object\.freeze\(\['numpy'\]\)/)
assert.ok(clientSource.includes(numpyWheelName), 'client asset allowlist must include the NumPy wheel')
assert.ok(!/node:child_process|child_process|execSync|spawnSync/.test(clientSource), 'client must not use host process APIs')
assert.ok(!/\beval\s*\(|new Function\s*\(/.test(clientSource), 'client must not evaluate strings')
assert.match(clientSource, /pythonRuntime/)

// Host: a fixture course, so the check is self-contained and never touches a personal Desktop.
process.env.DSH_LEARNING_TUTOR_LESSONS_DIR = join(root, 'tests/fixtures/sample-course')
const host = await import(pathToFileURL(join(root, 'index.js')).href)
assert.deepEqual(host.inject, ['webServer'])
const snapshot = await host.collectLessons()
assert.equal(snapshot.lessons.length, 3)
assert.deepEqual(snapshot.lessons.map(lesson => lesson.number), ['01', '02', '03'])
for (const lesson of snapshot.lessons) {
  assert.match(lesson.id, /^(0[1-9]|10)_/)
  assert.ok(lesson.title.length > 0 && lesson.readme.includes('# '))
  assert.ok(Array.isArray(lesson.code) && lesson.code.every(file => /\.py$/.test(file.name) && typeof file.content === 'string'))
}
assert.equal(snapshot.lessons[0].code.length, 1)
assert.equal(snapshot.lessons[1].code.length, 1)
assert.equal(snapshot.lessons[2].code.length, 0)
assert.equal(snapshot.lessons[0].title, '第 1 课｜你好，学习教程')

// Host: registration contract: lessons route + exact authenticated runtime asset routes.
const routes = new Map()
let routeDisposer = null
const fakeCtx = {
  effect(callback) {
    const dispose = callback()
    routeDisposer = () => { if (typeof dispose === 'function') dispose() }
    return routeDisposer
  },
  webServer: {
    register(route) {
      assert.ok(!routes.has(route.path), `duplicate route: ${route.path}`)
      routes.set(route.path, route)
      return () => { routes.delete(route.path) }
    },
  },
}
host.apply(fakeCtx)
assert.equal(routes.size, 1 + Object.keys(host.RUNTIME_ASSETS).length)
for (const route of routes.values()) {
  assert.equal(route.kind, 'exact')
  assert.equal(route.auth, 'required')
  assert.equal(typeof route.resource, 'function')
}
const lessonsRoute = routes.get('/dsh-learning-tutor/lessons.json')
assert.ok(lessonsRoute !== undefined)
const response = await lessonsRoute.resource(new Request('http://127.0.0.1/dsh-learning-tutor/lessons.json'))
assert.equal(response.status, 200)
assert.equal(response.headers.get('cache-control'), 'no-store')
assert.match(response.headers.get('content-type'), /application\/json/)
const payload = await response.json()
assert.equal(payload.lessons.length, 3)
assert.equal(payload.lessons[0].code[0].name, 'hello.py')

// Every allowlisted runtime asset is served read-only; pyodide.asm.wasm keeps its magic bytes.
for (const [name, asset] of Object.entries(host.RUNTIME_ASSETS)) {
  const routePath = '/dsh-learning-tutor/runtime/' + name
  const route = routes.get(routePath)
  assert.ok(route !== undefined, `missing runtime route: ${routePath}`)
  const assetResponse = await route.resource(new Request('http://127.0.0.1' + routePath))
  assert.equal(assetResponse.status, 200, `runtime asset status: ${name}`)
  assert.equal(assetResponse.headers.get('content-type'), asset.type)
  assert.equal(assetResponse.headers.get('cache-control'), 'private, no-cache')
  assert.equal(assetResponse.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(assetResponse.headers.get('cross-origin-resource-policy'), 'same-origin')
  const etag = assetResponse.headers.get('etag')
  assert.ok(typeof etag === 'string' && etag.length > 4)
  const bytes = new Uint8Array(await assetResponse.arrayBuffer())
  assert.equal(String(bytes.length), assetResponse.headers.get('content-length'))
  if (name === 'pyodide.asm.wasm') assert.deepEqual([...bytes.subarray(0, 4)], [0x00, 0x61, 0x73, 0x6d])
  const revalidated = await route.resource(new Request('http://127.0.0.1' + routePath, {
    headers: { 'if-none-match': etag },
  }))
  assert.equal(revalidated.status, 304)
  assert.equal((await revalidated.arrayBuffer()).byteLength, 0)
  const head = await route.resource(new Request('http://127.0.0.1' + routePath, { method: 'HEAD' }))
  assert.equal(head.status, 200)
  assert.equal((await head.arrayBuffer()).byteLength, 0)
}
assert.ok(!routes.has('/dsh-learning-tutor/runtime/../index.js'))
assert.ok(!routes.has('/dsh-learning-tutor/runtime/pyodide/pyodide.asm.wasm'))
assert.equal(typeof routeDisposer, 'function')
routeDisposer()
assert.equal(routes.size, 0)

console.log('check ok: package, patch, locales, icon, Python runtime assets/routes and sample lesson payloads')
