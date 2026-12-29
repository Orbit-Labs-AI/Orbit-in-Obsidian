import { decisionModule } from "../../contracts/decision.ts";
import {
  DECISION_DRAFT_UNDO_MS, decisionDrafts, discardDecisionDraft, importLegacyDecisionDrafts,
  keepDecisionDraft, listDecisionDrafts, purgeDecisionDraft, restoreDecisionDraft,
  type DecisionDraftKey,
} from "../../contracts/decision-drafts.ts";
import { digest, Refusal, type Context, type Implementation, type Of, type Rec } from "../../kernel/index.ts";
import type { Keep } from "../../ui/index.ts";

type Priority = Rec<typeof decisionDrafts>["priority"];
type DraftRow = Rec<typeof decisionDrafts>;
type KeepInput = Of<typeof keepDecisionDraft.input>;
type ListOut = Of<typeof listDecisionDrafts.output>;

const PRIORITIES = new Set<Priority>(["none", "low", "medium", "high", "urgent"]);
const LEGACY_KEYS = ["orbit-decisions-drafts", "orbit-ui-draft:choice"] as const;
const LEGACY_PREFIXES = ["orbit-decisions-drafts:", "orbit-ui-draft:choice"] as const;

export interface ParsedLegacyDraft {
  readonly legacyKey: string;
  readonly account: string;
  readonly scoped: boolean;
  readonly target: `decision:${string}` | null;
  readonly question: string;
  readonly options: readonly string[];
  readonly background: string;
  readonly reason: string;
  readonly ownWords: string;
  readonly closes: string | null;
  readonly priority: Priority;
}

function asString(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function asPriority(value: unknown): Priority {
  return typeof value === "string" && PRIORITIES.has(value as Priority) ? value as Priority : "none";
}

function asIso(value: unknown): string | null {
  if (typeof value === "string" && value.trim() && Number.isFinite(Date.parse(value))) return new Date(Date.parse(value)).toISOString();
  if (value && typeof value === "object" && "date" in value) {
    const rec = value as { date?: unknown; time?: unknown };
    const date = asString(rec.date, 20);
    if (!date) return null;
    const time = asString(rec.time, 10) || "23:59";
    const parsed = Date.parse(`${date}T${time}:00Z`);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
  }
  return null;
}

function extractOptions(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (out.length >= 20) break;
    if (typeof item === "string") {
      const text = item.trim().slice(0, 200);
      if (text) out.push(text);
    } else if (item && typeof item === "object") {
      const rec = item as { label?: unknown; words?: unknown };
      const text = asString(rec.words ?? rec.label, 200);
      if (text) out.push(text);
    }
  }
  return out;
}

function asTarget(id: unknown): `decision:${string}` | null {
  const raw = asString(id, 180);
  if (!raw) return null;
  if (raw.startsWith("decision:")) return raw as `decision:${string}`;
  if (/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(raw)) return `decision:${raw.toLowerCase()}`;
  return null;
}

