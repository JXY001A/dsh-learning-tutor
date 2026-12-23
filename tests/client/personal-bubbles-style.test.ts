import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

describe('personal bubbles stylesheet bundling', () => {
  it('stays in the inline stylesheet entry instead of a separate CSS chunk', () => {
    // The DSH client only loads the plugin's JS bundle and injects the ?inline stylesheet
    // from apply.tsx. A bare CSS import here is emitted as a separate file that is never
    // loaded, leaving .lr-pbOverlay in normal flow and trapping its alignment effect.
    expect(read('src/client/apply.tsx')).toContain('@/client/styles/index.css?inline')
    expect(read('src/client/styles/index.css')).toContain('@import "./personal-bubbles.css";')
    expect(read('src/client/components/PersonalBubbles.tsx')).not.toMatch(/import\s+['"][^'"]*\.css['"]/)

    const css = read('src/client/styles/personal-bubbles.css')
    expect(css).toMatch(/\.lr-pbOverlay\s*\{[^}]*position:\s*absolute/)
    expect(css).toMatch(/\.lr-pbOverlay\s*\{[^}]*width:\s*0/)
    expect(css).toMatch(/\.lr-pbOverlay\s*\{[^}]*height:\s*0/)
  })
})
