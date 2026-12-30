import { docmodelModule, getBlocks } from "../../../src/contracts/docmodel.ts";
import { documentModule, ensureFile } from "../../../src/contracts/document.ts";
import type { AnswerPlace, NewRequest } from "../../../src/contracts/mention.ts";
import { pageChanged, type PageChange } from "../../../src/contracts/services.ts";
import { filesChanged, type FileChange, type Module } from "../../../src/kernel/index.ts";
import { createSignalBridge, type SignalBridge } from "../../../src/platform/services/index.ts";
import { MemoryPages } from "../docmodel/pages.ts";
import { Desk, TEXT } from "./desk.ts";

export const NOTE = "Projects/Delta.md";
export const LINE = "The limit is 30 days.";
export const NOW = "# Delta\n\n" + LINE + "\n\nNobody has paid yet.\n";
export const DONE = NOW.replace(LINE, LINE + "\n\n" + TEXT);
const modules: readonly Module[] = [
  { of: docmodelModule, load: () => import("../../../src/modules/docmodel/index.ts") },
  { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
];

export class NoteDesk extends Desk {
  readonly notes: MemoryPages;
  readonly bridge: SignalBridge;
  readonly #writes = Promise.withResolvers<void>();
  words = TEXT;
  constructor(notes = new MemoryPages(), hasSecret = false) {
    const bridge = createSignalBridge();
    super({ notes, more: [...modules, bridge.module], hasSecret });
    this.bridge = bridge;
    this.notes = notes;
    if (!notes.files.size) notes.files.set(NOTE, NOW);
    const { files } = notes, put = files.set.bind(files), remove = files.delete.bind(files);
    const tell = (path: string, is: FileChange["files"][number]["is"]) => {
      const { context } = this.program;
      if (context && !context.signal.aborted) context.emit(filesChanged, { files: [{ path, is, origin: { is: "other" } }], moved: [] });
    };
    files.set = (path, raw) => { const had = files.has(path); put(path, raw); tell(path, had ? "changed" : "created"); return files; };
    files.delete = path => { const had = remove(path); if (had) tell(path, "deleted"); return had; };
    this.program.work = async handoff => {
      const draft = this.begin(handoff);
      draft.say(this.words);
      await this.#writes.promise;
      return this.end(draft);
    };
  }
  get text() { return this.notes.panes(NOTE)[0]?.text ?? this.notes.files.get(NOTE)!; }
  async askNote(answer: AnswerPlace = "below", words = LINE, named?: string): Promise<NewRequest> {
    const { out: { file } } = await this.soon(this.orbit.me.call(ensureFile, { path: NOTE }));
    const { out } = await this.soon(this.orbit.me.call(getBlocks, { file })), block = out.blocks.find(({ text }) => text.includes(words))!;
    const sent = await this.send(this.request({ answer, about: [{ on: { to: "place", place: file + (named ?? block.at) }, seen: out.version, words, why: "here" }] }));
    await this.pass();
    return sent;
  }
  async go() { this.#writes.resolve(); await this.pass(); }
  type(was: string, now: string) { const pane = this.notes.panes(NOTE)[0]!, from = pane.text.indexOf(was); pane.type({ from, to: from + was.length, insert: now }); }
  pageChanged(change: PageChange) { this.bridge.emit(pageChanged, change); }
  count() { return this.text.split(TEXT).length - 1; }
}
