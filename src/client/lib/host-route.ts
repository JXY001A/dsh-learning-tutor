interface DshTransportGlobal {
  __DSH_TRANSPORT__?: { streamBaseUrl?: string }
}

/**
 * Resolve an authenticated same-origin Host route for web and desktop carriers.
 * Desktop loads the app from `dsh-app://app`, which forwards same-origin
 * requests to the local Host with its auth cookie; do not bypass it.
 */
export function routeUrl(route: string): string {
  try {
    const location = globalThis.location
    if (location && (location.protocol === 'http:' || location.protocol === 'https:')) {
      return new URL(route, location.origin).toString()
    }
    if (location && location.protocol === 'dsh-app:') {
      return new URL(route, location.href).toString()
    }
    const transport = (globalThis as typeof globalThis & DshTransportGlobal).__DSH_TRANSPORT__
    if (transport && typeof transport.streamBaseUrl === 'string' && transport.streamBaseUrl !== '') {
      return new URL(route, transport.streamBaseUrl).toString()
    }
  } catch {
    // Fall through to the absolute path; fetch resolves it against the page.
  }
  return route
}
