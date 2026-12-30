import type { Gesture } from "../../kernel/index.ts";
import type { Offer, Remote } from "../../contracts/mention.ts";
import { asWritten, claimKeys, confirm, fill, sentence, type Screens, type Words } from "../../ui/index.ts";
import type { Shown } from "./ask.ts";
import { words } from "./words.ts";

const startOf = (starts: Offer["starts"]): Words => starts === "at-once" ? words.atOnce : starts === "after-his-yes" ? words.afterYes : fill(words.startsAt, { at: starts.at });
const together = (all: readonly Words[]): Words => [all.map(([zh]) => zh).join("\n"), all.map(([, en]) => en).join("\n")];

export const remoteWords = ({ remote }: Remote): Words => fill(remote.mine ? words.remoteMine : words.remote, { agent: remote.name, device: remote.on, payer: remote.payer });

export function questionOf({ content, terms, asks }: Shown, nameOf: (agent: { readonly person: string; readonly agent: string }) => Words, accountName: (key: string) => string = key => key): { readonly title: Words; readonly says: Words; readonly items: readonly string[] } {
  const names = terms.map(nameOf);
  const passages = asks[0]!.about.flatMap(({ words }) => words && words !== content ? [asWritten(words)] : []);
  const details = terms.flatMap(term => {
    const runs = "remote" in term ? [remoteWords(term)] : [
      fill(words.terms, { pays: term.pays, stays: words[term.stays], starts: startOf(term.starts), change: term.change }),
      fill(words.uses, { model: term.model, to: term.destination }),
      fill(words.account, { account: accountName(term.account) }),
    ];
    return [...runs, ...term.tools.map(({ tool, to }) => fill(words.tool, { tool, to }))];
  });
  return {
    title: fill(words.question, { agent: [names.map(([zh]) => zh).join("、"), names.map(([, en]) => en).join(", ")] }),
    says: together([asWritten(content), ...passages, ...details]),
    items: terms.length > 1 ? names.map(([, en]) => en) : [],
  };
}

export function askPerson(ui: Screens, shown: Shown, signal: AbortSignal, nameOf: Parameters<typeof questionOf>[1], accountName?: (key: string) => string): Promise<Gesture | undefined> {
  const { here } = ui;
  return new Promise(resolve => {
    let yes: Gesture | undefined;
    const { publish } = shown;
    const names = shown.terms.map(nameOf);
    const details = shown.terms.flatMap(term => "remote" in term
      ? [fill(words.cost, { device: term.remote.on, payer: term.remote.payer })]
      : [fill(words.uses, { model: term.model, to: term.destination }), fill(words.account, { account: accountName?.(term.account) ?? term.account }),
         ...term.tools.map(({ tool, to }) => fill(words.tool, { tool, to }))]);
    const spec = {
      ...publish ? {
        title: fill(words.askWho, { agent: [names.map(([zh]) => zh).join("、"), names.map(([, en]) => en).join(", ")] }),
        says: asWritten(shown.content),
        also: sentence(words.why, { why: together([publish === "comment" ? words.byComment : words.byMessage, ...details]) }, "side"),
      } : questionOf(shown, nameOf, accountName),
      tone: "main" as const, act: { label: publish ? words.send : words.request, onPress: ({ event }: { event: Event }) => { yes = ui.pressed(event); } } };
    const layer = signal.aborted ? null : confirm(spec)({ at: here.win.peek().document.body, ground: here, life: here.view, event: new (here.win.peek().Event)("question") });
    if (!layer) return resolve(undefined);
    if (publish) claimKeys(here, layer.life, event => event.key === "Enter" && event.repeat && event.composedPath().includes(layer.element));
    const over = AbortSignal.any([signal]);
    over.onabort = () => layer.close("closed");
    layer.life.own(() => { over.onabort = null; resolve(yes); });
  });
}
