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
for (const file of ['index.js', 'client.js']) {
  execFileSync(process.execPath, ['--check', join(root, file)], { stdio: 'pipe' })
}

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

// Host: registration contract and one authenticated same-origin resource.
let registered = null
const fakeCtx = {
  effect(callback) {
    const dispose = callback()
    return () => { if (typeof dispose === 'function') dispose() }
  },
  webServer: {
    register(route) {
      registered = route
      return () => { registered = null }
    },
  },
}
host.apply(fakeCtx)
assert.ok(registered !== null)
assert.equal(registered.kind, 'exact')
assert.equal(registered.path, '/dsh-learning-tutor/lessons.json')
assert.equal(registered.auth, 'required')
assert.equal(typeof registered.resource, 'function')
const response = await registered.resource(new Request('http://127.0.0.1/dsh-learning-tutor/lessons.json'))
assert.equal(response.status, 200)
assert.equal(response.headers.get('cache-control'), 'no-store')
assert.match(response.headers.get('content-type'), /application\/json/)
const payload = await response.json()
assert.equal(payload.lessons.length, 3)
assert.equal(payload.lessons[0].code[0].name, 'hello.py')

execFileSync(process.execPath, ['--test', join(root, 'tests/practice-editor.test.mjs')], { stdio: 'inherit' })

console.log('check ok: package, patch, locales, icon, Host route, sample lessons and practice editor')
