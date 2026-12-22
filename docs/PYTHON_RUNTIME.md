# Browser Python runtime (M3.3)

Status: **implemented, wired to the real lesson practice editor, and validated**.
The lesson reference code stays read-only and is never executed automatically.
The reader's `CodePanel` can open an in-memory **practice copy** with explicit
Run / Stop / Reset controls (and Cmd/Ctrl+Enter to run). Only that explicit
action sends the edited source to the browser sandbox.

This service runs Python code snippets in the user's browser using a pinned
Pyodide 0.27.7 (CPython 3.12 standard library) build with a version-matched
NumPy 2.0.2 wheel bundled locally. Arbitrary course or user code is **never**
sent to the Host Python process, a shell, Node `child_process`, or any DSH
session/bridge.

## Files

| Path | Role |
|---|---|
| `src/client/lib/python-runtime.ts` | `createPythonRuntime()` service + shared lazy `pythonRuntime` instance; no React/DOM UI. |
| `src/client/lib/practice-execution.ts` | Adapter from the editor execution interface to `pythonRuntime`, forwarding the editor `AbortSignal` for per-run cancellation. |
| `src/client/components/PracticeEditor.tsx` | In-memory practice copy: line-number gutter, editable textarea, Run/Stop/Reset, stdout/stderr/value/status panels, Tab and Cmd/Ctrl+Enter shortcuts; cancels active work on edits/unmount. |
| `src/client/components/CodePanel.tsx` | Real lesson code panel; toggles between read-only reference `CodeBlock` and the practice copy, preserving course source and per-file drafts in the workspace store. |
| `src/client/store/workspace.ts` | In-memory `practiceOpen` / `practiceDrafts` state per reader instance; opening a lesson closes practice mode without touching drafts. |
| `runtime/frame-bridge.js` | Trusted relay inside the sandboxed iframe; spawns/terminates the worker, owns watchdogs, validates/size-limits worker messages. |
| `runtime/worker.js` | One-shot Web Worker that boots Pyodide + NumPy and runs user Python; locks network/storage globals and maps runtime assets from in-memory blobs only. |
| `runtime/pyodide/` | Vendored, unmodified Pyodide 0.27.7 assets + version-matched NumPy 2.0.2 wheel (`~16 MB` total) + `LICENSE`, `NUMPY_LICENSE.txt`, `NOTICE.md`, `SHA256SUMS`. |
| `src/host/runtime-assets.ts` | Exact allowlist and read-only response handler for the bundled runtime files. |
| `src/host/index.ts` | Host registers exact authenticated read-only routes under `/dsh-learning-tutor/runtime/` for the allowlisted runtime files. |
| `tests/runtime/harness.ts` | Small browser harness entry bundled by `scripts/runtime-check.mjs`. |
| `scripts/runtime-check.mjs` | Headless Chrome/CDP end-to-end check against the real built Host routes and the runtime harness. |
| `scripts/check-package.mjs` | Offline packaging, checksum, syntax, Host artifact and client boundary invariant checks. |

Pyodide + NumPy are loaded on demand the first time `run()` is called (the
~16 MB payload is not fetched at page load), then kept as in-memory Blobs for
the lifetime of a runtime service instance.

## Editor integration contract

`src/client/lib/python-runtime.ts` creates one shared service at module load
(`const pythonRuntime`) with **no side effects** until `run()` is called. Editor
code inside the same client bundle calls:

```js
const result = await pythonRuntime.run(code, {
  timeoutMs: 5000,     // optional, default 5000, clamped to 100..10000
  outputLimit: 16000,  // optional, default 16000 chars stdout+stderr combined, clamped to 100..64000
  signal,              // optional extension: cancel this queued/active run when aborted
})
```

- `pythonRuntime.run(code, options)` always resolves to a structured Result
  (invalid input, limits, Python errors, timeouts and unavailable runtime are
  values, not thrown exceptions). Calls are serialized per service instance.
  Oversized/invalid code (`code` must be a string, max 50,000 chars) is rejected
  before an iframe is created.
