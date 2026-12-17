/**
 * DSH-native Course Author contribution: one runtime Skill plus seven narrow
 * course_* tools. Confirmation, starting remaining lessons and the final save
 * into the library are owner-only Host routes and intentionally absent here.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type {
  CourseDraftView,
  CourseOutline,
  CourseSource,
  LessonExampleFile,
  LessonHandoff,
} from '../shared/types.js'
import { COURSE_AUTHOR_PROMPT_VERSION, COURSE_AUTHOR_SKILL_NAME } from '../shared/constants.js'
import {
  AuthorError,
  claimFirstLesson,
  claimNextLesson,
  createDraft,
  draftView,
  inspectDraftQuality,
  normalizeOutline,
  readDraft,
  saveOutline,
  writeFirstLesson,
  writeNextLesson,
} from './author.js'

export const COURSE_AUTHOR_SKILL_DESCRIPTION = 'Design a practical, personalized programming course from a learner goal. Use when the user asks for a course, curriculum or structured learning path that needs an outline and lessons; not for a one-off technical question. Load it before creating a course draft.'
export const COURSE_AUTHOR_SKILL_WHEN_TO_USE = '用户明确想系统学习一个主题、设计一门课程/教程/学习路线，或需要按学习目标安排多课内容时。普通知识问答、单段代码或排错不使用。'

export const COURSE_AUTHOR_TOOL_NAMES = [
  'course_create_draft',
  'course_get_draft',
  'course_save_outline',
  'course_claim_first_lesson',
  'course_write_first_lesson',
  'course_claim_next_lesson',
  'course_write_next_lesson',
  'course_validate_draft',
] as const

export interface CourseAuthorRegistrationContext {
  tools: {
    register: (tool: CourseAuthorToolDefinition) => () => void
  }
  skills: {
    register: (skill: CourseAuthorSkillDefinition) => () => void
  }
}

interface CourseAuthorToolDefinition {
  name: string
  description: string
  parameters: Record<string, unknown>
  output: {
    schema: Record<string, unknown>
    render: (args: unknown, value: unknown) => Array<{ type: 'text'; text: string }>
  }
  execute: (args: unknown, exec: CourseAuthorToolRunContext) => Promise<unknown>
}

interface CourseAuthorSkillDefinition {
  name: string
  description: string
  whenToUse: string
  source: string
  content: string
  invocation: { modelInvocable: boolean; userInvocable: boolean }
}

interface CourseAuthorToolRunContext {
  agent?: { id?: string }
  callId?: string
  signal?: AbortSignal
}

const SKILL_PATH = fileURLToPath(new URL('../../skills/course-author/SKILL.md', import.meta.url))

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function requireString(args: Record<string, unknown>, key: string): string {
  const value = args[key]
  if (typeof value !== 'string' || value.trim() === '') throw new AuthorError('invalid-arguments', `${key} must be a non-empty string`)
  return value.trim()
}

function requireRevision(args: Record<string, unknown>): number {
  const value = args.expectedRevision
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new AuthorError('invalid-arguments', 'expectedRevision must be a non-negative integer')
  }
  return value
}

const stringArraySchema = { type: 'array', items: { type: 'string' } }

const outlineSchema = {
  type: 'object',
  additionalProperties: true,
  properties: {
    title: { type: 'string' },
    goal: { type: 'string' },
    audience: { type: 'string' },
    learnerBackground: { type: 'string' },
    assumptions: stringArraySchema,
    prerequisites: stringArraySchema,
    outcomes: stringArraySchema,
    teachingStrategy: { type: 'string' },
    technicalEnvironment: { type: 'string' },
    finalOutcome: { type: 'string' },
    totalEstimatedMinutes: { type: 'number' },
    lessons: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: true,
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          objective: { type: 'string' },
          keyConcepts: stringArraySchema,
          practice: { type: 'string' },
          checkpoint: { type: 'string' },
          dependsOn: stringArraySchema,
          estimatedMinutes: { type: 'number' },
        },
        required: ['id', 'title', 'objective', 'keyConcepts', 'practice', 'checkpoint', 'dependsOn', 'estimatedMinutes'],
      },
    },
  },
  required: ['title', 'goal', 'audience', 'learnerBackground', 'assumptions', 'prerequisites', 'outcomes', 'teachingStrategy', 'technicalEnvironment', 'lessons'],
}

const sourcesSchema = {
  type: 'array',
  items: {
    type: 'object',
    additionalProperties: true,
    properties: {
      title: { type: 'string' },
      url: { type: 'string' },
      version: { type: 'string' },
      checkedAt: { type: 'string' },
      note: { type: 'string' },
    },
    required: ['url'],
  },
}

const handoffSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    lessonId: { type: 'string' },
    title: { type: 'string' },
    taught: stringArraySchema,
    terms: {
      type: 'array',
      items: { type: 'object', additionalProperties: true, properties: { term: { type: 'string' }, meaning: { type: 'string' } }, required: ['term', 'meaning'] },
    },
    functions: {
      type: 'array',
      items: { type: 'object', additionalProperties: true, properties: { name: { type: 'string' }, signature: { type: 'string' }, purpose: { type: 'string' } }, required: ['name', 'signature', 'purpose'] },
    },
    variables: {
      type: 'array',
      items: { type: 'object', additionalProperties: true, properties: { name: { type: 'string' }, meaning: { type: 'string' } }, required: ['name', 'meaning'] },
    },
    exampleFiles: stringArraySchema,
    exercises: stringArraySchema,
    reusableForNext: stringArraySchema,
    nextPrerequisites: stringArraySchema,
    exampleLimitations: { ...stringArraySchema, description: 'Limits/scope of the examples; omit when not useful.' },
    continuityNotes: { ...stringArraySchema, description: 'What the next lesson should keep or deliberately change.' },
    notYetTaught: { ...stringArraySchema, description: 'Key knowledge not covered yet.' },
  },
  required: ['lessonId', 'title', 'taught', 'terms', 'functions', 'variables', 'exampleFiles', 'exercises', 'reusableForNext', 'nextPrerequisites'],
}

function textRender(_args: unknown, value: unknown): Array<{ type: 'text'; text: string }> {
  return [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }]
}

/** Compact draft view for tools: no timing metrics or source bookkeeping. */
function courseDraftToolView(view: CourseDraftView): Record<string, unknown> {
  return {
    draftId: view.draftId,
    status: view.status,
    revision: view.revision,
    confirmedRevision: view.confirmedRevision,
    title: view.title,
    goal: view.goal,
    outline: view.outline,
    firstLesson: view.firstLesson,
    generatedLessons: view.generatedLessons,
    lessonStates: view.lessonStates,
    styleNotes: view.styleNotes,
    totalLessons: view.totalLessons,
    previewLessonKey: view.previewLessonKey,
    canContinue: view.canContinue,
    canGenerateRemaining: view.canGenerateRemaining,
    canPublish: view.canPublish,
    phase: view.phase,
    publishedCourseId: view.publishedCourseId,
    lastError: view.lastError,
  }
}

