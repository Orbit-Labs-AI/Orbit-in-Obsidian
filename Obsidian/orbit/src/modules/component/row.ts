import { addRow, type RowWritten, type TableAt } from "../../contracts/component.ts";
import { getBlocks, patchNote, type ManagedNotes, type NoteEdit } from "../../contracts/docmodel.ts";
import { Refusal, type Caller, type Of } from "../../kernel/index.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { find, placeOf, spotOf, type FileKey, type Place } from "../../shared/markdown/place.ts";
import { rowFor, tableOf } from "../../shared/markdown/table.ts";
import type { Block, MarkdownTree } from "../../shared/markdown/tree.ts";

type Proven = TableAt & { readonly head: NonNullable<TableAt["head"]> };
const no = (code: keyof typeof addRow.refuses) => new Refusal(code, addRow.refuses[code]!);
/** Places are told without their note; the finder wants one in front. */
const NOTE = "file:here" as FileKey;
const placeIn = (tree: MarkdownTree, block: Block) => placeOf(tree, NOTE, spotOf([block])).slice(NOTE.length);

/** What the parser reads in a table of this row of heads and one line below. */
function tableFrom(head: string, line = "") {
  const cells = head.trim().replace(/^\||(?<!\\)\|$/g, "").split(/(?<!\\)\|/).length, tree = parse(`${head}\n|${" --- |".repeat(cells)}\n${line}`);
  const table = [...tree.blocks()].find(block => block.kind === "table");
  return table ? tableOf(tree, table) : null;
}

/** The table as it stands now, for a caller who didn't say which row of heads he read. The write proves these heads again. */
async function tableNow({ file, at, since }: TableAt, notes: ManagedNotes, turn: Caller): Promise<Proven> {
  const { version, blocks: [seen] } = (await turn.call(getBlocks, { file, at, since })).out, note = await notes.read({ file }, turn), tree = parse(note.text);
  const found = seen && version === note.version ? find(tree, `${NOTE}${seen.at}` as Place, true) : null, table = found && "at" in found ? found.at.blocks[0] : null, head = table?.children[0];
  if (table?.kind !== "table" || !head) throw no(seen?.kind === "table" ? "changed" : "gone");
  return { file, since: version, at: placeIn(tree, table), head: { at: placeIn(tree, head), text: tree.source(head) } };
}

/** The new row alone, so that taking it back leaves what others did to the table. Where the note has gone on already, the patch's own way back. */
async function wayBack({ version, back }: { readonly version: string; readonly back: readonly NoteEdit[] }, { file, head }: Proven, words: readonly string[], notes: ManagedNotes, turn: Caller): Promise<readonly NoteEdit[]> {
  const note = back.length ? await notes.read({ file }, turn) : null;
  if (note?.version !== version) return back;
  const tree = parse(note.text), found = find(tree, `${NOTE}${head.at}` as Place), table = "at" in found ? tree.locate(found.at.blocks[0]).parent : null, last = table?.children.at(-1);
  const cells = last?.children.map(cell => tree.plainText(cell).trim()).filter(Boolean);
  return last && cells && cells.length === words.length && cells.every((cell, at) => cell === words[at]) ? [{ do: "remove", at: placeIn(tree, last) }] : back;
}

function lineFor(columns: readonly string[], cells: Readonly<Record<string, string>>): string {
  for (const name of Object.keys(cells)) {
    const count = columns.filter(column => column.trim() === name).length;
    if (!count) throw new Refusal("no-column", { zh: `表格里没有“${name}”这一列。`, en: `The table has no column “${name}”.` });
    if (count > 1) throw new Refusal("no-column", { zh: `表格里不止一列叫“${name}”，分不清该写进哪一列。`, en: `The table has more than one column “${name}”.` });
  }
  return rowFor({ columns, rows: [] }, cells);
}

/** Whether some row of the note holds all these words, whatever its columns are called by now. */
function holds(text: string, words: readonly string[]): boolean {
  const tree = parse(text);
  return [...tree.blocks()].some(block => tableOf(tree, block)?.rows.some(row => {
    const cells = new Set(row.map(cell => cell.trim()));
    return words.every(word => cells.has(word));
  }));
}

/** One row at the end of a table, by one patch under the key of this act. The row of heads goes along unchanged, so nothing is written once the columns are others. */
export const writeRow = (notes: () => Promise<ManagedNotes>) => async ({ table, row }: Of<typeof addRow.input>, turn: Caller & { readonly key: string }): Promise<RowWritten["out"]> => {
  const cells = Object.fromEntries(Object.entries(row).filter(([, value]) => value.trim()));
  if (!Object.keys(cells).length) throw no("empty");
  const own = await notes(), proven = table.head ? { ...table, head: table.head } : await tableNow(table, own, turn), { file, since, at, head } = proven, columns = tableFrom(head.text)?.columns;
  if (!columns) throw no("changed");
  const line = lineFor(columns, cells), edits: NoteEdit[] = [{ do: "replace", at: head.at, text: head.text }, { do: "insert", at, where: "end", text: line }];
  /** As a reader finds them, with what the way into a cell does to a bar or a new line. */
  const words = tableFrom(head.text, line)!.rows[0]!.map(cell => cell.trim()).filter(Boolean);
  try {
    const { out } = await turn.call(patchNote, { file, since, edits, key: turn.key });
    if (!out.saved) throw no("pending");
    return { path: out.path, since: out.version, back: [...await wayBack(out, proven, words, own, turn)] };
  } catch (error) {
    if (!(error instanceof Refusal) || error.code !== "conflict") throw error;
    throw no(holds((await own.read({ file }, turn)).text, words) ? "conflict" : "changed");
  }
};
