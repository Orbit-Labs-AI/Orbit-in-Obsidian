import type {
  BlockLine, BlockLines, BlockWorld, CellTable, Finding, FindingCode, Here, Kind, LineSpot, NamedChoice, NameSpace, NoteAct, Placed, Reading, TableSource, TableTarget, Words,
} from "../../contracts/component.ts";
import { bind, faults, inputLines, inputNames, tableFaults, type Issue } from "./bind.ts";
import { columnsNamed } from "./columns.ts";
import { doing, linesFor } from "./read.ts";
import { METRIC } from "./sources.ts";
import { ALONE, PEOPLE, quoted } from "./values.ts";
import { find, nearest, seek, words } from "./words.ts";

const SPACES: Readonly<Record<NameSpace, Words>> = {
  project: words("project", "项目"), person: words("person or agent", "人或 Agent"), label: words("label", "标签"), note: words("note", "笔记"),
  column: words("column in this table", "列"), metric: words("metric", "指标"), template: words("template", "模板"), folder: words("folder", "文件夹"),
  field: words("field", "项"), blank: words("blank in this template", "模板里的空"),
};
const SHOWN = 8;

type Level = Finding["level"];
interface Sight { readonly spot: LineSpot; readonly level: Level; repair(to: string): string }

class Placing {
  readonly reading: Reading;
  readonly kind: Kind;
  readonly here: Here;
  readonly world: BlockWorld;
  readonly found: Finding[] = [];
  readonly values: Record<string, unknown>;
  readonly inputs: Record<string, unknown> = {};
  table: CellTable | null = null;
  target: TableTarget | null = null;
  constructor(reading: Reading, kind: Kind, here: Here, world: BlockWorld) {
    this.reading = reading;
    this.kind = kind;
    this.here = here;
    this.world = world;
    this.values = { ...reading.values };
  }

  /** Every mistake that can be seen is told at once: whoever wrote the block may get only one chance to repair it. */
  place(): Placed {
    const { reading, kind, here, world } = this, source = this.isWrong() ? undefined : kind.wants(reading.values, here).table, does = doing(kind, reading.values);
    const act = does === undefined ? null : world.act(does);
    if (source) this.lookFor(source);
    this.name(kind.lines, this.values);
    const ask = act ? this.nameInputs(act) : undefined, isKnown = !source || this.table !== null;
    if (isKnown && !this.isWrong()) this.check();
    const binding = act && { act, inputs: this.inputs, ask, asks: Object.hasOwn(kind.lines, "ask"), table: this.table, target: this.target, choices: (space: NameSpace) => this.known(space) };
    if (binding && !this.isWrong()) this.tell([...faults(binding, kind), ...tableFaults(binding, kind, this.sourceLine() ?? "does", source !== undefined)]);
    const findings = [...reading.findings, ...this.found].sort((a, b) => a.line - b.line || a.from - b.from);
    if (this.isWrong()) return { ...reading, findings, table: null, bound: null, target: null };
    return { ...reading, values: this.values, inputs: this.inputs, findings, table: this.table, bound: binding && isKnown ? bind(binding, here) : null, target: this.target };
  }

  private isWrong(): boolean {
    return [...this.reading.findings, ...this.found].some(one => one.level === "wrong");
  }
  private say(spot: LineSpot, code: FindingCode, level: Level, says: Words, to?: string | null): void {
    this.found.push({ ...spot, code, level, says, ...(to !== undefined && { repair: { lines: [{ line: spot.line, to }] } }) });
  }
  /** An issue belongs to its line, or to the one that began it. */
  private tell(issues: readonly Issue[], level: Level = "wrong"): void {
    const { at } = this.reading;
    for (const { at: id, code, says, to } of issues) {
      const { line } = at[id] ?? at["does"] ?? at[this.kind.name]!;
      this.say({ line, from: 0, to: 0 }, code, level, says, at[id] ? to : undefined);
    }
  }
  private spotOf(id: string, name: string): LineSpot {
    const { at, written } = this.reading, spot = at[id]!, inside = (written[id] ?? "").indexOf(name);
    return inside < 0 ? spot : { line: spot.line, from: spot.from + inside, to: spot.from + inside + name.length };
  }