- `pythonRuntime.cancel()` terminates the currently active run and resolves it
  with status `cancelled`. Queued runs continue.
- `pythonRuntime.dispose()` cancels the active run, aborts asset loading and
  makes later calls return `unavailable` (`RuntimeDisposed`).
- `pythonRuntime.limits` and `pythonRuntime.engine` are frozen metadata
  (`{ name: 'pyodide', version: '0.27.7', packages: ['numpy'] }`).

Result shape:

```js
{
  status: 'ok' | 'error' | 'timeout' | 'rejected' | 'unavailable' | 'cancelled',
  stdout: string,        // combined bounded stdout, empty on timeout
  stderr: string,        // combined bounded stderr, empty on timeout
  value: string,         // stringified last expression, '' when none; capped at 2000 chars
  error: null | { type: string, message: string }, // e.g. ZeroDivisionError, SyntaxError, TimeoutError
  truncated: boolean,    // true if stdout/stderr hit outputLimit
  durationMs: number,    // wall time including on-demand engine startup
  timeoutMs: number,     // effective clamped timeout
  outputLimit: number,   // effective clamped combined output limit
  engine: { name: 'pyodide', version: '0.27.7', packages: ['numpy'] },
}
```

Current editor behaviour (`CodePanel` + `PracticeEditor`):

- The read-only reference `CodeBlock` is the default view. "Open practice copy"
  switches to an in-memory editable copy; "View reference" returns to the
  original lesson source with a lock icon and read-only meta. Reset restores
  the current reference source into the copy; the course/lesson data is never
  mutated.
- Run only happens on an explicit Run click or Cmd/Ctrl+Enter; opening a lesson,
  code file, split/code view or practice copy never auto-runs anything.
- Run is disabled while pending. Stop aborts the run and returns status
  `Stopped`; editing the code, switching back to reference, switching file or
  view, or unmounting the editor cancels active work and ignores late results.
- Outputs are rendered as plain text in `<pre>` elements (never `innerHTML`,
  `eval`, or Markdown-with-raw-HTML injection). Python exceptions/timeouts show
  the error type and message in the error panel; the last expression value is
  shown separately when present; elapsed time and truncation notices are shown
  in the status row.
- Practice drafts stay in the workspace store for the current page lifetime
  only (keyed by lesson key + filename); reloading returns to the reference
  source. There is no persistence or write-back to course files yet.
- Status labels are localized for `ok` / `error` / `timeout` / `rejected` /
  `unavailable` / `cancelled`; unknown runner statuses render as-is.

### Host runtime asset routes

All routes are exact `GET`/`HEAD` routes with `auth: 'required'`, served from
`runtime/` by `src/host/runtime-assets.ts` / `index.ts`, with
`cache-control: private, no-cache`, ETag/304, `x-content-type-options: nosniff`
and `cross-origin-resource-policy: same-origin`. Non-GET/HEAD methods return
405 with `allow: GET, HEAD`:

```text
/dsh-learning-tutor/runtime/pyodide.js
/dsh-learning-tutor/runtime/pyodide.asm.js
/dsh-learning-tutor/runtime/pyodide.asm.wasm
/dsh-learning-tutor/runtime/python_stdlib.zip
/dsh-learning-tutor/runtime/pyodide-lock.json
/dsh-learning-tutor/runtime/numpy-2.0.2-cp312-cp312-pyodide_2024_0_wasm32.whl
/dsh-learning-tutor/runtime/frame-bridge.js
/dsh-learning-tutor/runtime/worker.js
```

There is no wildcard/prefix route, directory listing, path parameter, upload,
or write path. The browser fetches these same-origin with its normal DSH
credentials (including the Desktop `dsh-app://app` host forwarding bridge),
then passes the bytes to the iframe by `postMessage`; the sandboxed frame and
worker never fetch from the Host themselves.

## Boundary and security assumptions

> A Web Worker is **not** a security sandbox by itself. The Worker here is used
> for thread isolation and reliable termination. The actual containment comes
> from the combination below.

