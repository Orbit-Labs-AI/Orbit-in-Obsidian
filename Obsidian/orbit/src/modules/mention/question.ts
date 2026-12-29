import type { Offer, Remote } from "../../contracts/mention.ts";
import { asWritten, confirm, fill, type Screens, type Words } from "../../ui/index.ts";
import type { Shown } from "./ask.ts";
import { words } from "./words.ts";

const startOf = (starts: Offer["starts"]): Words => starts === "at-once" ? words.atOnce : starts === "after-his-yes" ? words.afterYes : fill(words.startsAt, { at: starts.at });
const together = (all: readonly Words[]): Words => [all.map(([zh]) => zh).join("\n"), all.map(([, en]) => en).join("\n")];

export const remoteWords = ({ remote }: Remote): Words => fill(remote.mine ? words.remoteMine : words.remote, { agent: remote.name, device: remote.on, payer: remote.payer });

export function questionOf({ content, terms }: Shown, nameOf: (agent: { readonly person: string; readonly agent: string }) => Words): { readonly title: Words; readonly says: Words; readonly items: readonly string[] } {
  const names = terms.map(nameOf);
  return {
    title: fill(words.question, { agent: [names.map(([zh]) => zh).join("、"), names.map(([, en]) => en).join(", ")] }),
    says: together([asWritten(content), ...terms.flatMap(term => "remote" in term ? [remoteWords(term)] : [
      fill(words.terms, { pays: term.pays, stays: words[term.stays], starts: startOf(term.starts), change: term.change }),
      fill(words.uses, { model: term.model, to: term.destination }),
      ...term.tools.map(({ tool, to }) => fill(words.tool, { tool, to })),
    ])]),
    items: terms.length > 1 ? names.map(([, en]) => en) : [],
  };
}

export function askPerson({ here }: Screens, shown: Shown, signal: AbortSignal, nameOf: Parameters<typeof questionOf>[1]): Promise<boolean> {
  return new Promise(resolve => {
    let yes = false;
    const at = here.win.peek().document.body, spec = { ...questionOf(shown, nameOf), tone: "main" as const, act: { label: words.request, onPress: () => { yes = true; } } };
    const layer = signal.aborted ? null : confirm(spec)({ at, ground: here, life: here.view, event: new (here.win.peek().Event)("question") });
    if (!layer) return resolve(false);
    const over = AbortSignal.any([signal]);
    over.onabort = () => layer.close("closed");
    layer.life.own(() => { over.onabort = null; resolve(yes); });
  });
}
