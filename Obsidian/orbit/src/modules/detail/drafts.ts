import { deleteDraft, drafts, setDraft, type DraftBase, type DraftKey } from "../../contracts/editor.ts";
import { digest, Refusal, type Rec, type Revision, type Stay } from "../../kernel/index.ts";
import { writtenAt } from "../../shared/author.ts";
import { state, type Life } from "../../ui/index.ts";

const MAX_KEY_LENGTH = 200;
const MAX_PREVIEW_LENGTH = 240;

export interface SavedDraft {
  readonly slot: string;
  readonly key: DraftKey;
  readonly text: string;
  readonly base: DraftBase | null;
  readonly at: string;
  readonly sending: string | null;
  readonly revision: Revision | null;
}

export interface DraftTarget {
  readonly revision?: Revision | null;
  readonly text?: string;
}

export interface DraftSeen {
  readonly text: string;
  revision: Revision | null;
}

export interface FieldDraftOptions {
  readonly random?: () => string;
  readonly done?: (draft: SavedDraft) => Promise<boolean>;
}

interface DesiredDraft {
  readonly text: string;
  readonly base: DraftBase | null;
  readonly at: string;
  readonly sending: string | null;
  readonly target: DraftSeen;
}

interface SlotState {
  desired: DesiredDraft | null;
  clearTarget: DraftTarget | null;
  dirty: boolean;
  pending: number;
  pumping: boolean;
  full: boolean;
  saving: Promise<unknown>;
}

function matchesTarget(draft: { readonly text: string; readonly revision: Revision | null } | undefined, target: DraftTarget): boolean {
  if (!draft) return false;
  if (target.revision && draft.revision && draft.revision !== target.revision) return false;
  if (target.text !== undefined && draft.text !== target.text) return false;
  return true;
}

let fallbackSeq = 0;
function nextToken(random?: () => string): string {
  return `detail:${random ? random() : `${Date.now().toString(36)}-${++fallbackSeq}`}`;
}

export function draftKeyOf(stay: Stay, itemKey: string, slot: string): DraftKey {
  return ["detail", stay.me, stay.workspace.name, itemKey, slot];
}

export function draftId(key: DraftKey): string {
  const raw = JSON.stringify(key);
  return raw.length <= MAX_KEY_LENGTH ? raw : `${key[0].slice(0, 40)}:${digest(raw)}`;
}

function previewOf(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, MAX_PREVIEW_LENGTH);
}

function partsOf(row: Rec<typeof drafts>): DraftKey {
  if (row.parts.length > 0) return row.parts as unknown as DraftKey;
  try {
    const parsed = JSON.parse(row.key);
    if (Array.isArray(parsed) && parsed.length > 0 && parsed.every(one => typeof one === "string")) {
      return parsed as unknown as DraftKey;
    }
  } catch {}
  return [row.module || "editor", row.key];
}

function matchesItem(parts: DraftKey, person: string, workspace: string, itemKey: string): boolean {
  return parts.length >= 5 && parts[0] === "detail" && parts[1] === person && parts[2] === workspace && parts[3] === itemKey;
}

export async function draftActKey(stay: Stay, itemKey: string, slot: string, words: string, random?: () => string): Promise<string | undefined> {
  const key = draftKeyOf(stay, itemKey, slot);
  const id = draftId(key);
  const row = stay.get(drafts, id);
  if (!row) return undefined;
  const { text } = await stay.text(drafts, id, "text");
  if (text !== words) return undefined;
  if (row.sending) return row.sending;
  const sending = nextToken(random);
  try {
    await stay.call(setDraft, {
      draft: id,
      module: "detail",
      parts: [...key],
      preview: row.preview,
      text,
      base: row.base ?? null,
      sending,
    }, { expect: row.$.revision });
    return sending;
  } catch (error) {
    if (error instanceof Refusal && (error.code === "changed" || error.code === "missing" || error.code === "full")) {
      return stay.get(drafts, id)?.sending ?? sending;
    }
    throw error;
  }
}

export async function clearItemDrafts(stay: Stay, itemKey: string, expected?: ReadonlyMap<string, Revision | null>): Promise<void> {
  const rows = [...stay.all(drafts)].filter(row => matchesItem(partsOf(row), stay.me, stay.workspace.name, itemKey));
  for (const row of rows) {
    const slot = partsOf(row)[4];
    if (expected) {
      if (!slot || !expected.has(slot)) continue;
      const seen = expected.get(slot);
      if (seen && seen !== row.$.revision) continue;
    }
    try {
      await stay.call(deleteDraft, { draft: row.key }, { expect: row.$.revision });
    } catch (error) {
      if (!(error instanceof Refusal && (error.code === "missing" || error.code === "changed"))) throw error;
    }
  }
}

