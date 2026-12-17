import { afterEach, describe, expect, it } from 'vitest'
import { fileURLToPath } from 'node:url'
import { apply, ROUTE } from '../../src/host/index.js'

const fixture = fileURLToPath(new URL('../fixtures/sample-course', import.meta.url))
const previous = process.env.DSH_LEARNING_TUTOR_LESSONS_DIR
let registered: {
  kind: string
  path: string
  auth: string
  resource: (request: Request) => Promise<Response>
} | null = null

afterEach(() => {
  registered = null
  if (previous === undefined) delete process.env.DSH_LEARNING_TUTOR_LESSONS_DIR
  else process.env.DSH_LEARNING_TUTOR_LESSONS_DIR = previous
})

function install() {
  apply({
    effect: callback => {
      const dispose = callback()
      return () => {
        if (typeof dispose === 'function') dispose()
      }
    },
    webServer: {
      register: (route: any) => {
        registered = route
        return () => {
          registered = null
        }
      },
    },
  })
  if (registered === null) throw new Error('route was not registered')
  return registered
}

describe('Host route', () => {
  it('registers one authenticated exact GET resource', () => {
    process.env.DSH_LEARNING_TUTOR_LESSONS_DIR = fixture
    const route = install()
    expect(route.kind).toBe('exact')
    expect(route.path).toBe(ROUTE)
    expect(route.auth).toBe('required')
  })

  it('returns the fixture snapshot with no-store JSON headers', async () => {
    process.env.DSH_LEARNING_TUTOR_LESSONS_DIR = fixture
    const route = install()
    const response = await route.resource(new Request(`http://127.0.0.1${ROUTE}`))
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('content-type')).toMatch(/application\/json/)
    const payload = await response.json()
    expect(payload.lessons).toHaveLength(3)
    expect(payload.lessons[0].code[0].name).toBe('hello.py')
  })

  it('returns a JSON 404 when the configured root does not exist', async () => {
    process.env.DSH_LEARNING_TUTOR_LESSONS_DIR = `${fixture}-missing`
    const route = install()
    const response = await route.resource(new Request(`http://127.0.0.1${ROUTE}`))
    expect(response.status).toBe(404)
    await expect(response.json()).resolves.toMatchObject({ error: 'lessons-not-found' })
  })
})
