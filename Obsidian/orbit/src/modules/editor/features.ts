import type { Feature } from "../../shared/registry.ts";

export const features = [
  {
    id: "editor.composer",
    zh: "带草稿的撰写框",
    en: "Composer with a draft",
    what: "Write, send or leave in one box; what is typed stays on this device until it is sent, through a closed dialog, a failed sending and a crash. The device keeps 200 drafts; one more takes the place of the longest unedited one that isn't open.",
  },
  {
    id: "editor.edit-in-place",
    zh: "就地编辑文字",
    en: "Edit a text where it stands",
    what: "A title or description stands there rendered, its links, tags and check boxes work, it becomes a field where it is clicked, and is saved when one leaves it.",
  },
  {
    id: "editor.find-drafts",
    zh: "找回未发送的草稿",
    en: "Find unsent drafts",
    what: "Lists what was written on this device and never sent, and throws a draft away after a person says yes.",
  },
  {
    id: "editor.insert-menu",
    zh: "用 / 插入内容",
    en: "Insert with /",
    what: "A slash lists what can be put into the text, in notes and in every field, and nothing that acts on something else.",
  },
  {
    id: "editor.join-changes",
    zh: "合并写作期间别人的修改",
    en: "Join changes made while you write",
    what: "Blend incoming or external edits into an open note or rich-text field while typing without waiting for a typing pause, moving the cursor or inserting an undo step; if both sides touch the same words, ask and never overwrite.",
    solo: "changed: changes from my other devices or external programs",
  },
  {
    id: "editor.line-field",
    zh: "单行文字里的链接、提及和公式",
    en: "Links, mentions and formulas in one line",
    what: "Titles and options of a vote take links, mentions and formulas, and stay one line without blocks.",
  },
  {
    id: "editor.live-field",
    zh: "实时预览编辑框",
    en: "Text field like a note",
    what: "Every place for more than a name is Obsidian's own editor with Live Preview, suggestions, tables, callouts, formulas, embeds and diagrams, and notes host marks, panels and waiting-pick actions without writing into the note.",
  },
  {
    id: "editor.live-field-fallback",
    zh: "输入框的退回方案",
    en: "Plain field with preview",
    what: "If a new Obsidian takes away what the field needs, a plain Markdown editor takes its place, and Orbit says what is missing.",
  },
  {
    id: "editor.paste-in-field",
    zh: "在输入框中粘贴图片与网页",
    en: "Paste pictures and web text into a field",
    what: "A pasted or dropped picture becomes a file beside the note and an embed, pasted web text becomes Markdown, also in a dialog.",
  },
  {
    id: "editor.submit-keys",
    zh: "发送与离开的按键",
    en: "Keys to send and to leave",
    what: "Command or Control with Enter sends or asks waiting picks, Escape leaves and keeps the draft, Tab goes on outside lists, and none of them disturbs a word being composed.",
  },
] as const satisfies readonly Feature<"editor">[];
