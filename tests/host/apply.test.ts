import { mkdtemp, rm } from 'node:fs/promises'
import { Readable } from 'node:stream'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import {
  AUTHOR_CONFIRM_ROUTE,
  AUTHOR_CONTINUE_ROUTE,
  AUTHOR_DRAFTS_ROUTE,
  AUTHOR_GENERATE_ROUTE,
  AUTHOR_PUBLISH_ROUTE,
  AUTHOR_REBIND_ROUTE,
  AUTHOR_REGENERATE_FIRST_ROUTE,
  AUTHOR_STATUS_ROUTE,
  AUTHOR_STOP_ROUTE,
  AUTHOR_START_ROUTE,
  AUTHOR_STYLE_ROUTE,
  DIAGNOSTICS_ROUTE,
  IMPORT_PREVIEW_ROUTE,
  IMPORT_ROUTE,
  LIBRARY_ROUTE,
  LIBRARY_VERSION_ROUTE,
  NOTES_MUTATE_ROUTE,
  NOTES_ROUTE,
  RUNTIME_ROUTE,
} from '../../src/shared/constants.js'
import { apply } from '../../src/host/index.js'
import { readLibrary } from '../../src/host/library.js'
import { confirmOutline, createDraft, saveOutline, type AuthorSessionController } from '../../src/host/author.js'

const fixtureLibrary = fileURLToPath(new URL('../fixtures/library', import.meta.url))
const fixtureLegacy = fileURLToPath(new URL('../fixtures/sample-course', import.meta.url))
const previousLibrary = process.env.DSH_LEARNING_TUTOR_LIBRARY_DIR
const previousLegacy = process.env.DSH_LEARNING_TUTOR_LESSONS_DIR
const previousHome = process.env.DSH_HOME
const previousProfile = process.env.DSH_PROFILE

interface TestRoute {
  kind: string
  path: string
  auth?: string
  resource?: (request: Request, peer?: unknown) => Promise<Response> | Response
  handler?: (req: IncomingMessage, res: ServerResponse, peer?: unknown) => void | Promise<void>
}

let routes: TestRoute[] = []
let tempRoots: string[] = []

function restoreEnv(): void {
  if (previousLibrary === undefined) delete process.env.DSH_LEARNING_TUTOR_LIBRARY_DIR
  else process.env.DSH_LEARNING_TUTOR_LIBRARY_DIR = previousLibrary
  if (previousLegacy === undefined) delete process.env.DSH_LEARNING_TUTOR_LESSONS_DIR
  else process.env.DSH_LEARNING_TUTOR_LESSONS_DIR = previousLegacy
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  if (previousProfile === undefined) delete process.env.DSH_PROFILE
  else process.env.DSH_PROFILE = previousProfile
}

afterEach(async () => {
  restoreEnv()
  routes = []
  for (const root of tempRoots) await rm(root, { recursive: true, force: true })
  tempRoots = []
})

async function makeTempRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-lt-apply-'))
  tempRoots.push(root)
  return root
}

function install(extra: Record<string, unknown> = {}): TestRoute[] {
  routes = []
  apply({
    effect: (callback: () => void | (() => void)) => {
      const dispose = callback()
      return () => {
        if (typeof dispose === 'function') dispose()
      }
    },
    webServer: {
      register: (route: TestRoute) => {
        routes.push(route)
        return () => {
          routes = routes.filter(candidate => candidate !== route)
        }
      },
    },
    ...extra,
  } as Parameters<typeof apply>[0])
  return routes
}

function route(path: string): TestRoute {
  const found = routes.find(candidate => candidate.path === path)
  if (found === undefined) throw new Error('route was not registered: ' + path)
  return found
}

interface MockResult {
  status: number
  headers: Record<string, string>
  body: string
  json: unknown
}

