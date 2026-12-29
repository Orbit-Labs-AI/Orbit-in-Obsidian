import type {
  BlockLine, BlockLines, Finding, FindingCode, Here, Kind, LineSpot, NamedChoice, NoteAct, Reading, Repair, Values, Words,
} from "../../contracts/component.ts";
import { inputLines } from "./bind.ts";
import { limits } from "./limits.ts";
import { cutLines, type Pair } from "./lines.ts";
import { ALONE, EMPTY, text, unquote, unseen } from "./values.ts";
import { find, nearest, words } from "./words.ts";

export interface Knows {
  readonly kinds: readonly Kind[];
  readonly workspace: Here["workspace"];
  act(id: string): NoteAct | null;
  /** The operations that are open to notes, to propose one. */
  acts(): readonly string[];
}

type Workspace = Here["workspace"];
/** What speaks of colleagues doesn't exist for somebody who works alone. */
export const linesFor = (lines: BlockLines, workspace: Workspace): BlockLines =>
  workspace === "team" ? lines : Object.fromEntries(Object.entries(lines).filter(([, line]) => !line.teamOnly));
export const linesOf = (kind: Kind, workspace: Workspace): BlockLines => linesFor(workspace === "alone" ? kind.linesAlone ?? kind.lines : kind.lines, workspace);
export const kindsFor = (kinds: readonly Kind[], workspace: Workspace): readonly Kind[] => kinds.filter(kind => workspace === "team" || !kind.teamOnly);
/** The operation of a kind that has one: what `does` names, or its usual one. */
export const doing = ({ inputs }: Kind, values: Values): string | undefined => inputs && ((values["does"] as string | undefined) ?? inputs.usual);

const named = (lines: BlockLines): readonly NamedChoice[] => Object.entries(lines).map(([id, { words, also }]) => ({ id, words, ...(also && { also }) }));
const byName = (kinds: readonly Kind[]) => kinds.map(kind => ({ id: kind.name, words: kind.words, kind }));
const isTitle = ({ name }: Pair): boolean => /^(?:title|标题)$/iu.test(name);
const LONGEST_TITLE = 200;

interface More { readonly level?: Finding["level"]; readonly repair?: Repair }
interface First { readonly kind: Kind; readonly pair: Pair; readonly title: string }

class Reader {
  readonly lines: readonly string[];
  readonly knows: Knows;
  readonly growing: boolean;
  readonly findings: Finding[] = [];
  readonly values: Record<string, unknown> = Object.create(null);
  readonly inputs: Record<string, unknown> = Object.create(null);
  readonly at: Record<string, LineSpot> = Object.create(null);
  readonly written: Record<string, string> = Object.create(null);
  /** The last line while somebody writes: the entries of its list may still follow below it. */
  open: Pair | undefined;
  constructor(lines: readonly string[], knows: Knows, growing: boolean) {
    this.lines = lines;
    this.knows = knows;
    this.growing = growing;
  }

  read(isUnfinished: boolean): Reading {
    const all = byName(this.knows.kinds), { pairs, strange, complete } = cutLines(this.lines, isUnfinished, name => find(name, all) !== null);
    for (const line of strange) this.say({ line, from: 0, to: this.lines[line - 1]!.length }, "line", words(
      "This line isn't `name: value`. Is the closing ``` missing above it?",
      "这一行不是 `名称: 值` 的写法。上面是不是漏了结尾的 ```？",
    ));
    if (!pairs.length && !strange.length && !this.growing) this.say({ line: 1, from: 0, to: 0 }, "nothing", this.whatThereIs(words("The first line says what this is", "第一行写明这是什么"), this.knows.kinds));
    this.open = this.growing ? pairs.at(-1) : undefined;
    const flat = this.unnested(pairs), first = flat.length ? this.first(flat) : null, title = first && this.body(first, flat);
    this.findings.sort((a, b) => a.line - b.line || a.from - b.from);
    if (!first || title === null) return unread(this.findings, complete);
    const { values, inputs, at, written, findings } = this;
    return { kind: first.kind, title, values, inputs, at, written, findings, complete };
  }

