/**
 * On-device LLM seam — fully-offline mode using on-device Gemma, with an
 * easy on/off toggle, for cost + security.
 *
 * WHY A SEAM (not a direct import): the on-device runtime (Gemma via
 * react-native-executorch, the E8-chosen runtime — see plan-e8) is a NATIVE
 * module. It links only into a standalone EAS build — in Expo Go, web, and
 * `tsc` there is no binding. A bare `require("react-native-executorch")` would
 * break the Metro bundle wherever the package isn't linked. So the native
 * build REGISTERS a backend at
 * startup via `registerOnDeviceBackend(...)`; everywhere else no backend is
 * registered, `isOnDeviceAvailable()` returns false, and callers fall back to
 * the cloud BYOK router transparently.
 *
 * This keeps the whole app — including this file — type-checking and bundling
 * with zero native dependency, while the offline UX (toggle, model list,
 * availability state) is fully wired and testable now. The actual model
 * binding is the only thing deferred to the device build.
 *
 * Native integration runbook: docs/on-device-inference.md
 */

export interface OnDeviceModelInfo {
  /** Stable id used to select/download the model. */
  id: string;
  /** Human label shown in Settings. */
  label: string;
  /** Approx on-disk size (MB) — surfaced so users understand the download. */
  sizeMb: number;
}

/**
 * Curated on-device models. The ship-default is the smallest capable Gemma.
 * NOTE: the old second slot ("Gemma 3n E4B ~2.8GB") was removed — it was not a
 * real downloadable artifact (see findings-e8-audit.json). The FINAL catalog
 * (real ids/sizes/labels for the chosen runtime, react-native-executorch) is
 * set in the native phase (plan-e8 T5) once the adapter lands.
 */
export const ON_DEVICE_MODELS: OnDeviceModelInfo[] = [
  { id: "gemma-3n-e2b", label: "Gemma 3n E2B", sizeMb: 1400 },
];

export const DEFAULT_ON_DEVICE_MODEL = ON_DEVICE_MODELS[0]!;

export interface OnDeviceGenerateOpts {
  modelId?: string;
  maxTokens?: number;
  temperature?: number;
  /** Abort signal so a long generation can be cancelled from the UI. */
  signal?: AbortSignal;
  onToken?: (chunk: string) => void;
}

/**
 * The contract a native build must implement and register. Kept tiny on
 * purpose — the companion app only needs single-shot text generation
 * (draft a reply, summarise a run) while fully offline.
 */
export interface OnDeviceBackend {
  /** Resolves once a model is downloaded + loaded into memory. */
  ready(modelId?: string): Promise<boolean>;
  generate(prompt: string, opts?: OnDeviceGenerateOpts): Promise<string>;
  /** Free the model from memory (called when offline mode is toggled off). */
  unload?(): Promise<void>;
}

let backend: OnDeviceBackend | null = null;

/**
 * Called once at startup by the native build's entry shim (the file that
 * imports react-native-ai and adapts it to OnDeviceBackend). No-op anywhere
 * the native module is absent.
 */
export function registerOnDeviceBackend(impl: OnDeviceBackend): void {
  backend = impl;
}

/** True only in a build where a native backend has been registered. */
export function isOnDeviceAvailable(): boolean {
  return backend != null;
}

export async function onDeviceReady(modelId?: string): Promise<boolean> {
  if (!backend) return false;
  try {
    return await backend.ready(modelId);
  } catch {
    return false;
  }
}

/**
 * Generate text on-device. Throws `on-device-unavailable` when no backend is
 * registered — callers should check isOnDeviceAvailable() first (or catch and
 * fall back to the cloud router).
 */
export async function generateOnDevice(
  prompt: string,
  opts?: OnDeviceGenerateOpts,
): Promise<string> {
  if (!backend) throw new Error("on-device-unavailable");
  return backend.generate(prompt, opts);
}

export async function unloadOnDevice(): Promise<void> {
  if (backend?.unload) {
    try {
      await backend.unload();
    } catch {
      /* best-effort */
    }
  }
}
