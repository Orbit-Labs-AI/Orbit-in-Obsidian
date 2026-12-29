import { inQuotes } from "../../shared/block/values.ts";
import type { DecisionKey } from "../../contracts/decision.ts";

export type OldBlockFence = "orbit-access" | "orbit-decision" | "orbit-choice";
export type BlockFence = "orbit" | OldBlockFence;

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const DECISION_KEY = /^decision:[A-Za-z0-9][A-Za-z0-9._-]{0,180}$/;
const PLAIN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export function isOldFence(fence: string): fence is OldBlockFence {
  return fence === "orbit-access" || fence === "orbit-decision" || fence === "orbit-choice";
}

export function oldDecisionKey(text: string): DecisionKey | null {
  if (text.length > 1024) return null;
  let value: unknown;
  try {
    value = JSON.parse(text.trim());
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const id = (value as { readonly id?: unknown }).id;
  if (typeof id !== "string") return null;
  if (UUID.test(id)) return `decision:${id.toLowerCase()}`;
  if (DECISION_KEY.test(id)) return id as DecisionKey;
  if (PLAIN_ID.test(id)) return `decision:${id}`;
  return null;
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
