// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LessonReader } from '@/client/components/LessonReader'
import { ZH } from '@/client/i18n/dictionaries'
import type { Translate } from '@/client/types'

const t: Translate = (key, params) => {
  const template = ZH[key as keyof typeof ZH] ?? key
  return template.replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? '{' + name + '}'))
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('classified load error panel', () => {
  it('shows the route hint (not the old directory hint) for a 404 from the Host', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('Not Found', { status: 404 })))
    render(<LessonReader t={t} />)
    expect(await screen.findByText(t('error.hint.route'))).toBeTruthy()
    expect(screen.queryByText(t('error.hint'))).toBeNull()
    expect(screen.getByText('HTTP 404')).toBeTruthy()
  })

  it('shows the profile hint for a Host profileContext failure', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      error: 'library-unavailable',
      code: 'library-profile-unresolved',
      message: 'DSH profile facts are unavailable',
    }), { status: 500 })))
    render(<LessonReader t={t} />)
    expect(await screen.findByText(t('error.hint.profile'))).toBeTruthy()
    expect(screen.getByText(/DSH profile facts are unavailable/)).toBeTruthy()
  })
})