export class FieldDrafts {
  readonly failed = state<string | null>(null);
  readonly entries = state<ReadonlyMap<string, SavedDraft>>(new Map());
  readonly #stay: Stay;
  readonly #itemKey: string;
  readonly #report: (error: unknown) => void;
  readonly #random: (() => string) | undefined;
  readonly #done: ((draft: SavedDraft) => Promise<boolean>) | undefined;
  readonly #slots = new Map<string, SlotState>();
  #disk = new Map<string, SavedDraft>();
  #loadGen = 0;
  #ended = false;

  constructor(stay: Stay, itemKey: string, life: Life, report: (error: unknown) => void, options: FieldDraftOptions = {}) {
    this.#stay = stay;
    this.#itemKey = itemKey;
    this.#report = report;
    this.#random = options.random;
    this.#done = options.done;
    const stop = stay.live(drafts, {}, rows => { void this.#sync(rows); });
    life.own(() => {
      this.#ended = true;
      stop();
    });
  }

  keyOf(slot: string): DraftKey {
    return draftKeyOf(this.#stay, this.#itemKey, slot);
  }

  hasOnDisk(slot: string): boolean {
    return this.#stay.get(drafts, draftId(this.keyOf(slot))) !== undefined;
  }

  get(slot: string): SavedDraft | undefined {
    return this.entries.peek().get(slot);
  }

  get writing(): boolean {
    for (const slot of this.#slots.values()) if (slot.pending > 0 || slot.full) return true;
    return false;
  }

  revisions(): ReadonlyMap<string, Revision | null> {
    const map = new Map<string, Revision | null>();
    for (const [slot, draft] of this.entries.peek()) map.set(slot, draft.revision);
    return map;
  }

  save(slot: string, text: string, base: DraftBase | null, seen?: DraftTarget | null): DraftSeen | null {
    if (base ? text === base.text : !text.trim()) {
      this.clear(slot, seen);
      return null;
    }
    const entry = this.#slot(slot);
    const current = entry.pending > 0 || entry.full ? entry.desired : this.#disk.get(slot);
    const sending = slot.startsWith("add:")
      ? (current && current.text === text && current.sending ? current.sending : nextToken(this.#random))
      : null;
    const at = new Date().toISOString();
    const target: DraftSeen = { text, revision: null };
    entry.desired = { text, base, at, sending, target };
    entry.clearTarget = null;
    entry.dirty = true;
    entry.pending += 1;
    this.#rebuild();
    this.#pump(slot, entry);
    return target;
  }

  rebase(slot: string, storedText: string, revision: string): void {
    const current = this.get(slot);
    if (!current) return;
    this.save(slot, current.text, { text: storedText, revision });
  }

  clear(slot: string, target?: DraftTarget | null): void {
    if (target === null) return;
    const id = draftId(this.keyOf(slot));
    const row = this.#stay.get(drafts, id);
    const disk = this.#disk.get(slot);
    const existing = this.#slots.get(slot);
    const hasPendingWrite = Boolean(existing && (existing.pending > 0 || existing.full) && existing.desired);
    let effective: DraftTarget;
    if (target !== undefined) {
      effective = {
        revision: target.revision ?? null,
        ...(target.text !== undefined && { text: target.text }),
      };
    } else {
      const seen = this.get(slot);
      if (seen) effective = { revision: seen.revision, text: seen.text };
      else if (row) effective = { revision: row.$.revision };
      else return;
    }
    if (hasPendingWrite && !matchesTarget({ text: existing!.desired!.text, revision: existing!.desired!.target.revision }, effective)) {
      return;
    }
    const diskMismatch = Boolean(
      (row && effective.revision && row.$.revision !== effective.revision)
      || (disk && !matchesTarget(disk, effective)),
    );
    if (diskMismatch) {
      if (hasPendingWrite && existing) {
        existing.desired = null;
        existing.clearTarget = null;
        existing.dirty = false;
        existing.pending = 0;
        existing.full = false;
        this.#rebuild();
      }
      return;
    }
    if (!hasPendingWrite && !disk && !row) return;
    const entry = existing ?? this.#slot(slot);
    entry.desired = null;
    entry.clearTarget = effective;
    entry.dirty = true;
    entry.pending += 1;
    entry.full = false;
    if (disk && matchesTarget(disk, effective)) this.#disk.delete(slot);
    this.#rebuild();
    this.#pump(slot, entry);
  }

  async settle(): Promise<"kept" | "only here"> {
    for (const [slot, entry] of this.#slots) {
      if (entry.full && entry.desired) {
        entry.dirty = true;
        this.#pump(slot, entry);
      }
    }
    await Promise.allSettled([...this.#slots.values()].map(entry => entry.saving));
    for (const entry of this.#slots.values()) if (entry.full) return "only here";
    return "kept";
  }

  #slot(slot: string): SlotState {
    let found = this.#slots.get(slot);
    if (!found) {
      found = { desired: null, clearTarget: null, dirty: false, pending: 0, pumping: false, full: false, saving: Promise.resolve() };
      this.#slots.set(slot, found);
    }
    return found;
  }

  #pump(slot: string, entry: SlotState): void {
    if (entry.pumping) return;
    entry.pumping = true;
    const run = async (): Promise<void> => {
      try {
        while (entry.dirty) {
          entry.dirty = false;
          const seen = entry.pending;
          const wanted = entry.desired;
          const clearTarget = entry.clearTarget;
          const key = this.keyOf(slot);
          const id = draftId(key);
          try {
            if (wanted) {
              await this.#stay.call(setDraft, {
                draft: id,
                module: "detail",
                parts: [...key],
                preview: previewOf(wanted.text),
                text: wanted.text,
                base: wanted.base,
                sending: wanted.sending,
              });
              const wrote = this.#stay.get(drafts, id);
              if (wrote) wanted.target.revision = wrote.$.revision;
              entry.full = false;
            } else {
              const removed = await this.#deleteRow(id, clearTarget);
              entry.full = false;
              if (!removed) void this.#sync([...this.#stay.all(drafts)]);
            }
            if (entry.pending === seen) {
              entry.pending = 0;
              entry.clearTarget = null;
            }
          } catch (error) {
            entry.full = true;
            if (!(error instanceof Refusal && error.code === "full")) this.#report(error);
          }
        }
      } finally {
        entry.pumping = false;
        if (entry.dirty) this.#pump(slot, entry);
      }
    };
    entry.saving = entry.saving.then(run, run).finally(() => {
      this.failed.value = [...this.#slots].find(([, value]) => value.full)?.[0] ?? null;
    });
  }

  async #deleteRow(id: string, target: DraftTarget | null): Promise<boolean> {
    const row = this.#stay.get(drafts, id);
    if (!row) return true;
    if (target?.revision && row.$.revision !== target.revision) return false;
    if (target?.text !== undefined) {
      const { text } = await this.#stay.text(drafts, id, "text");
      const again = this.#stay.get(drafts, id);
      if (!again || again.$.revision !== row.$.revision) return false;
      if (text !== target.text) return false;
    }
    try {
      await this.#stay.call(deleteDraft, { draft: id }, { expect: target?.revision ?? row.$.revision });
      return true;
    } catch (error) {
      if (error instanceof Refusal && error.code === "missing") return true;
      if (error instanceof Refusal && error.code === "changed") return false;
      throw error;
    }
  }

  async #sync(rows: readonly Rec<typeof drafts>[]): Promise<void> {
    const gen = ++this.#loadGen;
    const matched = rows
      .map(row => ({ row, parts: partsOf(row) }))
      .filter(({ parts }) => matchesItem(parts, this.#stay.me, this.#stay.workspace.name, this.#itemKey));
    if (!matched.length) {
      if (this.#ended || gen !== this.#loadGen) return;
      this.#disk = new Map();
      this.#rebuild();
      return;
    }
    const texts = await this.#stay.texts(drafts, matched.map(({ row }) => row.key), "text");
    if (this.#ended || gen !== this.#loadGen) return;
    const loaded = matched.map(({ row, parts }) => {
      const slot = parts[4]!;
      const at = row.at ?? writtenAt(this.#stay.wrote(drafts, row.key, "text")) ?? "";
      const draft: SavedDraft = {
        slot,
        key: parts,
        text: texts.get(row.key) ?? row.preview,
        base: row.base ?? null,
        at,
        sending: row.sending ?? null,
        revision: row.$.revision,
      };
      return { row, draft };
    });
    const settled = this.#done
      ? await Promise.all(loaded.map(async item => {
          const slotState = this.#slots.get(item.draft.slot);
          if (!item.draft.sending || (slotState && (slotState.pending > 0 || slotState.full))) return false;
          try {
            return await this.#done!(item.draft);
          } catch {
            return false;
          }
        }))
      : loaded.map(() => false);
    if (this.#ended || gen !== this.#loadGen) return;
    const next = new Map<string, SavedDraft>();
    const stale: Rec<typeof drafts>[] = [];
    for (let i = 0; i < loaded.length; i += 1) {
      const { row, draft } = loaded[i]!;
      if (settled[i]) stale.push(row);
      else next.set(draft.slot, draft);
    }
    this.#disk = next;
    this.#rebuild();
    for (const row of stale) {
      void Promise.resolve(this.#stay.call(deleteDraft, { draft: row.key }, { expect: row.$.revision })).catch((error: unknown) => {
        if (!(error instanceof Refusal && (error.code === "missing" || error.code === "changed"))) this.#report(error);
      });
    }
  }

  #rebuild(): void {
    const merged = new Map<string, SavedDraft>(this.#disk);
    for (const [slot, entry] of this.#slots) {
      if (entry.pending > 0 || entry.full) {
        if (entry.desired) {
          merged.set(slot, { slot, key: this.keyOf(slot), text: entry.desired.text, base: entry.desired.base, at: entry.desired.at, sending: entry.desired.sending, revision: entry.desired.target.revision });
        } else if (!entry.clearTarget || matchesTarget(this.#disk.get(slot), entry.clearTarget)) {
          merged.delete(slot);
        }
      }
    }
    this.entries.value = merged;
  }
}