function parseItem(storageKey: string, item: unknown, index: number, defaultAccount: string): ParsedLegacyDraft | null {
  if (!item || typeof item !== "object") return null;
  const obj = item as Record<string, unknown>;
  const creation = obj["creation"] && typeof obj["creation"] === "object" ? (obj["creation"] as Record<string, unknown>) : null;
  const typedCreation = creation?.["typed"] && typeof creation["typed"] === "object" ? (creation["typed"] as Record<string, unknown>) : creation;
  const definition = obj["definition"] && typeof obj["definition"] === "object" ? (obj["definition"] as Record<string, unknown>) : null;
  const typedDef = definition?.["typed"] && typeof definition["typed"] === "object" ? (definition["typed"] as Record<string, unknown>) : definition;
  const contextSec = obj["context"] && typeof obj["context"] === "object" ? (obj["context"] as Record<string, unknown>) : null;
  const typedCtx = contextSec?.["typed"] && typeof contextSec["typed"] === "object" ? (contextSec["typed"] as Record<string, unknown>) : contextSec;
  const ballotSec = obj["ballot"] && typeof obj["ballot"] === "object" ? (obj["ballot"] as Record<string, unknown>) : null;
  const typedBallot = ballotSec?.["typed"] && typeof ballotSec["typed"] === "object" ? (ballotSec["typed"] as Record<string, unknown>) : ballotSec;
  const answerRec = typedBallot?.["answer"] && typeof typedBallot["answer"] === "object" ? (typedBallot["answer"] as Record<string, unknown>) : null;

  const src = typedCreation ?? typedDef ?? obj;
  const question = asString(src["question"] ?? src["title"] ?? obj["question"] ?? obj["title"] ?? obj["text"], 300);
  const options = extractOptions(src["options"] ?? obj["options"]);
  const background = asString(typedCtx?.["rationale"] ?? src["rationale"] ?? src["background"] ?? obj["rationale"] ?? obj["background"], 10_000);
  const reason = asString(src["reason"] ?? obj["reason"], 10_000);
  const ownWords = asString(answerRec?.["otherText"] ?? obj["ownWords"] ?? obj["otherText"], 200);
  const closes = asIso(src["closesAt"] ?? src["closes"] ?? obj["closesAt"] ?? obj["closes"]);
  const priority = asPriority(src["priority"] ?? obj["priority"]);

  if (!question && !options.length && !background && !reason && !ownWords) return null;

  const keyActor = storageKey.startsWith("orbit-decisions-drafts:") ? storageKey.slice("orbit-decisions-drafts:".length).trim() : "";
  const explicitAccount = asString(obj["actor"] ?? obj["account"] ?? keyActor, 80);
  const account = explicitAccount || defaultAccount;
  const target = asTarget(obj["id"] ?? obj["decisionId"]);
  const legacyKey = `${storageKey}#${asString(obj["id"], 80) || index}`.slice(0, 200);

  return { legacyKey, account, scoped: Boolean(explicitAccount), target, question, options, background, reason, ownWords, closes, priority };
}

export function parseLegacyDraftStorage(
  entries: readonly { readonly key: string; readonly raw: string }[],
  defaultAccount: string,
): ParsedLegacyDraft[] {
  const out: ParsedLegacyDraft[] = [];
  for (const { key, raw } of entries) {
    if (!raw.trim()) continue;
    let parsed: unknown;
    try { parsed = JSON.parse(raw); } catch { continue; }
    if (Array.isArray(parsed)) {
      for (const [i, item] of parsed.entries()) {
        const one = parseItem(key, item, i, defaultAccount);
        if (one) out.push(one);
      }
    } else if (parsed && typeof parsed === "object") {
      const one = parseItem(key, parsed, 0, defaultAccount);
      if (one) out.push(one);
      else {
        const values = Object.values(parsed as Record<string, unknown>);
        for (const [i, item] of values.entries()) {
          const nested = parseItem(key, item, i, defaultAccount);
          if (nested) out.push(nested);
        }
      }
    }
  }
  return out;
}

export function readLegacyStorageEntries(
  keep?: Keep,
  win?: { readonly localStorage?: { readonly length: number; key(i: number): string | null; getItem(k: string): string | null } },
): { readonly key: string; readonly raw: string }[] {
  const seen = new Map<string, string>();
  const storage = win?.localStorage;
  if (storage) {
    try {
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i);
        if (!key) continue;
        const matched = LEGACY_KEYS.includes(key as (typeof LEGACY_KEYS)[number]) || LEGACY_PREFIXES.some(p => key.startsWith(p));
        if (!matched) continue;
        const val = storage.getItem(key);
        if (val) seen.set(key, val);
      }
    } catch {}
  }
  if (keep) {
    for (const key of LEGACY_KEYS) {
      if (seen.has(key)) continue;
      const val = keep.read(key);
      if (typeof val === "string" && val.trim()) seen.set(key, val);
      else if (val && typeof val === "object") {
        try { seen.set(key, JSON.stringify(val)); } catch {}
      }
    }
  }
  return [...seen.entries()].slice(0, 50).map(([key, raw]) => ({ key, raw: raw.slice(0, 50_000) }));
}

function isExpired(row: DraftRow, now: number): boolean {
  if (!row.discardedAt) return false;
  const at = Date.parse(row.discardedAt);
  return !Number.isFinite(at) || now - at > DECISION_DRAFT_UNDO_MS;
}

function isClearedLegacy(row: DraftRow): boolean {
  return row.source === "legacy" && Boolean(row.discardedAt)
    && !row.question && !row.options.length && !row.background.length && !row.reason.length && !row.ownWords && !row.target && !row.closes;
}

export function decisionDraftOps(context: Context): Pick<
  Implementation<typeof decisionModule>["operations"],
  "discardDecisionDraft" | "importLegacyDecisionDrafts" | "keepDecisionDraft" | "listDecisionDrafts" | "purgeDecisionDraft" | "restoreDecisionDraft"
