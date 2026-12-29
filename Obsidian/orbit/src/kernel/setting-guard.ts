const EXEC_KEY = /^(?:gitpath|commitmessagescript|scriptfolderpath|storescriptfilesasjavascript|(?:shell|custom|hook|commit)?command|scriptpath|execpath|executablepath)$/i;
const SECRET_KEY = /(?:api[-_]?key|token|secret|password|passphrase|credential|cookie|session)/i;
const DEVICE_PATH = /^(?:\/(?:Users|home|private|var|tmp|opt|Volumes)\/|[A-Za-z]:[\\/]|\\\\|~\/)/;
const UNSAFE_KEY = new Set(["__proto__", "constructor", "prototype"]);

export type BlockedSharedReason = "secret" | "executable" | "device-path" | "too-deep";
const MAX_DEPTH = 16;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasSecretValue(value: unknown): boolean {
  if (typeof value === "string") return value !== "" && !/^\d+(?:\.\d+)?$/.test(value);
  if (value !== null && typeof value === "object") {
    return Object.keys(value).length !== 0;
  }
  return false;
}

export function isExecutableKey(name: string): boolean {
  return typeof name === "string" && name.length > 0 && name.split(".").some(part => EXEC_KEY.test(part));
}

export function isSecretKey(name: string): boolean {
  return typeof name === "string" && name.length > 0 && name.split(".").some(part => SECRET_KEY.test(part));
}

export function isDevicePath(value: unknown): boolean {
  return typeof value === "string" && DEVICE_PATH.test(value);
}

function blocked(name: string, value: unknown, depth: number): BlockedSharedReason | null {
  if (isExecutableKey(name)) return "executable";
  if (isSecretKey(name) && hasSecretValue(value)) return "secret";
  if (isDevicePath(value)) return "device-path";
  if (depth >= MAX_DEPTH && value !== null && typeof value === "object") return "too-deep";
  return null;
}

export function hasBlockedSharedValue(name: string, value: unknown, depth = 0): BlockedSharedReason | null {
  if (value === null || value === undefined) return null;
  const reason = blocked(name, value, depth);
  if (reason || typeof value !== "object") return reason;
  for (const [key, nested] of Object.entries(value)) {
    const hit = hasBlockedSharedValue(key, nested, depth + 1);
    if (hit) return hit;
  }
  return null;
}

export function scrubSharedObject<T>(input: T): { readonly value: T; readonly removed: readonly string[] } {
  const removed: string[] = [];
  const walk = (value: unknown, prefix: string, depth: number): unknown => {
    if (Array.isArray(value)) {
      const out: unknown[] = [];
      for (let i = 0; i < value.length; i++) {
        const item = value[i];
        const path = `${prefix}[${i}]`;
        if (blocked("", item, depth + 1)) removed.push(path);
        else out.push(walk(item, path, depth + 1));
      }
      return out;
    }
    if (!isPlainObject(value)) return value;
    const out: Record<string, unknown> = {};
    for (const [key, nested] of Object.entries(value)) {
      if (UNSAFE_KEY.has(key)) continue;
      const path = prefix ? `${prefix}.${key}` : key;
      if (blocked(key, nested, depth + 1)) {
        removed.push(path);
      } else {
        out[key] = walk(nested, path, depth + 1);
      }
    }
    return out;
  };
  const value = walk(input, "", 0) as T;
  return { value, removed };
}
