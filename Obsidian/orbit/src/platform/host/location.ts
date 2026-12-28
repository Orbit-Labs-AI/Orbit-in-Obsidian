import { random } from "./device.ts";

export interface Location {
  readonly folder: string;
  readonly image: string;
  readonly retired: readonly string[];
}

export async function choose(known: readonly Location[], folder: string, exists?: (path: string) => Promise<boolean>): Promise<Location> {
  const current = known.find(entry => entry.folder === folder);
  if (current) return current;
  const missing: Location[] = [];
  for (const entry of known) {
    if (exists ? !await exists(entry.folder) : !entry.retired.includes(folder)) missing.push(entry);
  }
  if (missing.length === 1) {
    const old = missing[0]!;
    return { folder, image: old.image, retired: exists ? [] : [...old.retired, old.folder] };
  }
  return { folder, image: random(32), retired: [] };
}
