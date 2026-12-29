import type { NoteRegion } from "../../contracts/docmodel.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { editYaml } from "../../shared/markdown/yaml.ts";

/** Where it is read whose note this is, the first that stands there counts. The two old names say it in notes that were never tidied. */
export const ownerNames: readonly string[] = ["Owner", "orbit_owner", "orbit_author"];
const isOwner = (name: string) => ownerNames.includes(name);

/** The lines that say whose note it is. The whole head, if it is said in a way that belongs to no line, as in `{Owner: ada}` or with a name in escapes. */
export function ownerRegions(text: string): readonly NoteRegion[] {
  const head = /^---[ \t]*\n(?:.*\n)*?---[ \t]*(?=\n|$)/.exec(text)?.[0];
  if (!head) return [];
  const lines = parse(head).properties?.keys.filter(({ key }) => isOwner(key)) ?? [], read = editYaml(head, []);
  if (read.ok && read.keys.filter(isOwner).length > lines.length) return [{ from: 0, to: head.length }];
  return lines.map(({ from, to }) => ({ from, to }));
}
