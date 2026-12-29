import { decisions, decisionPlaces, getDecision, keepPlacements, placementIndex, type Decision, type DecisionKey } from "../../contracts/decision.ts";
import { documentModule, ensureFile, fileRegister, noteScope, registerChanged, unread, type FileKey, type FileRegister, type NoteScope } from "../../contracts/document.ts";
import { docmodelModule, noteMoments, type ManagedNotes, type NoteMoments } from "../../contracts/docmodel.ts";
import { pageChanged } from "../../contracts/services.ts";
import { syncChanged, syncModule, syncStatus } from "../../contracts/sync.ts";
import { digest, filesChanged, Refusal, same, type Context, type Item, type Look, type Of, type Rec, type Speaker, type Tx } from "../../kernel/index.ts";
import { locations } from "./placement.ts";

type Places = Of<typeof decisionPlaces.output>["places"];
type Capture = Of<typeof keepPlacements.input>;
const keyOf = (file: FileKey) => `placement:${digest(file)}` as const;
const off = () => new Refusal("off", { zh: "这里无法读写笔记。", en: "Notes are unavailable here." });

const syncChangedWhileWriting = () => new Refusal("held-back", {
  zh: "同步状态刚发生变化，这次没有修改笔记，请重试。",
  en: "Sync state changed while writing. Nothing was changed; try again.",
});

class RelatedDecisions {
  readonly #from = new Map<DecisionKey, Decision["related"]>();
  readonly #to = new Map<string, Set<DecisionKey>>();

  rebuild(rows: Iterable<Decision>) {
    this.#from.clear();
    this.#to.clear();
    for (const row of rows) this.#add(row);
  }

  apply(rows: readonly Decision[], removed: readonly DecisionKey[]) {
    for (const id of [...removed, ...rows.map(row => row.key)]) {
      for (const target of this.#from.get(id) ?? []) {
        const keys = this.#to.get(target)!;
        keys.delete(id);
        if (!keys.size) this.#to.delete(target);
      }
      this.#from.delete(id);
    }
    for (const row of rows) this.#add(row);
  }

  #add({ key, related }: Decision) {
    if (!related.length) return;
    this.#from.set(key, related);
    for (const target of related) {
      const keys = this.#to.get(target) ?? new Set<DecisionKey>();
      keys.add(key);
      this.#to.set(target, keys);
    }
  }

  from(target: string, look: Look): DecisionKey[] {
    return [...this.#to.get(target) ?? []].filter(key => !!look.get(decisions, key));
  }
}

export class DecisionNotes {
  readonly related: RelatedDecisions;
  readonly #context: Context;
  readonly #pending = new Set<string>();
  readonly #ready = Promise.withResolvers<ManagedNotes>();
  readonly #listed = Promise.withResolvers<void>();
  #moments: Item<Record<never, never>, NoteMoments> | undefined;
  readonly #byDecision = new Map<DecisionKey, Map<FileKey, number[]>>();
  readonly #byFile = new Map<FileKey, Set<DecisionKey>>();
  readonly #listeners = new Set<() => void>();
  #register: Item<Record<string, never>, FileRegister> | undefined;
  #scope: Item<Record<never, never>, NoteScope> | undefined;
  #syncVersion = 0;
  #door?: ManagedNotes;