Defence in depth for one execution:

1. **Fresh sandboxed iframe per run**: `sandbox="allow-scripts"` only (no
   `allow-same-origin`, forms, popups, downloads, modals, or top navigation),
   `referrerpolicy="no-referrer"`, off-screen, removed after the run. It has an
   opaque origin, no DSH bridge, no parent DOM, no cookies/localStorage.
2. **Strict CSP in the iframe document**: `default-src 'none'; script-src
   'nonce-<per-run>' 'wasm-unsafe-eval' blob:; worker-src blob:; connect-src
   'none'; img/style/font/media/object/frame/form/base-src 'none'`. The
   worker inherits this CSP (validated by the boundary probe in
   `runtime-check.mjs`), blocking network and generic `eval`.
3. **Trusted bridge never executes user code**: `frame-bridge.js` only relays
   messages, owns timers, and validates/size-limits every worker message. User
   code never enters the iframe main thread or `srcdoc`; the worker source is
   JSON-escaped into a trusted nonce script.
4. **One-shot Worker**: each run gets a fresh Worker that is terminated on
   result or timeout; no state survives between runs. The worker has no DOM.
5. **JS capability lockdown + CSP backstop**: before Pyodide boots, the worker
   replaces `fetch` and `importScripts` with allowlisted shims that only map
   `https://pyodide.invalid/<allowlisted>` to in-memory runtime Blobs, and
   disables `XMLHttpRequest`, `WebSocket`, `EventSource`, `WebTransport`,
   `BroadcastChannel`, `indexedDB`, `caches`, `sendBeacon` and similar
   storage/network globals. Python `js.fetch` gets a rejected promise; sockets
   cannot connect; `open('/etc/passwd')` fails; Python's `os` filesystem is a
   fragment of Pyodide's ephemeral in-memory MEMFS, not a host filesystem.
   The allowlist is exactly the Pyodide core files and the single pinned NumPy
   2.0.2 wheel. Pyodide's `loadPyodide({ packages: ['numpy'] })` installs NumPy
   from that in-memory wheel through the same shim; there is no package index,
   `pip`, `micropip`, or CDN request. Imports of non-bundled packages fail
   without any network attempt.
6. **Bounded resources**: max code length 50,000 chars; execution timeout
   clamped 100–10,000 ms (default 5,000 ms) armed only after Pyodide boots;
   startup watchdog 15,000 ms; parent safety timer `startup + timeout + 3 s`;
   combined stdout+stderr capped 100–64,000 chars (default 16,000); result
   value 2,000 chars; error 8,000 chars; one serialized run per instance.
   Timeout terminates the worker/iframe, so an infinite loop cannot freeze the
   DSH page.
7. **No host execution path**: `src/host/runtime-assets.ts` only reads
   allowlisted files; no Host Python, shell, Node process spawning, no
   arbitrary file reads, no network fetch. Runtime assets are vendored and
   checksum-verified, not downloaded.

### Explicit limitations / residual risks

- This is defence-in-depth containment for untrusted **course examples** in the
  user's own browser, not a formally audited or hostile-code-grade sandbox for
  OS/browser 0-days. A browser/V8/WebAssembly/CPython bug could still escape.
- There is no hard memory quota: code that allocates huge objects can make the
  worker/tab unresponsive or crash the renderer before the timeout fires.
  CPU burning is bounded by timeout but still consumes CPU until then.
- Browser timing/side channels, Spectre-class attacks and denial of service
  within the renderer process are out of scope. Use OS/container isolation or a
  remote runner if stronger guarantees are ever required.
- Partial stdout/stderr is not returned on timeout; output is line-buffered
  and truncated, not streamed. Output generated by a huge single expression
  may still allocate before the callback can trim it.
- No stdin (`input()` gets EOF), no user-installed packages, no persistence,
  no file I/O outside ephemeral MEMFS, no DOM/audio/network APIs. Python 3.12
  stdlib and NumPy 2.0.2 are available; every other package is unavailable
  and package downloads are blocked.
