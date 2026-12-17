# Changelog

## M1.3 — accepted (2026-12-17)

- **Core acceptance passed on real DSH Desktop** with `deepseek-flash`: five consecutive tutor turns in one dedicated per-course `learning-tutor` session. First turn input context **11,152 tokens** with `cacheRead=0`, down from the M1.2 baseline **131,469** (**−91.52%**, meeting <30,000 and ≥70% targets); later turns reused the same session (cacheRead 12,032 → 16,128) for follow-up and code questions. See `m1.3-final-acceptance/`.
- Course Author and Learning Tutor contexts are separated: learning questions no longer run in the course-author/main session; tutor has its own preset (persona/time-context/compaction only), session mapping, history and streaming binding. Per-course mapping is scoped by hashed profile key + stable course ID; one tutor session is created lazily only on the first real send, shared by full-width and right-sidebar entries, and restored on revisit.
- Added budgeted local context builder: user question and explicit selection are preserved (explicit over-limit errors, never silent truncation); Markdown gets owning paragraph, heading and adjacent paragraphs; code gets filename, language, actual line numbers, enclosing function signature/body and variable definitions; plain questions use only the active section or a bounded code excerpt. No full lesson/code/handoff/authoring history injection.
- Tuned generation prompts in Skill v4 (`course-author-m1.3-v4`): inline teaching-consistency self-check, compact handoff and shorter final replies. No automatic per-lesson worker or independent review Agent.
- Stop safety: only a plugin-owned, claimed generation whose latest durable user turn carries this plugin's requestId may call session-level cancel; shared/unknown/other-task turns fall back to pause-only and report honestly. Stale requestId/attemptId rejection retained.
- Build diagnostics: plugin version, shared Host/Client build ID, protocol version and hashed profile key behind a technical details entry.
- Fixed two real renderer-freeze defects: do not attach a tutor session merely on course open; break the `retain → session-list update → restore effect → retain` feedback loop with a ref-only list check and in-flight attach dedupe; stabilize observable subscriptions and wait for session readiness/plain input phase before sending.
- Tests: **18 files / 106 tests**; `npm run check` passes. Real acceptance build `4f46874-dirty-ce37cb6d` contains the same final code; screenshots and raw usage are in `m1.3-final-acceptance/`. Merged locally to main; no push, tag or publish.
- Follow-up validation before community release (not claimed complete): real cross-course/cross-profile isolation, real cancel and send-failure recovery, preset/global tool permission restrictions, long-course generation efficiency, Skill v4 real teaching quality, and full light/dark visual acceptance.

## Unreleased — M1.2 real DSH Desktop acceptance

- Real `course-author` preset session generated a complete three-lesson Embedding course with `deepseek-flash`; owner UI confirmed outline, stored natural-language style feedback, stopped/resumed remaining generation, previewed, saved into `courses/embedding-numpy`, and read all lessons/code/split/tutor Q&A in light and dark themes.
- Skill v3 retry wording unified (first submission plus at most two automatic fixes; stop on limit/stop/conflicts); Client keeps polling during transient `needs_retry` automatic fixes. Commit `8853cea`.
- Real session usage captured from DSH logs: normal generation 14 model requests / 853,260 cumulative tokens; stop experiment added 301,355 tokens because the in-flight model call was not cancellable; per-request input context grew across lessons. See `m1.2-real-acceptance/context-analysis.md`.
- Host G0–G4 passed on the real draft; reference code externally ran successfully (30/30 additional assertions). Manual review found one local wording error about cosine distance direction and one editorial clarity issue in the generated course; artifacts retained unedited for review.

## Unreleased — M1.2 course author full draft and library save

