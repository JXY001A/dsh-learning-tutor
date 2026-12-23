/**
 * The unified learning library reader.
 *
 * Default root: $DSH_HOME/data/learning-tutor/<profileName>/
 * It can be overridden with DSH_LEARNING_TUTOR_LIBRARY_DIR for development and
 * tests. Course packs live at courses/<courseId>/ and are validated one at a
 * time so a broken course never hides the rest of the library.
 */
import { createHash } from 'node:crypto'
import { readdir, stat } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import type { LibrarySnapshot, LibraryWarning } from '../shared/types.js'
import { loadLibraryCourse } from './course-pack.js'
import { displayPath } from './lessons.js'

/** Test and development override. Production uses the profile-scoped path. */
export const LIBRARY_DIR_ENV = 'DSH_LEARNING_TUTOR_LIBRARY_DIR'

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Facts the DSH profile launcher gives the Host (ctx.profileContext). */
export interface ProfileLocation {
  name?: string
  home?: string
}

export class LibraryLocationError extends Error {
  readonly code: 'library-profile-unresolved' | 'library-profile-invalid' | 'library-home-invalid'
  constructor(code: LibraryLocationError['code'], message: string) {
    super(message)
    this.name = 'LibraryLocationError'
    this.code = code
  }
}

const PROFILE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/

function profileHome(profile: ProfileLocation | undefined, env: NodeJS.ProcessEnv): { name: string; home: string } {
  const name = (profile?.name ?? env.DSH_PROFILE ?? '').trim()
  const home = (profile?.home ?? env.DSH_HOME ?? '').trim()
  if (name === '' || home === '') {
    throw new LibraryLocationError(
      'library-profile-unresolved',
      'DSH profile facts are unavailable (ctx.profileContext, DSH_PROFILE and DSH_HOME); refusing to guess a shared default library',
    )
  }
  if (name === '.' || name === '..' || !PROFILE_NAME_RE.test(name) || name.includes('..')) {
    throw new LibraryLocationError('library-profile-invalid', 'DSH profile name cannot be used as a library directory segment: ' + JSON.stringify(name))
  }
  if (!isAbsolute(home)) {
    throw new LibraryLocationError('library-home-invalid', 'DSH home must be an absolute path')
  }
  return { name, home }
}

/**
 * Resolve the default unified library root (D1).
 *
 * Prefer the Host-provided ctx.profileContext. Only fall back to the launcher
 * environment when both DSH_PROFILE and DSH_HOME are present. There is no
 * shared "default" profile: unknown profile facts are a hard error.
 * DSH_LEARNING_TUTOR_LIBRARY_DIR remains the explicit development/test override.
 */
export function resolveLibraryRoot(profileContext?: ProfileLocation, env: NodeJS.ProcessEnv = process.env): string {
  const override = env[LIBRARY_DIR_ENV]?.trim()
  if (override !== undefined && override !== '') return override
  const profile = profileHome(profileContext, env)
  return join(profile.home, 'data', 'learning-tutor', profile.name)
}

/** Content fingerprint from path, size and mtime only (no file contents). */
export async function libraryVersion(root: string = resolveLibraryRoot()): Promise<string> {
  const hash = createHash('sha1').update('learning-tutor-library-v1\0')
  const walk = async (directory: string, relative: string): Promise<void> => {
    let entries
    try {
      entries = await readdir(directory, { withFileTypes: true })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
      throw error
    }
    entries.sort((left, right) => left.name.localeCompare(right.name, 'en'))
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue
      const child = join(directory, entry.name)
      const childRelative = relative === '' ? entry.name : relative + '/' + entry.name
      if (entry.isDirectory()) {
        hash.update('d\0' + childRelative + '\0')
        await walk(child, childRelative)
      } else if (entry.isFile()) {
        try {
          const info = await stat(child)
          hash.update('f\0' + childRelative + '\0' + info.size + '\0' + info.mtimeMs + '\0')
        } catch {
          // A file disappearing mid-scan changes the directory listing on the next scan.
        }
      }
    }
  }
  await walk(join(root, 'courses'), '')
  return hash.digest('hex').slice(0, 16)
}

/** Read and validate every course directory under the library root. */
export async function readLibrary(root: string = resolveLibraryRoot()): Promise<LibrarySnapshot> {
  const warnings: LibraryWarning[] = []
  const coursesDirectory = join(root, 'courses')
  let entries: Array<{ name: string; isDirectory(): boolean; isFile(): boolean }> = []
  try {
    entries = await readdir(coursesDirectory, { withFileTypes: true })
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code !== 'ENOENT') warnings.push({ scope: 'library', message: messageOf(error) })
  }
  const courseEntries = entries
    .filter(entry => entry.isDirectory() && !entry.name.startsWith('.'))
    .sort((left, right) => left.name.localeCompare(right.name, 'en'))
  const courses = []
  for (const entry of courseEntries) {
    const loaded = await loadLibraryCourse(join(coursesDirectory, entry.name), entry.name)
    if (loaded.course !== null) {
      courses.push(loaded.course)
      for (const warning of loaded.warnings) {
        const lessonMatch = /^lessons\/([^/]+)\//.exec(warning.path)
        warnings.push({
          scope: 'lesson',
          courseId: entry.name,
          ...(lessonMatch === null ? {} : { lessonId: lessonMatch[1] }),
          message: warning.path + ': ' + warning.message,
        })
      }
    } else {
      for (const problem of loaded.issues) {
        warnings.push({ scope: 'course', courseId: entry.name, message: problem.path + ': ' + problem.message })
      }
    }
  }
  return {
    source: displayPath(root),
    fetchedAt: new Date().toISOString(),
    version: await libraryVersion(root),
    courses,
    warnings,
  }
}