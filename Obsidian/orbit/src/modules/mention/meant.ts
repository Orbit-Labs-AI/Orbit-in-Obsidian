import { meantKey, sameAddress, type Address, type Meant } from "../../contracts/mention.ts";
import { linkOf, written, type Names } from "./names.ts";

export function spellings(meant: Meant, names: Names): ReadonlyMap<string, readonly Address[]> {
  const saved = new Map<string, Address[]>();
  for (const [key, target] of Object.entries(meant)) {
    const words = key.slice(0, key.lastIndexOf(" "));
    if (!words.startsWith("@") || meantKey(words, target) !== key || !names.team && !names.byId(target)) continue;
    saved.set(words, [...saved.get(words) ?? [], target]);
  }
  return saved;
}

export function writeInto(target: Address, names: Names, meant: Meant, everyone?: string): { text: string; add: Meant } {
  const text = written(target, names, everyone);
  if (!text.startsWith("@") || target.to === "everyone") return { text, add: {} };
  if (spellings(meant, names).get(text)?.some(one => !sameAddress(one, target))) {
    return { text: linkOf(target, names), add: {} };
  }
  return { text, add: { [meantKey(text, target)]: target } };
}