  private say({ line, from, to }: LineSpot, code: FindingCode, says: Words, { level = "wrong", repair }: More = {}): void {
    this.findings.push({ line, from, to, code, level, says, ...(repair && { repair }) });
  }
  private sayName(pair: Pair, code: FindingCode, says: Words, more?: More): void {
    this.say({ line: pair.line, from: pair.nameAt, to: pair.nameAt + pair.name.length }, code, says, more);
  }
  private usually(pair: Pair, to: string, says = words(`Written \`${to}\`.`, `通常写成 \`${to}\`。`)): void {
    this.sayName(pair, "loose", says, { level: "loose", repair: instead(pair, to) });
  }
  private valueSpot({ line, at, raw }: Pair): LineSpot {
    const { length } = this.lines[line - 1]!;
    return { line, from: Math.min(at, length), to: Math.min(at + raw.length, length) };
  }
  private whatThereIs({ en, zh }: Words, kinds: readonly Kind[]): Words {
    const all = kindsFor(kinds, this.knows.workspace);
    return words(`${en}: ${all.map(one => one.name).join(", ")}.`, `${zh}：${all.map(one => `${one.name}（${one.words.zh}）`).join("、")}。`);
  }

  /** Lines below a name without a value belong to it only in other languages. Here each stands on its own. */
  private unnested(pairs: readonly Pair[]): readonly Pair[] {
    const inside = (at: number): readonly Pair[] => {
      const end = pairs.findIndex((pair, i) => i > at && pair.indent <= pairs[at]!.indent);
      return pairs.slice(at + 1, end < 0 ? undefined : end);
    };
    return pairs.filter((pair, at) => {
      const below = at > 0 && !pair.raw ? inside(at) : [];
      if (below.length) this.sayName(pair, "nested", words(`Nothing is nested in a block: leave “${pair.name}” out and write each line on its own.`, `块里不分层：去掉“${pair.name}”，下面每行单独写。`), {
        repair: { lines: [{ line: pair.line, to: null }, ...below.map(one => ({ line: one.line, to: `${one.name}: ${one.raw}` }))] },
      });
      return !below.length;
    });
  }

  private first(pairs: readonly Pair[]): First | null {
    const pair = pairs[0]!, kinds = byName(this.knows.kinds), found = find(pair.name, kinds);
    const naming = found ? undefined : pairs.find(one => /^(?:kind|type)$/i.test(one.name) && find(unquote(one.raw), kinds));
    const { kind } = (found ?? (naming && find(unquote(naming.raw), kinds)))?.hit ?? {};
    if (!kind) return this.guess(pairs);
    const { name, teamOnly } = kind;
    if (naming) this.sayName(naming, "loose", words(`Written as \`${name}: title\` in one line.`, `通常合成一行：\`${name}: 标题\`。`), { level: "loose" });
    else if (!found!.exact || pair.loose) this.usually(pair, headed(name, pair.raw), words(`Written \`${name}: …\`.`, `通常写成 \`${name}: …\`。`));
    if (teamOnly && this.knows.workspace === "alone") {
      this.sayName(pair, "alone", ALONE(name));
      return null;
    }
    return naming ? { kind, pair: naming, title: "" } : { kind, pair, title: pair.raw };
  }
  /** Nothing names a kind in the first line: what was meant is proposed, never taken. */
  private guess(pairs: readonly Pair[]): null {
    const first = pairs[0]!, kinds = kindsFor(this.knows.kinds, this.knows.workspace), all = byName(kinds), line = (pair: Pair): string => this.lines[pair.line - 1]!;
    const elsewhere = pairs.find(pair => find(pair.name, all)), near = elsewhere ? undefined : nearest(first.name, all)?.id, fits = elsewhere || near ? [] : fitting(kinds, pairs);
    if (elsewhere) this.sayName(first, "kind", words(`The line \`${elsewhere.name}: …\` has to be the first.`, `\`${elsewhere.name}: …\` 要写在第一行。`), {
      repair: { lines: [{ line: first.line, to: line(elsewhere) }, { line: elsewhere.line, to: line(first) }] },
    });
    else if (near) this.sayName(first, "kind", words(
      `There is no block called “${first.name}”. Is it ${near}?`,
      `没有叫“${first.name}”的块，是 ${near} 吗？`,
    ), { repair: instead(first, headed(near, first.raw)) });
    else if (fits.length && fits.length < 4) this.say({ line: first.line, from: 0, to: 0 }, "kind", this.whatThereIs(words("The first line is missing. It says what this is", "缺了第一行。第一行写明这是什么"), fits), {
      ...(fits.length === 1 && { repair: instead(first, `${fits[0]!.name}:\n${line(first)}`) }),
    });
    else this.sayName(first, "kind", words(
      `There is no block called “${first.name}”; there are ${kinds.map(one => one.name).join(", ")}.`,
      `没有叫“${first.name}”的块。第一行可以是：${kinds.map(one => one.name).join("、")}。`,
    ));
    return null;
  }