async function callHandler(handler: NonNullable<TestRoute['handler']>, body: string, peer?: unknown): Promise<MockResult> {
  const request = Readable.from(body === '' ? [] : [Buffer.from(body)])
  Object.assign(request, { method: 'POST' })
  let text = ''
  let status = 0
  const headers: Record<string, string> = {}
  const response = {
    set statusCode(value: number) { status = value },
    get statusCode() { return status },
    setHeader(name: string, value: string) { headers[name.toLowerCase()] = value },
    end(chunk?: string) { if (typeof chunk === 'string') text += chunk },
  }
  await handler(request as unknown as IncomingMessage, response as unknown as ServerResponse, peer)
  return { status, headers, body: text, json: text === '' ? null : JSON.parse(text) }
}

describe('Host routes', () => {
  it('registers exact authenticated library, version, preview and import routes', () => {
    install()
    expect(routes.map(candidate => candidate.path).sort()).toEqual(
      [
        LIBRARY_ROUTE,
        LIBRARY_VERSION_ROUTE,
        NOTES_ROUTE,
        NOTES_MUTATE_ROUTE,
        IMPORT_PREVIEW_ROUTE,
        IMPORT_ROUTE,
        AUTHOR_CONFIRM_ROUTE,
        AUTHOR_CONTINUE_ROUTE,
        AUTHOR_DRAFTS_ROUTE,
        AUTHOR_GENERATE_ROUTE,
        AUTHOR_REGENERATE_FIRST_ROUTE,
        AUTHOR_PUBLISH_ROUTE,
        AUTHOR_REBIND_ROUTE,
        AUTHOR_STATUS_ROUTE,
        AUTHOR_START_ROUTE,
        AUTHOR_STOP_ROUTE,
        AUTHOR_STYLE_ROUTE,
        DIAGNOSTICS_ROUTE,
        RUNTIME_ROUTE + '/pyodide.js',
        RUNTIME_ROUTE + '/pyodide.asm.js',
        RUNTIME_ROUTE + '/pyodide.asm.wasm',
        RUNTIME_ROUTE + '/python_stdlib.zip',
        RUNTIME_ROUTE + '/pyodide-lock.json',
        RUNTIME_ROUTE + '/numpy-2.0.2-cp312-cp312-pyodide_2024_0_wasm32.whl',
        RUNTIME_ROUTE + '/frame-bridge.js',
        RUNTIME_ROUTE + '/worker.js',
      ].sort(),
    )
    for (const candidate of routes) {
      expect(candidate.kind).toBe('exact')
      expect(candidate.auth).toBe('required')
    }
    expect(route(LIBRARY_ROUTE).resource).toBeTypeOf('function')
    expect(route(LIBRARY_ROUTE).handler).toBeUndefined()
    expect(route(NOTES_ROUTE).resource).toBeTypeOf('function')
    expect(route(NOTES_ROUTE).handler).toBeUndefined()
    expect(route(NOTES_MUTATE_ROUTE).handler).toBeTypeOf('function')
    expect(route(NOTES_MUTATE_ROUTE).resource).toBeUndefined()
    expect(route(IMPORT_ROUTE).handler).toBeTypeOf('function')
    expect(route(IMPORT_ROUTE).resource).toBeUndefined()
    expect(route(AUTHOR_CONFIRM_ROUTE).handler).toBeTypeOf('function')
    expect(route(AUTHOR_CONTINUE_ROUTE).handler).toBeTypeOf('function')
    expect(route(AUTHOR_REBIND_ROUTE).handler).toBeTypeOf('function')
    expect(route(AUTHOR_GENERATE_ROUTE).handler).toBeTypeOf('function')
    expect(route(AUTHOR_REGENERATE_FIRST_ROUTE).handler).toBeTypeOf('function')
    expect(route(AUTHOR_PUBLISH_ROUTE).handler).toBeTypeOf('function')
    expect(route(AUTHOR_STYLE_ROUTE).handler).toBeTypeOf('function')
    expect(route(AUTHOR_STOP_ROUTE).handler).toBeTypeOf('function')
    expect(route(AUTHOR_STATUS_ROUTE).resource).toBeTypeOf('function')
    expect(route(AUTHOR_DRAFTS_ROUTE).resource).toBeTypeOf('function')
  })

  it('returns the unified library snapshot with no-store JSON headers', async () => {
    process.env.DSH_LEARNING_TUTOR_LIBRARY_DIR = fixtureLibrary
    install()
    const response = await route(LIBRARY_ROUTE).resource!(new Request('http://127.0.0.1' + LIBRARY_ROUTE))
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('content-type')).toMatch(/application\/json/)
    const payload = await response.json() as { courses: Array<{ id: string; lessons: unknown[] }>; version: string }
    expect(payload.courses).toHaveLength(1)
    expect(payload.courses[0]?.id).toBe('embedding-lookup')
    expect(payload.courses[0]?.lessons).toHaveLength(3)
    expect(payload.version).toMatch(/^[0-9a-f]+$/)
  })

  it('returns an empty library (not an error) when the library root is missing', async () => {
    const missing = join(tmpdir(), 'dsh-lt-missing-' + Date.now())
    process.env.DSH_LEARNING_TUTOR_LIBRARY_DIR = missing
    install()
    const response = await route(LIBRARY_ROUTE).resource!(new Request('http://127.0.0.1' + LIBRARY_ROUTE))
    expect(response.status).toBe(200)
    const payload = await response.json() as { courses: unknown[]; warnings: unknown[] }
    expect(payload.courses).toEqual([])
    expect(payload.warnings).toEqual([])
  })

  it('answers the version route from the same library', async () => {
    process.env.DSH_LEARNING_TUTOR_LIBRARY_DIR = fixtureLibrary
    install()
    const response = await route(LIBRARY_VERSION_ROUTE).resource!(new Request('http://127.0.0.1' + LIBRARY_VERSION_ROUTE))
    expect(response.status).toBe(200)
    const payload = await response.json() as { version: string }
    expect(payload.version).toMatch(/^[0-9a-f]{16}$/)
  })

  it('previews the legacy fixture and imports it only with owner confirmation', async () => {
    const libraryRoot = await makeTempRoot()
    process.env.DSH_LEARNING_TUTOR_LIBRARY_DIR = libraryRoot
    process.env.DSH_LEARNING_TUTOR_LESSONS_DIR = fixtureLegacy
    install()

    const previewResponse = await route(IMPORT_PREVIEW_ROUTE).resource!(new Request('http://127.0.0.1' + IMPORT_PREVIEW_ROUTE))
    expect(previewResponse.status).toBe(200)
    const previewPayload = await previewResponse.json() as { available: boolean; preview?: { lessonCount: number; previewToken: string } }
    expect(previewPayload.available).toBe(true)
    expect(previewPayload.preview?.lessonCount).toBe(3)
    if (previewPayload.preview === undefined) throw new Error('preview payload missing')
    const previewToken = previewPayload.preview.previewToken
    expect(previewToken).toMatch(/^[0-9a-f]{16}$/)

    const handler = route(IMPORT_ROUTE).handler!
    const missingConfirmation = await callHandler(handler, JSON.stringify({}), { principal: { kind: 'owner' } })
    expect(missingConfirmation.status).toBe(400)
    expect(missingConfirmation.json).toMatchObject({ error: 'confirmation-required' })

    const notOwner = await callHandler(handler, JSON.stringify({ confirm: true, previewToken }), { principal: { kind: 'other' } })
    expect(notOwner.status).toBe(403)

    const missingToken = await callHandler(handler, JSON.stringify({ confirm: true }), { principal: { kind: 'owner' } })
    expect(missingToken.status).toBe(400)
    expect(missingToken.json).toMatchObject({ error: 'preview-token-required' })

    const imported = await callHandler(handler, JSON.stringify({ confirm: true, previewToken }), { principal: { kind: 'owner' } })
    expect(imported.status).toBe(200)
    expect(imported.json).toMatchObject({ imported: { courseId: 'sample-course' } })
    const library = await readLibrary(libraryRoot)
    expect(library.courses.map(course => course.id)).toEqual(['sample-course'])
    expect(library.courses[0]?.lessons).toHaveLength(3)
  })

  it('refuses an unresolved profile instead of writing to a shared default library', async () => {
    delete process.env.DSH_LEARNING_TUTOR_LIBRARY_DIR
    delete process.env.DSH_HOME
    delete process.env.DSH_PROFILE
    install()
    const response = await route(LIBRARY_ROUTE).resource!(new Request('http://127.0.0.1' + LIBRARY_ROUTE))
    expect(response.status).toBe(500)
    const payload = await response.json() as { error: string }
    expect(payload.error).toBe('library-unavailable')
  })
});

