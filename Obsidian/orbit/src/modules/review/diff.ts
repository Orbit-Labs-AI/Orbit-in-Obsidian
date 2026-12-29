import { countedText, type ReviewCheckOutput } from "../../contracts/review.ts";
import { Diff, h, sentence, type Child, type Words } from "../../ui/index.ts";

const front = /^---[ \t]*\n((?:[^]*?\n)?)---[ \t]*(?:\n|$)/;
/** Each property with its lines. Which of them differ is seen without knowing what they mean; null where a line belongs to none. */
function linesOf(properties: string): ReadonlyMap<string, string> | null {
  const all = new Map<string, string>();
  let name: string | null = null;
  for (const line of properties.split("\n")) {
    const begins = /^(?![\s#-])(.+?):(?:\s|$)/.exec(line)?.[1];
    if (begins !== undefined) all.set(name = begins, line);
    else if (name !== null && /^(?:[\s#-]|$)/.test(line)) all.set(name, all.get(name)! + "\n" + line.trimEnd());
    else if (line.trim() && !line.startsWith("#")) return null;
  }
  return all;
}
function halves(text: string): { readonly body: string; readonly properties: ReadonlyMap<string, string> | null } {
  const found = front.exec(text);
  return { body: found ? text.slice(found[0].length) : text, properties: linesOf(found?.[1]?.trimEnd() ?? "") };
}
/** The names of the properties that differ when nothing else does, else null. */
export function onlyProperties(before: string, after: string): readonly string[] | null {
  const one = halves(before), other = halves(after);
  if (one.body !== other.body || !one.properties || !other.properties) return null;
  const { properties: old } = one, { properties: now } = other;
  return [...new Set([...old.keys(), ...now.keys()])].filter(key => old.get(key) !== now.get(key));
}

type Compared = Pick<ReviewCheckOutput, "answered" | "approvedVersion" | "currentVersion" | "answeredText" | "currentText">;
/** Which version is compared with the present one: the one that he answered last, else the approved one. null: there is nothing to compare. */
export function comparedWith({ answered, approvedVersion, currentVersion }: Pick<Compared, "answered" | "approvedVersion" | "currentVersion">): string | null {
  const from = answered ?? approvedVersion;
  return from && currentVersion && from !== currentVersion ? from : null;
}

const words = {
  yours: ["你上次审阅的版本", "The version you reviewed"], approved: ["已通过的版本", "The approved version"], now: ["现在的版本", "The version now"],
  properties: ["只改了属性：{names}。", "Only properties have changed: {names}."],
  long: ["当时的笔记太长，没有保存全文，所以不能在这里对比。", "The note was too long then to keep its text, so it can’t be compared here."],
  away: ["当时的全文还没有同步到这台设备，暂时不能对比。", "The text of that version hasn’t reached this device yet, so it can’t be compared for now."],
} as const satisfies Record<string, Words>;

/** What has changed for the one who looks. A comparison that would say nothing by itself has a sentence above it. */
export function changesOf({ answered, answeredText, currentText }: Compared, kept: boolean): Child {
  if (answeredText == null || currentText == null) return sentence(kept ? words.long : words.away, {});
  const before = countedText(answeredText), after = countedText(currentText), names = onlyProperties(before, after);
  return [
    names && names.length > 0 && sentence(words.properties, { names: [names.join("、"), names.join(", ")] }),
    h(Diff, { key: "diff", before, after, names: { before: answered ? words.yours : words.approved, after: words.now } }),
  ];
}
