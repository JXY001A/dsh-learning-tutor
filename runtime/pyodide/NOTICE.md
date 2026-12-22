# Vendored Pyodide 0.27.7 and NumPy 2.0.2

`pyodide.js`, `pyodide.asm.js`, `pyodide.asm.wasm`, `python_stdlib.zip`, and
`pyodide-lock.json` are an unmodified subset of the Pyodide 0.27.7 "full"
distribution (`https://cdn.jsdelivr.net/pyodide/v0.27.7/full/`), vendored so the
browser Python runtime works offline with no third-party network access.

`numpy-2.0.2-cp312-cp312-pyodide_2024_0_wasm32.whl` is the version-matched
NumPy 2.0.2 wheel from the same Pyodide 0.27.7 distribution (Pyodide ABI
`2024_0`, Python 3.12, wasm32). Its SHA-256 matches the `packages.numpy`
entry in `pyodide-lock.json`. It is installed on demand from in-memory bytes
only; no package index, pip download, or CDN request is permitted at runtime.

- Upstream Pyodide: https://github.com/pyodide/pyodide (tag `0.27.7`)
- Pyodide license: Mozilla Public License 2.0 (`LICENSE` in this directory)
- Bundled CPython standard library: Python Software Foundation License (as
  shipped inside `python_stdlib.zip`)
- NumPy license: BSD-3-Clause (`NUMPY_LICENSE.txt` copied from the wheel's
  `numpy-2.0.2.dist-info/LICENSE.txt`; the wheel also carries its vendored
  component licenses)
- Integrity: see `SHA256SUMS` in this directory

These files are served read-only by the plugin Host under authenticated exact
routes and are loaded only when a user explicitly runs code. Do not replace
them with CDN or runtime-downloaded assets.
