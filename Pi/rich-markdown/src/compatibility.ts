// Compatibility is determined by the APIs we use, never a Pi version label.
// Keep these probes side-effect-free; adapters check ownership before patching.
export function hasMethods(value: unknown, names: readonly string[]): boolean {
  if (!value || (typeof value !== 'object' && typeof value !== 'function')) return false;
  return names.every(name => typeof (value as Record<string, unknown>)[name] === 'function');
}

export function hasWritableMethods(value: unknown, names: readonly string[]): boolean {
  return hasMethods(value, names) && names.every(name =>
    Object.getOwnPropertyDescriptor(value, name)?.writable === true);
}
