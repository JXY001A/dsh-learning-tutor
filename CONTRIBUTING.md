# Contributing

Thanks for taking a look at `dsh-learning-tutor`.

This is an early prototype for a DeepSeek Harness plugin. The current release is a fixed-path reader; product shape for course generation and the unified library is still being discussed in issues/PRs.

## Development

- No build step and no npm dependencies for the runtime.
- Node.js 22.19+ is required for the checks.
- `client.js` is a single file loaded directly by the DSH Web module loader (React via the loader, `React.createElement`, no JSX, no Tailwind, no remote assets).
- `index.js` is a Cordis Host plugin registering authenticated read-only same-origin GET routes (lessons snapshot + exact allowlisted runtime assets).
- The browser Python runtime is self-contained under `runtime/` plus a service in `client.js`. `runtime/pyodide/` is a vendored, checksum-pinned Pyodide subset plus the version-matched NumPy wheel; do not add CDN fetches, package downloads/pip/micropip, npm dependencies, or a host Python/shell execution path. Keep the iframe `sandbox="allow-scripts"` (no `allow-same-origin`), the strict CSP, one-shot worker lifecycle, asset allowlist and message/time/output limits intact. See `docs/PYTHON_RUNTIME.md`.
- Locale display metadata lives in `locale/zh.json` and `locale/en.json`.

```bash
node --check index.js
node --check client.js
node scripts/check.mjs
node scripts/runtime-check.mjs   # headless Chrome/Chromium; skips if unavailable
```

`scripts/check.mjs` uses `tests/fixtures/sample-course` and never reads or writes a personal Desktop. It covers manifest/patch shape, locale metadata, icon, Host routes, Pyodide checksums, runtime boundary invariants, and the fixture snapshot. `scripts/runtime-check.mjs` drives the real Host routes and `client.js` in headless Chrome to verify Python execution, limits, and sandbox isolation probes.

## Installing a local checkout in DSH

Use the DSH **Plugins** page → **Add plugin** → local absolute path of this repository. Changes are picked up by the DSH hot-reload path where available; reload the page when client modules change.

## Guidelines

- Keep runtime files inside the package self-contained; the plugin should not read or modify unrelated files.
- Do not add a generated build output or a second copy of the client bundle. `client.js`, `index.js`, `cordis.patch.yml`, `locale/`, and `icon.svg` are the source of truth.
- If you add user-facing copy, update both `zh` and `en` dictionaries and the locale metadata.
- If you change the Host route or package identifiers, update `client.js`, `index.js`, `scripts/check.mjs`, and `README.md` together.
- For UI changes, verify in the running DSH app at both a narrow (right sidebar) and full-page width, in light and dark themes. Keep the existing design tokens and scoped `.lr-*` styles.
- New features should keep the reader usable without a selected session and must not silently send messages: sending a quoted question is always an explicit user action.

## Before opening a PR

- [ ] `node scripts/check.mjs` and `node scripts/runtime-check.mjs` pass (or the latter reports a browser skip).
- [ ] Screenshots or a short note cover any UI change (light + dark if relevant).
- [ ] README / ROADMAP are updated when behavior or scope changes.
- [ ] No personal paths, session transcripts, or unrelated data are added.

By contributing you agree that your contributions are licensed under the MIT License.