- Added `course_claim_next_lesson` / `course_write_next_lesson`: after the first-lesson preview, the owner can request the remaining outline lessons; the Agent claims and writes exactly one next lesson at a time, receiving the outline target and handoffs of direct dependencies plus the previous lesson.
- Every later lesson passes the same Course Pack structure and static content checks before an atomic per-lesson write. Invalid submissions write nothing and stay retryable with the same attempt; completed lessons survive failures, retries and session rebinds.
- Draft status/views now expose per-lesson progress, `generating_remaining`, `course_review` and `published`. The Reader preview covers all generated lessons of the current revision.
- Added owner-only `POST /dsh-learning-tutor/author/generate-remaining`. `/author/continue` and `/author/rebind` now resume whichever phase (first lesson or remaining lessons) is unfinished; old requestIds/attempts are rejected.
- Added owner-only `POST /dsh-learning-tutor/author/publish` with explicit `confirm: true`: it re-reads and strictly revalidates every lesson file, builds Course Pack v1 with `generated` provenance, stages and strictly loads it, then atomically renames into `courses/<courseId>/`. Existing courses are never overwritten (unique suffix), failures keep the `course_review` draft and leave `courses/` untouched.
- Owner-only `POST /author/style` stores natural-language feedback as a course-level `styleNotes` contract without changing revision/confirmation; remaining-lesson prompts and claim results carry it. Owner-only `POST /author/stop` pauses an active run and invalidates its request/attempt; `continue` resumes from the next unfinished lesson.
- Host-enforced retry budget: initial invalid submission plus at most two automatic resubmissions per lesson; further submissions return `retry-limit-reached` until the owner explicitly retries.
- Per-lesson Host-derived states (pending / generating / validated / failed) in the draft UI; `paused` state and localized stop/style controls.
- Read-only `course_validate_draft` tool and `inspectDraftQuality` provide deterministic G0–G4 reports. `metrics.lessonMetrics` records observable markdown/handoff/example bytes, attempts and duration; model/token/call fields stay null because DSH does not expose them to tool context.
- Course Author Skill updated to M1.2 v3 (existing v2 retained under docs/m1.1-supplement/prompt-versions/v2); the Agent still has no confirm/continue/stop/style/publish tool.
- Tests now 16 files / 92 tests, including ordered remaining generation, invalid-submission isolation, stale attempts, Host retry budget, style contract injection, stop/resume, quality report, per-lesson telemetry, strict publish, tamper rejection, slug collision, owner-only routes and the full draft UI flow (including style feedback and stop control). `npm run check` passes.
- M1.1 was merged to local main; evidence docs were sanitized (personal path and real session ids replaced) in a follow-up commit. Verified by automated tests/build only in this round; real-host M1.2 multi-lesson generation, save acceptance, token measurement and UI screenshots remain pending.

## Unreleased — M0 unified library

- Classified library-load failures into auth / route / profile / filesystem / server / network / parse, with accurate per-category hints and sanitized technical detail (HTTP status + code + message).
- Real Desktop validation found and fixed the stale-Host case after an in-place build (old `/lessons.json` 401, new `/library.json` 404 while an old Host stayed loaded). Reloading the plugin row (or restarting DSH) applies the build; the 404 hint now explains this. The Desktop path resolves `~/.dsh/data/learning-tutor/desktop` via `ctx.profileContext` and shows the empty state.
- Tests now 12 files / 64 tests.

- Added Course Pack v1 (`course.json`) validation and bounded file loading: safe lesson IDs, relative paths, examples, `dependsOn`, `deliverables`, `technicalContext` and `provenance`.
- Replaced the fixed Desktop reader source with `$DSH_HOME/data/learning-tutor/<profileName>/courses/` (override: `DSH_LEARNING_TUTOR_LIBRARY_DIR`); a broken course is isolated as a warning.
- Added authenticated library, library-version, legacy-preview routes and an owner-confirmed POST copy-import route. Legacy imports go through staging and never modify the source directory.
- Reader now reads variable-length, multi-language courses; the catalog became a minimal library home with an explicit legacy import preview.
- Added 30 new tests (56 total) covering validation, isolation, versioning, import, routes, library-home UI regressions and dictionary parity.
- Round-2 hardening: library root now uses Host `ctx.profileContext` (no shared `default` profile, validated profile name, env fallback only with both variables); `dependsOn` must point to an earlier lesson; daily reading tolerates a missing example file while strict import still fails; preview tokens reject changed legacy sources; limits of 300 referenced files and 20 MiB per course; coherent embedding fixture.
- Fixed two issues found in the real-host pass: the mixed-locale Chinese dictionary entries and the notes-only lesson back button that was blocked by the view guard.

## 0.2.0 — 2026-12-17

Engineering migration; the reader feature set is intentionally unchanged.

- Replaced the single `client.js` with a TypeScript + React project under `src/client`; Vite 6 builds the DSH lazy module bundle to `dist/client.js`.
- Moved the Host read-only route to TypeScript under `src/host`; `tsc` emits `dist/host`.
- Added Radix UI Dialog, Select, Tabs and Tooltip primitives with the existing custom `.lr-*` styling.
- Added a per-reader Zustand workspace store and React context.
- Switched icons to Material Symbols Outlined SVGs from `@material-symbols/svg-400`.
- Replaced the custom Markdown renderer with `react-markdown`, `remark-gfm`, `remark-math`, `rehype-katex` and KaTeX; raw HTML is sanitized and `<details>` callouts remain supported.
- Added `rehype-raw` / `rehype-sanitize` handling, Vitest + Testing Library tests, ESLint, TypeScript project checks, watch-build script and a package-artifact check.
- Updated README, CONTRIBUTING and CI for the pnpm / Vite workflow. `dist/` is generated by `pnpm build` / `prepare`.
- Existing installations must restart the plugin row (or DSH) after the manifest export change.

## 0.1.0 — 2026-12-17

Initial public prototype.

- Full-width left-sidebar `学习教程` entry with session bridge.
- Optional right-sidebar learning tab.
- Curriculum overview, chapter TOC, Markdown reading, reference code, split view.
- Selection toolbar with quote-to-AI-tutor flow and real-session AI drawer.
- Light/dark theme support.
- Self-contained fixture-based checks and CI workflow.
- Renamed package to `dsh-learning-tutor`; route moved to `/dsh-learning-tutor/lessons.json`.