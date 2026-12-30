import type { MentionReads } from "../../contracts/mention.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { called } from "./called.ts";
import { spellings, writeInto } from "./meant.ts";
import { nowhere, read, withDisplayNames, written, type Look, type Names } from "./names.ts";

export function reader(names: () => Names, open: MentionReads["open"] = () => {}, look: Look = nowhere, everyone = () => "Everyone"): MentionReads {
  const readWith: MentionReads["readWith"] = (text, meant) => {
    const roster = names(), found = read(parse(text), roster, look, spellings(meant, roster));
    return { names: found.names.map(({ from, to, target, quoted }) => ({ from, to, target, quoted })), unclear: found.unclear };
  };
  return {
    withDisplayNames: text => /@|obsidian:\/\/orbit\?/.test(text) ? withDisplayNames(text, names(), everyone()) : text,
    names: text => readWith(text, {}),
    called: (before, after, by, opts) => called(names(), before, after, by, opts),
    written: (target, everyone) => written(target, names(), everyone),
    writeInto: (target, meant, everyone) => writeInto(target, names(), meant, everyone),
    readWith, open,
  };
}
