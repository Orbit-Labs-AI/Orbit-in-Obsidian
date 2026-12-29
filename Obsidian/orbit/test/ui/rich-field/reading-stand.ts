import type { ContributedNoteMarks, NoteMark, NoteMarkClick, NoteMarkHost } from "../../../src/contracts/editor.ts";
import { EditorCalls } from "../../../src/ui/rich-field/editor-calls.ts";
import { createNoteReadingHost } from "../../../src/ui/rich-field/note-reading.ts";

type Process = ReturnType<typeof createNoteReadingHost>["processor"];
type Child = { readonly containerEl: HTMLElement; load(): void; unload(): void };
interface Section { readonly html: string; readonly el: HTMLElement; line: number; end: number; drawn: boolean }

const escaped = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
const htmlOf = (source: string): string => {
  const words = (text: string) => escaped(text).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/\[\[(.+?)\]\]/g, '<a class="internal-link" href="$1">$1</a>');
  if (source.startsWith("\u0060\u0060\u0060")) return '<pre class="language-js"><code class="language-js">' + escaped(source.split("\n").slice(1, -1).join("\n") + "\n") + '</code><button class="copy-code-button"></button></pre>';
  if (source.startsWith("- ")) return "<ul>\n" + source.split("\n").map(row => '<li><span class="list-bullet"></span>' + words(row.slice(2)) + "</li>").join("\n") + "\n</ul>";
  return "<p>" + words(source) + "</p>";
};

/** Draws a note as Obsidian 1.16 does in Reading view: an element for each block, kept as long as its HTML is the same, and only those around the place one looks at are on the page. */
class Preview {
  readonly scroller = document.createElement("div");
  readonly root = document.createElement("div");
  readonly children: Child[] = [];
  readonly #process: Process;
  sections: readonly Section[] = [];
  path = "Note.md";
  text = "";
  top = 0;
  asked = 0;

  constructor(process: Process, into: HTMLElement = document.body) {
    this.#process = process;
    this.root.className = "markdown-preview-sizer markdown-preview-section";
    this.scroller.append(this.root);
    into.append(this.scroller);
  }

  /** "html" names what Obsidian makes of a source where the few rules above don't. */
  draw(text: string, html: Readonly<Record<string, string>> = {}): this {
    const rows = text.split("\n"), kept = Map.groupBy(this.sections, one => one.html), next: Section[] = [];
    for (let line = 0; line < rows.length; line++) {
      if (!rows[line]!.trim()) continue;
      let end = line;
      while (rows[end + 1]?.trim()) end++;
      const source = rows.slice(line, end + 1).join("\n"), one = html[source] ?? htmlOf(source);
      const section = kept.get(one)?.shift() ?? { html: one, el: document.createElement("div"), line, end, drawn: false };
      next.push(Object.assign(section, { line, end }));
      line = end;
    }
    const old = this.sections.filter(one => !next.includes(one));
    [this.text, this.sections] = [text, next];
    for (const one of next) if (!one.drawn) this.#render(one, old);
    this.look();
    return this;
  }

