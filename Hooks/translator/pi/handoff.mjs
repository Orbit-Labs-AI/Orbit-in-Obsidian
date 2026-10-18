import { createHash } from "node:crypto";

// Explicit ownership for tasks the parent has actually prepared, not every
// process it happens to launch. Environment metadata contains hashes/lengths,
// never prompt/report text or credentials. No files or model-context records.
const KEY = "TRANSLATOR_PI_HANDOFF";
const digest = (text) => createHash("sha256").update(text).digest("hex");
const descriptor = (text, chain) => (chain ? text.split("{previous}") : [text])
  .map((part) => ({ length: part.length, hash: digest(part) }));

export function matchesHandoff(text, parts) {
  if (typeof text !== "string" || !Array.isArray(parts) || !parts.length || parts.length > 128 ||
    !parts.every((part) => Number.isSafeInteger(part?.length) && part.length >= 0 && /^[a-f0-9]{64}$/.test(part.hash))) return false;
  const fixed = parts.reduce((n, part) => n + part.length, 0), slots = parts.length - 1;
  const width = slots ? (text.length - fixed) / slots : 0;
  if (slots ? !Number.isInteger(width) || width < 0 : text.length !== fixed) return false;
  let at = 0, previous;
  for (const [index, part] of parts.entries()) {
    const span = text.slice(at, at + part.length);
    if (digest(span) !== part.hash) return false;
    at += part.length;
    if (index < slots) {
      const value = text.slice(at, at + width);
      if (previous !== undefined && previous !== value) return false;
      previous = value;
      at += width;
    }
  }
  return at === text.length;
}

export function createParentHandoff() {
  const pending = new Map();
  const publish = () => {
    if (pending.size) process.env[KEY] = JSON.stringify({ version: 1, parent: process.pid, tasks: [...pending.values()].flat() });
    else delete process.env[KEY];
  };
  return {
    prepare(id, plan) {
      pending.set(id, plan.tasks.map(({ task }) => descriptor(task, plan.mode === "chain")));
      publish();
    },
    finish(id) { pending.delete(id); publish(); },
    clear() { pending.clear(); publish(); },
  };
}

// Capture inherited metadata once; /reload must not mistake this process's own
// current child assignments for the assignment it received from its parent.
const INHERITED = Symbol.for("orbit-labs.translator.handoff");
export function childHandoff() {
  const inherited = globalThis[INHERITED] ??= { raw: process.env[KEY], owned: false };
  let ticket;
  try { ticket = JSON.parse(inherited.raw); } catch { /* Ordinary/manual child. */ }
  return {
    input(ctx, event) {
      inherited.owned = ctx.mode === "json" && ticket?.version === 1 && ticket.parent === process.ppid && Array.isArray(ticket.tasks) &&
        ticket.tasks.some((parts) => matchesHandoff(event.text, parts) ||
          (event.text?.startsWith("Task: ") && matchesHandoff(event.text.slice(6), parts)));
      return inherited.owned;
    },
    output: (ctx) => ctx.mode === "json" && inherited.owned,
  };
}
