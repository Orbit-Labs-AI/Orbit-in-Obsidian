import { editorModule, noteMarks, type NoteMark, type NoteMarkHost } from "../../../src/contracts/editor.ts";
import { contract, give, implement, type Module } from "../../../src/kernel/index.ts";

/** What the check tells the module, and what the module hears. A mark names its words by the stretch of text around them, so that it finds them again when the note changes. */
export interface Probe {
  marks: Record<string, readonly (Omit<NoteMark, "from" | "to"> & { readonly stretch?: string; readonly from?: number; readonly to?: number })[]>;
  /** So many ms after a change the module answers; at once without. */
  late: number;
  readonly presses: string[];
  readonly hosts: Map<string, NoteMarkHost>;
  put(note: string): void;
}

const probe: Probe = {
  marks: {}, late: 0, presses: [], hosts: new Map(),
  put(note) {
    for (const host of probe.hosts.values()) if (host.note === note) {
      const text = host.slice(0, host.length);
      host.set((probe.marks[note] ?? []).flatMap(({ stretch, ...mark }) => {
        if (stretch === undefined) return [mark as NoteMark];
        const [before, words, after] = stretch.split(/[«»]/) as [string, string, string], at = text.indexOf(before + words + after);
        return at < 0 ? [] : [{ ...mark, from: at + before.length, to: at + before.length + words.length }];
      }), host.version);
    }
  },
};
Object.assign(globalThis, { readingProbe: probe });

const of = contract({
  id: "reading-probe", name: { zh: "阅读标记探针", en: "Reading marks probe" }, what: { zh: "仅供检查使用。", en: "For the check only." },
  needs: [editorModule], gives: [give(noteMarks, { id: "reading-probe.marks", feature: "editor.live-field", data: { modes: ["reading"] } })],
});
export const modules: readonly Module[] = [{ of, load: async () => ({ default: implement(of, () => ({ gives: { "reading-probe.marks": {
  watch(host) {
    probe.hosts.set(host.pane, host);
    probe.put(host.note);
    const off = host.onChange(() => { if (probe.late) setTimeout(() => { probe.put(host.note); }, probe.late); else probe.put(host.note); });
    return () => { off(); probe.hosts.delete(host.pane); };
  },
  onClick: ({ mark }) => { probe.presses.push(mark.id); },
} } })) }) }];
