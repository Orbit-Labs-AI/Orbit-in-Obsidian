import { parse } from "./parser.ts";

export function withoutMarks(text: string): string {
  const tree = parse(text.replace(/\r\n?/g, "\n"));
  return tree.roots.map(block => tree.plainText(block)).filter(Boolean).join(" ");
}