  constructor(context: Context) {
    this.#context = context;
    this.related = context.index(decisions, () => new RelatedDecisions(), () => this.#tell());
    context.defer(context.items(noteMoments, all => {
      this.#moments = all[0];
      this.#listed.resolve();
    }));
    context.defer(context.items(fileRegister, all => { this.#register = all[0]; }));
    context.defer(context.items(noteScope, all => { this.#scope = all[0]; }));
    context.defer(context.live(placementIndex, {}, (rows, diff) => {
      if (diff.all) { this.#byDecision.clear(); this.#byFile.clear(); }
      const changed = diff.all ? rows : [...diff.came, ...diff.changed].flatMap(key => context.own.get(placementIndex, key) ?? []);
      for (const row of changed) this.#update(row);
      if (changed.length) this.#tell();
    }));
    context.hear(registerChanged, () => this.#tell());
    context.hear(syncChanged, () => { this.#syncVersion++; });
    context.hear(pageChanged, async ({ path, after }, turn) => {
      if (this.#door && this.#scope?.code?.why(path) == null) await this.record(path, after, turn);
    });
    context.hear(filesChanged, async ({ files }, turn) => {
      for (const { path, is } of files) {
        if (!this.#door || is === "deleted" || !/\.md$/i.test(path) || this.#scope?.code?.why(path)) continue;
        const note = await this.#door.read({ file: path }, turn);
        await this.record(note.path, note.text, turn);
      }
    });
  }

  #update({ file, cards }: Rec<typeof placementIndex>) {
    if (!file) return;
    for (const key of this.#byFile.get(file) ?? []) {
      const entries = this.#byDecision.get(key)!;
      entries.delete(file);
      if (!entries.size) this.#byDecision.delete(key);
    }
    const ids = new Set<DecisionKey>();
    for (const { decision, at } of cards) {
      const files = this.#byDecision.get(decision) ?? new Map<FileKey, number[]>();
      const offsets = files.get(file) ?? [];
      offsets.push(at);
      files.set(file, offsets);
      ids.add(decision);
      this.#byDecision.set(decision, files);
    }
    this.#byFile.set(file, ids);
  }

  watch(refresh: () => void) {
    this.#listeners.add(refresh);
    return () => { this.#listeners.delete(refresh); };
  }

  #tell() { for (const refresh of this.#listeners) refresh(); }

  attach(notes: ManagedNotes) {
    this.#door = notes;
    this.#ready.resolve(notes);
  }

  async door(turn: Speaker) {
    const context = this.#context;
    if (!context.isOn(docmodelModule) || !context.isOn(documentModule)) throw off();
    if (this.#door) return this.#door;
    await this.#listed.promise;
    if (!this.#moments || turn.signal.aborted) throw off();
    if (!this.#moments.code) await this.#moments.load();
    return this.#ready.promise;
  }

  writable(path: string, look: Look) {
    const why = this.#scope?.code?.why(path);
    if (why) throw new Refusal(why, unread[why]);
    const register = this.#register?.code;
    if (!register) throw off();
    if (register.privacy(path, look) !== "shared" && this.#context.workspace.kind === "team") {
      throw new Refusal("private", { en: "A private note cannot be linked from a shared decision.", zh: "共享决策不能关联私人笔记。" });
    }
  }

  async #syncFile(path: string, turn: Speaker): Promise<Of<typeof syncStatus.output>["file"]> {
    try {
      return (await turn.call(syncStatus, { file: path })).out.file;
    } catch (error) {
      if (error instanceof Refusal && error.code === "missing") return null;
      if (!(error instanceof Refusal && error.code === "not-allowed")) throw error;
    }
    const { promise, resolve, reject } = Promise.withResolvers<Of<typeof syncStatus.output>["file"]>();
    let done = false;
    const stop = this.#context.answer(
      syncStatus, { file: path },
      out => { if (!done) { done = true; stop(); resolve(out.file); } },
      error => {
        if (done) return;
        done = true;
        stop();
        if (error instanceof Refusal && error.code === "missing") resolve(null);
        else reject(error);
      },
    );
    return promise;
  }

  async checkSync(path: string, turn: Speaker): Promise<number> {
    if (!this.#context.isOn(syncModule)) return this.#syncVersion;
    for (let tries = 0; tries < 2; tries++) {
      const before = this.#syncVersion;
      const file = await this.#syncFile(path, turn);
      if (file?.at === "held-back") {
        throw new Refusal("held-back", file.says ?? {
          zh: "这篇笔记因同步冲突或限制被暂留，请先在同步中处理后再修改。",
          en: "This note is held back by sync. Resolve the sync issue before changing it.",
        });
      }
      if (this.#syncVersion === before) return before;
    }
    throw syncChangedWhileWriting();
  }

  checkSyncAtCommit(version: number) {
    if (this.#syncVersion !== version) {
      throw syncChangedWhileWriting();
    }
  }

  file(path: string, look: Look) { return this.#register?.code?.keyOf(path, look); }
  async ensure(path: string, turn: Speaker & Look) {
    return this.file(path, turn) ?? (await turn.call(ensureFile, { path })).out.file;
  }

  about(file: FileKey, look: Look) { return this.#register?.code?.about(file, look); }

  #private(path: string, look: Look) {
    return this.#register?.code?.privacy(path, look) !== "shared" && this.#context.workspace.kind === "team";
  }

  preflight(path: string, text: string, turn: Speaker) {
    if (this.#private(path, this.#context.look(turn))) return;
    if (locations(text).length > 500) {
      throw new Refusal("too-many", {
        zh: "这篇笔记里的决策卡片已达到上限，没有修改笔记。",
        en: "This note already has the maximum number of decision cards. Nothing was changed.",
      });
    }
  }

  async record(path: string, text: string, turn: Speaker) {
    const context = this.#context, look = context.look(turn);
    const known = this.file(path, look);
    if (!known && !text.includes("orbit")) return;
    if (this.#private(path, look)) return;
    const cards = locations(text).map(({ decision, from }) => ({ decision, at: from }));
    if (!known && !cards.length) return;
    const file = known ?? (await turn.call(ensureFile, { path })).out.file;
    if (same(context.own.get(placementIndex, keyOf(file))?.cards ?? [], cards)) return;
    const input = { file, cards }, token = digest(JSON.stringify(input));
    if (this.#pending.has(token)) return;
    this.#pending.add(token);
    try { await context.own.call(keepPlacements, input); }
    finally { this.#pending.delete(token); }
  }

  store(tx: Tx, input: Capture) {
    if (!this.#pending.has(digest(JSON.stringify(input)))) throw new Refusal("not-allowed", keepPlacements.what);
    const key = keyOf(input.file);
    if (tx.get(placementIndex, key)) tx.change(placementIndex, key, { cards: input.cards });
    else tx.create(placementIndex, input, { key });
  }

  places(decision: DecisionKey, look: Look): Places {
    const result: Places[number][] = [], register = this.#register?.code;
    if (!register) return result;
    for (const [file, at] of this.#byDecision.get(decision) ?? []) {
      const info = register.about(file, look);
      if (info.is === "unknown" || info.private && this.#context.workspace.kind === "team") continue;
      const why = info.path && this.#scope?.code?.why(info.path);
      if (why && why !== "archive") continue;
      const state = info.is === "deleted" ? "deleted" : info.is === "on-its-way" ? "pending" : why === "archive" ? "archived" : "here";
      result.push({ file: info.key, path: info.path, state, at });
    }
    return result;
  }

  visible(row: Decision, look: Look): Decision {
    if (row.archived) return row;
    const places = this.places(row.key, look);
    return places.length && places.every(one => one.state === "deleted" || one.state === "archived") ? { ...row, archived: true } : row;
  }

  list(decision: DecisionKey, eye: Look) {
    const row = eye.get(decisions, decision);
    if (!row) throw new Refusal("missing", getDecision.refuses!.missing!);
    return { places: this.places(decision, eye), archived: this.visible(row, eye).archived };
  }
}
