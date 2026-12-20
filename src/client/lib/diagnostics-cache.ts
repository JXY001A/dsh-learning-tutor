import { loadDiagnostics, type HostDiagnostics } from '@/client/lib/lessons'

export interface ProfileIdentityState {
  status: 'idle' | 'loading' | 'ready' | 'error'
  profileKey: string | null
  error: string | null
}

let diagnosticsPromise: Promise<HostDiagnostics> | null = null
let identityState: ProfileIdentityState = { status: 'idle', profileKey: null, error: null }
const identityListeners = new Set<() => void>()

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function setIdentityState(next: ProfileIdentityState): void {
  identityState = next
  for (const listener of [...identityListeners]) listener()
}

export function getProfileIdentityState(): ProfileIdentityState {
  return identityState
}

export function subscribeProfileIdentity(listener: () => void): () => void {
  identityListeners.add(listener)
  return () => { identityListeners.delete(listener) }
}

/** Share one Host diagnostics request and identity state between tutor bindings and both entries. */
export function loadDiagnosticsCached(): Promise<HostDiagnostics> {
  if (diagnosticsPromise === null) {
    setIdentityState({ status: 'loading', profileKey: identityState.profileKey, error: null })
    diagnosticsPromise = loadDiagnostics().then(value => {
      const profileKey = typeof value.profileKey === 'string' && value.profileKey !== '' ? value.profileKey : null
      setIdentityState({ status: profileKey === null ? 'error' : 'ready', profileKey, error: profileKey === null ? '无法读取 Host 诊断：profileKey 缺失' : null })
      return value
    }, error => {
      diagnosticsPromise = null
      setIdentityState({ status: 'error', profileKey: null, error: '无法读取 Host 诊断：' + messageOf(error) })
      throw error
    })
  }
  return diagnosticsPromise
}

/** Retry a failed identity load; a ready/in-flight identity is reused rather than duplicated. */
export function retryProfileIdentity(): void {
  if (diagnosticsPromise === null) void loadDiagnosticsCached().catch(() => undefined)
}

export function resetDiagnosticsCache(): void {
  diagnosticsPromise = null
  if (identityState.status !== 'idle' || identityState.profileKey !== null || identityState.error !== null) {
    setIdentityState({ status: 'idle', profileKey: null, error: null })
  }
}
