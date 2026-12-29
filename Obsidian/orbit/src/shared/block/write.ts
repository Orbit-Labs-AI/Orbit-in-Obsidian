import type { NoteAct, Reading, Repair } from "../../contracts/component.ts";
import { inputLines } from "./bind.ts";
import { quoted } from "./values.ts";

const PLAIN = /^[^\s:：#"'[\]{}&*!|>%@`,-][^:：#]*$/u;
/** The one written form of a block. It takes what was read, not what was placed: there the names have become keys. */
export function write({ kind, title, values, inputs, at }: Pick<Reading, "title" | "values" | "inputs" | "at"> & {
  readonly kind: Pick<NonNullable<Reading["kind"]>, "name" | "lines"> | null;
}, act: NoteAct | null): string {
  if (!kind) throw new Error("Only a block that was understood can be written.");
  const its = act ? inputLines(act) : {}, lines: { readonly line: number; readonly text: string }[] = [];
  const put = (id: string, value: string): void => { lines.push({ line: at[id]?.line ?? Infinity, text: `${id}: ${value}` }); };
  for (const [id, { takes }] of Object.entries(kind.lines)) if (Object.hasOwn(values, id)) put(id, takes.write(values[id]));
  for (const [id, { takes }] of Object.entries(its)) if (Object.hasOwn(inputs, id)) put(id, takes.write(inputs[id]));
  for (const [id, value] of Object.entries(inputs)) {
    if (!Object.hasOwn(its, id)) lines.push({ line: at[id]?.line ?? Infinity, text: `${PLAIN.test(id) ? id : JSON.stringify(id)}: ${quoted(String(value))}` });
  }
  lines.sort((a, b) => a.line === b.line ? 0 : a.line - b.line);
  return [title ? `${kind.name}: ${quoted(title)}` : `${kind.name}:`, ...lines.map(one => one.text)].join("\n");
}

/** The text of a block with its repairs, each of them whole. */
export function repaired(source: string, repairs: readonly Repair[]): string {
  const lines: (string | null)[] = source.split(/\r\n?|\n/);
  for (const { line, to } of repairs.flatMap(one => one.lines)) lines[line - 1] = to;
  return lines.filter(line => line !== null).join("\n");
}
