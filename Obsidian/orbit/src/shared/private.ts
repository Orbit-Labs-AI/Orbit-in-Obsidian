export const privateWords = {
  onlyForMe: { zh: "仅自己可见", en: "Only for me" },
  firstNote: {
    zh: "仅自己可见的条目只保存在当前设备；即使团队使用 Obsidian Sync 同步仓库，也不会同步给其他成员或设备。",
    en: "Items marked only for me stay on the device where they were written, even in a team that shares its vault through Obsidian Sync.",
  },
  stays: { zh: "仅自己可见，之后不能改。", en: "Only for me, for good." },
  cannotMake: {
    zh: "共享条目不能再改为仅自己可见；可以新建一份仅自己可见的副本。",
    en: "Shared items cannot be made only for me later; you can make a private copy instead.",
  },
  copy: { zh: "新建私密副本", en: "Make a private copy" },
  copied: { zh: "已新建仅自己可见的副本", en: "Private copy created" },
  parentLocked: {
    zh: "父任务仅自己可见，子任务也仅自己可见。",
    en: "Because the parent is only for me, this item is also only for me.",
  },
  noLink: { zh: "仅自己可见的条目不能生成共享链接。", en: "Private items cannot be shared by link." },
} as const satisfies Record<string, { readonly zh: string; readonly en: string }>;

export const privateBadge: readonly [string, string] = [privateWords.onlyForMe.zh, privateWords.onlyForMe.en];
