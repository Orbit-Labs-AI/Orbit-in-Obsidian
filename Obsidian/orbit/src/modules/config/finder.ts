import { createMatchIndex, foldText, type MatchEntry, type MatchHit } from "../../shared/match/index.ts";
import type { Finding, ModuleState, Name, Page, PageId, Setting, SettingsPartItem, SettingsStay } from "../../contracts/config.ts";
import type { Line } from "../../ui/index.ts";
import { FINDS, type Former, type Reason, type Trouble } from "./finds.ts";
import { PAGES, PAGES_BY_ID, pageById } from "./pages.ts";
import { switchOn, switchable } from "./switches.ts";
import { matchesWhen, splitSentence, type SettingEnv } from "./sentence.ts";

export type Hit =
  | { readonly kind: "setting"; readonly of: Setting }
  | { readonly kind: "part"; readonly of: SettingsPartItem }
  | { readonly kind: "page"; readonly of: Page }
  | { readonly kind: "feature"; readonly of: ModuleState }
  | { readonly kind: "command"; readonly of: Line }
  | { readonly kind: "moved"; readonly of: Former }
  | { readonly kind: "complaint"; readonly of: Trouble };
type Other = Exclude<Hit, { readonly kind: "complaint" }>;
export type Answer = {
  /** What somebody says is wrong. It leads when no name fits his words; else it waits at the end. */
  readonly trouble: { readonly of: Trouble; readonly leads: boolean } | null;
  readonly hits: readonly Other[];
};
export type Scope = { readonly env: SettingEnv; readonly modules: readonly ModuleState[]; readonly parts?: readonly SettingsPartItem[] | undefined; readonly commands: readonly Line[]; readonly pages: { has(id: string): boolean } };

const MOST = 12;
export const levelOf = ({ at }: Setting): { readonly page: Page; readonly advanced: boolean } => {
  const [page, group] = at!.split("/"), of = pageById(page as Page["id"])!;
  return { page: of, advanced: of.groups.find(({ id }) => id === group)?.level === "advanced" };
};
export const partLevelOf = (part: SettingsPartItem): { readonly page: Page; readonly advanced: boolean } | null => {
  const at = part.data.at as string | undefined;
  if (at) {
    const [pageId, group] = at.split("/");
    const of = PAGES_BY_ID.get(pageId as PageId);
    if (of) return { page: of, advanced: group ? of.groups.find(({ id }) => id === group)?.level === "advanced" : false };
  }
  for (const page of PAGES) {
    if (page.parts?.includes(part.id)) return { page, advanced: false };
    for (const group of page.groups) {
      if (group.parts?.some(ref => ref.part === part.id)) return { page, advanced: group.level === "advanced" };
    }
  }
  return null;
};
export const featureOf = (all: readonly ModuleState[], { id }: Setting): Name => all.find(one => one.id === id.split(".")[0])?.name ?? { zh: "Orbit", en: "Orbit" };
const spoken = (words: readonly Name[]) => [...new Set(words.flatMap(({ zh, en }) => [zh.trim(), ...zh.split(" ").map(part => part.trim()), ...en.split("; ").map(part => part.trim())]).filter(Boolean))];
const entry = (id: string, { zh, en }: Name, data: Hit, more: { readonly words?: readonly Name[]; readonly symptoms?: readonly string[] } = {}): MatchEntry<Hit> =>
  ({ id: `${data.kind}:${id}`, name: zh, altName: en, data, ...more.words ? { oldNames: spoken(more.words).filter(word => word !== zh && word !== en) } : {}, ...more.symptoms ? { symptoms: more.symptoms } : {} });
const homeOf = ({ opens, id }: Former) => (opens?.split(".") ?? id.split("-"))[0]!;

/** Everything that can be found, from what is declared; nothing is read for it. A setting that this device cannot have stays, so that the search can say so. */
export function entriesOf({ env, modules, parts = [], commands, pages }: Scope): MatchEntry<Hit>[] {
  const { form: _, ...anywhere } = env, here = new Set(modules.map(({ id }) => id));
  const off = new Set(modules.filter(({ state }) => state === "off").map(({ id }) => id));
  const settings = modules.flatMap(({ settings = [] }) => settings).filter(({ at, when }) => at && pages.has(at.split("/")[0]!) && matchesWhen(when, { ...anywhere, form: when?.device ?? env.form }));
  const indexedParts = parts.filter(part => {
    if (!part.data.name || off.has(part.module)) return false;
    const loc = partLevelOf(part);
    if (!loc || !pages.has(loc.page.id)) return false;
    return matchesWhen(part.data.when, { ...anywhere, form: part.data.when?.device ?? env.form });
  });
  return [
    ...PAGES.filter(({ id, when }) => pages.has(id) && matchesWhen(when, env)).map(of => entry(of.id, of.name, { kind: "page", of })),
    ...settings.map(of => entry(of.id, of.name, { kind: "setting", of }, { words: of.words ?? [] })),
    ...indexedParts.map(of => entry(of.id, of.data.name!, { kind: "part", of }, { words: of.data.words ?? [] })),
    ...switchable(modules).map(of => entry(of.id, of.name, { kind: "feature", of })),
    ...commands.map(of => entry(of.id, { zh: of.label[0], en: of.label[1] }, { kind: "command", of })),
    ...FINDS.flatMap(of => of.kind === "moved" ? here.has(homeOf(of)) ? [entry(of.id, of.name, { kind: "moved", of }, { words: [of.words] })] : []
      : here.has(of.module) && matchesWhen(of.when, env) ? [entry(of.id, of.says, { kind: "complaint", of }, { symptoms: spoken([of.words]) })] : []),
  ];
}