  #render(one: Section, old: readonly Section[] = []) {
    one.el.innerHTML = one.html;
    one.drawn = true;
    /** Coloured code is taken over from the block that goes. */
    for (const code of one.el.querySelectorAll("code")) {
      const same = old.flatMap(({ el }) => [...el.querySelectorAll("code.is-loaded")]).find(before => before.textContent === code.textContent);
      if (same) code.replaceWith(same);
    }
    this.#process(one.el, {
      docId: "doc", sourcePath: this.path, frontmatter: null,
      addChild: child => { this.children.push(child as unknown as Child); child.load(); },
      getSectionInfo: el => {
        this.asked++;
        const found = this.sections.find(({ el: own }) => own.contains(el));
        return found ? { text: this.text, lineStart: found.line, lineEnd: found.end } : null;
      },
    });
  }

  /** Draws every block anew in the element it has. */
  again() { for (const one of this.sections) { one.el.replaceChildren(); this.#render(one); } }

  look(top = this.top) {
    this.top = top;
    const wanted = this.sections.slice(top, top + 40).map(({ el }) => el);
    for (const el of [...this.root.children]) if (!wanted.includes(el as HTMLDivElement)) el.remove();
    wanted.forEach((el, at) => { if (this.root.children[at] !== el) this.root.insertBefore(el, this.root.children[at] ?? null); });
  }

  close() {
    for (const child of this.children.splice(0)) child.unload();
    this.scroller.remove();
  }

  /** What a person sees: «marked words», (badges), and [tone] before a block that is marked as a whole. */
  seen(): string[] {
    return [...this.root.children].map(el => {
      const copy = el.cloneNode(true) as HTMLElement;
      for (const one of copy.querySelectorAll<HTMLElement>(".orbit-note-mark-badge")) one.replaceWith("(" + one.getAttribute("data-orbit-text") + ")");
      for (const one of [...copy.querySelectorAll(".orbit-note-mark")].reverse()) one.replaceWith("«", ...one.childNodes, "»");
      for (const one of [copy, ...copy.querySelectorAll<HTMLElement>(".orbit-note-mark-line")]) if (one.matches(".orbit-note-mark-line")) one.prepend("[" + one.getAttribute("data-orbit-tone") + "]");
      return copy.textContent.replaceAll("»«", "").replace(/\s+/g, " ").trim();
    });
  }
}

type Marks = (text: string) => readonly NoteMark[];
interface Made { readonly item: ContributedNoteMarks; host: NoteMarkHost; marks: Marks; readonly presses: string[]; readonly hovers: (string | null)[]; told: number; put(): boolean; ended: number }

/** A module that marks. "late": it answers a new text only when "put" is called. */
const module = (id: string, marks: Marks, { late = false, deaf = false, throws = false } = {}): Made => {
  const made: Made = {
    marks, presses: [], hovers: [], told: 0, ended: 0, host: undefined!,
    put: () => made.host.set(made.marks(made.host.slice(0, made.host.length)), made.host.version),
    item: { id, data: {}, code: {
      watch(host) {
        made.host = host;
        made.put();
        if (throws) throw new Error("broken");
        const off = host.onChange(() => { made.told++; if (!late) made.put(); });
        return () => { off(); made.ended++; };
      },
      ...deaf ? {} : { onClick: ({ mark }: NoteMarkClick) => { made.presses.push(mark.id); } },
      onHover: click => { made.hovers.push(click && click.mark.id); },
    } },
  };
  return made;
};

/** The mark on the words between « and » in this stretch of the note. */
const on = (stretch: string, more: Partial<NoteMark> = {}): Marks => text => {
  const [before, words, after] = stretch.split(/[«»]/) as [string, string, string], at = text.indexOf(before + words + after);
  return at < 0 ? [] : [{ id: words, from: at + before.length, to: at + before.length + words.length, ...more }];
};
const all = (...marks: Marks[]): Marks => text => marks.flatMap(one => one(text));

const open = (...given: Made[]) => {
  const faults: string[] = [], files = new Map<string, { path: string }>(), went: number[] = [];
  let made = given;
  const host = createNoteReadingHost(() => made.map(({ item }) => item), new EditorCalls(where => faults.push(where)), {
    fileAt: path => files.get(path) ?? files.set(path, { path }).get(path)!,
    showLine: (root, line) => !root.closest(".internal-embed") && went.push(line) > 0,
  });
  host.sync();
  return { faults, went, rename(from: string, to: string) {
    const file = files.get(from)!;
    files.delete(from);
    files.set(file.path = to, file);
    host.sync();
  }, preview: (into?: HTMLElement) => new Preview(host.processor, into), modules(...next: Made[]) { made = next; host.sync(); } };
};
/** Until Obsidian's change and our answer to it have been drawn. */
const rest = () => new Promise<void>(done => setTimeout(done));

export const stand = { open, module, on, all, rest };
Object.assign(globalThis, { stand });