- The first run costs a one-time ~16 MB same-origin asset fetch plus roughly
  0.8–1.2 s cold start with NumPy preloaded (measured in local headless
  Chrome); every run cold starts a fresh worker. A warm reusable worker was
  deliberately not chosen for this first safe version.
- Practice drafts and outputs live only in the current workspace store; they
  are not saved to course files, browser storage, or the Host. Reloading the
  page resets to the read-only reference code.
- DSH Desktop protocol/Electron settings were inspected statically (`dsh-app:`
  registered standard/secure/fetch-capable; main window has `sandbox: true`,
  `contextIsolation: true`, `nodeIntegration: false`, `webSecurity: true`; no
  site-level CSP that conflicts; Host routes are forwarded with owner cookie).
  Real desktop interaction was not attempted in this worktree because the DSH
  window was previously verified unavailable; headless Chrome validation
  covers the real built Host routes, runtime service, WASM/NumPy execution and
  the CSP boundary itself.
- Pyodide 0.27.7 and its version-matched NumPy 2.0.2 wheel are vendored as-is
  (MPL-2.0 and BSD-3-Clause respectively; see `runtime/pyodide/NOTICE.md` and
  `NUMPY_LICENSE.txt`). Updates require replacing the files, regenerating
  `SHA256SUMS`, keeping the wheel hash equal to `pyodide-lock.json`, and
  rerunning both checks.

## Validation evidence

```bash
pnpm typecheck
pnpm lint
pnpm test                 # Vitest: host routes, runtime bridge, editor/CodePanel, existing suites
pnpm build                # Host -> dist/host, Client -> dist/client.js
pnpm check:package        # package/patch/locales/icon + runtime asset checksums + client boundary
pnpm check:runtime        # real headless Chrome/CDP (skips if no Chrome unless enforced)
```

- Vitest covers:
  - `tests/host/runtime-assets.test.ts`: exact allowlist/auth/read-only route
    registration, headers/ETag/304/HEAD/405, no traversal routes, missing asset
    errors, package `runtime` inclusion and pinned Pyodide/NumPy checksums.
  - `tests/client/python-runtime.test.ts`: CSP/srcdoc helpers, validation before
    iframe creation, handshake and asset relay, limits clamping, structured
    Python/timeout/infrastructure results, malformed payloads, cancel, per-run
    AbortSignal, serialization, dispose and unavailable paths.
  - `tests/client/practice-editor.test.tsx`: separate copy/reset/line numbers,
    injected execution streams/value/status/errors, edit-during-run abort and
    late-result ignore, Stop, unmount abort, Cmd/Ctrl+Enter, runtime adapter
    signal forwarding, and real `CodePanel` practice toggle/draft/reference
    source preservation.
- `scripts/check-package.mjs` verifies runtime files and SHA-256 sums (including
  the NumPy wheel matching `pyodide-lock.json`), wasm magic, worker/bridge
  invariants, built Host runtime routes, and built client sandbox/CSP/no-eval/
  no-host-process/no-same-origin invariants.
- `scripts/runtime-check.mjs` loads the real built Host routes and the runtime
  harness in headless Google Chrome 159 and passes 16 cases: sandbox attributes
  and CSP of the execution iframe, hello world/value, stdlib modules, real
  `import numpy` with array arithmetic/mean/linalg and version `2.0.2`,
  non-bundled package imports (pandas/micropip) failing with zero network
  hits, Python exception + SyntaxError structure, timeout termination +
  recovery, output truncation, oversized/non-string code rejection before
  iframe creation, clamped options, network/storage/DOM/eval/socket probes
  (local HTTP/TCP probe servers saw zero hits), an independent CSP boundary
  probe from a plain sandboxed worker without JS shims, explicit cancel +
  subsequent run, serialized concurrent runs, and disposed service. If no
  Chrome/Chromium is present the script skips with exit 0 unless
  `DSH_RUNTIME_CHECK_REQUIRE_CHROME=1` is set.
