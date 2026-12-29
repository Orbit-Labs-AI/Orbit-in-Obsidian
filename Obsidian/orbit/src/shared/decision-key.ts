import type { DecisionKey } from "../contracts/decision.ts";

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const DECISION_KEY = /^decision:[A-Za-z0-9][A-Za-z0-9._-]{0,180}$/;
const PLAIN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export function oldDecisionKey(text: string, exact = false): DecisionKey | null {
  if (text.length > 1024) return null;
  let value: unknown;
  try {
    value = JSON.parse(text.trim());
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  if (exact && Object.keys(value).length !== 1) return null;
  return decisionKey((value as { readonly id?: unknown }).id);
}

export function decisionKey(id: unknown): DecisionKey | null {
  if (typeof id !== "string") return null;
  if (UUID.test(id)) return `decision:${id.toLowerCase()}`;
  if (DECISION_KEY.test(id)) return id as DecisionKey;
  if (PLAIN_ID.test(id)) return `decision:${id}`;
  return null;
}
