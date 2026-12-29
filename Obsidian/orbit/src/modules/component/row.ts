import { addRow, type RowWritten, type TableAt } from "../../contracts/component.ts";
import { getBlocks, patchNote, type ManagedNotes } from "../../contracts/docmodel.ts";
import { Refusal, type Caller, type Of } from "../../kernel/index.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { read, type Place } from "../../shared/markdown/place.ts";
import { rowFor, tableOf } from "../../shared/markdown/table.ts";

const no = (code: keyof typeof addRow.refuses) => new Refusal(code, addRow.refuses[code]!);
/** docmodel speaks to agents, with places and versions; whoever adds a row hears what became of his table. */
const inOurWords = (error: unknown) => error instanceof Refusal && ["changed", "unsure", "gone"].includes(error.code) ? new Refusal(error.code, addRow.refuses[error.code]!, error.detail) : error;
/** Places are told without their note; the finder wants one in front. */
const NOTE = "file:here";

/** What the parser reads in a table of this row of heads and one line below. */
function tableFrom(head: string, line = "") {
  const cells = head.trim().replace(/^\||(?<!\\)\|$/g, "").split(/(?<!\\)\|/).length, tree = parse(`${head}\n|${" --- |".repeat(cells)}\n${line}`);
  const table = [...tree.blocks()].find(block => block.kind === "table");
  return table ? tableOf(tree, table) : null;
}

/** The table with its row of heads, also for a caller who didn't say which heads he read. */
async function tableOfCall({ file, at, since, head }: TableAt, turn: Caller): Promise<{ readonly at: string; readonly since: string; readonly heads: string }> {
  if (head) return { at, since, heads: head.text };
  const { version, blocks: [block] } = (await turn.call(getBlocks, { file, at, since }).then(done => done, (error: unknown) => { throw inOurWords(error); })).out;
  if (block?.kind !== "table") throw no("gone");
  return { at: block.at, since: version, heads: block.text.split("\n", 1)[0]! };
}

function lineFor(columns: readonly string[], cells: Readonly<Record<string, string>>): string {
  for (const name of Object.keys(cells)) {
    const count = columns.filter(column => column.trim() === name).length;
    if (!count) throw new Refusal("no-column", { zh: `表格里没有“${name}”这一列。`, en: `The table has no column “${name}”.` });
    if (count > 1) throw new Refusal("no-column", { zh: `表格里不止一列名为“${name}”，无法确定应写入哪一列。`, en: `The table has more than one column “${name}”.` });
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

/** One row at the end of a table, by one patch under the key of this act. The place of a table holds its row of heads, so docmodel writes nothing once the columns are others. */
export const writeRow = (notes: () => Promise<ManagedNotes>) => async ({ table, row }: Of<typeof addRow.input>, turn: Caller & { readonly key: string }): Promise<RowWritten["out"]> => {
  const cells = Object.fromEntries(Object.entries(row).filter(([, value]) => value.trim()));
  if (!Object.keys(cells).length) throw no("empty");
  const { file } = table, { at, since, heads } = await tableOfCall(table, turn), columns = tableFrom(heads)?.columns;
  if (!columns) throw no("changed");
  const text = lineFor(columns, cells);
  try {
    const { out } = await turn.call(patchNote, { file, since, edits: [{ do: "insert", at, where: "end", text }], key: turn.key });
    if (!out.saved) throw no("pending");
    return { path: out.path, since: out.version, back: out.back };
  } catch (error) {
    if (!(error instanceof Refusal) || error.code !== "conflict") throw inOurWords(error);
    /** As a reader finds them, with what the way into a cell does to a bar or a new line. */
    const words = tableFrom(heads, text)!.rows[0]!.map(cell => cell.trim()).filter(Boolean);
    throw no(holds((await (await notes()).read({ file }, turn)).text, words) ? "conflict" : "changed");
  }
};
