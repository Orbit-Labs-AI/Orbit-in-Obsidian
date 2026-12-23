"use strict";

const REQUEST_CODES = Object.freeze({
  INVALID_ARGUMENT: "A parameter is missing, unknown or invalid, a path among them that climbs out of the vault or starts at its root. Fix the request; do not send it unchanged again.",
  UNKNOWN_OPERATION: "No plugin of this build answers the operation.",
  FORBIDDEN: "The operator may not do this: the edit rules, a protected page, the page's or folder's owners, the maintainers or the tie-breaker decide.",
  HIDDEN_PATH: "The path lies where agents do not work: a hidden, archived or private folder, or a path that the settings or the protocol exclude.",
  NOT_FOUND: "The item does not exist, or no longer exists.",
  CONFLICT: "The item changed during the request, or its state does not allow the action now. Read it again, then decide.",
  NOT_READY: "The vault or the plugin is not ready: the identity, the store, the shared log or the rules are loading or need repair.",
  PLUGIN_DISABLED: "The plugin that answers the operation is disabled, or older than the operation needs.",
  TRANSPORT_ERROR: "The request did not reach the plugin, or its result did not come back. Do not repeat a write before you read its state.",
  FAILED: "Any other failure. Read the message; do not repeat a write whose result is unknown.",
});
const DETAIL_CODES = Object.freeze({
  INVALID_ARGUMENT: Object.freeze(["invalid", "format", "path", "choice", "choose", "other-choice", "other-choose", "deadline", "ambiguous", "ORBIT_COMMENT_SELECTOR_AMBIGUOUS"]),
  UNKNOWN_OPERATION: Object.freeze(["ORBIT_REQUEST_UNKNOWN_OPERATION"]),
  FORBIDDEN: Object.freeze(["not-owner", "owner", "not-tiebreaker", "access", "review", "not-editable", "refused"]),
  NOT_FOUND: Object.freeze(["not-found", "deleted", "ORBIT_COMMENT_SELECTOR_NOT_FOUND"]),
  CONFLICT: Object.freeze(["stale", "conflict", "running", "counting", "decided", "not-open", "ended", "archived", "empty", "below-quorum", "tie", "not-tied"]),
  PLUGIN_DISABLED: Object.freeze(["ORBIT_COMMENTS_OUTDATED", "ORBIT_BOARD_LAYOUT_UNSUPPORTED"]),
  TRANSPORT_ERROR: Object.freeze(["damaged"]),
});
const STABLE = new Set(Object.keys(REQUEST_CODES));

function requestRefusal(message, code, extra = {}) {
  return Object.assign(new Error(message), { code: STABLE.has(code) ? code : "FAILED", memberMessage: message, ...extra });
}

function stableCode(code) {
  if (typeof code !== "string" || !code) return "";
  if (STABLE.has(code)) return code;
  for (const [stable, details] of Object.entries(DETAIL_CODES)) if (details.includes(code)) return stable;
  return "";
}

function requestError(error) {
  const failure = error instanceof Error ? error : new Error(String(error ?? "Unknown error"));
  const original = typeof failure.code === "string" ? failure.code : "";
  const code = stableCode(original) || "FAILED";
  try {
    if (original && original !== code && failure.detail === undefined) failure.detail = original;
    failure.code = code;
    return failure;
  } catch {
    return Object.assign(new Error(failure.message), { code, ...(original && original !== code ? { detail: original } : {}) });
  }
}

module.exports = { REQUEST_CODES, DETAIL_CODES, requestRefusal, stableCode, requestError };
