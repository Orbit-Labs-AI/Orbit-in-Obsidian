import { renderStoreReadme } from "../../contracts/store-pages.ts";
import { readmePath } from "../../shared/orbit-root.ts";
import type { StoreInspection, StoreReadmeResult } from "../../contracts/store.ts";


export async function ensureReadmeFile(
  inspection: StoreInspection,
  workspace: "solo" | "team",
): Promise<StoreReadmeResult> {
  const existing = await inspection.readReadme();
  if (existing !== undefined) {
    return { path: readmePath, created: false };
  }
  await inspection.writeReadme(renderStoreReadme(workspace));
  return { path: readmePath, created: true };
}
