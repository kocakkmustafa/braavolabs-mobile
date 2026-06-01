/**
 * On-device LLM seam — Phase 4 / Pillar 6 ("fully-offline mode using on-device
 * Gemma, easy on/off toggle, for cost + security").
 *
 * WHY A SEAM (not a direct import): the on-device runtime (Gemma 3n E2B via
 * react-native-ai / LiteRT-LM) is a NATIVE module. It links only into a
 * standalone EAS build — in Expo Go, web, and `tsc` there is no binding. A
 * bare `require("react-native-ai")` would break the Metro bundle wherever the
 * package isn't linked. So instead the native build REGISTERS a backend at
 * startup via `registerOnDeviceBackend(...)`; everywhere else no backend is
 * registered, `isOnDeviceAvailable()` returns false, and callers fall back to
 * the cloud BYOK router transparently.
 *
 * This keeps the whole app — including this file — type-checking and bundling
 * with zero native dependency, while the offline UX (toggle, model list,
 * availability state) is fully wired and testable now. The actual model
 * binding is the only thing deferred to the device build.
 *
 * Native integration runbook: docs/PHASE4-ONDEVICE.md
 */

export interface OnDeviceModelInfo {
  /** Stable id used to select/download the model. */
  id: string;
  /** Human label shown in Settings. */
  label: string;
  /** Approx on-disk size (MB) — surfaced so users understand the download. */
  sizeMb: number;
}

/** Curated on-device models. E2B is the ship-default (smallest capable Gemma 3n). */
export const ON_DEVICE_MODELS: OnDeviceModelInfo[] = [
  { id: "gemma-3n-e2b", label: "Gemma 3n E2B", sizeMb: 1400 },
  { id: "gemma-3n-e4b", label: "Gemma 3n E4B", sizeMb: 2800 },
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