export function finder(scope: Scope): (words: string) => Answer {
  const entries = entriesOf(scope), index = createMatchIndex(entries);
  const STOP = new Set(["about", "after", "been", "change", "does", "from", "have", "into", "more", "only", "other", "show", "some", "than", "that", "them", "then", "there", "they", "this", "what", "when", "where", "which", "will", "with", "your"]);
  const names = entries.map(({ name, altName, oldNames = [], symptoms = [] }) => ({
    labels: [name, altName ?? "", ...oldNames].map(foldText), symptoms: symptoms.map(foldText),
  }));
  const phrases = [...new Set(names.flatMap(({ labels, symptoms }) => [...labels, ...symptoms].filter(text => text.length >= 3)))].sort((a, b) => b.length - a.length);
  const keywords = [...new Set(names.flatMap(({ labels }) => labels.flatMap(text => text.match(/[a-z]{4,}/g) ?? []).filter(word => !STOP.has(word))))].sort((a, b) => b.length - a.length);
  const written = new Map(entries.map((entry, i) => [entry, [...names[i]!.labels, ...names[i]!.symptoms].join("\n")]));
  const compactHan = (text: string) => text.replace(/(?<=\p{Script=Han})\s+(?=[a-z0-9])|(?<=[a-z0-9])\s+(?=\p{Script=Han})/gu, "");
  const search = (words: string) => {
    const hits = index.search(words);
    if (hits.length) return hits;
    const folded = foldText(words);
    const sentence = " " + folded.replace(/[?!.,:;]/g, " ") + " ";
    const compact = compactHan(sentence);
    const phrase = phrases.find(text => /\p{Script=Han}/u.test(text) ? compact.includes(compactHan(text)) : sentence.includes(" " + text + " "))
      ?? keywords.find(word => sentence.includes(" " + word + " "));
    if (phrase) {
      const byPhrase = index.search(phrase, { filter: entry => written.get(entry)!.includes(phrase) });
      if (byPhrase.length) return byPhrase;
    }
    const parts = [...new Set(folded.split(/\s+/).map(part => part.replace(/[?!.,:;]/g, "")).filter(part => part.length >= 2 || /\p{Script=Han}/u.test(part)))];
    const scored = new Map<string, { hit: MatchHit<Hit>; parts: number; score: number }>();
    for (const part of parts) for (const hit of index.search(part)) {
      const prev = scored.get(hit.entry.id);
      scored.set(hit.entry.id, { hit: prev && prev.score >= hit.score ? prev.hit : hit, parts: (prev?.parts ?? 0) + 1, score: Math.max(prev?.score ?? 0, hit.score) });
    }
    return [...scored.values()].sort((a, b) => b.parts - a.parts || b.score - a.score).map(one => one.hit);
  };
  return words => {
    const found = search(words), trouble = found.find(({ entry }) => entry.data!.kind === "complaint"), others = found.filter(({ entry }) => entry.data!.kind !== "complaint");
    return {
      trouble: trouble ? { of: trouble.entry.data!.of as Trouble, leads: !others.some(hit => hit.reason === "name" || hit.reason === "reading" || hit.score > trouble.score) } : null,
      hits: others.slice(0, MOST).map(({ entry }) => entry.data as Other),
    };
  };
}

export type Verdict = {
  readonly cause: { readonly says: Name; readonly fix: Name; readonly by: Reason | Finding } | null;
  /** What was looked at and is fine. */
  readonly fine: readonly Name[];
};
const offNow: Name = { zh: "这项功能已停用。", en: "This feature is off." }, isOn: Name = { zh: "这项功能已启用。", en: "The feature is on." };

/** Looks at the causes in their declared order; the first that holds is the answer. A check that this package does not have is not named. */
export async function judge({ causes }: Trouble, modules: readonly ModuleState[], stay: Pick<SettingsStay, "setting" | "check">): Promise<Verdict> {
  const fine: Name[] = [], settings = new Map(modules.flatMap(({ settings = [] }) => settings.map(one => [one.id, one] as const)));
  for (const cause of causes) {
    if ("off" in cause) {
      const feature = modules.find(({ id }) => id === cause.off);
      if (feature?.state === "off") {
        const { module, name } = switchOn(modules, feature);
        return { cause: { says: offNow, fix: name, by: { off: module } }, fine };
      }
      if (feature) fine.push(isOn);
    } else if ("ask" in cause) {
      const findings = await stay.check?.(cause.ask);
      if (!findings) continue;
      const wrong = findings.find(({ fine }) => !fine);
      if (wrong) return { cause: { says: wrong.says, fix: wrong.fix?.name ?? { zh: "", en: "" }, by: wrong }, fine: [...fine, ...findings.filter(one => one.fine).map(({ says }) => says)] };
      fine.push(...findings.length ? findings.map(({ says }) => says) : [{ zh: `看过${cause.looks.zh}。`, en: `Looked at ${cause.looks.en}.` }]);
    } else {
      const of = settings.get(cause.setting);
      if (!of) continue;
      const value = stay.setting(of) as unknown;
      if (cause.is === "some" ? Array.isArray(value) && value.length > 0 : cause.is.includes(value as never)) return { cause: { says: cause.says, fix: cause.fix, by: cause }, fine };
      fine.push(splitSentence(of, value as never).plain);
    }
  }
  return { cause: null, fine };
}