function tool(name: string, description: string, parameters: Record<string, unknown>, execute: CourseAuthorToolDefinition['execute']): CourseAuthorToolDefinition {
  return {
    name,
    description,
    parameters: { type: 'object', additionalProperties: false, ...parameters },
    output: { schema: { type: 'object' }, render: textRender },
    execute,
  }
}

/** Read the versioned Skill asset from the installed package. */
export function readCourseAuthorSkill(): CourseAuthorSkillDefinition {
  return {
    name: COURSE_AUTHOR_SKILL_NAME,
    description: COURSE_AUTHOR_SKILL_DESCRIPTION,
    whenToUse: COURSE_AUTHOR_SKILL_WHEN_TO_USE,
    source: 'runtime',
    content: readFileSync(SKILL_PATH, 'utf8'),
    invocation: { modelInvocable: true, userInvocable: true },
  }
}

/**
 * Register the Skill and tools in the calling Cordis context. The returned
 * disposer removes every registration; the caller owns it via ctx.effect.
 */
export function registerCourseAuthor(ctx: CourseAuthorRegistrationContext, options: { libraryRoot: () => string; profileName: () => string }): () => void {
  const disposers: Array<() => void> = []
  try {
    disposers.push(ctx.skills.register(readCourseAuthorSkill()))

    disposers.push(ctx.tools.register(tool(
      'course_create_draft',
      'Create a course draft from the learner goal. Returns draftId and revision; call course_save_outline next. Pass known background/constraints; do not interrogate.',
      {
        properties: {
          goal: { type: 'string', description: 'The learning goal in the learner\'s own context.' },
          learnerBackground: { type: 'string', description: 'Known relevant foundation, level or experience.' },
          constraints: { type: 'string', description: 'Time, depth, technical stack, environment or scope constraints.' },
          assumptions: { type: 'array', items: { type: 'string' }, description: 'Assumptions to use when the learner did not answer.' },
        },
        required: ['goal'],
      },
      async (rawArgs, exec) => {
        const args = asRecord(rawArgs)
        const draft = await createDraft(options.libraryRoot(), {
          goal: requireString(args, 'goal'),
          learnerBackground: typeof args.learnerBackground === 'string' ? args.learnerBackground : '',
          constraints: typeof args.constraints === 'string' ? args.constraints : '',
          assumptions: Array.isArray(args.assumptions) ? args.assumptions.filter((item): item is string => typeof item === 'string') : [],
          profileName: options.profileName(),
          ...(exec.agent?.id === undefined ? {} : { sessionId: exec.agent.id }),
          ...(typeof exec.callId === 'string' ? { requestId: exec.callId } : {}),
        })
        return {
          draftId: draft.draftId,
          revision: draft.revision,
          status: draft.status,
        }
      },
    )))

    disposers.push(ctx.tools.register(tool(
      'course_get_draft',
      'Read current draft state and outline. Use before editing an outline or inspecting status; not needed in the normal confirmation → claim path. No lesson Markdown is returned.',
      { properties: { draftId: { type: 'string' } }, required: ['draftId'] },
      async (rawArgs) => {
        const args = asRecord(rawArgs)
        const { draft } = await readDraft(options.libraryRoot(), requireString(args, 'draftId'))
        return courseDraftToolView(draftView(draft))
      },
    )))

    disposers.push(ctx.tools.register(tool(
      'course_save_outline',
      'Save a full outline for an existing draft. Increments revision and invalidates earlier confirmation. No lesson prose. More than 10 lessons needs lessonCountConfirmed: true.',
      {
        properties: {
          draftId: { type: 'string' },
          expectedRevision: { type: 'number', description: 'The revision returned by course_create_draft or course_get_draft.' },
          outline: { ...outlineSchema, description: 'Full course outline. Include realistic practice and a checkpoint for every lesson; dependsOn only points to earlier lessons.' },
          sources: { ...sourcesSchema, description: 'Only real sources actually consulted, with URL, version when relevant and checkedAt.' },
          lessonCountConfirmed: { type: 'boolean', description: 'Set true only after the user explicitly agreed to more than 10 lessons.' },
        },
        required: ['draftId', 'expectedRevision', 'outline'],
      },
      async (rawArgs) => {
        const args = asRecord(rawArgs)
        const draft = await saveOutline(options.libraryRoot(), {
          draftId: requireString(args, 'draftId'),
          expectedRevision: requireRevision(args),
          outline: args.outline,
          ...(args.sources === undefined ? {} : { sources: args.sources }),
          ...(args.lessonCountConfirmed === true ? { lessonCountConfirmed: true } : {}),
        })
        const view = draftView(draft)
        return {
          draftId: view.draftId,
          revision: view.revision,
          status: view.status,
          title: view.title,
          lessonCount: view.outline?.lessons.length ?? 0,
        }
      },
    )))

    disposers.push(ctx.tools.register(tool(
      'course_claim_first_lesson',
      'Activate the single first-lesson attempt using the follow-up requestId. Returns the current outline and lesson target. Only the latest requestId is accepted; stale IDs are rejected. Idempotent for the same request.',
      {
        properties: {
          draftId: { type: 'string' },
          expectedRevision: { type: 'number' },
          requestId: { type: 'string', description: 'The requestId from the follow-up message; if you are resuming manually, a new unique non-empty string.' },
        },
        required: ['draftId', 'expectedRevision', 'requestId'],
      },
      async (rawArgs) => {
        const args = asRecord(rawArgs)
        const { draft, attemptId } = await claimFirstLesson(options.libraryRoot(), {
          draftId: requireString(args, 'draftId'),
          expectedRevision: requireRevision(args),
          requestId: requireString(args, 'requestId'),
        })
        const view = draftView(draft)
        const first = view.outline?.lessons[0]
        if (first === undefined) throw new AuthorError('outline-missing', 'the draft has no outline')
        return {
          draftId: view.draftId,
          revision: view.revision,
          status: view.status,
          attemptId,
          lessonId: first.id,
          lessonTitle: first.title,
          outline: view.outline,
        }
      },
    )))

    disposers.push(ctx.tools.register(tool(
      'course_write_first_lesson',
      'Validate and save the first lesson for the active attempt. Supplies Markdown, optional examples and handoff. Invalid content writes nothing and returns issues. Never claim code was run.',
      {
        properties: {
          draftId: { type: 'string' },
          expectedRevision: { type: 'number' },
          attemptId: { type: 'string' },
          lessonId: { type: 'string', description: 'Must equal the first lesson id from the confirmed outline.' },
          content: { type: 'string', description: 'Complete README.md for the first lesson. No placeholders. Include a heading, sections, an example, practice, answer in details and a checkpoint.' },
          examples: {
            type: 'array',
            items: { type: 'object', additionalProperties: false, properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] },
            description: 'Optional reference code files. path is relative to the lesson directory and must be under examples/.',
          },
          handoff: handoffSchema,
          sources: sourcesSchema,
        },
        required: ['draftId', 'expectedRevision', 'attemptId', 'lessonId', 'content', 'handoff'],
      },
      async (rawArgs) => {
        const args = asRecord(rawArgs)
        const draft = await writeFirstLesson(options.libraryRoot(), {
          draftId: requireString(args, 'draftId'),
          expectedRevision: requireRevision(args),
          attemptId: requireString(args, 'attemptId'),
          lessonId: requireString(args, 'lessonId'),
          content: requireString(args, 'content'),
          ...(args.examples === undefined ? {} : { examples: args.examples }),
          handoff: args.handoff,
          ...(args.sources === undefined ? {} : { sources: args.sources }),
        })
        const view = draftView(draft)
        return {
          draftId: view.draftId,
          revision: view.revision,
          status: view.status,
          previewLessonKey: view.previewLessonKey,
          validation: { structural: true, staticContent: true, runtime: 'not-run' },
        }
      },
    )))

    disposers.push(ctx.tools.register(tool(
      'course_claim_next_lesson',
      'Claim the next remaining lesson (after the first) for the active owner-requested remaining run. Returns the current outline, the single next lesson target, attemptId and the relevant previous handoffs. Only the latest requestId is accepted; idempotent for the same request. Never call this for the first lesson.',
      {
        properties: {
          draftId: { type: 'string' },
          expectedRevision: { type: 'number' },
          requestId: { type: 'string', description: 'The requestId from the remaining-lessons follow-up message; if you are resuming manually, a new unique non-empty string.' },
        },
        required: ['draftId', 'expectedRevision', 'requestId'],
      },
      async (rawArgs) => {
        const args = asRecord(rawArgs)
        const { draft, attemptId, lesson, index, handoffs } = await claimNextLesson(options.libraryRoot(), {
          draftId: requireString(args, 'draftId'),
          expectedRevision: requireRevision(args),
          requestId: requireString(args, 'requestId'),
        })
        const view = draftView(draft)
        return {
          draftId: view.draftId,
          revision: view.revision,
          status: view.status,
          attemptId,
          lessonId: lesson.id,
          lessonTitle: lesson.title,
          lessonNumber: index + 1,
          totalLessons: view.totalLessons,
          completedLessonIds: view.generatedLessons.map(item => item.lessonId),
          lesson,
          outline: view.outline,
          styleNotes: view.styleNotes,
          handoffs,
        }
      },
    )))

    disposers.push(ctx.tools.register(tool(
      'course_write_next_lesson',
      'Validate and save the single next remaining lesson returned by course_claim_next_lesson. Supplies Markdown, optional examples and handoff. Invalid content writes nothing and returns issues; an invalid attempt stays retryable. Never claim code was run.',
      {
        properties: {
          draftId: { type: 'string' },
          expectedRevision: { type: 'number' },
          attemptId: { type: 'string' },
          lessonId: { type: 'string', description: 'Must equal the next lesson id returned by course_claim_next_lesson.' },
          content: { type: 'string', description: 'Complete README.md for this lesson only. No placeholders. Include a heading, sections, an example, practice, answer in details and a checkpoint.' },
          examples: {
            type: 'array',
            items: { type: 'object', additionalProperties: false, properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] },
            description: 'Optional reference code files. path is relative to the lesson directory and must be under examples/.',
          },
          handoff: handoffSchema,
          sources: sourcesSchema,
        },
        required: ['draftId', 'expectedRevision', 'attemptId', 'lessonId', 'content', 'handoff'],
      },
      async (rawArgs) => {
        const args = asRecord(rawArgs)
        const draft = await writeNextLesson(options.libraryRoot(), {
          draftId: requireString(args, 'draftId'),
          expectedRevision: requireRevision(args),
          attemptId: requireString(args, 'attemptId'),
          lessonId: requireString(args, 'lessonId'),
          content: requireString(args, 'content'),
          ...(args.examples === undefined ? {} : { examples: args.examples }),
          handoff: args.handoff,
          ...(args.sources === undefined ? {} : { sources: args.sources }),
        })
        const view = draftView(draft)
        return {
          draftId: view.draftId,
          revision: view.revision,
          status: view.status,
          attemptId: draft.generation?.attemptId ?? null,
          generatedLessonCount: view.generatedLessons.length,
          totalLessons: view.totalLessons,
          allLessonsGenerated: view.status === 'course_review',
          validation: { structural: true, staticContent: true, runtime: 'not-run' },
          nextAction: view.status === 'course_review'
            ? 'All lessons are generated. Stop here; the owner reviews and saves the draft from the plugin.'
            : 'Call course_claim_next_lesson with the same draftId, revision and requestId to get the next lesson.',
        }
      },
    )))

    disposers.push(ctx.tools.register(tool(
      'course_validate_draft',
      'Read-only deterministic quality inspection of the current draft: G0 structure/safety, G1 teaching completeness, G2 static technical consistency, G3 cross-lesson continuity and G4 readiness to save. Returns issues only, not lesson prose. Never claims code was run or independently reviewed. Call after finishing a lesson or the whole draft when useful; it cannot confirm, continue, stop or publish.',
      { properties: { draftId: { type: 'string' } }, required: ['draftId'] },
      async (rawArgs) => {
        const args = asRecord(rawArgs)
        return inspectDraftQuality(options.libraryRoot(), requireString(args, 'draftId'))
      },
    )))

    return () => {
      for (const dispose of disposers.reverse()) {
        try {
          dispose()
        } catch {
          // Best effort during plugin teardown.
        }
      }
    }
  } catch (error) {
    for (const dispose of disposers.reverse()) {
      try {
        dispose()
      } catch {
        // Best effort during partial registration failure.
      }
    }
    throw error
  }
}

/** Pure helper for tests and future tooling: normalized outline or explicit issues. */
export function inspectOutline(raw: unknown, lessonCountConfirmed = false): { outline: CourseOutline | null; issues: string[] } {
  return normalizeOutline(raw, { lessonCountConfirmed })
}

/** Keep these imports referenced for consumers that build tool payloads. */
export type CourseAuthorPayload = {
  outline?: CourseOutline
  sources?: CourseSource[]
  examples?: LessonExampleFile[]
  handoff?: LessonHandoff
}

export { COURSE_AUTHOR_PROMPT_VERSION }