  /** Every line below the first. Returns the title, which some write as a line of its own. */
  private body({ kind, pair: first, title }: First, pairs: readonly Pair[]): string {
    const { workspace } = this.knows, own = named(kind.lines), lines = linesOf(kind, workspace);
    this.at[kind.name] = this.valueSpot(first);
    // What the block does decides which further lines there are, so that line goes before the others.
    const does = kind.inputs && pairs.find(pair => pair !== first && find(pair.name, own)?.hit.id === "does");
    if (does) this.take(does, "does", lines["does"], this.values, find(does.name, own)!.exact);
    const act = this.act(kind, does), further = act ? inputLines(act) : {}, inputs = linesFor(further, workspace), its = named(further);
    let titled = first;
    for (const pair of pairs) {
      if (pair === first || pair === does) continue;
      if (!title && isTitle(pair) && !Object.hasOwn(kind.lines, "title") && !Object.hasOwn(further, "title")) {
        [title, titled] = [pair.raw, pair];
        this.sayName(pair, "loose", words(`The title stands in the first line: \`${kind.name}: ${title}\`.`, `标题写在第一行：\`${kind.name}: ${title}\`。`), { level: "loose" });
        continue;
      }
      // An operation's own names go before other names of the kind's lines.
      const line = find(pair.name, own), input = find(pair.name, its);
      if (line && (line.exact || !input)) this.take(pair, line.hit.id, lines[line.hit.id], this.values, line.exact);
      else if (input) this.take(pair, input.hit.id, inputs[input.hit.id], this.inputs, input.exact);
      else if (act?.rest) this.take(pair, pair.name, { words: words(pair.name, pair.name), takes: text(limits.typed) }, this.inputs, true);
      else if (act || !kind.inputs) this.unknown(pair, { ...lines, ...inputs });
    }
    return this.finish(kind, first, unquote(title.trim()), titled, lines);
  }
  private act(kind: Kind, does: Pair | undefined): NoteAct | null {
    const id = does && this.values["does"] === undefined ? undefined : doing(kind, this.values), act = id === undefined ? null : this.knows.act(id);
    if (does && id !== undefined && !act) {
      const open = this.knows.acts(), near = nearest(id, open.map(id => ({ id })))?.id;
      this.say(this.valueSpot(does), "operation", words(
        `A block can't do “${id}”. It can do: ${open.join(", ")}.`,
        `块里不能写“${id}”。可以写：${open.join("、")}。`,
      ), near ? { repair: instead(does, `does: ${near}`) } : {});
    }
    return act;
  }
  private take(pair: Pair, id: string, line: BlockLine | undefined, into: Record<string, unknown>, isExact: boolean): void {
    const level = line?.look ? "skipped" : "wrong", without = { repair: instead(pair, null) };
    if (!line) return this.sayName(pair, "alone", ALONE(id), without);
    if (Object.hasOwn(this.at, id)) {
      const { line: before } = this.at[id]!;
      return this.sayName(pair, "twice", words(`“${id}” already stands in line ${before}. Put the values into one line, with commas.`, `第 ${before} 行已经写了 ${id}。几个值写在同一行，用逗号隔开。`), { level });
    }
    this.at[id] = this.valueSpot(pair);
    this.written[id] = pair.raw;
    const { takes, needed } = line;
    if (!pair.raw && pair === this.open) return;
    if (!pair.raw) return this.sayName(pair, "value", words(`${EMPTY.en} ${capital(takes.says.en)}.`, `${EMPTY.zh.slice(0, -1)}。可以写：${takes.says.zh}。`), { level, ...(!needed && without) });
    const got = takes.read(pair.raw);
    if ("wrong" in got) {
      const part = got.part && pair.raw.includes(got.part) ? got.part : pair.raw, from = pair.at + pair.raw.indexOf(part);
      const repair = got.propose ? instead(pair, `${id}: ${pair.raw.replace(part, () => got.propose!)}`) : got.drop && part === pair.raw ? instead(pair, null) : undefined;
      return this.say({ line: pair.line, from, to: from + part.length }, "value", got.wrong, { level, ...(repair && { repair }) });
    }
    into[id] = got.value;
    if (pair.stacked) this.sayName(pair, "loose", words("A list fits into one line, with commas.", "列表可以写在一行，用逗号隔开。"), { level: "loose" });
    else if (got.loose || !isExact || pair.loose || pair.indent > 0) this.usually(pair, `${id}: ${takes.write(got.value)}`);
  }
  private unknown(pair: Pair, lines: BlockLines): void {
    const all = named(lines), near = nearest(pair.name, all)?.id;
    if (near) return this.sayName(pair, "name", words(`There is no “${pair.name}” here. Is it ${near}?`, `这里没有“${pair.name}”，是 ${near} 吗？`), { repair: instead(pair, `${near}: ${pair.raw}`) });
    this.sayName(pair, "name", words(
      `There is no “${pair.name}” here. There are: ${all.map(one => one.id).join(", ")}.`,
      `这里没有“${pair.name}”。可以写：${all.map(one => `${one.id}（${one.words!.zh}）`).join("、")}。`,
    ));
  }
  private finish(kind: Kind, first: Pair, title: string, { line }: Pair, lines: BlockLines): string {
    const whole = { line, from: 0, to: this.lines[line - 1]!.length }, head = { line: first.line, from: 0, to: 0 };
    if (unseen(title)) this.say(whole, "unseen", words("There are invisible characters in the title. Type it again.", "标题里有看不见的字符，请重新输入。"));
    else if (title.length > LONGEST_TITLE) this.say(whole, "size", words(`The title is longer than ${LONGEST_TITLE} characters.`, `标题超过了 ${LONGEST_TITLE} 个字。`));
    if (this.growing) return title;
    for (const [id, { needed, takes }] of Object.entries(lines)) {
      if (needed && !Object.hasOwn(this.at, id)) this.say(head, "needed", words(`A line \`${id}: …\` is missing: ${takes.says.en}.`, `还缺一行 \`${id}: …\`：${takes.says.zh}。`));
    }
    if (kind.inputs && !kind.inputs.usual && !title) this.say(head, "needed", words(`This needs a name: \`${kind.name}: New page\`.`, `要有名字，例如 \`${kind.name}: 新建一页\`。`));
    return title;
  }
}
const instead = ({ line }: Pair, to: string | null): Repair => ({ lines: [{ line, to }] });
const headed = (name: string, title: string): string => title ? `${name}: ${title}` : `${name}:`;
const capital = (text: string): string => text.slice(0, 1).toUpperCase() + text.slice(1);
/** The kinds that have all these lines; one that has them by exactly these names goes before the others. */
function fitting(kinds: readonly Kind[], pairs: readonly Pair[]): readonly Kind[] {
  const fits = kinds.filter(({ lines, inputs }) => {
    const own = named(lines), found = pairs.map(pair => find(pair.name, own)?.hit.id);
    return found.every(Boolean) || Boolean(inputs) && found.includes("does");
  });
  const exact = fits.filter(({ lines }) => pairs.every(pair => Object.hasOwn(lines, pair.name)));
  return exact.length === 1 ? exact : fits;
}
const unread = (findings: readonly Finding[], complete = 0): Reading => ({ kind: null, title: "", values: {}, inputs: {}, at: {}, written: {}, findings, complete });

