import { appendFileSync, mkdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";

/**
 * A session-scoped write-ahead journal, separate from Pi's model context and
 * owned by this extension. Pi defers creating a session file until the first
 * conversation message, so CustomEntry alone cannot retain a failed first input.
 */
export function createTraceWriter(sessionManager, direction = "prompt") {
  const sessionFile = sessionManager.getSessionFile();
  const sessionId = sessionManager.getSessionId();
  const parentEntryId = sessionManager.getLeafId();
  // Respect explicit --no-session / SDK in-memory sessions: never silently log.
  const path = sessionFile
    ? join(dirname(sessionFile), `${direction}-translations`, basename(sessionFile))
    : undefined;
  return {
    path,
    sessionId,
    append(data) {
      if (!path) return;
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      // One append per JSONL record. flush fsyncs before returning (Node >=22).
      // If recording fails, the input hook blocks rather than losing the trace
      // while still allowing the prompt to reach the main model.
      appendFileSync(path, JSON.stringify({
        type: `${direction}_translation`,
        schemaVersion: 1,
        timestamp: new Date().toISOString(),
        sessionId,
        sessionFile,
        parentEntryId,
        ...data,
      }) + "\n", { encoding: "utf8", mode: 0o600, flush: true });
    },
  };
}
