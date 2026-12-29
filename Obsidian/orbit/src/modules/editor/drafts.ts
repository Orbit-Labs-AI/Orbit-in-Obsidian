import { writtenAt } from "../../shared/author.ts";
import {
  ageDrafts,
  DRAFTS_KEPT,
  deleteDraft,
  draftChanged,
  drafts,
  fields,
  setDraft,
  type DraftKey,
  type DraftRecord,
  type EditorDraftPort,
} from "../../contracts/editor.ts";
import { digest, Refusal, type Context, type Day, type Look, type Rec, type Speaker } from "../../kernel/index.ts";

const DAYS_KEPT = 90;
const DAY_MS = 86_400_000;
const MAX_KEY_LENGTH = 200;
const MAX_PREVIEW_LENGTH = 240;

export function draftKeyToId(key: DraftKey): string {
  const raw = JSON.stringify(key);
  if (raw.length <= MAX_KEY_LENGTH) return raw;
  const prefix = key[0].slice(0, 40);
  return `${prefix}:${digest(raw)}`;
}

export function draftPreview(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, MAX_PREVIEW_LENGTH);
}

export function draftPartsOf(row: Rec<typeof drafts>): DraftKey {
  if (row.parts.length > 0) return row.parts as unknown as DraftKey;
  try {
    const parsed = JSON.parse(row.key);
    if (Array.isArray(parsed) && parsed.length > 0 && parsed.every(item => typeof item === "string")) {
      return parsed as unknown as DraftKey;
    }
  } catch {
  }
  return [row.module || "editor", row.key];
}

export const draftAt = (look: Look, row: Rec<typeof drafts>) =>
  row.at ?? writtenAt(look.wrote(drafts, row.key, "text"));

function rowToDraftRecord(look: Look, row: Rec<typeof drafts>, text: string): DraftRecord {
  return {
    key: draftPartsOf(row),
    text,
    at: draftAt(look, row) ?? "",
    ...(row.picks.length ? { picks: row.picks } : {}),
    ...(row.lapsed?.length ? { lapsed: row.lapsed } : {}),
    ...(row.base ? { base: row.base } : {}),
    ...(row.sending ? { sending: row.sending } : {}),
    ...(row.question ? { question: row.question } : {}),
  };
}

export function oldestClosed(look: Look, isOpen: (key: DraftKey) => boolean) {
  const all = [...look.all(drafts)];
  if (all.length < DRAFTS_KEPT) return;
  let oldest: Rec<typeof drafts> | undefined;
  let earliest = Infinity;
  for (const row of all) {
    const at = draftAt(look, row);
    const edited = at ? Date.parse(at) : -Infinity;
    if (edited < earliest && !isOpen(draftPartsOf(row))) {
      oldest = row;
      earliest = edited;
    }
  }
  if (!oldest) throw new Refusal("full", setDraft.refuses.full);
  return oldest;
}

const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10) as Day;

export const uncounted = (look: Look, isOpen: (key: DraftKey) => boolean, now: number) =>
  [...look.all(drafts)].filter(row => row.idle?.on !== dayOf(now) && !isOpen(draftPartsOf(row)));

export function idleAfter(look: Look, row: Rec<typeof drafts>, now: number) {
  const days = (row.idle?.days ?? 0) + 1, edited = Date.parse(draftAt(look, row) ?? "");
  return days >= DAYS_KEPT && edited < now - DAYS_KEPT * DAY_MS ? null : { days, on: dayOf(now) };
}

const inTurn = (context: Context, run: (caller: Speaker) => Promise<void>) =>
  context.work.run({ keys: ["drafts"], lane: "now", from: context.own }, run);

export async function sweepDrafts(context: Context, isOpen: (key: DraftKey) => boolean): Promise<void> {
  const due = () => uncounted(context, isOpen, context.now()).map(row => row.$.revision);
  if (!due().length) return;
  let removed: readonly { readonly draft: string; readonly module: string }[] = [];
  await inTurn(context, async caller => {
    const expect = due();
    if (expect.length) ({ removed } = (await caller.call(ageDrafts, {}, { expect })).out);
  });
  for (const gone of removed) if (!context.signal.aborted) context.emit(draftChanged, { ...gone, kind: "deleted" });
}

export function createKernelDraftPort(context: Context, isOpen: (key: DraftKey) => boolean): EditorDraftPort {
  const mustRun = () => {
    if (context.signal.aborted) throw new Refusal("off", fields.missing);
  };
  return {
    async get(key) {
      if (context.signal.aborted) return undefined;
      const id = draftKeyToId(key);
      let found: DraftRecord | undefined;
      await inTurn(context, async () => {
        const row = context.get(drafts, id);
        if (row) found = rowToDraftRecord(context, row, (await context.text(drafts, id, "text")).text);
      });
      return found;
    },
    async put(draft, options) {
      mustRun();
      const id = draftKeyToId(draft.key);
      const module = draft.key[0];
      await inTurn(context, async caller => {
        const oldest = options?.replace === false || context.get(drafts, id) ? undefined : oldestClosed(context, isOpen);
        await caller.call(setDraft, {
          draft: id,
          ...(oldest ? { replace: oldest.key } : {}),
          module,
          parts: [...draft.key],
          preview: draftPreview(draft.text),
          text: draft.text,
          picks: (draft.picks ?? []).map(({ id, trigger, value, text, from, to }) => ({ id, trigger, value, text, from, to })),
          lapsed: (draft.lapsed ?? []).map(({ id, trigger, value, text, from, to }) => ({ id, trigger, value, text, from, to })),
          base: draft.base ? { text: draft.base.text, revision: draft.base.revision } : null,
          sending: draft.sending ?? null,
          question: draft.question ?? null,
          ...(draft.at ? { at: draft.at } : {}),
        }, oldest ? { expect: oldest.$.revision } : {});
        if (oldest && !context.signal.aborted) {
          context.emit(draftChanged, { draft: oldest.key, module: oldest.module, kind: "deleted" });
        }
      });
      if (!context.signal.aborted) {
        context.emit(draftChanged, { draft: id, module, kind: "saved" });
      }
    },
    async delete(key) {
      mustRun();
      const id = draftKeyToId(key);
      const module = key[0];
      let removed = false;
      await inTurn(context, async caller => {
        const row = context.get(drafts, id);
        if (!row) return;
        await caller.call(deleteDraft, { draft: id }, { expect: row.$.revision });
        removed = true;
      });
      if (removed && !context.signal.aborted) {
        context.emit(draftChanged, { draft: id, module, kind: "deleted" });
      }
    },
    async list() {
      if (context.signal.aborted) return [];
      const rows = [...context.all(drafts)];
      if (!rows.length) return [];
      const texts = await context.texts(
        drafts,
        rows.map(row => row.key),
        "text",
      );
      return rows.map(row => rowToDraftRecord(context, row, texts.get(row.key) ?? ""));
    },
  };
}