const OPEN = words("Is the closing ``` missing?", "是不是漏了结尾的 ```？");

/** What each line says, from the text alone, and every mistake at its place. Whether a name exists is seen by `place`. While somebody still writes, half a line is never judged. */
export function read(source: string, knows: Knows, growing = false): Reading {
  const refuse = (line: number, to: number, code: FindingCode, en: string, zh: string): Reading => unread([{ line, from: 0, to, code, level: "wrong", says: words(en, zh) }]);
  if (source.length > limits.characters) return refuse(1, 0, "size",
    `This block has ${source.length} characters; ${limits.characters} fit. ${OPEN.en}`,
    `这一块有 ${source.length} 个字符，最多 ${limits.characters} 个。${OPEN.zh}`,
  );
  const lines = source.split(/\r\n?|\n/);
  if (/^\s*\{/.test(source)) return growing ? unread([]) : refuse(1, lines[0]!.length, "nested",
    "A block isn't JSON. Write `kind: title` in the first line and one `name: value` in each line below.",
    "块不用 JSON。第一行写 `种类: 标题`，下面每行写一个 `名称: 值`。",
  );
  if (lines.length > limits.lines + 1) return refuse(limits.lines + 1, 0, "size",
    `This block has ${lines.length} lines; ${limits.lines} fit. ${OPEN.en}`,
    `这一块有 ${lines.length} 行，最多 ${limits.lines} 行。${OPEN.zh}`,
  );
  return new Reader(lines, knows, growing).read(growing && !source.endsWith("\n"));
}
