export type FieldLanguage = "zh" | "en";

export type FieldWords = readonly [zh: string, en: string];

export function detectLanguage(win?: Window | null): FieldLanguage {
  const fromObsidian = (() => {
    try {
      const stored = win?.localStorage?.getItem("language");
      if (stored) return stored;
    } catch {
      return undefined;
    }
    return undefined;
  })();
  const lang = fromObsidian ?? win?.document?.documentElement?.lang ?? "zh";
  return lang.toLowerCase().startsWith("en") ? "en" : "zh";
}

export function say(words: FieldWords, language: FieldLanguage): string {
  return words[language === "zh" ? 0 : 1];
}

export const FIELD_WORDS = {
  tabDescriptionMac: [
    "在列表中按 Tab 缩进。按 Control Shift M 后再按 Tab 可跳出列表。",
    "Tab indents in a list. Control Shift M, then Tab, leaves the list.",
  ],
  tabDescriptionOther: [
    "在列表中按 Tab 缩进。按 Control M 后再按 Tab 可跳出列表。",
    "Tab indents in a list. Control M, then Tab, leaves the list.",
  ],
  lookInside: ["查看内部", "Look inside"],
  palettePlaceholder: ["输入文本命令…", "Type a text command…"],
  paletteEmpty: ["没有可用于此输入框的命令。", "No matching text command."],
  missingPlain: [
    "失去实时预览编辑框的全部能力，已退回为纯文本编辑框。",
    "everything Obsidian draws: the plain editor takes its place",
  ],
  missingClipboard: [
    "粘贴的图片无法按所属笔记的位置保存。",
    "pasted pictures are kept where the note behind keeps them",
  ],
  missingEditTableCell: [
    "在表格单元格中输入链接时无法识别所属笔记。",
    "links typed in a table cell don\u2019t know the note",
  ],
  missingDestroyTableCell: [
    "从表格单元格发送后需要重新点击输入框。",
    "after sending out of a table cell one has to click into the field again",
  ],
  missingSearchChange: [
    "输入文字时查找高亮不会随之移动。",
    "marks of find stay where they were while one types",
  ],
  missingInTableCell: [
    "单行标题框可能放行列表和引用快捷键。",
    "a title lets shortcuts for lists and quotes through",
  ],
  missingInlineLanguage: [
    "编辑单行标题时“# 1”会按标题样式显示。",
    "a title draws \"# 1\" as a heading while it is edited",
  ],
  missingActiveEditor: [
    "快捷键和文本命令面板无法作用于输入框。",
    "shortcuts and the text command palette don\u2019t reach the field",
  ],
  missingClickableToken: [
    "弹窗中点击链接会在背后的标签页打开。",
    "a link clicked in a dialog opens in the tab behind it",
  ],
  missingHotkeys: [
    "弹窗中的加粗等快捷键不起作用。",
    "in dialogs shortcuts such as Mod B do nothing",
  ],
  missingStandInFile: [
    "输入 [[# 时无法补全所属笔记的标题。",
    "[[# finds no headings of the own note",
  ],
  missingSuggestList: [
    "无法进入列表条目内部查看，也无法立即执行条目。",
    "one can\u2019t look inside an entry of a list, nor take it at once",
  ],
  missingInternalPlugins: [
    "静置渲染文本中点击标签没有反应。",
    "a click on a tag in a text at rest does nothing",
  ],
  missingEditorCommands: [
    "输入 / 不会打开文本命令菜单。",
    "/ stays closed",
  ],
  missingEditorCm: [
    "触发菜单无法绑定到编辑器视图。",
    "triggers cannot locate the editor view",
  ],
  missingParseFrontmatter: [
    "输入框顶部的 --- 可能被当作笔记属性解析。",
    "top --- lines may render as note properties",
  ],
  enterToEdit: ["按回车键编辑", "Enter to edit"],
  notSaved: ["未保存：", "Not saved:"],
  notSent: ["未发送：", "Not sent:"],
  notSavedYetAt: ["尚未保存。此草稿写于 ", "Not saved yet. You typed this on "],
  save: ["保存", "Save"],
  throwAway: ["丢弃", "Throw away"],
  tryAgain: ["重试", "Try again"],
  keepMine: ["保留我的", "Keep mine"],
  takeTheirs: ["采用对方的", "Take theirs"],
  changedMeanwhile: [
    "你在输入时，其他人修改了这段文字。",
    "Somebody changed this text while you were writing.",
  ],
  changingNow: [
    "其他人正在修改，请稍后再试。",
    "Somebody is changing it at this moment.",
  ],
  draftOnlyHere: [
    "草稿无法保存在此设备上，请在关闭 Obsidian 前发送或保存。",
    "This draft can\u2019t be kept on this device. Send it before you close Obsidian.",
  ],
  keptForNextOpen: [
    "你的文字已保留，下次打开时会恢复。",
    "Your words are kept and come back when you open it again.",
  ],
  tickRefused: ["未保存：", "Not saved:"],
  waitingAnswer: ["正在等待确认。", "Waiting for your answer."],
  nobodyAsked: ["无法发起确认：", "Nobody could be asked:"],
  sendWithoutAsking: ["不询问直接发送", "Send without asking"],
  backToText: ["返回继续编辑", "Back to the text"],
  sentUnheard: ["已发送，但未能通知对方：", "Sent, but nobody was asked:"],
  askAgain: ["重新通知", "Ask again"],
  leaveIt: ["忽略", "Leave it"],
} as const satisfies Record<string, FieldWords>;