describe('M1.1 author routes', () => {
  it('registers the Course Author Skill and all eight course tools through the Host registries', () => {
    const skills: Array<{ name: string; source: string; content?: string }> = []
    const toolNames: string[] = []
    install({
      skills: { register: (skill: { name: string; source: string; content?: string }) => { skills.push(skill); return () => undefined } },
      tools: { register: (tool: { name: string }) => { toolNames.push(tool.name); return () => undefined } },
    })
    expect(skills.map(skill => skill.name)).toEqual(['course-author'])
    expect(skills[0]?.source).toBe('runtime')
    expect(skills[0]?.content).toContain('# Course Author')
    expect(toolNames).toEqual([
      'course_create_draft',
      'course_get_draft',
      'course_save_outline',
      'course_claim_first_lesson',
      'course_write_first_lesson',
      'course_claim_next_lesson',
      'course_write_next_lesson',
      'course_validate_draft',
    ])
    expect(toolNames).not.toContain('course_publish_course')
    expect(toolNames).not.toContain('course_confirm_outline')
    expect(skills[0]?.content).toContain('course_claim_next_lesson')
    expect(skills[0]?.content).not.toContain('course_publish_course')
  })

  it('requires the owner for outline confirmation and sends one continuation prompt to the bound session', async () => {
    const root = await makeTempRoot()
    process.env.DSH_LEARNING_TUTOR_LIBRARY_DIR = root
    let promptCalls = 0
    const promptState: { last: { sessionId: string; text: string } | null } = { last: null }
    const sessionController: AuthorSessionController = {
      async prompt(request) {
        promptCalls += 1
        promptState.last = { sessionId: request.sessionId, text: request.content[0]?.text ?? '' }
        return { accepted: true }
      },
    }
    install({ sessionController })
    const draft = await createDraft(root, { goal: '学习 Embedding', profileName: 'test-profile', sessionId: 'bound-session' })
    const outline = {
      title: 'Embedding 入门',
      goal: '理解 Embedding 并做出一个查表例子',
      audience: '有 Python 基础的学习者',
      learnerBackground: '了解 Python 列表',
      assumptions: [],
      prerequisites: ['Python 基础'],
      outcomes: ['解释 Embedding 的用途', '实现一个查表函数'],
      teachingStrategy: '示例驱动',
      technicalEnvironment: 'Python 3.11 + NumPy',
      lessons: [
        { id: 'first', title: '先看一个向量', objective: '理解向量', keyConcepts: ['向量'], practice: '写一个坐标', checkpoint: '能解释坐标', dependsOn: [], estimatedMinutes: 15 },
        { id: 'second', title: '做查表', objective: '实现查表', keyConcepts: ['索引'], practice: '实现 lookup', checkpoint: '返回形状正确', dependsOn: ['first'], estimatedMinutes: 20 },
      ],
    }
    const saved = await saveOutline(root, { draftId: draft.draftId, expectedRevision: 0, outline })
    const handler = route(AUTHOR_CONFIRM_ROUTE).handler!

    const notOwner = await callHandler(handler, JSON.stringify({ draftId: draft.draftId, revision: saved.revision }), { principal: { kind: 'other' } })
    expect(notOwner.status).toBe(403)
    expect(promptCalls).toBe(0)

    const owner = await callHandler(handler, JSON.stringify({ draftId: draft.draftId, revision: saved.revision }), { principal: { kind: 'owner' } })
    expect(owner.status).toBe(200)
    expect(owner.json).toMatchObject({ started: true, draft: { status: 'generating_first_lesson', confirmedRevision: 1 } })
    expect(promptCalls).toBe(1)
    expect(promptState.last?.sessionId).toBe('bound-session')
    expect(promptState.last?.text).toContain(draft.draftId)
    expect(promptState.last?.text).toContain('revision: 1')

    const repeated = await callHandler(handler, JSON.stringify({ draftId: draft.draftId, revision: saved.revision }), { principal: { kind: 'owner' } })
    expect(repeated.status).toBe(200)
    expect(repeated.json).toMatchObject({ started: false })
    expect(promptCalls).toBe(1)

    const conflict = await callHandler(handler, JSON.stringify({ draftId: draft.draftId, revision: saved.revision + 1 }), { principal: { kind: 'owner' } })
    expect(conflict.status).toBe(409)
    expect(conflict.json).toMatchObject({ code: 'revision-conflict' })
  })

  it('starts a fresh course-author session from the owner goal box and reports pre-existing drafts', async () => {
    const root = await makeTempRoot()
    process.env.DSH_LEARNING_TUTOR_LIBRARY_DIR = root
    const existing = await createDraft(root, { goal: '旧草稿', profileName: 'test-profile' })
    const prompts: Array<{ sessionId: string; requestId: string; text: string }> = []
    let creates = 0
    const sessionController: AuthorSessionController = {
      async create(request) {
        creates += 1
        expect(request.agentPreset).toBe('course-author')
        return { sessionId: 'goal-session', agentPreset: 'course-author' }
      },
      async prompt(request) {
        prompts.push({ sessionId: request.sessionId, requestId: request.requestId, text: request.content[0]?.text ?? '' })
        return { accepted: true }
      },
    }
    install({ sessionController })
    const handler = route(AUTHOR_START_ROUTE).handler!

    const notOwner = await callHandler(handler, JSON.stringify({ clientRequestId: 'req-owner-1', goal: '学习 Embedding' }), { principal: { kind: 'other' } })
    expect(notOwner.status).toBe(403)
    expect(creates).toBe(0)

    const missingId = await callHandler(handler, JSON.stringify({ goal: '学习 Embedding' }), { principal: { kind: 'owner' } })
    expect(missingId.status).toBe(400)
    expect(missingId.json).toMatchObject({ code: 'invalid-client-request-id' })

    const empty = await callHandler(handler, JSON.stringify({ clientRequestId: 'req-owner-2', goal: '   ' }), { principal: { kind: 'owner' } })
    expect(empty.status).toBe(400)
    expect(empty.json).toMatchObject({ code: 'goal-required' })
    expect(creates).toBe(0)

    const response = await callHandler(handler, JSON.stringify({
      clientRequestId: 'req-goal-1',
      goal: '从零理解 Embedding',
      constraints: '教学方式：实践优先；技术语言：Python',
    }), { principal: { kind: 'owner' } })
    expect(response.status).toBe(200)
    expect(response.json).toMatchObject({
      started: true,
      sessionId: 'goal-session',
      clientRequestId: 'req-goal-1',
      duplicate: false,
      existingDraftIds: [existing.draftId],
    })
    expect(creates).toBe(1)
    expect(prompts).toHaveLength(1)
    expect(prompts[0]!.sessionId).toBe('goal-session')
    expect(prompts[0]!.requestId).toBe('course-start-req-goal-1')
    expect(prompts[0]!.text).toContain('从零理解 Embedding')
    expect(prompts[0]!.text).toContain('教学方式：实践优先')
    expect(prompts[0]!.text).toContain('course_create_draft')
    expect(prompts[0]!.text).toContain('course_save_outline')
    expect(prompts[0]!.text).toContain('不要停下来向用户提问')
  })

  it('dedupes sequential and concurrent duplicate starts and rejects goal reuse with the same clientRequestId', async () => {
    const root = await makeTempRoot()
    process.env.DSH_LEARNING_TUTOR_LIBRARY_DIR = root
    let creates = 0
    let prompts = 0
    const sessionController: AuthorSessionController = {
      async create() {
        creates += 1
        await new Promise(resolveTimer => setTimeout(resolveTimer, 15))
        return { sessionId: 'dedupe-session-' + creates, agentPreset: 'course-author' }
      },
      async prompt() { prompts += 1; return { accepted: true } },
    }
    install({ sessionController })
    const handler = route(AUTHOR_START_ROUTE).handler!
    const body = JSON.stringify({ clientRequestId: 'req-dedupe-1', goal: '从零理解 Embedding' })

    const first = await callHandler(handler, body, { principal: { kind: 'owner' } })
    expect(first.status).toBe(200)
    expect(first.json).toMatchObject({ sessionId: 'dedupe-session-1', clientRequestId: 'req-dedupe-1', duplicate: false })
    const second = await callHandler(handler, body, { principal: { kind: 'owner' } })
    expect(second.status).toBe(200)
    expect(second.json).toMatchObject({ sessionId: 'dedupe-session-1', duplicate: true })
    expect(creates).toBe(1)
    expect(prompts).toBe(1)

    const concurrentBody = JSON.stringify({ clientRequestId: 'req-dedupe-concurrent', goal: '构建 Agent 课程' })
    const [a, b] = await Promise.all([
      callHandler(handler, concurrentBody, { principal: { kind: 'owner' } }),
      callHandler(handler, concurrentBody, { principal: { kind: 'owner' } }),
    ])
    expect(a.status).toBe(200)
    expect(b.status).toBe(200)
    expect((a.json as { sessionId: string }).sessionId).toBe((b.json as { sessionId: string }).sessionId)
    expect(creates).toBe(2)
    expect(prompts).toBe(2)

    const conflict = await callHandler(handler, JSON.stringify({ clientRequestId: 'req-dedupe-1', goal: '完全不同的学习目标' }), { principal: { kind: 'owner' } })
    expect(conflict.status).toBe(409)
    expect(conflict.json).toMatchObject({ code: 'request-conflict' })
    expect(creates).toBe(2)
    expect(prompts).toBe(2)
  })

  it('scopes request dedupe to the owning profile and refuses reuse with another profile', async () => {
    const root = await makeTempRoot()
    process.env.DSH_LEARNING_TUTOR_LIBRARY_DIR = root
    let creates = 0
    const sessionController: AuthorSessionController = {
      async create() { creates += 1; return { sessionId: 'profile-session-' + creates, agentPreset: 'course-author' } },
      async prompt() { return { accepted: true } },
    }
    install({ sessionController, profileContext: { name: 'profile-a', home: '/tmp/dsh-profile-a' } })
    const body = JSON.stringify({ clientRequestId: 'req-profile-scope', goal: '同一目标' })
    const first = await callHandler(route(AUTHOR_START_ROUTE).handler!, body, { principal: { kind: 'owner' } })
    expect(first.status).toBe(200)
    expect(creates).toBe(1)

    install({ sessionController, profileContext: { name: 'profile-b', home: '/tmp/dsh-profile-b' } })
    const conflict = await callHandler(route(AUTHOR_START_ROUTE).handler!, body, { principal: { kind: 'owner' } })
    expect(conflict.status).toBe(409)
    expect(conflict.json).toMatchObject({ code: 'request-conflict' })
    expect(creates).toBe(1)
  })

  it('records a prompt delivery failure once without creating or prompting a second time on duplicate retries', async () => {
    const root = await makeTempRoot()
    process.env.DSH_LEARNING_TUTOR_LIBRARY_DIR = root
    let creates = 0
    let prompts = 0
    const sessionController: AuthorSessionController = {
      async create() { creates += 1; return { sessionId: 'orphan-session', agentPreset: 'course-author' } },
      async prompt() { prompts += 1; throw Object.assign(new Error('session composer not ready'), { code: 'session/agent-busy' }) },
    }
    install({ sessionController })
    const handler = route(AUTHOR_START_ROUTE).handler!
    const body = JSON.stringify({ clientRequestId: 'req-prompt-fail', goal: '投递失败测试' })
    const first = await callHandler(handler, body, { principal: { kind: 'owner' } })
    expect(first.status).toBe(503)
    expect(first.json).toMatchObject({ code: 'course-prompt-failed' })
    const second = await callHandler(handler, body, { principal: { kind: 'owner' } })
    expect(second.status).toBe(503)
    expect(second.json).toMatchObject({ code: 'course-prompt-failed' })
    expect(creates).toBe(1)
    expect(prompts).toBe(1)
  })

  it('keeps an ambiguous prompt delivery as unknown and never re-delivers it', async () => {
    const root = await makeTempRoot()
    process.env.DSH_LEARNING_TUTOR_LIBRARY_DIR = root
    let creates = 0
    let prompts = 0
    const sessionController: AuthorSessionController = {
      async create() { creates += 1; return { sessionId: 'unknown-delivery-session', agentPreset: 'course-author' } },
      async prompt() { prompts += 1; throw new DOMException('prompt acknowledgement timed out', 'TimeoutError') },
    }
    install({ sessionController })
    const handler = route(AUTHOR_START_ROUTE).handler!
    const body = JSON.stringify({ clientRequestId: 'req-delivery-unknown', goal: '投递结果未知测试' })
    const first = await callHandler(handler, body, { principal: { kind: 'owner' } })
    expect(first.status).toBe(200)
    expect(first.json).toMatchObject({ sessionId: 'unknown-delivery-session', clientRequestId: 'req-delivery-unknown', deliveryUnknown: true })
    const retry = await callHandler(handler, body, { principal: { kind: 'owner' } })
    expect(retry.status).toBe(200)
    expect(retry.json).toMatchObject({ sessionId: 'unknown-delivery-session', duplicate: true, deliveryUnknown: true })
    expect(creates).toBe(1)
    expect(prompts).toBe(1)
  })

  it('rejects the goal entry when the Host cannot create sessions', async () => {
    const root = await makeTempRoot()
    process.env.DSH_LEARNING_TUTOR_LIBRARY_DIR = root
    install()
    const response = await callHandler(route(AUTHOR_START_ROUTE).handler!, JSON.stringify({ clientRequestId: 'req-no-session', goal: '学习 Python' }), { principal: { kind: 'owner' } })
    expect(response.status).toBe(503)
    expect(response.json).toMatchObject({ code: 'session-create-unavailable' })
  })

  it('serves a small draft-status payload and a draft-only snapshot without formal courses', async () => {
    const root = await makeTempRoot()
    process.env.DSH_LEARNING_TUTOR_LIBRARY_DIR = root
    install()
    const before = await (await route(AUTHOR_STATUS_ROUTE).resource!(new Request('http://127.0.0.1' + AUTHOR_STATUS_ROUTE))).json() as { version: string; drafts: unknown[] }
    expect(before.drafts).toEqual([])
    const draft = await createDraft(root, { goal: '状态轮询测试', profileName: 'test-profile' })
    const saved = await saveOutline(root, { draftId: draft.draftId, expectedRevision: 0, outline: {
      title: '轮询测试', goal: '测试草稿状态', audience: '测试者', learnerBackground: '基础', assumptions: [],
      prerequisites: ['Python'], outcomes: ['完成状态测试'], teachingStrategy: '示例驱动', technicalEnvironment: 'Python 3',
      lessons: [{ id: 'only-lesson', title: '唯一一课', objective: '验证状态', keyConcepts: ['状态'], practice: '确认按钮', checkpoint: '看到更新', dependsOn: [], estimatedMinutes: 10 }],
    } })
    const statusResponse = await route(AUTHOR_STATUS_ROUTE).resource!(new Request('http://127.0.0.1' + AUTHOR_STATUS_ROUTE))
    expect(statusResponse.status).toBe(200)
    const status = await statusResponse.json() as { version: string; drafts: Array<Record<string, unknown>> }
    expect(status.version).not.toBe(before.version)
    expect(status.drafts[0]).toMatchObject({ draftId: draft.draftId, status: 'outline_draft', revision: saved.revision })
    expect(status.drafts[0]).not.toHaveProperty('outline')
    const snapshotResponse = await route(AUTHOR_DRAFTS_ROUTE).resource!(new Request('http://127.0.0.1' + AUTHOR_DRAFTS_ROUTE))
    expect(snapshotResponse.status).toBe(200)
    const snapshot = await snapshotResponse.json() as { drafts: unknown[]; draftCourses: unknown[] }
    expect(snapshot.drafts).toHaveLength(1)
    expect(snapshot.draftCourses).toEqual([])
  })

  it('requires an explicit owner rebind and uses sessionController.create only for that route', async () => {
    const root = await makeTempRoot()
    process.env.DSH_LEARNING_TUTOR_LIBRARY_DIR = root
    let creates = 0
    let prompts = 0
    const sessionController: AuthorSessionController = {
      async prompt() { prompts += 1; return { accepted: true } },
      async create(request) {
        creates += 1
        expect(request.agentPreset).toBe('course-author')
        return { sessionId: 'replacement-session', agentPreset: 'course-author' }
      },
    }
    install({ sessionController })
    const draft = await createDraft(root, { goal: '恢复测试', profileName: 'test-profile', sessionId: 'lost-session' })
    const saved = await saveOutline(root, { draftId: draft.draftId, expectedRevision: 0, outline: {
      title: '恢复测试', goal: '恢复草稿', audience: '测试者', learnerBackground: '基础', assumptions: [],
      prerequisites: [], outcomes: ['看到恢复入口'], teachingStrategy: '示例驱动', technicalEnvironment: 'Python 3',
      lessons: [{ id: 'only-lesson', title: '唯一一课', objective: '验证恢复', keyConcepts: ['恢复'], practice: '创建新会话', checkpoint: '继续生成', dependsOn: [], estimatedMinutes: 10 }],
    } })
    await confirmOutline(root, draft.draftId, saved.revision)
    const handler = route(AUTHOR_REBIND_ROUTE).handler!

    const notOwner = await callHandler(handler, JSON.stringify({ draftId: draft.draftId, revision: saved.revision, confirm: true }), { principal: { kind: 'other' } })
    expect(notOwner.status).toBe(403)
    const noConfirm = await callHandler(handler, JSON.stringify({ draftId: draft.draftId, revision: saved.revision }), { principal: { kind: 'owner' } })
    expect(noConfirm.status).toBe(400)
    expect(noConfirm.json).toMatchObject({ error: 'confirmation-required' })
    expect(creates).toBe(0)

    const response = await callHandler(handler, JSON.stringify({ draftId: draft.draftId, revision: saved.revision, confirm: true }), { principal: { kind: 'owner' } })
    expect(response.status).toBe(200)
    expect(response.json).toMatchObject({ started: true, sessionId: 'replacement-session', draft: { status: 'generating_first_lesson' } })
    expect(creates).toBe(1)
    expect(prompts).toBe(1)
    const { readDraft } = await import('../../src/host/author.js')
    expect((await readDraft(root, draft.draftId)).draft.sessionId).toBe('replacement-session')
  })

})