> {
  const workspace = () => context.workspace.name;
  let serial = 0;

  return {
    keepDecisionDraft(tx, input: KeepInput) {
      const account = tx.by.person;
      const ws = workspace();
      const nowIso = new Date(context.now()).toISOString();
      const existing = input.draft ? tx.get(decisionDrafts, input.draft) : undefined;
      if (existing && !isClearedLegacy(existing) && existing.account === account && existing.workspace === ws) {
        tx.change(decisionDrafts, existing.key, {
          ...(input.target !== undefined && { target: input.target }),
          ...(input.question !== undefined && { question: input.question }),
          ...(input.options !== undefined && { options: [...input.options] }),
          ...(input.background !== undefined && { background: input.background }),
          ...(input.reason !== undefined && { reason: input.reason }),
          ...(input.ownWords !== undefined && { ownWords: input.ownWords }),
          ...(input.closes !== undefined && { closes: input.closes }),
          ...(input.priority !== undefined && { priority: input.priority }),
          updatedAt: nowIso,
          discardedAt: null,
        });
        return { draft: existing.key };
      }
      const key = (!existing && input.draft)
        ? input.draft
        : `decision-draft:${digest(JSON.stringify([account, ws, input.target ?? "", input.question ?? "", nowIso, ++serial]))}` as DecisionDraftKey;
      const created = tx.create(decisionDrafts, {
        account,
        workspace: ws,
        ...(input.target ? { target: input.target } : {}),
        question: input.question ?? "",
        options: input.options ? [...input.options] : [],
        background: input.background ?? "",
        reason: input.reason ?? "",
        ownWords: input.ownWords ?? "",
        ...(input.closes ? { closes: input.closes } : {}),
        priority: input.priority ?? "none",
        source: "current",
        updatedAt: nowIso,
      }, { key });
      return { draft: created };
    },

    async listDecisionDrafts({ includeDiscarded }, eye): Promise<ListOut> {
      const account = eye.by.person;
      const ws = workspace();
      const now = context.now();
      const matched = [...eye.all(decisionDrafts)]
        .filter(row => row.account === account && row.workspace === ws)
        .filter(row => {
          if (!row.discardedAt) return true;
          return includeDiscarded === true && !isExpired(row, now);
        })
        .sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""))
        .slice(0, 100);

      const keys = matched.map(row => row.key);
      const [backgrounds, reasons] = keys.length
        ? await Promise.all([eye.texts(decisionDrafts, keys, "background"), eye.texts(decisionDrafts, keys, "reason")])
        : [new Map<string, string>(), new Map<string, string>()];

      return {
        drafts: matched.map(row => {
          const discardedMs = row.discardedAt ? Date.parse(row.discardedAt) : NaN;
          const restorableUntil = Number.isFinite(discardedMs) ? new Date(discardedMs + DECISION_DRAFT_UNDO_MS).toISOString() : null;
          return {
            draft: row.key,
            target: row.target ?? null,
            question: row.question,
            options: [...row.options],
            background: backgrounds.get(row.key) ?? "",
            reason: reasons.get(row.key) ?? "",
            ownWords: row.ownWords,
            closes: row.closes ?? null,
            priority: row.priority,
            source: row.source,
            updatedAt: row.updatedAt ?? new Date(now).toISOString(),
            discardedAt: row.discardedAt ?? null,
            restorableUntil,
          };
        }),
      };
    },

    discardDecisionDraft(tx, { draft }) {
      const row = tx.visible.get(decisionDrafts, draft);
      const now = context.now();
      if (!row || row.workspace !== workspace() || row.account !== tx.by.person || isClearedLegacy(row)) {
        throw new Refusal("missing", discardDecisionDraft.refuses!.missing!);
      }
      const nowIso = new Date(now).toISOString();
      const untilMs = now + DECISION_DRAFT_UNDO_MS;
      tx.change(decisionDrafts, draft, { discardedAt: nowIso });
      return { draft, restorableUntil: new Date(untilMs).toISOString() };
    },

    purgeDecisionDraft(tx, { draft }) {
      const row = tx.get(decisionDrafts, draft);
      if (!row || row.workspace !== workspace() || !isExpired(row, context.now())) return;
      if (row.source === "legacy") {
        if (isClearedLegacy(row)) return;
        tx.change(decisionDrafts, draft, {
          target: null,
          question: "",
          options: [],
          background: "",
          reason: "",
          ownWords: "",
          closes: null,
          priority: "none",
        });
        return;
      }
      tx.delete(decisionDrafts, draft);
    },

    restoreDecisionDraft(tx, { draft }) {
      const row = tx.get(decisionDrafts, draft);
      if (!row || row.workspace !== workspace()) throw new Refusal("missing", restoreDecisionDraft.refuses!.missing!);
      if (row.account !== tx.by.person) throw new Refusal("wrong-account", restoreDecisionDraft.refuses!["wrong-account"]!);
      if (!row.discardedAt) return { draft, question: row.question };
      const now = context.now();
      if (isClearedLegacy(row) || isExpired(row, now)) throw new Refusal("expired", restoreDecisionDraft.refuses!.expired!);
      tx.change(decisionDrafts, draft, { discardedAt: null, updatedAt: new Date(now).toISOString() });
      return { draft, question: row.question };
    },

    importLegacyDecisionDrafts(tx, { entries }) {
      const ws = workspace();
      const nowIso = new Date(context.now()).toISOString();
      const existingScoped = new Set<string>();
      const existingUnscoped = new Set<string>();
      for (const row of tx.all(decisionDrafts)) {
        if (row.workspace !== ws || !row.legacyKey) continue;
        existingScoped.add(`${row.account}:${row.legacyKey}`);
        existingUnscoped.add(row.legacyKey);
      }
      const parsed = parseLegacyDraftStorage(entries, tx.by.person);
      const imported: DecisionDraftKey[] = [];
      let skipped = 0;
      for (const item of parsed.slice(0, 50)) {
        if (item.account !== tx.by.person) {
          skipped += 1;
          continue;
        }
        const dedupe = `${item.account}:${item.legacyKey}`;
        if (existingScoped.has(dedupe) || (!item.scoped && existingUnscoped.has(item.legacyKey))) {
          skipped += 1;
          continue;
        }
        existingScoped.add(dedupe);
        if (!item.scoped) existingUnscoped.add(item.legacyKey);
        const key = `decision-draft:legacy-${digest(JSON.stringify([ws, item.scoped ? dedupe : item.legacyKey]))}` as DecisionDraftKey;
        if (tx.get(decisionDrafts, key)) {
          skipped += 1;
          continue;
        }
        tx.create(decisionDrafts, {
          account: item.account,
          workspace: ws,
          ...(item.target ? { target: item.target } : {}),
          question: item.question,
          options: [...item.options],
          background: item.background,
          reason: item.reason,
          ownWords: item.ownWords,
          ...(item.closes ? { closes: item.closes } : {}),
          priority: item.priority,
          source: "legacy",
          legacyKey: item.legacyKey,
          updatedAt: nowIso,
        }, { key });
        imported.push(key);
      }
      return { imported, skipped };
    },
  };
}

