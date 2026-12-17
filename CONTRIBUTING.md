# Contributing

Thanks for taking a look at `dsh-learning-tutor`.

This is an early DeepSeek Harness plugin. The shipped product is still a fixed-path course reader; the unified library and course authoring flow are being discussed in issues and product notes. The project uses TypeScript, React, Vite 6, Radix UI primitives, Zustand and `react-markdown` / KaTeX.

## Requirements

- Node.js 22.19+ (DSH itself may require a newer Node release).
- pnpm 11.

## Development

```bash
pnpm install
pnpm dev              # watch-build Host and Client while DSH is running
pnpm build
pnpm typecheck
pnpm lint
pnpm test
pnpm check:package
pnpm check            # all of the above plus the built-artifact checks
```

`pnpm dev` emits `dist/host` with `tsc --watch` and `dist/client.js` with `vite build --watch`. It does not start a second web server. Open the existing DSH app; client rebuilds are picked up through DSH's HMR where available. If a manifest or bundle contract changes, reload the page or restart the plugin row.

`tests/fixtures/library` (Course Pack v1) and `tests/fixtures/sample-course` (legacy directory) are the only courses used by tests. Tests use temporary library roots; they never write to a real library or legacy directory. `tests/client/LessonReader.test.tsx` renders the full reader in jsdom and exercises library-home navigation, Radix tabs, the tutor dialog and the selection-to-question flow with a fake DSH input.

## Project map

| Path | Responsibility |
| --- | --- |
| `src/host/index.ts` | Cordis Host entry; registers authenticated library, library-version, legacy-preview GET resources and the owner-confirmed POST import handler. |
| `src/host/course-pack.ts` | Course Pack v1 validation and bounded course-file loading. |
| `src/host/library.ts` | Profile-scoped library root, per-course isolated scan and lightweight version fingerprint. |
| `src/host/import-legacy.ts` | Legacy numbered-directory recognition, preview and staging-based copy import. |
| `src/host/lessons.ts` | Legacy numbered-directory reader (used for import preview only). |
| `src/shared/` | Package ids, slot ids, constants and types shared by both faces. |
| `src/client/main.ts`, `src/client/apply.tsx` | DSH module exports, locale/style registration, left sidebar, main page and right sidebar slots. |
| `src/client/components/` | React components. `LessonReader` owns the DSH bridge; the other components consume context and props. |
| `src/client/store/` | Per-instance Zustand workspace store and its React context. |
| `src/client/lib/` | Markdown/heading extraction, tutor prompt parsing, lesson fetch and clipboard helpers. |
| `src/client/styles/` | Scoped design tokens and custom `.lr-*` styles; no Tailwind. |
| `vite.config.ts` | Vite 6 library build and the DSH lazy-factory wrapper. |
| `scripts/check-package.mjs` | Offline manifest, patch, locale, icon and built-bundle contract checks. |

## Conventions

- **Clean boundaries.** DSH services (`slots`, `locale`, `sessions`, `uiSession`, `sidebarRight*`) are touched only in `apply.tsx`, `LessonReader.tsx` and their typed facades in `dsh.ts`. Components receive state through providers and props.
- **One state owner.** Put workspace state transitions in `createWorkspaceStore`; do not add component-local copies of `lessonId`, `view`, `aiOpen`, etc. Session chat/input snapshots stay in the host hooks and are passed into the store through actions.
- **Radix first for interaction.** Use Radix primitives for accessible menus, tabs, dialogs and tooltips; keep the visual layer in our scoped CSS. Icon spans come from `Icon` (Material Symbols Outlined); do not paste ad-hoc SVG paths in components.
- **One Markdown path.** Notes and tutor answers use `LessonMarkdown`. To add syntax, add/change a remark/rehype plugin or the component mapping there; do not reintroduce the old custom Markdown parser.
- **Two locales.** User-facing copy lives in `src/client/i18n/dictionaries.ts`; plugin inventory metadata lives in `locale/{zh,en}.json`. Update both languages together.
- **Self-contained build.** React, React DOM and the JSX runtime are the only external requests allowed in `dist/client.js`. All other dependencies, CSS, KaTeX fonts and Material Symbols SVGs are bundled or inlined. Do not add a CDN, remote font or runtime fetch to another origin.
- **Safe course HTML.** Raw Markdown HTML must remain behind the `rehype-raw` → `rehype-sanitize` pipeline. Keep the details/task-list allowlist narrow.
- **Host data stays read-only except copy import.** Reading a Course Pack does not write; legacy import copies into the unified library only after an owner-confirmed request and never modifies the legacy directory. Do not add credentials or personal absolute paths to the repository.
- **Build output is generated.** `dist/` is ignored by git. `pnpm build` (and `prepare`, which runs it) recreates it from `src/`. Do not hand-edit `dist/`.

## DSH bundle contract

- `package.json` `exports["."]` points to `dist/host/index.js`; `exports["./client"]` points to `dist/client.js`.
- The client build emits one lazy CJS factory: `window.__ModuleLoader__.load({ id: 'dsh-learning-tutor', factory(require) { ... } })`. React and React DOM come from the DSH browser module table; everything else is bundled.
- `cordis.patch.yml` inserts the Host row `dsh-learning-tutor:lesson-reader`. The Client registers `sidebar.panellist`, `main`, `sidebar.right.pane.tab` and `sidebar.right.pane.tab.title`; it also declares the right-sidebar tab type.
- `locale/{zh,en}.json`, `icon.svg` and the `files` list are part of the install contract. Keep new runtime files under `dist/`.
- A package manifest change is only read when the DSH plugin row restarts. After changing exports or the bundle layout, disable/re-enable the row or restart DSH; a page refresh alone is not enough.

## Before opening a PR

- [ ] `pnpm check` passes.
- [ ] New behavior has a test (Host fixture test, store test or jsdom interaction test).
- [ ] README / CHANGELOG are updated for behavior or developer-facing changes.
- [ ] Light and dark themes, and both full-page and right-sidebar widths, were considered for UI changes.
- [ ] No personal course content, session transcript, credential or absolute personal path is added to the repository.

By contributing you agree that your contributions are licensed under the MIT License.