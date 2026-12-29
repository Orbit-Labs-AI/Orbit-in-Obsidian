import type { Seen, Step, Told } from "../contracts/detail.ts";
import type { AnyCollection, Key, Look } from "../kernel/index.ts";

type Name = Step["name"];
type Revision = Seen["revision"];

export interface Difference { readonly key: Key; readonly title: string; readonly is: "changed" | "came" | "went" | "follows" }
/** `gone`: it can't be done any more. `hidden`: what it is about may no longer be read either. */
export interface Question { readonly step: Step; readonly differs: readonly Difference[]; readonly again: boolean; readonly gone: boolean; readonly hidden: boolean }

export const questionWords = {
  unsure: { zh: "提问之后又有变化。看过再决定。", en: "Something changed after the question was asked. Look at it before you decide." },
  again: { zh: "提问之后又有变化：{what}。看过再决定。", en: "Something changed after the question was asked: {what}. Look at it before you decide." },
  gone: { zh: "现在不能这样做了，因为它的状态已经变化。", en: "This can’t be done any more, because its state has changed." },
  hidden: { zh: "找不到它了。它可能已经删除，或者你看不到它。", en: "This can’t be found any more. It may have been deleted, or you may not be able to see it." },
  delete: { zh: "删除“{title}”？", en: "Delete {title}?" }, deleteIt: { zh: "删除？", en: "Delete?" }, deleteAll: { zh: "全部删除（{n} 项）", en: "Delete all {n}" },
  seen: { zh: "我看过了", en: "I have seen it" }, drop: { zh: "先不", en: "Not now" }, close: { zh: "知道了", en: "Understood" },
} as const satisfies Record<string, Name>;
const kinds = {
  changed: { zh: "“{title}”改了", en: "{title} changed" }, came: { zh: "“{title}”是新加的", en: "{title} was added" }, went: { zh: "“{title}”不在了", en: "{title} is gone" },
  follows: { zh: "受影响的任务", en: "the tasks it affects" },
} as const satisfies Record<Difference["is"], Name>;
const SHOWN = 5;

const filled = (words: Name, values: Readonly<Record<string, string | number | Name>> = {}): Name => {
  const put = (language: keyof Name) => words[language].replace(/\{(\w+)\}/g, (place, name: string) => { const value = values[name] ?? place; return typeof value === "object" ? value[language] : String(value); });
  return { zh: put("zh"), en: put("en") };
};
const joined = (all: readonly Name[], zh: string, en: string): Name => ({ zh: all.map(one => one.zh).join(zh), en: all.map(one => one.en).join(en) });

/** Whether a record may still be named to whoever looks. What was deleted may: its last words can be read. */
export const readable = (look: Pick<Look, "fate">, of: AnyCollection | undefined) => (key: Key): boolean => of !== undefined && ["here", "deleted"].includes(look.fate(of, key));

export const asking = (step: Step): Question => ({ step, differs: [], again: false, gone: false, hidden: false });
export const looked = <Q extends Question>(question: Q): Q => question.gone ? question : { ...question, again: false };
export const unsure = (question: Question): Question => question.again || question.gone ? question : { ...question, differs: [], again: true };

/** What is confirmed is what was shown: whatever differs from it since is named, as far as it may still be read, and the question is asked anew. */
export function compared(question: Question, fresh: Step | undefined, reads: (key: Key) => boolean, newest: (revision: Revision) => Revision = revision => revision): Question {
  if (!fresh) return { ...question, gone: true, hidden: !reads(question.step.item.key) };
  const rows = ({ item, along }: Step) => new Map([item, ...along?.items ?? []].map(one => [one.key, one])), before = rows(question.step), after = rows(fresh), differs: Difference[] = [];
  for (const [key, { title, revision }] of after) {
    const old = before.get(key);
    if (!old) differs.push({ key, title, is: "came" }); else if (newest(old.revision) !== revision) differs.push({ key, title, is: "changed" });
  }
  for (const [key, { title }] of before) if (!after.has(key)) differs.push({ key, title, is: "went" });
  if (!differs.length && JSON.stringify(question.step.says) !== JSON.stringify(fresh.says)) differs.push({ key: fresh.item.key, title: fresh.item.title, is: "follows" });
  const now = { step: fresh, gone: false, hidden: false }, named = (all: readonly Difference[]) => all.filter(one => reads(one.key)), said = named(question.differs);
  if (!differs.length) return { ...now, differs: said, again: question.again };
  return { ...now, differs: [...question.again ? said.filter(old => !differs.some(one => one.key === old.key && one.is === old.is)) : [], ...named(differs)], again: true };
}

export function newsOf({ differs }: Question): Name {
  if (!differs.length) return questionWords.unsure;
  const rest = differs.length - SHOWN, all = differs.slice(0, SHOWN).map(({ title, is }) => filled(kinds[is], { title }));
  return filled(questionWords.again, { what: joined([...all, ...rest > 0 ? [{ zh: `还有 ${rest} 项`, en: `${rest} more` }] : []], "、", ", ") });
}

export const endOf = ({ gone, hidden }: Question): Name | undefined => gone ? questionWords[hidden ? "hidden" : "gone"] : undefined;

export interface Deletion { readonly title: Name; readonly says: Name; readonly items: readonly string[]; readonly act: Name; readonly news: Name | undefined; readonly blocked: Name | undefined }
/** The question before something is deleted, in the same words wherever it is asked. Once it can't be answered any more it keeps only what names and counts nothing else. */
export function deletionOf(question: Question): Deletion {
  const { step, again, gone, hidden } = question, along = gone ? [] : step.along?.items ?? [], told = (step.says ?? []).filter((one: Told) => !gone || !one.with), end = endOf(question);
  return {
    title: hidden ? questionWords.deleteIt : filled(questionWords.delete, { title: step.item.title }),
    says: joined([...told.map(one => filled(one.words, one.with)), ...along.length ? [step.along!.name] : []], "", " "),
    items: along.map(one => one.title),
    act: along.length ? filled(questionWords.deleteAll, { n: along.length + 1 }) : step.name,
    news: end ?? (again ? newsOf(question) : undefined), blocked: end ?? (again ? questionWords.unsure : undefined),
  };
}