export function draftAlarms(context: Context): () => void {
  let watching = false;
  const sync = (key: DecisionDraftKey) => {
    const row = context.get(decisionDrafts, key);
    if (!row?.discardedAt || isClearedLegacy(row)) {
      context.work.forget(`draft-purge:${key}`);
      return;
    }
    const now = context.now();
    const at = Date.parse(row.discardedAt);
    if (!Number.isFinite(at) || now - at > DECISION_DRAFT_UNDO_MS) {
      context.work.forget(`draft-purge:${key}`);
      void Promise.resolve(context.own.call(purgeDecisionDraft, { draft: key }, { expect: row.$.revision })).catch(() => {});
      return;
    }
    const until = at + DECISION_DRAFT_UNDO_MS;
    context.work.at(new Date(until + 50).toISOString(), `draft-purge:${key}`, async () => {
      const latest = context.get(decisionDrafts, key);
      if (latest && isExpired(latest, context.now())) {
        try { await context.own.call(purgeDecisionDraft, { draft: key }, { expect: latest.$.revision }); } catch {}
      }
    }, "every-device");
  };
  return () => {
    if (watching) {
      for (const row of context.all(decisionDrafts)) if (row.discardedAt) sync(row.key);
      return;
    }
    watching = true;
    context.defer(context.live(decisionDrafts, {}, (rows, change) => {
      if (change.all) for (const row of rows) sync(row.key);
      else for (const key of [...change.came, ...change.changed, ...change.went]) sync(key);
    }));
  };
}
