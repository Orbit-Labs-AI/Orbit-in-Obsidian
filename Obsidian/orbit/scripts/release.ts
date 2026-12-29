import { PRODUCT_NAME } from "../src/kernel/brand.ts";

export function orbitVersion(value: unknown) {
  const match = typeof value === "string" && /^0\.1\.(0|[1-9]\d*)(?:-dev\.([1-9]\d*))?$/.exec(value);
  if (!match) throw new Error("Expected an Orbit manifest.json version like 0.1.0 or 0.1.0-dev.24");
  const patch = Number(match[1]);
  const dev = match[2] === undefined ? null : Number(match[2]);
  if (!Number.isSafeInteger(patch) || (dev !== null && !Number.isSafeInteger(dev))) {
    throw new Error("Orbit manifest.json version component is too large");
  }
  return { patch, dev };
}

export function validateOrbitManifest(data: { id?: unknown; name?: unknown; version?: unknown }, expected?: string) {
  if (data?.id !== "orbit" || data.name !== PRODUCT_NAME) throw new Error(`manifest.json: expected orbit (${PRODUCT_NAME})`);
  if (expected !== undefined && data.version !== expected) throw new Error(`manifest.json must match ${expected}`);
  return orbitVersion(data.version);
}
