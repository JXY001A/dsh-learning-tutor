import { createContext, useContext, type ReactNode } from 'react'
import type { Translate } from '@/client/types'

const I18nContext = createContext<Translate | null>(null)

export function I18nProvider(props: { t: Translate; children: ReactNode }) {
  return <I18nContext.Provider value={props.t}>{props.children}</I18nContext.Provider>
}

export function useT(): Translate {
  const t = useContext(I18nContext)
  if (t === null) throw new Error('dsh-learning-tutor: missing I18nProvider')
  return t
}
