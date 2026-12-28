export const features = [
  {
    id: "editor.composer",
    zh: "带草稿的撰写框",
    en: "Composer with a draft",
    what: "Write, send or leave in one box; what is typed stays on this device until it is sent, through a closed dialog, a failed sending and a crash. The device keeps 200 drafts; one more takes the place of the longest unedited one that isn't open.",
  },
  {
    id: "editor.find-drafts",
    zh: "找回未发送的草稿",
    en: "Find unsent drafts",
    what: "An agent lists what was written on this device and never sent, and throws a draft away after a person says yes.",
  },
  {
    id: "editor.insert-menu",
    zh: "用 / 插入内容",
    en: "Insert with /",
    what: "A slash lists what can be put into the text, in notes and in every field, and nothing that acts on something else.",
  },
  {
    id: "editor.live-field-fallback",
    zh: "输入框的退回方案",
    en: "Plain field with preview",
    what: "If a new Obsidian takes away what the field needs, a plain Markdown editor takes its place, and Orbit says what is missing.",
  },
] as const;
