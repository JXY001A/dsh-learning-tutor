import { describe, expect, it } from 'vitest'
import { EN, ZH } from '@/client/i18n/dictionaries'

describe('dictionary parity', () => {
  it('has the same key set in both locales', () => {
    expect(Object.keys(EN).sort()).toEqual(Object.keys(ZH).sort())
  })

  it('has no leftover fixed-desktop-path copy', () => {
    expect(JSON.stringify(ZH)).not.toContain('learn-embedding')
    expect(JSON.stringify(EN)).not.toContain('learn-embedding')
  })
})
