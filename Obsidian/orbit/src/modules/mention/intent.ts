export type MentionGesture = "send" | "note-ask";

export type MentionTarget =
  | Readonly<{ kind: "agent"; ownerId: string; agentId: string }>
  | Readonly<{ kind: "external-tool"; toolId: string }>
  | Readonly<{ kind: "reference" }>;

export type MentionProposal = Readonly<{
  gesture: MentionGesture;
  requestId: string;
  actorId: string;
  targets: readonly MentionTarget[];
  content: string;
  revision: string;
}>;

export type InertWhy = "nobody" | "unusable" | "waiting" | "finished";

export type MentionDecision<P extends MentionProposal = MentionProposal> =
  | Readonly<{ decision: "inert"; why: InertWhy }>
  | Readonly<{ decision: "request"; proposal: Readonly<P> }>
  | Readonly<{
      decision: "ask";
      proposal: Readonly<P>;
      confirm<Q extends MentionProposal>(current: Q): MentionDecision<Q>;
      cancel(): void;
    }>;

export type MentionGate = Readonly<{
  propose<P extends MentionProposal>(proposal: P): MentionDecision<P>;
  cancel(): void;
}>;

type ParsedProposal<P extends MentionProposal> =
  | Readonly<{ kind: "non-local" }>
  | Readonly<{ kind: "local-inert"; why: "nobody" | "unusable" }>
  | Readonly<{ kind: "valid"; proposal: Readonly<P>; needsConfirm: boolean }>;

type PendingAsk = Readonly<{
  token: symbol;
  proposal: Readonly<MentionProposal>;
}>;

const inert = (why: InertWhy): Readonly<{ decision: "inert"; why: InertWhy }> => Object.freeze({ decision: "inert", why });
const INVALID = Symbol("invalid");
const UNSAFE_ID = /[\p{Cc}\p{Cf}\u2028\u2029]/u;
const MAX_DEPTH = 32;

function concrete(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value !== "*"
    && value === value.trim() && !UNSAFE_ID.test(value);
}

function collectKeys(obj: object): string[] {
  const keys = new Set<string>();
  for (const key of Object.getOwnPropertyNames(obj)) {
    const desc = Object.getOwnPropertyDescriptor(obj, key);
    if (desc && (desc.enumerable || typeof desc.get === "function")) keys.add(key);
  }
  let proto: object | null = Object.getPrototypeOf(obj);
  while (proto !== null && proto !== Object.prototype) {
    for (const key of Object.getOwnPropertyNames(proto)) {
      if (key === "constructor") continue;
      const desc = Object.getOwnPropertyDescriptor(proto, key);
      if (desc && (desc.enumerable || typeof desc.get === "function")) keys.add(key);
    }
    proto = Object.getPrototypeOf(proto);
  }
  return [...keys];
}

function snapshotValue(value: unknown, depth: number, visiting: Set<object>): unknown {
  if (depth > MAX_DEPTH) return INVALID;
  if (
    value === null
    || typeof value === "string"
    || typeof value === "number"
    || typeof value === "boolean"
    || typeof value === "undefined"
    || typeof value === "bigint"
  ) {
    return value;
  }
  if (typeof value !== "object") return INVALID;
  if (visiting.has(value)) return INVALID;
  visiting.add(value);
  try {
    if (Array.isArray(value)) {
      const copy: unknown[] = [];
      for (let i = 0; i < value.length; i++) {
        if (!(i in value)) return INVALID;
        const item = snapshotValue(value[i], depth + 1, visiting);
        if (item === INVALID) return INVALID;
        copy.push(item);
      }
      return Object.freeze(copy);
    }
    if (Object.prototype.toString.call(value) !== "[object Object]") return INVALID;
    const copy: Record<string, unknown> = {};
    const record = value as Record<string, unknown>;
    for (const key of collectKeys(value)) {
      const cloned = snapshotValue(record[key], depth + 1, visiting);
      if (cloned === INVALID) return INVALID;
      Object.defineProperty(copy, key, {
        value: cloned,
        enumerable: true,
        writable: false,
        configurable: false,
      });
    }
    return Object.freeze(copy);
  } catch {
    return INVALID;
  } finally {
    visiting.delete(value);
  }
}