  private sourceLine(): string | undefined {
    return Object.entries(this.kind.lines).find(([, { takes }]) => takes.name === "source")?.[0];
  }
  private lookFor(source: TableSource): void {
    const got = this.world.table(source), { kind, reading: { at, title } } = this;
    if (got !== "none") {
      if (got) ({ table: this.table, target: this.target } = got);
      return;
    }
    const other = "table" in source ? source.table === "above" ? "below" : "above" : null, isThere = other !== null && typeof (this.world.table({ table: other }) ?? "none") === "object";
    const says = "link" in source ? words("This link leads to no table.", "这个链接没有指向表格。") : other === "below"
      ? words("There is no table above this block.", "这一块上面没有表格。") : words("There is no table below this block.", "这一块下面没有表格。");
    const id = this.sourceLine(), isWritten = id !== undefined && Object.hasOwn(at, id), { line } = at[isWritten ? id : kind.name]!, instead = `${id}: table ${other}`;
    this.say({ line, from: 0, to: 0 }, "unknown-here", "wrong", says, !id || !isThere ? undefined : isWritten ? instead : `${kind.name}:${title ? ` ${quoted(title)}` : ""}\n${instead}`);
  }

  private known(space: NameSpace): readonly NamedChoice[] | null {
    if (space === "column") return this.table && columnsNamed(this.table);
    return this.world.names(space, this.reading);
  }
  /** What people call it, and what therefore stands in the note. */
  private called({ id, words }: NamedChoice): string {
    return words?.[this.here.language] ?? id;
  }
  /** The key of what a name stands for. Where nobody knows the space, nothing is claimed about it. */
  private look(space: NameSpace, name: string, sight: Sight): string {
    const known = this.known(space), hit = known && seek(name, known);
    if (space === "person" && find(name, PEOPLE.slice(0, 1))) return this.here.me;
    if (space === "column" && !hit && METRIC.test(name)) return this.look("metric", name, sight);
    if (space === "metric" && !known?.length) this.say(sight.spot, "unknown-here", sight.level, words("There are no statistics here yet.", "这里还没有统计。"));
    else if (hit && "hit" in hit) {
      const { id, words: called } = hit.hit, isUsual = [id, called?.en, called?.zh].includes(name) || space === "column" || space === "field", to = this.called(hit.hit);
      if (!isUsual) this.say(sight.spot, "loose", "loose", words(`“${name}” is “${to}”.`, `“${name}”就是“${to}”。`), sight.repair(to));
      return id;
    } else if (known) this.missed(space, name, known, hit?.several, sight);
    return name;
  }
  private missed(space: NameSpace, name: string, known: readonly NamedChoice[], several: readonly NamedChoice[] | undefined, { spot, level, repair }: Sight): void {
    const { en, zh } = SPACES[space], shown = (several ?? known).slice(0, SHOWN).map(one => this.called(one)), near = nearest(name, known), more = known.length > SHOWN;
    const quote = (all: readonly string[], between: string): string => all.map(one => `“${one}”`).join(between);
    if (several) this.say(spot, "several", level, words(`“${name}” could be ${quote(shown, " or ")}. Write exactly the one that is meant.`, `“${name}”可能是${quote(shown, "或")}，请照原样写出是哪一个。`));
    else if (space === "person" && this.here.workspace === "alone") this.say(spot, "unknown-here", level, words(
      `“${name}” isn't in this space. Here there are only you and your agents.`,
      `“${name}”不在这个空间里。这里只有你和你的 Agent。`,
    ));
    else if (near) this.say(spot, "unknown-here", level, words(
      `There is no ${en} “${name}”. Is it “${this.called(near)}”?`,
      `没有叫“${name}”的${zh}，是“${this.called(near)}”吗？`,
    ), repair(this.called(near)));
    else if (known.length) this.say(spot, "unknown-here", level, words(
      `There is no ${en} “${name}”. There are: ${shown.join(", ")}${more ? " …" : ""}.`,
      `没有叫“${name}”的${zh}。现有：${shown.join("、")}${more ? "……" : ""}。`,
    ));
    else this.say(spot, "unknown-here", level, words(`There is no ${en} “${name}”, and none at all yet.`, `没有叫“${name}”的${zh}，现在一个也没有。`));
  }

