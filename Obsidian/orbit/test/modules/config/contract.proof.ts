import { because, flag, list, one, setting, shown, text, whole, type Setting } from "../../../src/contracts/config.ts";

const words = { zh: "一", en: "One" } as const;
const common = { feature: "config.search" as const, for: "device" as const, agent: "may" as const, level: "main" as const, name: words, what: words };

const method = setting({
  ...common,
  id: "sync.method",
  type: one({ git: words, none: words }),
  normal: "git",
  at: "sync/method",
  order: 10,
  says: { git: words, none: words },
  first: 4,
});
const width = setting({
  ...common,
  id: "layout.text-width-default",
  type: whole(700, 1_700),
  normal: 700,
  at: "general/basics",
  order: 40,
  says: { some: words },
  short: words,
});
const skipped = setting({
  ...common,
  id: "document.excluded-folders",
  type: list(text(200), 100),
  normal: [],
  at: "files/folders",
  order: 20,
  says: { none: words, one: words, some: words },
});
const online = setting({
  ...common,
  id: "card.fetch-online",
  type: flag(),
  normal: true,
  at: "writing/everyday",
  order: 30,
  says: { on: words, off: words },
});

export const right = [
  method,
  width,
  skipped,
  online,
  shown(method, { at: "sync/method", order: 10, says: { git: words, none: words } }),
  shown(width, { at: "general/basics", order: 40, says: { some: words } }),
  shown(skipped, { at: "files/folders", order: 20, says: { none: words, one: words, some: words } }),
  shown(online, { at: "writing/everyday", order: 30, says: { on: words, off: words } }),
  because(online, [false], true, words, words),
  because(method, ["none"], null, words, words),
];

const unspecified: Setting = width;

export const wrong = [
  // @ts-expect-error the default of an unspecified setting is not a known sync method
  because(method, ["git"], unspecified.normal, words, words),
  // @ts-expect-error an option without a sentence in setting()
  setting({ ...common, id: "sync.method", type: one({ git: words, none: words }), normal: "git", at: "sync/method", says: { git: words } }),
  // @ts-expect-error a group that no page has in setting()
  setting({ ...common, id: "card.fetch-online", type: flag(), normal: true, at: "sync/cards", says: { on: words, off: words } }),
  // @ts-expect-error an option without a sentence in shown()
  shown(method, { at: "sync/method", order: 10, says: { git: words } }),
  // @ts-expect-error a group that no page has in shown()
  shown(online, { at: "sync/cards", order: 10, says: { on: words, off: words } }),
  // @ts-expect-error a list needs its three sentences
  shown(skipped, { at: "files/folders", order: 20, says: { some: words } }),
  // @ts-expect-error a value that the setting never has
  because(method, ["dropbox"], "git", words, words),
];
