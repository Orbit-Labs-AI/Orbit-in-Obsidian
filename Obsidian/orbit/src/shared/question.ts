import type { Seen, Step } from "../contracts/detail.ts";

type Name = Step["name"];
type Revision = Seen["revision"];

export interface Difference { readonly title: string; readonly is: "changed" | "came" | "went" | "follows" }
export interface Question { readonly step: Step; readonly differs: readonly Difference[]; readonly again: boolean; readonly gone: boolean }

export const questionWords = {
  unsure: { zh: "提问之后又有变化。看过再决定。", en: "Something changed after the question was asked. Look at it before you decide." },
  again: { zh: "提问之后又有变化：{what}。看过再决定。", en: "Something changed after the question was asked: {what}. Look at it before you decide." },
  gone: { zh: "现在不能这样做了，因为它的状态已经变化。", en: "This can’t be done any more, because its state has changed." },
  seen: { zh: "我看过了", en: "I have seen it" }, drop: { zh: "先不", en: "Not now" }, close: { zh: "知道了", en: "Understood" },
} as const satisfies Record<string, Name>;
const kinds = {
  changed: { zh: "“{title}”改了", en: "{title} changed" }, came: { zh: "“{title}”是新加的", en: "{title} was added" }, went: { zh: "“{title}”不在了", en: "{title} is gone" },
  follows: { zh: "受影响的任务", en: "the tasks it affects" },
} as const satisfies Record<Difference["is"], Name>;
const SHOWN = 5;

export const asking = (step: Step): Question => ({ step, differs: [], again: false, gone: false });
export const looked = <Q extends Question>(question: Q): Q => question.gone ? question : { ...question, again: false };
export const unsure = (question: Question): Question => question.again || question.gone ? question : { ...question, differs: [], again: true };

/** What is confirmed is what was shown: whatever differs from it since is named, and the question is asked anew. */
export function compared(question: Question, fresh: Step | undefined, newest: (revision: Revision) => Revision = revision => revision): Question {
  if (!fresh) return { ...question, gone: true };
  const rows = ({ item, along }: Step) => new Map([item, ...along?.items ?? []].map(one => [one.key, one])), before = rows(question.step), after = rows(fresh), differs: Difference[] = [];
  for (const [key, { title, revision }] of after) {
    const old = before.get(key);
    if (!old) differs.push({ title, is: "came" }); else if (newest(old.revision) !== revision) differs.push({ title, is: "changed" });
  }
  for (const [key, { title }] of before) if (!after.has(key)) differs.push({ title, is: "went" });
  if (!differs.length && JSON.stringify(question.step.says) !== JSON.stringify(fresh.says)) differs.push({ title: fresh.item.title, is: "follows" });
  if (!differs.length) return { ...question, step: fresh, gone: false };
  const said = question.again ? question.differs.filter(old => !differs.some(one => one.title === old.title && one.is === old.is)) : [];
  return { step: fresh, differs: [...said, ...differs], again: true, gone: false };
}

export function newsOf({ differs }: Question): Name {
  if (!differs.length) return questionWords.unsure;
  const say = (language: "zh" | "en", between: string, more: string) => [...differs.slice(0, SHOWN).map(({ title, is }) => kinds[is][language].replace("{title}", () => title)), ...differs.length > SHOWN ? [more] : []].join(between), rest = differs.length - SHOWN;
  return { zh: questionWords.again.zh.replace("{what}", () => say("zh", "、", `还有 ${rest} 项`)), en: questionWords.again.en.replace("{what}", () => say("en", ", ", `${rest} more`)) };
}