function classifyTarget(target: unknown, actorId: string): "invalid" | "reference" | "own" | "confirm" {
  if (!target || typeof target !== "object" || Array.isArray(target)) return "invalid";
  const record = target as Record<string, unknown>;
  if (record.kind === "reference") return "reference";
  if (record.kind === "agent") {
    if (!concrete(record.ownerId) || !concrete(record.agentId)) return "invalid";
    return record.ownerId === actorId ? "own" : "confirm";
  }
  if (record.kind === "external-tool") {
    return concrete(record.toolId) ? "confirm" : "invalid";
  }
  return "invalid";
}

function parseProposal<P extends MentionProposal>(input: unknown): ParsedProposal<P> {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { kind: "non-local" };
  const snapped = snapshotValue(input, 0, new Set());
  if (snapped === INVALID || !snapped || typeof snapped !== "object" || Array.isArray(snapped)) {
    return { kind: "non-local" };
  }
  const record = snapped as Record<string, unknown>;
  if (record.gesture !== "send" && record.gesture !== "note-ask") return { kind: "non-local" };
  if (
    !concrete(record.requestId)
    || !concrete(record.actorId)
    || !concrete(record.revision)
    || typeof record.content !== "string"
    || !Array.isArray(record.targets)
  ) {
    return { kind: "local-inert", why: "unusable" };
  }
  let actionable = 0;
  let needsConfirm = false;
  for (const target of record.targets) {
    const status = classifyTarget(target, record.actorId);
    if (status === "invalid") return { kind: "local-inert", why: "unusable" };
    if (status === "reference") continue;
    actionable++;
    if (status === "confirm") needsConfirm = true;
  }
  if (actionable === 0) return { kind: "local-inert", why: "nobody" };
  return { kind: "valid", proposal: snapped as Readonly<P>, needsConfirm };
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  const left = Object.keys(a);
  const right = Object.keys(b);
  if (left.length !== right.length) return false;
  const aRec = a as Record<string, unknown>;
  const bRec = b as Record<string, unknown>;
  for (const key of left) {
    if (!Object.hasOwn(bRec, key) || !deepEqual(aRec[key], bRec[key])) return false;
  }
  return true;
}

export function createMentionGate(): MentionGate {
  let pending: PendingAsk | undefined;
  let closed = false;
  let busy = false;

  function makeAsk<P extends MentionProposal>(proposal: Readonly<P>): MentionDecision<P> {
    const token = Symbol("ask");
    pending = { token, proposal };
    return Object.freeze({
      decision: "ask",
      proposal,
      confirm<Q extends MentionProposal>(current: Q): MentionDecision<Q> {
        if (busy && !closed) return inert("waiting");
        if (closed || pending?.token !== token) return inert("finished");
        const shown = pending.proposal;
        pending = undefined;
        busy = true;
        let parsed: ParsedProposal<Q>;
        try {
          parsed = parseProposal<Q>(current);
        } finally {
          busy = false;
        }
        if (closed) return inert("finished");
        if (parsed.kind !== "valid") {
          closed = true;
          return inert(parsed.kind === "local-inert" ? parsed.why : "unusable");
        }
        if (deepEqual(shown, parsed.proposal)) {
          closed = true;
          return Object.freeze({ decision: "request", proposal: shown as unknown as Readonly<Q> });
        }
        return makeAsk(parsed.proposal);
      },
      cancel(): void {
        if (closed || busy || pending?.token !== token) return;
        pending = undefined;
        closed = true;
      },
    });
  }

  return Object.freeze({
    propose<P extends MentionProposal>(proposal: P): MentionDecision<P> {
      if (closed) return inert("finished");
      if (busy) return inert("waiting");
      busy = true;
      let parsed: ParsedProposal<P>;
      try {
        parsed = parseProposal<P>(proposal);
      } finally {
        busy = false;
      }
      if (closed) return inert("finished");
      if (parsed.kind === "non-local") return inert("unusable");
      if (parsed.kind === "local-inert") {
        if (pending) {
          pending = undefined;
          closed = true;
        }
        return inert(parsed.why);
      }
      if (pending) {
        if (deepEqual(pending.proposal, parsed.proposal)) return inert("waiting");
        return makeAsk(parsed.proposal);
      }
      if (!parsed.needsConfirm) {
        closed = true;
        return Object.freeze({ decision: "request", proposal: parsed.proposal });
      }
      return makeAsk(parsed.proposal);
    },
    cancel(): void {
      pending = undefined;
      closed = true;
    },
  });
}
