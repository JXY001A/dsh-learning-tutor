import { spawn } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const tsc = resolve(root, 'node_modules/typescript/bin/tsc')
const vite = resolve(root, 'node_modules/vite/bin/vite.js')

const children = [
  spawn(process.execPath, [tsc, '-p', 'tsconfig.host.build.json', '--watch', '--preserveWatchOutput'], {
    cwd: root,
    stdio: 'inherit',
  }),
  spawn(process.execPath, [vite, 'build', '--watch'], {
    cwd: root,
    stdio: 'inherit',
  }),
]

let stopping = false
const stop = () => {
  if (stopping) return
  stopping = true
  for (const child of children) child.kill('SIGTERM')
}

for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, stop)
for (const child of children) child.on('exit', code => {
  if (!stopping && code !== 0) {
    console.error(`dev watcher exited with code ${code}`)
    stop()
    process.exitCode = code ?? 1
  }
})

console.log('[dev] Watching the Host build and the Vite client bundle. Install the local folder in DSH; rebuilds reach open pages through HMR where available.')
