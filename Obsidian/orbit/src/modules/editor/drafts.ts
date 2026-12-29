import { writtenAt } from "../../shared/author.ts";
import {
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
import { digest, Refusal, type Context, type Rec } from "../../kernel/index.ts";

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

const draftAt = (row: Rec<typeof drafts>) => row.at ?? writtenAt(row.$.last);

export function rowToDraftRecord(row: Rec<typeof drafts>, text: string): DraftRecord {
  return {
    key: draftPartsOf(row),
    text,
    at: draftAt(row) ?? "",
    ...(row.picks.length ? { picks: row.picks } : {}),
    ...(row.lapsed?.length ? { lapsed: row.lapsed } : {}),
    ...(row.base ? { base: row.base } : {}),
    ...(row.sending ? { sending: row.sending } : {}),
    ...(row.question ? { question: row.question } : {}),
  };
}

const editedAt = (row: Rec<typeof drafts>) => {
  const at = draftAt(row);
  return at ? Date.parse(at) : 0;
};

export function oldestClosed(rows: Iterable<Rec<typeof drafts>>, isOpen: (key: DraftKey) => boolean) {
  const all = [...rows];
  if (all.length < DRAFTS_KEPT) return;
  let oldest: Rec<typeof drafts> | undefined;
  for (const row of all) {
    if ((!oldest || editedAt(row) < editedAt(oldest)) && !isOpen(draftPartsOf(row))) oldest = row;
  }
  if (!oldest) throw new Refusal("full", setDraft.refuses.full);
  return oldest;
}

export function createKernelDraftPort(context: Context, isOpen: (key: DraftKey) => boolean): EditorDraftPort {
  const mustRun = () => {
    if (context.signal.aborted) throw new Refusal("off", fields.missing);
  };
  return {
    async get(key) {
      if (context.signal.aborted) return undefined;
      const id = draftKeyToId(key);
      const row = context.get(drafts, id);
      if (!row) return undefined;
      const { text } = await context.text(drafts, id, "text");
      return rowToDraftRecord(row, text);
    },
    async put(draft) {
      mustRun();
      const id = draftKeyToId(draft.key);
      const module = draft.key[0];
      await context.work.run({ keys: ["drafts"], lane: "now" }, async caller => {
        const oldest = context.get(drafts, id) ? undefined : oldestClosed(context.all(drafts), isOpen);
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
          at: draft.at,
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
      await context.work.run({ keys: ["drafts"], lane: "now" }, async caller => {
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
      return rows.map(row => rowToDraftRecord(row, texts.get(row.key) ?? ""));
    },
  };
}
