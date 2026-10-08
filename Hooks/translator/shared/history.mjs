import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { canReuseTranslation, CONFIG_URL, SYSTEM_PROMPT } from "./core.mjs";
import { LITERAL_RULES_VERSION } from "./literals.mjs";

// A translation is context-free: intentionally independent of the current main
// model and the optional language suffix. Changing this contract invalidates it.
export const CONTRACT = createHash("sha256").update(LITERAL_RULES_VERSION + "\n" + SYSTEM_PROMPT).digest("hex");
export const historyPath = () => join(dirname(process.env.AGENT_TRANSLATE_CONFIG || fileURLToPath(CONFIG_URL)), "history", "input.jsonl");
export const promptKey = (text) => createHash("sha256").update(CONTRACT + "\n" + text).digest("hex");

export function readRecords(path) {
  try {
    return readFileSync(path, "utf8").split("\n").filter(Boolean).flatMap((line) => {
      try {
        const record = JSON.parse(line);
        return record && typeof record === "object" && !Array.isArray(record) ? [record] : [];
      } catch { return []; } // Tolerate torn appends and non-record JSON without rewriting history.
    });
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

export function appendRecord(path, data) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  // Leading newline isolates the next record even after a torn final append.
  appendFileSync(path, "\n" + JSON.stringify(data) + "\n", { encoding: "utf8", mode: 0o600, flush: true });
}

export function createHistory(path) {
  const values = new Map();
  let stamp;
  const valid = (data) => data && data.status === "translated" &&
    typeof data.original === "string" && typeof data.translated === "string" && data.translated.trim() &&
    data.original !== data.translated && (!data.contract || data.contract === CONTRACT);
  const refresh = () => {
    if (!path) return;
    let next;
    try { const s = statSync(path); next = `${s.ino}:${s.size}:${s.mtimeMs}`; }
    catch (e) { if (e.code !== "ENOENT") throw e; }
    if (next === stamp) return;
    values.clear();
    for (const data of readRecords(path)) {
      if (data.contract === CONTRACT && valid(data)) values.set(promptKey(data.original), data);
    }
    stamp = next;
  };
  return {
    get(text) { refresh(); return values.get(promptKey(text)); },
    put(data) {
      if (!valid(data)) return;
      refresh();
      const key = promptKey(data.original);
      const previous = values.get(key);
      if (previous && canReuseTranslation(data.original, previous.translated)) return;
      const record = { ...data, contract: CONTRACT, key };
      if (path) appendRecord(path, record);
      values.set(key, record);
      // Refresh on next lookup, including records other sessions may append.
    },
  };
}
