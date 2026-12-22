# Changelog

## Unreleased — M3 browser Python runtime service

- Added a browser-contained Python runtime service (`createPythonRuntime` / shared `pythonRuntime` in `client.js`) for explicit editor integration; no Run UI or auto-execution is wired in this branch. Host Python, shell and Node process spawning are never used.
- Vendored pinned Pyodide 0.27.7 assets (MPL-2.0) plus the version-matched NumPy 2.0.2 wheel (BSD-3-Clause; hash matches `pyodide-lock.json`; `~16 MB` total, lazy-loaded on first run, checksum-verified) under `runtime/pyodide/`; Host `index.js` serves eight exact, authenticated, read-only runtime asset routes with ETag/304 and no write or traversal path.
- Each run gets a fresh `sandbox="allow-scripts"` opaque-origin iframe with a per-run nonce CSP (`default-src 'none'`, `connect-src 'none'`, `script-src 'nonce-…' 'wasm-unsafe-eval' blob:`) and a one-shot Web Worker. Worker network/storage globals are replaced with asset-only shims; user code has no network, host filesystem, persistence or DOM. The Worker is documented as termination/thread isolation, not the security boundary.
- NumPy is preloaded from in-memory allowlisted assets via `loadPyodide({ packages: ['numpy'] })`; no package index, pip/micropip or wheel download is enabled, and non-bundled package imports are blocked with zero network hits.
- Bounded execution: code max 50,000 chars, execution timeout default 5,000 ms (100–10,000 ms), startup watchdog 15,000 ms + parent safety timer, combined stdout+stderr default 16,000 chars (100–64,000), serialized runs, cancel/dispose, bounded error/value strings. Timeout terminates the worker/iframe.
- Added `scripts/runtime-check.mjs` (headless Chrome/CDP, 16 cases incl. real `import numpy` + array/linalg calculation, non-bundled package/pip blocking, timeout recovery, truncation, network/storage/DOM/eval/socket probes, independent CSP boundary probe, cancel, serialization) and extended `scripts/check.mjs` with route/checksum/static boundary checks; added `docs/PYTHON_RUNTIME.md` with the editor integration contract, security assumptions, limitations and validation evidence.

## 0.1.0 — 2026-12-17

Initial public prototype.

- Full-width left-sidebar `学习教程` entry with session bridge.
- Optional right-sidebar learning tab.
- Curriculum overview, chapter TOC, Markdown reading, reference code, split view.
- Selection toolbar with quote-to-AI-tutor flow and real-session AI drawer.
- Light/dark theme support.
- Self-contained fixture-based checks and CI workflow.
- Renamed package to `dsh-learning-tutor`; route moved to `/dsh-learning-tutor/lessons.json`.
