# Roadmap

> This is a direction note, not a release commitment. Current behavior is described in [README.md](README.md).

## Now — 0.2.0 + M0 unified library + M1.2 course author + M1.3 accepted

- Full-width left-sidebar learning workspace + optional right-sidebar tab.
- Curriculum overview, chapter TOC, Markdown lessons, Python reference code, split view.
- Selection toolbar and real-session AI tutor drawer (`useChat` / `useInput` / `inputActions`).
- Course Pack v1, profile-scoped unified library (`$DSH_HOME/data/learning-tutor/<profileName>/`), per-course validation, dynamic Reader.
- Legacy numbered-directory preview and copy import (the old Desktop directory is no longer a reading source).
- Standard TypeScript + React + Vite 6 project layout (Radix UI, Zustand, Material Symbols, react-markdown + KaTeX).
- M1.1: `course-author` Skill and preset, owner-confirmed outline drafts, first-lesson generation and read-only preview.
- **M1.3（核心验收通过）**: dedicated `learning-tutor` preset and per-course independent tutor session; only created on first real send, shared by full-width and right-sidebar entries; local budgeted context (question > selection > current section/function > nearby context > metadata); safe pause/cancel attribution for plugin-owned generation sessions; model-facing Skill v4 inline teaching-consistency check; build diagnostics; renderer-freeze fixes. Real Desktop A/B: first tutor input context **131,469 → 11,152 tokens (−91.52%)**, five consecutive deepseek-flash turns in one tutor session. See [M1.3 final acceptance](m1.3-final-acceptance/REPORT.md).
- M1.2: owner-requested generation of the remaining lessons in order (per-lesson claim/write tools with relevant handoffs and retry recovery), per-lesson states, owner stop/resume with stale-attempt rejection, Host-enforced auto-fix retry budget, natural-language course-level style feedback, deterministic G0–G4 `course_validate_draft` inspection, per-lesson Host-observable telemetry, full-draft preview, and owner-only strict revalidation plus atomic save into `courses/` without overwriting existing courses.

## Post-M1.3 — follow-up validation before community release

M1.3 core acceptance is complete. The following are intentionally not claimed as fully verified yet and remain follow-up work, not a restart of M1.3 architecture:

- Real cross-course and cross-profile tutor session isolation.
- Real cancellation and real send-failure recovery.
- Preset/global tool permission restrictions.
- Long-course generation-efficiency validation.
- Skill v4 real teaching-quality validation.
- Full light/dark theme visual acceptance.

## Next — M2 product design under discussion

The next product shape is being refined; the following decisions are already agreed:

- **Two entrances, one authoring core**: a goal box in the plugin and natural-language requests in the main session use the same course-author prompt, rules, and Host operations.
- **Outline first**: AI drafts the outline; the user confirms or edits it before lesson writing starts.
- **Coding first**: start with programming courses; keep the content protocol extensible to other subjects.
- **Unified learning library**: the hard-coded Desktop path is replaced by one managed library. Legacy courses are copied/converted into it, not treated as a runtime input path.

Design discussion drafts:

- [Overall interaction flow v0.1](docs/design/learning-flow-v0.1.png)
- [Library, history courses, and import v0.1](docs/design/library-import-v0.1.png)

Not implemented yet, and not promised for a specific version:

- Mermaid rendering, executing generated code, independent model review, automatic grading.
- Editing or regenerating published courses, version history, learning progress, quizzes.
- Non-programming subjects, cloud sync, sharing.

See [docs/design/README.md](docs/design/README.md) for the state of the design artifacts.