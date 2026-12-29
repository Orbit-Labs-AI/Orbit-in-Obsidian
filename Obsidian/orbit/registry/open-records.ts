import type { AskZone } from "./asks.ts";

export interface OpenRecords {
  readonly id: string;
  readonly zone: AskZone;
  readonly why: string;
}

export const openRecords = [
  { id: "alphaino.chats", zone: "agent", why: "Always written as private records, so nobody else receives them." },
  { id: "alphaino.readings", zone: "agent", why: "Always written as private records, so nobody else receives them." },
  { id: "alphaino.turns", zone: "agent", why: "Always written as private records, so nobody else receives them." },
  { id: "anchor.passages", zone: "talk", why: "Any member may correct where a passage stands; the words of a comment have a rule of their own." },
  { id: "board.views", zone: "work", why: "Any member may change a shared view; it changes no task." },
  { id: "cite.references", zone: "content", why: "Any member may edit shared bibliography entries; private citations stay in private records." },
  { id: "config.settings", zone: "core", why: "The kernel decides itself who may change or lock a setting." },
  { id: "delivery.letters", zone: "agent", why: "Each record carries its device signature, and the issuing device writes it once." },
  { id: "document.files", zone: "core", why: "The device of any member notes where a file has gone; it changes no note." },
  { id: "forge.publications", zone: "work", why: "Notes which note was published to GitHub; the operation asks first when an agent records it." },
  { id: "git.receipts", zone: "core", why: "Each backup receipt carries its device signature, and readers verify that it belongs to the current person's device." },
  { id: "graph.places", zone: "work", why: "Any member may move a card in Free arrangement; it changes no task." },
  { id: "identity.devices", zone: "talk", why: "Each entry carries the signature of its device, and the module refuses a change for somebody else." },
  { id: "inbox.marks", zone: "talk", why: "A mark names its person and only says what he has read or put away." },
  { id: "layout.startup", zone: "ui", why: "Views that open at the start; the operation asks first when an agent changes them." },
  { id: "layout.tab-handoff", zone: "ui", why: "Each entry names the person and the device whose open tabs it holds." },
  { id: "layout.team-template", zone: "ui", why: "A recommended layout, which each member applies himself; the operations ask first when an agent changes it." },
  { id: "lifecycle.kept", zone: "core", why: "Only remembers that somebody kept a record without its note; the operation asks first when an agent decides." },
  { id: "lifecycle.moves", zone: "core", why: "Written once when a person has approved, and never changed." },
  { id: "lifecycle.outcomes", zone: "core", why: "The device that moves the file notes what became of it." },
  { id: "mention.links", zone: "talk", why: "Says which task takes care of a mention; the task has a rule of its own." },
  { id: "project.projects", zone: "work", why: "The project module checks the roles of the project before each change." },
  { id: "review.reviews", zone: "work", why: "The review module lets only a person give or take back a verdict." },
  { id: "review.texts", zone: "work", why: "Written together with a verdict and never changed." },
  { id: "search.saved", zone: "agent", why: "Always written as private records, so nobody else receives them." },
  { id: "sync.editing", zone: "core", why: "Each device writes its own editing presence keyed by device and agent, and readers verify the stamp matches the key." },
  { id: "transfer.devices", zone: "core", why: "Each device writes its own running Orbit version and format readiness; it changes no note or content." },
] as const satisfies readonly OpenRecords[];
