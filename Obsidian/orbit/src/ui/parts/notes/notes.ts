import { createElement } from "preact";
import { canRegisterPath } from "../../../contracts/document.ts";
import { archiveFolder, inArchive } from "../../../contracts/lifecycle.ts";
import { uiWords, type NoteChoice, type NotesSpec } from "../../../contracts/ui.ts";
import { Refusal } from "../../../kernel/index.ts";
import { createMatchIndex, type MatchIndex } from "../../../shared/match/index.ts";
import { component, state, type Child } from "../../component.ts";
import { s } from "../../schema.ts";
import { asWritten, pair } from "../../words.ts";
import { PickerDraft } from "../picker/draft.ts";
import { MAX_ROWS, PickerList, type Matches, type PickerOption } from "../picker/picker.ts";
import type { CloseSlip } from "../popover/popover.ts";

const BATCH = 256;
type Row = { readonly option: PickerOption; readonly file: NoteChoice };
type Page = { readonly rows: Row[]; index?: MatchIndex<Row> };

function allowed(path: string, spec: NotesSpec, linked: ReadonlySet<string>) {
  return /\.md$/i.test(path) && canRegisterPath(path) && !linked.has(path) && !(spec.archived?.(path) ?? inArchive(path, archiveFolder.normal));
}

function row(file: NoteChoice): Row {
  const id = file.path, slash = id.lastIndexOf("/");
  return { file, option: {
    id, label: asWritten(id.slice(slash + 1, -3)), icon: "file-text",
    note: slash < 0 ? undefined : asWritten(id.slice(0, slash)), keywords: file.also,
  } };
}

function index(rows: Row[]) {
  return createMatchIndex(rows.map(data => {
    const { id, label, keywords } = data.option;
    return { id, name: label[0], altName: id, ...(keywords && { oldNames: keywords }), data };
  }));
}

export class NoteList {
  readonly #files: Iterator<NoteChoice, undefined>;
  readonly #pages: Page[] = [];
  readonly #known = new Map<string, NoteChoice>();
  readonly #spec: NotesSpec;
  readonly #linked: ReadonlySet<string>;
  readonly #places = new Map<string, { path: string; from: number; name: string }>();
  readonly #where: { last?: string; headings?: boolean };
  #done = false;

  constructor(files: Iterable<NoteChoice>, spec: NotesSpec, where: { last?: string; headings?: boolean } = {}) {
    this.#where = where;
    this.#files = files[Symbol.iterator]();
    this.#spec = spec;
    this.#linked = new Set(spec.linked());
  }

  #read(): Page {
    const page: Page = { rows: [] };
    for (let n = 0; n < BATCH; n++) {
      const next = this.#files.next();
      if (next.done) { this.#done = true; break; }
      const file = next.value, path = file.path;
      if (this.#known.has(path) || !allowed(path, this.#spec, this.#linked)) continue;
      this.#known.set(path, file);
      page.rows.push(row(file));
      if (this.#where.headings) for (const { name, from } of file.headings ?? []) {
        const id = path + "\0" + from;
        this.#places.set(id, { path, name, from });
        page.rows.push({ file, option: { id, label: asWritten(name), note: asWritten(path), icon: "heading" } });
      }
    }
    this.#pages.push(page);
    return page;
  }

  place(id: string) { return this.#places.get(id) ?? { path: id }; }

  *find(query: string): Generator<Matches> {
    const found: Row[] = [];
    let total = 0;
    for (let i = 0; i < this.#pages.length || !this.#done; i++) {
      const page = this.#pages[i] ?? this.#read();
      const hits = query.trim() ? (page.index ??= index(page.rows)).search(query, { limit: BATCH }).map(hit => hit.entry.data!) : page.rows;
      total += hits.length;
      found.push(...hits);
      const rank = (item: Row) => item.option.id === this.#where.last ? Number.MAX_SAFE_INTEGER : item.file.changed;
      found.sort((a, b) => rank(b) - rank(a));
      if (found.length > MAX_ROWS) found.length = MAX_ROWS;
      yield { rows: found.map(hit => hit.option), total, capped: total > MAX_ROWS };
    }
  }

  apply(ids: readonly string[], event: Event) {
    const linked = new Set(this.#spec.linked()), paths: string[] = [];
    for (const id of ids) {
      const path = this.#known.get(id)!.path;
      if (!allowed(path, this.#spec, linked)) throw new Refusal("stale", {
        zh: "所选笔记已被修改，请重新选择。", en: "A selected note has changed. Choose again.",
      });
      paths.push(path);
      linked.add(path);
    }
    return this.#spec.onApply(paths, event);
  }
}

export const Notes = component({
  id: "notes",
  name: ["关联笔记", "Link notes"],
  purpose: ["从最近修改的笔记中选择，按名称、文件夹、别名或拼音搜索。", "Choose recently changed notes or search by name, folder, alias or Pinyin."],
  props: { spec: s.own<NotesSpec>(), close: s.own<CloseSlip>() },
  words: {}, role: "group",
  keys: [{ press: "Enter", does: ["选中或取消选中", "Toggles the current note"] }, { press: "Escape", does: ["取消", "Cancels the changes"] }],
  states: { rest: ["最近修改的笔记", "Recently changed notes"] },
}, ui => {
  const { spec } = ui.props.peek(), query = state("");
  if (!ui.host.notes) throw new Error("This host cannot list notes");
  const list = new NoteList(ui.host.notes(), spec);
  const draft = new PickerDraft({ selected: [], multiple: true, most: spec.most, apply: ({ add }, event) => list.apply(add, event) });
  const results = state<Matches>({ rows: [], total: 0, capped: false });
  ui.life.effect(() => {
    const pages = list.find(query.value), scan = ui.life.child();
    const more = () => {
      const next = pages.next();
      if (next.done) return;
      results.value = next.value;
      scan.frame(more);
    };
    more();
    return () => scan.end();
  });
  return ({ close }) => createElement("div", ui.at(), createElement(PickerList, { spec: {
    label: pair(spec.label), about: spec.about && pair(spec.about),
    kind: "notes", workspace: "personal", wakeableOnly: false, multiple: true, inline: false, showSearch: true,
    query, options: () => results.value.rows, results: () => results.value, empty: pair(uiWords.noNotes), draft, onClose: close,
  } }));
});

export const notes = (spec: NotesSpec, close: CloseSlip): Child => createElement(Notes, { spec, close });
