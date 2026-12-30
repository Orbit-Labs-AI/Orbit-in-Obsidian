import type { AskZone } from "./asks.ts";

export interface OpenRecords {
  readonly id: string;
  readonly zone: AskZone;
  readonly why: string;
}

export const openRecords = [
  { id: "alphaino.readings", zone: "agent", why: "Always written as private records, so nobody else receives them." },
  { id: "anchor.passages", zone: "talk", why: "Any member may correct where a passage stands; the words of a comment have a rule of their own." },
  { id: "cite.references", zone: "content", why: "Any member may edit shared bibliography entries; private citations stay in private records." },
  { id: "config.settings", zone: "core", why: "The kernel decides itself who may change or lock a setting." },
  { id: "graph.places", zone: "work", why: "Any member may move a card in Free arrangement; it changes no task." },
  { id: "identity.groups", zone: "talk", why: "Any member may create, change or remove a shared mention group; it grants no rights or membership." },
  { id: "lifecycle.kept", zone: "core", why: "Only remembers that somebody kept a record without its note; the operation asks first when an agent decides." },
  { id: "notify.subscriptions", zone: "talk", why: "Follow and mute choices are written only to the owner’s private log. The collection is never shared." },
  { id: "search.saved", zone: "agent", why: "Always written as private records, so nobody else receives them." },
] as const satisfies readonly OpenRecords[];
