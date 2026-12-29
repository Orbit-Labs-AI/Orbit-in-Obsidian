import { countedText, type ReviewCheckOutput } from "../../contracts/review.ts";
import { Diff, h, sentence, type Child, type Words } from "../../ui/index.ts";

type Compared = Pick<ReviewCheckOutput, "answered" | "approvedVersion" | "currentVersion" | "answeredText" | "currentText" | "changedParts" | "unchecked" | "changedProperties" | "onlyProperties">;
export function comparedWith({ answered, approvedVersion, currentVersion, changedParts, unchecked }: Pick<Compared, "answered" | "approvedVersion" | "currentVersion" | "changedParts" | "unchecked">): string | null {
  const from = answered ?? approvedVersion;
  return from && currentVersion && (from !== currentVersion || changedParts?.length || unchecked?.length) ? from : null;
}

const words = {
  yours: ["你上次审阅的版本", "The version you reviewed"], approved: ["已通过的版本", "The approved version"], now: ["现在的版本", "The version now"],
  properties: ["只改了属性：{names}。", "Only properties have changed: {names}."],
  mixed: ["修改了属性：{names}。", "Properties changed: {names}."],
  image: ["图片 {names} 已被替换。", "The picture {names} was replaced."],
  embedded: ["嵌入的内容有变化：{names}。", "Embedded content changed: {names}."],
  missing: ["有一项无法核对：{names}。", "One item couldn’t be checked: {names}."],
  several: ["有 {count} 项无法核对：{names}。", "{count} items couldn’t be checked: {names}."],
  long: ["当时的笔记太长，没有保存全文，所以不能在这里对比。", "The note was too long then to keep its text, so it can’t be compared here."],
  away: ["当时的全文还没有同步到这台设备，暂时不能对比。", "The text of that version hasn’t reached this device yet, so it can’t be compared for now."],
} as const satisfies Record<string, Words>;

export function shownWords({ changedParts, changedProperties, onlyProperties, unchecked }: Compared, short = false): Child {
  const names = (list: readonly string[]): Words => {
    const all = short && list.length > 1 ? [list[0]!, "…"] : list;
    return [all.join("、"), all.join(", ")];
  };
  const notes = [];
  if (unchecked?.length) notes.push(unchecked.length === 1 ? sentence(words.missing, { names: names(unchecked) }, "side")
    : sentence(words.several, { names: names(unchecked), count: [String(unchecked.length), String(unchecked.length)] }, "side"));
  if (changedParts?.length) {
    const image = changedParts.length === 1 && /\.(?:png|jpg|jpeg|gif|svg|bmp|webp|avif)$/i.test(changedParts[0]!);
    notes.push(sentence(image ? words.image : words.embedded, { names: names(changedParts) }, "side"));
  }
  if (changedProperties?.length) notes.push(sentence(onlyProperties ? words.properties : words.mixed, { names: names(changedProperties) }, "side"));
  return short ? notes[0] ?? null : notes;
}

export function changesOf(out: Compared, kept: boolean): Child {
  const { answered, answeredText, currentText } = out, notes = shownWords(out);
  if (answeredText == null || currentText == null) return [notes, sentence(kept ? words.long : words.away, {})];
  const before = countedText(answeredText), after = countedText(currentText);
  return [notes, before !== after && h(Diff, { key: "diff", before, after, names: { before: answered ? words.yours : words.approved, after: words.now } })];
}
