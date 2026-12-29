import { inQuotes } from "../../shared/block/values.ts";
import { oldDecisionKey } from "../../shared/decision-key.ts";
export { oldDecisionKey };

export type OldBlockFence = "orbit-access" | "orbit-decision" | "orbit-choice";
export type BlockFence = "orbit" | OldBlockFence;

export function isOldFence(fence: string): fence is OldBlockFence {
  return fence === "orbit-access" || fence === "orbit-decision" || fence === "orbit-choice";
}

export function readOldBlock(fence: OldBlockFence, text: string): { readonly block: string } | null {
  if (!isOldFence(fence)) return null;
  if (fence === "orbit-access") {
    const path = text.trim().split(/\r?\n/, 1)[0]!.trim();
    return { block: path ? `access:\nunder: ${inQuotes(path)}` : "access:" };
  }
  const key = oldDecisionKey(text);
  return key ? { block: `decision:\nid: ${key}` } : null;
}
