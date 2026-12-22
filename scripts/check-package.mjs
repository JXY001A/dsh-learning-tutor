/**
 * Offline checks for the built DSH bundle: manifest/exports, patch shape,
 * locale parity, icon, artifact presence and the client module registration.
 * Host behavior and UI rendering are covered by Vitest.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const packageJson = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))

assert.equal(packageJson.name, 'dsh-learning-tutor')
assert.equal(typeof packageJson.version, 'string')
assert.equal(packageJson.dsh.bundle.patch, './cordis.patch.yml')
assert.equal(packageJson.dsh.client.platform, 'web')
assert.equal(packageJson.exports['.'], './dist/host/index.js')
assert.equal(packageJson.exports['./client'], './dist/client.js')
assert.ok(packageJson.files.includes('dist'))
assert.ok(packageJson.files.includes('cordis.patch.yml'))
assert.ok(packageJson.files.includes('locale/*.json'))
assert.ok(packageJson.files.includes('icon.svg'))
assert.ok(packageJson.files.includes('skills'))
assert.ok(packageJson.files.includes('runtime'), 'runtime assets must be packaged')

for (const key of [
  'dist/host/index.js',
  'dist/host/index.d.ts',
  'dist/host/runtime-assets.js',
  'dist/client.js',
  'dist/client.js.map',
  'cordis.patch.yml',
  'icon.svg',
  'skills/course-author/SKILL.md',
  'locale/zh.json',
  'locale/en.json',
  'runtime/frame-bridge.js',
  'runtime/worker.js',
  'runtime/pyodide/pyodide-lock.json',
]) {
  assert.ok(existsSync(resolve(root, key)), `missing file: ${key}`)
}
for (const [key, target] of Object.entries(packageJson.exports)) {
  if (target.includes('*')) continue
  assert.ok(existsSync(resolve(root, target)), `export ${key} points at missing ${target}`)
}

// The numbered-artifact contract: paths must stay inside the package.
const emitted = readdirSync(resolve(root, 'dist'), { recursive: true })
  .map(entry => String(entry))
  .filter(entry => !entry.endsWith('/'))
assert.ok(!emitted.some(entry => entry.endsWith('.woff2')), 'KaTeX fonts must be inlined into the client bundle')
assert.ok(!emitted.some(entry => entry.endsWith('.woff') || entry.endsWith('.ttf')))
assert.ok(!emitted.some(entry => entry.startsWith('..')))

// Patch shape: a plain array of one insert operation, only package-prefixed ids.
const patchText = readFileSync(resolve(root, 'cordis.patch.yml'), 'utf8').trim()
assert.ok(patchText.startsWith('- insert:'), 'patch is a plain insert array')
const ids = [...patchText.matchAll(/^ {4}- id:\s+['"]?([^'"\s]+)['"]?\s*$/gm)].map(match => match[1])
assert.ok(ids.length >= 1, 'at least one inserted id')
for (const id of ids) {
  assert.ok(
    id.startsWith(`${packageJson.name}:`) || /^preset-[a-z0-9-]+$/.test(id),
    `unexpected inserted id: ${id}`,
  )
}
assert.ok(ids.includes(`${packageJson.name}:lesson-reader`), 'the Host plugin row must use the package-prefixed id')
assert.ok(ids.includes('preset-course-author'), 'the Course Author preset row must be inserted')
const names = [...patchText.matchAll(/^ {6}name:\s+['"]?([^'"\s]+)['"]?\s*$/gm)].map(match => match[1])
assert.ok(names.length >= 1)
for (const name of names) {
  assert.ok(
    name === packageJson.name
      || name.startsWith(`${packageJson.name}/`)
      || name === '@deepseek-ai/dsh-agent-preset',
    `unexpected module name: ${name}`,
  )
}
assert.match(patchText, /id:\s+["']?preset-course-author["']?[\s\S]*?name:\s+["']?@deepseek-ai\/dsh-agent-preset/)
for (const line of patchText.split('\n')) {
  if (line.trim() === '' || line.startsWith(' ')) continue
  assert.match(line, /^- insert:\s*$/, `unexpected top-level patch entry: ${line}`)
}

// Locale metadata parity.
const zh = JSON.parse(readFileSync(resolve(root, 'locale/zh.json'), 'utf8'))
const en = JSON.parse(readFileSync(resolve(root, 'locale/en.json'), 'utf8'))
assert.equal(typeof zh.meta.title, 'string')
assert.equal(typeof en.meta.title, 'string')
assert.equal(typeof zh.meta.description, 'string')
assert.equal(typeof en.meta.description, 'string')
assert.equal(zh.meta.detail, undefined)
assert.equal(en.meta.detail, undefined)

// Icon: a bounded, self-contained SVG.
const icon = readFileSync(resolve(root, 'icon.svg'), 'utf8')
assert.ok(icon.startsWith('<svg') && icon.includes('</svg>'))
assert.ok(statSync(resolve(root, 'icon.svg')).size < 256 * 1024)
assert.ok(!/<script|<foreignObject|<style/i.test(icon))

// Syntax of the built runtime entries.
for (const file of ['dist/host/index.js', 'dist/client.js', 'runtime/worker.js', 'runtime/frame-bridge.js']) {
  execFileSync(process.execPath, ['--check', resolve(root, file)], { stdio: 'pipe' })
}

// Pinned Pyodide 0.27.7 + NumPy 2.0.2 assets are vendored and checksum-verified.
const runtimePyodideDir = resolve(root, 'runtime/pyodide')
const runtimeSums = new Map(readFileSync(resolve(runtimePyodideDir, 'SHA256SUMS'), 'utf8')
  .trim()
  .split('\n')
  .map(line => line.trim().split(/\s+/))
  .map(parts => [parts[1], parts[0]]))
const numpyWheelName = 'numpy-2.0.2-cp312-cp312-pyodide_2024_0_wasm32.whl'
for (const name of ['pyodide.js', 'pyodide.asm.js', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json', 'LICENSE', 'NUMPY_LICENSE.txt', numpyWheelName]) {
  assert.ok(existsSync(resolve(runtimePyodideDir, name)), `missing Pyodide asset: ${name}`)
  assert.equal(
    createHash('sha256').update(readFileSync(resolve(runtimePyodideDir, name))).digest('hex'),
    runtimeSums.get(name),
    `Pyodide asset checksum mismatch: ${name}`,
  )
}
assert.ok(statSync(resolve(runtimePyodideDir, 'pyodide.asm.wasm')).size > 1024 * 1024)
const wasmHeader = readFileSync(resolve(runtimePyodideDir, 'pyodide.asm.wasm')).subarray(0, 4)
assert.deepEqual([...wasmHeader], [0x00, 0x61, 0x73, 0x6d], 'Pyodide wasm magic header')
const pyodideLock = JSON.parse(readFileSync(resolve(runtimePyodideDir, 'pyodide-lock.json'), 'utf8'))
assert.equal(pyodideLock.info.version, '0.27.7')
assert.equal(pyodideLock.packages.numpy.file_name, numpyWheelName)
assert.equal(runtimeSums.get(numpyWheelName), pyodideLock.packages.numpy.sha256)
assert.equal(pyodideLock.packages.numpy.version, '2.0.2')
assert.deepEqual(pyodideLock.packages.numpy.depends, [])
const workerSource = readFileSync(resolve(root, 'runtime/worker.js'), 'utf8')
assert.match(workerSource, /Network access is disabled in the Python runtime/)
assert.match(workerSource, /packages: \['numpy'\]/)
assert.match(readFileSync(resolve(root, 'runtime/frame-bridge.js'), 'utf8'), /worker\.terminate\(\)/)

// The browser artifact must register a lazy DSH factory and require only the
// React baseline. Any local chunk or unbundled library would break installation.
const client = readFileSync(resolve(root, 'dist/client.js'), 'utf8')
const trimmedClient = client.trim()
assert.ok(trimmedClient.startsWith('window.__ModuleLoader__.load({'), 'client must register with the DSH module loader')
const factoryMatch = /^window\.__ModuleLoader__\.load\(\{id:"dsh-learning-tutor",factory:([\w$]+)=>\{var [\w$]+=\{exports:\{\}\},[\w$]+=[\w$]+\.exports;/.exec(trimmedClient)
assert.ok(factoryMatch, 'client must be a lazy factory carrying the package module id')
assert.match(trimmedClient, /\.exports\}\}\);\s*\/\/# sourceMappingURL=client\.js\.map\s*$/)
const factoryParam = factoryMatch[1]
const required = [...trimmedClient.matchAll(new RegExp(`\\b${factoryParam}\\(["']([^"']+)["']\\)`, 'g'))].map(match => match[1])
const allowed = new Set(['react', 'react-dom', 'react/jsx-runtime', 'react/jsx-dev-runtime'])
for (const request of required) {
  assert.ok(allowed.has(request), `unexpected external request in client bundle: ${request}`)
}
for (const dependency of [
  '@deepseek-ai/dsh-client-locale',
  '@deepseek-ai/dsh-client-ui-conversation',
  '@deepseek-ai/dsh-client-ui-sidebar-right',
]) {
  assert.ok(packageJson.dsh.client.inject.includes(dependency), `client inject must include ${dependency}`)
}

// Browser Python runtime boundary invariants in the shipped client bundle.
assert.match(trimmedClient, /setAttribute\("sandbox","allow-scripts"\)/, 'runtime iframe must be sandbox="allow-scripts"')
assert.ok(!trimmedClient.includes('allow-same-origin'), 'runtime iframe must not allow same-origin')
assert.match(trimmedClient, /default-src 'none'/, 'runtime CSP must default to none')
assert.match(trimmedClient, /connect-src 'none'/, 'runtime CSP must block network')
assert.match(trimmedClient, /worker-src blob:/, 'runtime CSP must allow only blob workers')
assert.match(trimmedClient, /wasm-unsafe-eval/, 'runtime CSP must allow wasm without generic eval')
assert.match(trimmedClient, /script-src 'nonce-/, 'runtime CSP must use a per-run nonce')
assert.ok(trimmedClient.includes(numpyWheelName), 'client asset allowlist must include the NumPy wheel')
assert.ok(trimmedClient.includes('/dsh-learning-tutor/runtime'), 'client must use the authenticated runtime route prefix')
assert.ok(!/node:child_process|child_process|execSync|spawnSync/.test(trimmedClient), 'client must not use host process APIs')
assert.ok(!/\beval\s*\(|new Function\s*\(/.test(trimmedClient), 'client must not evaluate strings')
assert.ok(existsSync(resolve(root, 'dist/host/runtime-assets.js')))
const builtHost = readFileSync(resolve(root, 'dist/host/index.js'), 'utf8')
assert.ok(builtHost.includes('runtime-assets.js') && builtHost.includes('RUNTIME_ROUTE'), 'built Host must register the runtime routes')
assert.ok(
  readFileSync(resolve(root, 'dist/shared/constants.js'), 'utf8').includes('/dsh-learning-tutor/runtime'),
  'built Host shared constants must expose the runtime route prefix',
)

console.log(`check ok: package, patch, locales, icon, Python runtime assets/routes and client artifact (${relative(root, resolve(root, 'dist/client.js'))})`)
