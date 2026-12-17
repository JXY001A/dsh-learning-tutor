import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const root = dirname(fileURLToPath(import.meta.url))
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as { name: string }

const BASELINE_EXTERNALS = new Set([
  'react',
  'react-dom',
  'react/jsx-runtime',
  'react/jsx-dev-runtime',
])

/**
 * DSH client bundles are lazy CommonJS factories registered on the browser
 * module loader. React and React DOM come from its shared baseline; every
 * other dependency is bundled so the package stays self-contained.
 */
const dshClientModule = {
  banner: `window.__ModuleLoader__.load({id:${JSON.stringify(pkg.name)},factory:require=>{var module={exports:{}};var exports=module.exports;`,
  footer: ';return module.exports;}});',
}

/** KaTeX ships woff2, woff and ttf copies. Only the first is needed in modern browsers. */
const katexWoff2Only = {
  name: 'dsh-katex-woff2-only',
  enforce: 'pre' as const,
  transform(code: string, id: string) {
    const path = id.split('?')[0] ?? id
    if (!/[\\/]katex[\\/]dist[\\/]katex(?:\.min)?\.css$/.test(path)) return null
    return code.replace(
      /,url\([^)]+\.woff\) format\(["']woff["']\),url\([^)]+\.ttf\) format\(["']truetype["']\)/g,
      '',
    )
  },
}

export default defineConfig({
  root,
  plugins: [katexWoff2Only, react()],
  resolve: {
    alias: { '@': resolve(root, 'src') },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    target: 'es2022',
    sourcemap: true,
    cssCodeSplit: false,
    assetsInlineLimit: Number.MAX_SAFE_INTEGER,
    lib: {
      entry: resolve(root, 'src/client/main.ts'),
      formats: ['cjs'],
      fileName: () => 'client.js',
    },
    rollupOptions: {
      external: (id: string) => BASELINE_EXTERNALS.has(id) || id.startsWith('react-dom/'),
      output: {
        exports: 'named',
        inlineDynamicImports: true,
        banner: dshClientModule.banner,
        footer: dshClientModule.footer,
      },
    },
  },
})