  /** Puts keys in place of the names. A line of mere look that names nothing goes. */
  private name(lines: BlockLines, values: Record<string, unknown>): void {
    for (const [id, value] of Object.entries(values)) {
      const { takes, look } = lines[id] ?? {}, names = takes?.names, before = this.found.length;
      if (!takes || !names || names.in === "field") continue;
      const swap = (from: string, to: string): string => `${id}: ${takes.write(names.with(value, one => one === from ? to : one))}`;
      values[id] = names.with(value, name => this.look(names.in, name, { spot: this.spotOf(id, name), level: look ? "skipped" : "wrong", repair: to => swap(name, to) }));
      if (this.found.slice(before).some(one => one.level === "skipped")) delete values[id];
    }
  }
  /** The names of inputs, of columns and of blanks, given and asked for. Returns what is asked for. */
  private nameInputs(act: NoteAct): readonly string[] | undefined {
    const { reading, inputs, kind } = this, lines = inputLines(act), isInput = (id: string): boolean => Object.hasOwn(lines, id);
    const given: Record<string, unknown> = Object.fromEntries(Object.entries(reading.inputs).filter(([id]) => isInput(id)));
    this.name(lines, given);
    Object.assign(inputs, given);
    for (const [id, value] of Object.entries(reading.inputs)) if (!isInput(id)) {
      const spot = { line: reading.at[id]!.line, from: 0, to: id.length };
      inputs[act.rest ? this.look(act.rest.names, id, { spot, level: "wrong", repair: to => `${to}: ${quoted(String(value))}` }) : id] = value;
    }
    const asked = reading.values["ask"] as readonly string[] | undefined, write = kind.lines["ask"]?.takes.write;
    return asked && [...new Set(asked.map(name => this.askedName(act, lines, name, {
      spot: this.spotOf("ask", name), level: "wrong", repair: to => `ask: ${write!(asked.map(one => one === name ? to : one))}`,
    })))];
  }
  private askedName(act: NoteAct, lines: BlockLines, name: string, sight: Sight): string {
    const all = inputNames(act), id = find(name, all)?.hit.id, { workspace } = this.here;
    if (id !== undefined) {
      if (!Object.hasOwn(linesFor(lines, workspace), id)) this.say(sight.spot, "alone", "wrong", ALONE(id));
      return id;
    }
    if (act.rest) return this.look(act.rest.names, name, sight);
    const open = Object.entries(linesFor(lines, workspace)), near = nearest(name, open.map(([id, { words, also }]: [string, BlockLine]) => ({ id, words, ...(also && { also }) })))?.id, does = act.operation.id;
    if (near) this.say(sight.spot, "name", "wrong", words(`${does} has no input “${name}”. Is it ${near}?`, `${does} 没有“${name}”这一项，是 ${near} 吗？`), sight.repair(near));
    else this.say(sight.spot, "name", "wrong", words(
      `${does} has no input “${name}”; there are ${open.map(([id]) => id).join(", ")}.`,
      `${does} 没有“${name}”这一项。可以写：${open.map(([id, { words }]) => `${id}（${words.zh}）`).join("、")}。`,
    ));
    return name;
  }

  /** What the kind can't honour. A line of mere look goes, and the rest is looked at again without it. */
  private check(): void {
    const { kind, values, table } = this, look = (): readonly Issue[] => (kind.check?.(values, table) ?? []).map(issue => ({ ...issue, code: "together" }));
    for (let issues = look(); issues.length; issues = look()) {
      const skipped = issues.filter(({ at }) => kind.lines[at]?.look && Object.hasOwn(values, at));
      this.tell(skipped.length ? skipped : issues, skipped.length ? "skipped" : "wrong");
      if (!skipped.length) return;
      for (const { at } of skipped) delete values[at];
    }
  }
}

/** The second half of reading: every name is found in the workspace, once and by one rule; the kind says what it can't honour; the act is bound. */
export function place(reading: Reading, here: Here, world: BlockWorld): Placed {
  return reading.kind ? new Placing(reading, reading.kind, here, world).place() : { ...reading, table: null, bound: null, target: null };
}
