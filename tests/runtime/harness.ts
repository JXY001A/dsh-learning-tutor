/**
 * Browser harness entry bundled by scripts/runtime-check.mjs. It exposes the
 * real browser Python runtime service without loading the plugin UI or React.
 */
import {
  buildRuntimeSrcdoc,
  createPythonRuntime,
  pythonRuntime,
  PYODIDE_ASSET_NAMES,
  PYODIDE_PACKAGES,
  PYODIDE_VERSION,
  PYTHON_RUNTIME_ENGINE,
  PYTHON_RUNTIME_LIMITS,
  runtimeCsp,
} from '@/client/lib/python-runtime'

interface RuntimeHarnessWindow extends Window {
  __harness?: {
    runtime: ReturnType<typeof createPythonRuntime>
    sharedRuntime: typeof pythonRuntime
    createPythonRuntime: typeof createPythonRuntime
    limits: typeof PYTHON_RUNTIME_LIMITS
    engine: typeof PYTHON_RUNTIME_ENGINE
    metadata: {
      pyodideVersion: string
      packages: ReadonlyArray<string>
      assetNames: ReadonlyArray<string>
    }
    buildRuntimeSrcdoc: typeof buildRuntimeSrcdoc
    runtimeCsp: typeof runtimeCsp
  }
}

const harnessWindow = window as RuntimeHarnessWindow
harnessWindow.__harness = {
  runtime: createPythonRuntime(),
  sharedRuntime: pythonRuntime,
  createPythonRuntime,
  limits: PYTHON_RUNTIME_LIMITS,
  engine: PYTHON_RUNTIME_ENGINE,
  metadata: {
    pyodideVersion: PYODIDE_VERSION,
    packages: PYODIDE_PACKAGES,
    assetNames: PYODIDE_ASSET_NAMES,
  },
  buildRuntimeSrcdoc,
  runtimeCsp,
}

export {}
