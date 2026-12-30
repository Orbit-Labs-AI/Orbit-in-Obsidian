import { collection, key, maybe, text, type Rec } from "../kernel/index.ts";

export const mentionLinks = collection({
  id: "mention.links",
  feature: "mention.convert",
  name: { zh: "提及与任务的对应", en: "Mentions taken care of by a task" },
  key: { link: text(64) },
  fields: {
    source: text(400),
    file: maybe(key("file")),
    person: text(80),
    task: maybe(key("task")),
    anchor: maybe(key("anchor")),
    words: text(2_000),
  },
});
export type MentionLink = Rec<typeof mentionLinks>;
