import type { Feature } from "../../shared/registry.ts";

export const features = [
  {
    id: "anchor.agent-read",
    zh: "向 Agent 说明所指的原文",
    en: "Tell an agent which passage is meant",
    what: "An agent gets the words as they were read, the words as they are now, whether the paragraph around them changed, and a place to write to only where exactly these words are certain: not when the same word stands twice in the paragraph, when the paragraph changed unseen, or when two different passages were chosen. It points at a passage by a place that it read, however often the same words occur.",
  },
  {
    id: "anchor.around-changed",
    zh: "提示所在段落改过",
    en: "Say that the paragraph around it changed",
    what: "When the commented words are still there but the rest of their paragraph changed, the thread says so and shows both, because a removed “not” can turn the meaning round.",
  },
  {
    id: "anchor.choose-again",
    zh: "重新选择原文",
    en: "Choose the passage again",
    what: "Point a comment or task at another passage of the same note, or go back to the original one. Everybody sees the new passage, who chose it and every choice before. If somebody chooses another passage while somebody else goes back to the original, both are shown until one is taken.",
    solo: "changed: names only my devices and agents",
  },
  {
    id: "anchor.compare",
    zh: "查看原文的变化",
    en: "Compare the passage then and now",
    what: "Show the words that were read beside the words of now, or beside the last version in which they were certain, also without Git.",
  },
  {
    id: "anchor.find",
    zh: "修改后重新找到原文",
    en: "Find the passage again after changes",
    what: "Find the passage of a comment or task after edits, moves and renames. Where two places could be meant, Orbit shows them instead of choosing one.",
  },
  {
    id: "anchor.follow-typing",
    zh: "输入时跟随原文",
    en: "Follow the passage while typing",
    what: "The mark stays on its words while somebody types, cuts and pastes in the note; words typed at its edge don't join it.",
  },
  {
    id: "anchor.follow-versions",
    zh: "沿修改记录找到原文",
    en: "Follow the passage through the edit history",
    what: "Where the note alone doesn't answer, go through its versions from any history, start again when a missing one arrives, and say in which version the passage was last there.",
  },
  {
    id: "anchor.long-range",
    zh: "完整记住长选区",
    en: "Keep the whole of a long selection",
    what: "A selection of any length is known by all of its text, so a change in its middle is noticed although only its beginning and end are kept to show.",
    level: "advanced",
  },
  {
    id: "anchor.not-found",
    zh: "保留找不到原文的讨论",
    en: "Keep a thread whose passage is gone",
    what: "The thread stays with the words that were read, says why the passage isn't found and offers what can be done. When the words or the note come back, so does the mark.",
  },
  {
    id: "anchor.restart",
    zh: "启动后立即显示位置",
    en: "Show places at once after a start",
    what: "The last places found on this device are used until the note is checked, so marks and lists don't jump at the start.",
    level: "advanced",
  },
  {
    id: "anchor.share-step",
    zh: "告诉其他设备原文去了哪里",
    en: "Tell other devices where a passage went",
    what: "When this device saw the edits and others couldn't find the passage by themselves, it shares the proven place, at most once in ten seconds for a note. A passage that a person chose always counts more.",
    solo: "changed: between my own devices",
    level: "advanced",
  },
] as const satisfies readonly Feature<"anchor">[];
