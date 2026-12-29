import { addRow, type RowWritten, type TableAt } from "../../contracts/component.ts";
import { getBlocks, patchNote, type ManagedNotes, type NoteEdit } from "../../contracts/docmodel.ts";
import { Refusal, type Caller, type Of } from "../../kernel/index.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { find, placeOf, read, spotOf, type FileKey, type Place } from "../../shared/markdown/place.ts";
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
  const found = seen && version === note.version ? find(tree, `${NOTE}${seen.at}` as Place, true) : null, first = found && "at" in found ? found.at.blocks[0] : null, table = first?.kind === "row" ? tree.locate(first).parent : first, head = table?.children[0];
  if (table?.kind !== "table" || !head) throw no(seen?.kind === "table" ? "changed" : "gone");
  return { file, since: version, at: placeIn(tree, table), head: { at: placeIn(tree, head), text: tree.source(head) } };
}

/** The new row alone, so that taking it back leaves what others did to the table. The patch would put back all from the row of heads to the new one; that stays where the note has gone on already. */
async function wayBack({ path, version, back }: { readonly path: string; readonly version: string; readonly back: readonly NoteEdit[] }, words: readonly string[], notes: ManagedNotes, turn: Caller): Promise<readonly NoteEdit[]> {
  const [whole] = back, note = whole?.at && back.length === 1 ? await notes.read({ file: path }, turn) : null;
  if (note?.version !== version) return back;
  const tree = parse(note.text), found = find(tree, `${NOTE}${whole!.at}` as Place), last = "at" in found ? found.at.blocks.at(-1) : undefined;
  const cells = last?.children.map(cell => tree.plainText(cell).trim()).filter(Boolean);
  return last?.kind === "row" && cells?.length === words.length && cells.every((cell, at) => cell === words[at]) ? [{ do: "remove", at: placeIn(tree, last) }] : back;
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

/** Takes a new row back; false while that stands only in the open note. Beside rows that others have changed since, docmodel isn't certain any more and names what it could be: the only one with these very words is it. */
export async function takeBack({ path, since, back }: RowWritten["out"], by: Caller): Promise<boolean> {
  try { return (await by.call(patchNote, { file: path, since, edits: [...back] })).out.saved; } catch (error) {
    const { version, refused } = (error instanceof Refusal && error.code === "unsure" ? error.detail ?? {} : {}) as { readonly version?: string; readonly refused?: readonly { readonly candidates?: readonly { readonly at: string }[] }[] };
    const [edit] = back, near = refused?.[0]?.candidates ?? [], says = (at: string | undefined) => at && read(`${NOTE}${at}` as Place)?.first?.key;
    if (!version || edit?.do !== "remove" || near.length !== 1 || says(near[0]!.at) !== says(edit.at)) throw error;
    return (await by.call(patchNote, { file: path, since: version, edits: [{ do: "remove", at: near[0]!.at }] })).out.saved;
  }
}

/** One row at the end of a table, by one patch under the key of this act. The row of heads goes along unchanged, so nothing is written once the columns are others. */
export const writeRow = (notes: () => Promise<ManagedNotes>) => async ({ table, row }: Of<typeof addRow.input>, turn: Caller & { readonly key: string }): Promise<RowWritten["out"]> => {
  const cells = Object.fromEntries(Object.entries(row).filter(([, value]) => value.trim()));
  if (!Object.keys(cells).length) throw no("empty");
  const own = await notes(), { file, since, at, head } = table.head ? { ...table, head: table.head } : await tableNow(table, own, turn), columns = tableFrom(head.text)?.columns;
  if (!columns) throw no("changed");
  const line = lineFor(columns, cells), edits: NoteEdit[] = [{ do: "replace", at: head.at, text: head.text }, { do: "insert", at, where: "end", text: line }];
  /** As a reader finds them, with what the way into a cell does to a bar or a new line. */
  const words = tableFrom(head.text, line)!.rows[0]!.map(cell => cell.trim()).filter(Boolean);
  try {
    const { out } = await turn.call(patchNote, { file, since, edits, key: turn.key });
    if (!out.saved) throw no("pending");
    return { path: out.path, since: out.version, back: [...await wayBack(out, words, own, turn)] };
  } catch (error) {
    if (!(error instanceof Refusal) || error.code !== "conflict") throw error;
    throw no(holds((await own.read({ file }, turn)).text, words) ? "conflict" : "changed");
  }
};
