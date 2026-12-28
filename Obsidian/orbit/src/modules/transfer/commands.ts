import type { Name } from "../../kernel/index.ts";
import type { HotkeySpec, HotkeysMap } from "../../contracts/transfer.ts";
import { isLegacyPluginId } from "./plugins.ts";

export type CommandFate = "mapped" | "menu" | "place" | "gone";

export interface LegacyCommandMapping {
  readonly oldFullId: string;
  readonly plugin: string;
  readonly commandId: string;
  readonly editions: readonly ("team" | "personal")[];
  readonly newFullId: string | null;
  readonly fate: CommandFate;
  readonly name?: Name;
  readonly says?: Name;
}

export const LEGACY_COMMAND_ENTRIES: readonly LegacyCommandMapping[] = [{"oldFullId":"orbit-board:new-choice","plugin":"orbit-board","commandId":"new-choice","editions":["personal"],"newFullId":"orbit:decision.create","fate":"mapped","name":{"zh":"新建决策或投票","en":"New decision or vote"}},{"oldFullId":"orbit-board:new-task","plugin":"orbit-board","commandId":"new-task","editions":["personal","team"],"newFullId":"orbit:task.new","fate":"mapped","name":{"zh":"新建任务","en":"New task"}},{"oldFullId":"orbit-board:open-board","plugin":"orbit-board","commandId":"open-board","editions":["personal","team"],"newFullId":"orbit:board.open","fate":"mapped","name":{"zh":"打开看板","en":"Open the board"}},{"oldFullId":"orbit-board:refresh-board","plugin":"orbit-board","commandId":"refresh-board","editions":["personal","team"],"newFullId":null,"fate":"gone","says":{"zh":"看板自己保持最新。","en":"The board stays fresh by itself."}},{"oldFullId":"orbit-comments:comment-document","plugin":"orbit-comments","commandId":"comment-document","editions":["team"],"newFullId":"orbit:comment.open-new","fate":"mapped","name":{"zh":"评论选中的文字或整篇笔记","en":"Comment on the selection or the note"}},{"oldFullId":"orbit-comments:comment-selection","plugin":"orbit-comments","commandId":"comment-selection","editions":["team"],"newFullId":"orbit:comment.open-new","fate":"mapped","name":{"zh":"评论选中的文字或整篇笔记","en":"Comment on the selection or the note"}},{"oldFullId":"orbit-comments:comment-structure","plugin":"orbit-comments","commandId":"comment-structure","editions":["team"],"newFullId":"orbit:comment.create-on-block","fate":"mapped","name":{"zh":"评论一个段落、表格或图片","en":"Comment on a paragraph, table or picture"}},{"oldFullId":"orbit-comments:show-sidebar","plugin":"orbit-comments","commandId":"show-sidebar","editions":["team"],"newFullId":"orbit:comment.open","fate":"mapped","name":{"zh":"在侧边栏中打开评论","en":"Open comments in the sidebar"}},{"oldFullId":"orbit-comments:toggle-margin","plugin":"orbit-comments","commandId":"toggle-margin","editions":["team"],"newFullId":"orbit:comment.toggle-margin","fate":"mapped","name":{"zh":"显示或收起正文旁边的评论","en":"Show or hide comments beside the text"}},{"oldFullId":"orbit-decisions:insert-decision","plugin":"orbit-decisions","commandId":"insert-decision","editions":["team"],"newFullId":"orbit:decision.create","fate":"mapped","name":{"zh":"新建决策或投票","en":"New decision or vote"}},{"oldFullId":"orbit-decisions:open-decision","plugin":"orbit-decisions","commandId":"open-decision","editions":["team"],"newFullId":"orbit:decision.open","fate":"mapped","name":{"zh":"打开决策","en":"Open decisions"}},{"oldFullId":"orbit-decisions:start-vote","plugin":"orbit-decisions","commandId":"start-vote","editions":["team"],"newFullId":"orbit:decision.create","fate":"mapped","name":{"zh":"新建决策或投票","en":"New decision or vote"}},{"oldFullId":"orbit-diagrams:redraw","plugin":"orbit-diagrams","commandId":"redraw","editions":["personal","team"],"newFullId":null,"fate":"gone","says":{"zh":"主题改变时，示意图自己重绘。","en":"Diagrams redraw by themselves when the theme changes."}},{"oldFullId":"orbit-identity:archive-document","plugin":"orbit-identity","commandId":"archive-document","editions":["team"],"newFullId":"orbit:lifecycle.archive","fate":"mapped","name":{"zh":"归档这篇笔记","en":"Archive this note"}},{"oldFullId":"orbit-identity:create-attributed-note","plugin":"orbit-identity","commandId":"create-attributed-note","editions":["team"],"newFullId":null,"fate":"gone","says":{"zh":"每篇新笔记都记下作者。","en":"Every new note records its author."}},{"oldFullId":"orbit-identity:normalize-all-document-properties","plugin":"orbit-identity","commandId":"normalize-all-document-properties","editions":["team"],"newFullId":null,"fate":"place","says":{"zh":"设置，维护，整理所有笔记的属性。","en":"Settings, Maintenance, Tidy the properties of all notes."}},{"oldFullId":"orbit-identity:normalize-document-properties","plugin":"orbit-identity","commandId":"normalize-document-properties","editions":["team"],"newFullId":"orbit:property.tidy","fate":"mapped","name":{"zh":"整理这篇笔记的属性","en":"Tidy the properties of this note"}},{"oldFullId":"orbit-identity:open-access","plugin":"orbit-identity","commandId":"open-access","editions":["team"],"newFullId":"orbit:access.open","fate":"mapped","name":{"zh":"查看谁能修改这篇笔记","en":"Show who can edit this note"}},{"oldFullId":"orbit-identity:open-guide","plugin":"orbit-identity","commandId":"open-guide","editions":["team"],"newFullId":"orbit:system.open-guide","fate":"mapped","name":{"zh":"打开指南","en":"Open the guide"}},{"oldFullId":"orbit-identity:open-identity","plugin":"orbit-identity","commandId":"open-identity","editions":["team"],"newFullId":"orbit:identity.open","fate":"mapped","name":{"zh":"打开身份与设备","en":"Open identity and devices"}},{"oldFullId":"orbit-identity:publish-member-card","plugin":"orbit-identity","commandId":"publish-member-card","editions":["team"],"newFullId":"orbit:identity.open","fate":"mapped","name":{"zh":"打开身份与设备","en":"Open identity and devices"}},{"oldFullId":"orbit-identity:rebuild-caches","plugin":"orbit-identity","commandId":"rebuild-caches","editions":["team"],"newFullId":null,"fate":"place","says":{"zh":"设置，维护，修复 Orbit。","en":"Settings, Maintenance, Repair Orbit."}},{"oldFullId":"orbit-identity:refresh-identity","plugin":"orbit-identity","commandId":"refresh-identity","editions":["team"],"newFullId":null,"fate":"gone","says":{"zh":"身份自己保持最新。","en":"Identity stays fresh by itself."}},{"oldFullId":"orbit-identity:restore-document","plugin":"orbit-identity","commandId":"restore-document","editions":["team"],"newFullId":"orbit:lifecycle.restore","fate":"mapped","name":{"zh":"恢复这篇归档的笔记","en":"Restore this archived note"}},{"oldFullId":"orbit-identity:set-document-policy","plugin":"orbit-identity","commandId":"set-document-policy","editions":["team"],"newFullId":"orbit:access.open","fate":"mapped","name":{"zh":"查看谁能修改这篇笔记","en":"Show who can edit this note"}},{"oldFullId":"orbit-identity:show-my-reminders","plugin":"orbit-identity","commandId":"show-my-reminders","editions":["team"],"newFullId":"orbit:inbox.open","fate":"mapped","name":{"zh":"打开收件箱","en":"Open the inbox"}},{"oldFullId":"orbit-identity:start-tour","plugin":"orbit-identity","commandId":"start-tour","editions":["team"],"newFullId":"orbit:system.open-guide","fate":"mapped","name":{"zh":"打开指南","en":"Open the guide"}},{"oldFullId":"orbit-identity:text-width-narrower","plugin":"orbit-identity","commandId":"text-width-narrower","editions":["team"],"newFullId":"orbit:layout.narrow-text","fate":"mapped","name":{"zh":"收窄正文","en":"Make text narrower"}},{"oldFullId":"orbit-identity:text-width-reset","plugin":"orbit-identity","commandId":"text-width-reset","editions":["team"],"newFullId":"orbit:layout.reset-text-width","fate":"mapped","name":{"zh":"恢复默认正文宽度","en":"Reset text width"}},{"oldFullId":"orbit-identity:text-width-wider","plugin":"orbit-identity","commandId":"text-width-wider","editions":["team"],"newFullId":"orbit:layout.widen-text","fate":"mapped","name":{"zh":"加宽正文","en":"Make text wider"}},{"oldFullId":"orbit-notify:mark-all-read","plugin":"orbit-notify","commandId":"mark-all-read","editions":["team"],"newFullId":"orbit:inbox.mark-read","fate":"mapped","name":{"zh":"把收件箱全部标为已读","en":"Mark everything in the inbox as read"}},{"oldFullId":"orbit-notify:mark-notices-read","plugin":"orbit-notify","commandId":"mark-notices-read","editions":["personal"],"newFullId":"orbit:inbox.mark-read","fate":"mapped","name":{"zh":"把收件箱全部标为已读","en":"Mark everything in the inbox as read"}},{"oldFullId":"orbit-notify:open-activity","plugin":"orbit-notify","commandId":"open-activity","editions":["personal"],"newFullId":"orbit:activity.open","fate":"mapped","name":{"zh":"打开动态","en":"Open Activity"}},{"oldFullId":"orbit-notify:open-bulletin","plugin":"orbit-notify","commandId":"open-bulletin","editions":["team"],"newFullId":"orbit:activity.open","fate":"mapped","name":{"zh":"打开动态","en":"Open Activity"}},{"oldFullId":"orbit-notify:open-inbox","plugin":"orbit-notify","commandId":"open-inbox","editions":["personal","team"],"newFullId":"orbit:inbox.open","fate":"mapped","name":{"zh":"打开收件箱","en":"Open the inbox"}},{"oldFullId":"orbit-notify:request-permission","plugin":"orbit-notify","commandId":"request-permission","editions":["team"],"newFullId":null,"fate":"place","says":{"zh":"设置，通知，发送测试横幅。","en":"Settings, Notifications, Send a test banner."}},{"oldFullId":"orbit-notify:resend-mentions","plugin":"orbit-notify","commandId":"resend-mentions","editions":["team"],"newFullId":null,"fate":"place","says":{"zh":"在笔记的菜单里：再通知一次被提到的人。","en":"In the menu of the note: Tell the people named here again."}},{"oldFullId":"orbit-notify:retry-banners","plugin":"orbit-notify","commandId":"retry-banners","editions":["team"],"newFullId":null,"fate":"place","says":{"zh":"设置，通知，发送测试横幅。","en":"Settings, Notifications, Send a test banner."}},{"oldFullId":"orbit-notify:send-test-banner","plugin":"orbit-notify","commandId":"send-test-banner","editions":["personal","team"],"newFullId":null,"fate":"place","says":{"zh":"设置，通知，发送测试横幅。","en":"Settings, Notifications, Send a test banner."}},{"oldFullId":"orbit-pdf:export","plugin":"orbit-pdf","commandId":"export","editions":["personal"],"newFullId":"orbit:export.open","fate":"mapped","name":{"zh":"导出这篇笔记","en":"Export this note"}},{"oldFullId":"orbit-pdf:quick-export","plugin":"orbit-pdf","commandId":"quick-export","editions":["personal"],"newFullId":"orbit:export.run","fate":"mapped","name":{"zh":"按上次的选项导出这篇笔记","en":"Export this note as last time"}},{"oldFullId":"orbit-personal:archive-note-safely","plugin":"orbit-personal","commandId":"archive-note-safely","editions":["personal"],"newFullId":"orbit:lifecycle.archive","fate":"mapped","name":{"zh":"归档这篇笔记","en":"Archive this note"}},{"oldFullId":"orbit-personal:comment-document","plugin":"orbit-personal","commandId":"comment-document","editions":["personal"],"newFullId":"orbit:comment.open-new","fate":"mapped","name":{"zh":"评论选中的文字或整篇笔记","en":"Comment on the selection or the note"}},{"oldFullId":"orbit-personal:comment-selection","plugin":"orbit-personal","commandId":"comment-selection","editions":["personal"],"newFullId":"orbit:comment.open-new","fate":"mapped","name":{"zh":"评论选中的文字或整篇笔记","en":"Comment on the selection or the note"}},{"oldFullId":"orbit-personal:comment-structure","plugin":"orbit-personal","commandId":"comment-structure","editions":["personal"],"newFullId":"orbit:comment.create-on-block","fate":"mapped","name":{"zh":"评论一个段落、表格或图片","en":"Comment on a paragraph, table or picture"}},{"oldFullId":"orbit-personal:insert-choice","plugin":"orbit-personal","commandId":"insert-choice","editions":["personal"],"newFullId":"orbit:decision.create","fate":"mapped","name":{"zh":"新建决策或投票","en":"New decision or vote"}},{"oldFullId":"orbit-personal:normalize-all-document-properties","plugin":"orbit-personal","commandId":"normalize-all-document-properties","editions":["personal"],"newFullId":null,"fate":"place","says":{"zh":"设置，维护，整理所有笔记的属性。","en":"Settings, Maintenance, Tidy the properties of all notes."}},{"oldFullId":"orbit-personal:normalize-document-properties","plugin":"orbit-personal","commandId":"normalize-document-properties","editions":["personal"],"newFullId":"orbit:property.tidy","fate":"mapped","name":{"zh":"整理这篇笔记的属性","en":"Tidy the properties of this note"}},{"oldFullId":"orbit-personal:open-guide","plugin":"orbit-personal","commandId":"open-guide","editions":["personal"],"newFullId":"orbit:system.open-guide","fate":"mapped","name":{"zh":"打开指南","en":"Open the guide"}},{"oldFullId":"orbit-personal:rebuild-caches","plugin":"orbit-personal","commandId":"rebuild-caches","editions":["personal"],"newFullId":null,"fate":"place","says":{"zh":"设置，维护，修复 Orbit。","en":"Settings, Maintenance, Repair Orbit."}},{"oldFullId":"orbit-personal:show-history","plugin":"orbit-personal","commandId":"show-history","editions":["personal"],"newFullId":"orbit:history.open","fate":"mapped","name":{"zh":"打开这篇笔记的修改记录","en":"Open the edit history of this note"}},{"oldFullId":"orbit-personal:show-my-reminders","plugin":"orbit-personal","commandId":"show-my-reminders","editions":["personal"],"newFullId":"orbit:inbox.open","fate":"mapped","name":{"zh":"打开收件箱","en":"Open the inbox"}},{"oldFullId":"orbit-personal:show-sidebar","plugin":"orbit-personal","commandId":"show-sidebar","editions":["personal"],"newFullId":"orbit:comment.open","fate":"mapped","name":{"zh":"在侧边栏中打开评论","en":"Open comments in the sidebar"}},{"oldFullId":"orbit-personal:text-width-narrower","plugin":"orbit-personal","commandId":"text-width-narrower","editions":["personal"],"newFullId":"orbit:layout.narrow-text","fate":"mapped","name":{"zh":"收窄正文","en":"Make text narrower"}},{"oldFullId":"orbit-personal:text-width-reset","plugin":"orbit-personal","commandId":"text-width-reset","editions":["personal"],"newFullId":"orbit:layout.reset-text-width","fate":"mapped","name":{"zh":"恢复默认正文宽度","en":"Reset text width"}},{"oldFullId":"orbit-personal:text-width-wider","plugin":"orbit-personal","commandId":"text-width-wider","editions":["personal"],"newFullId":"orbit:layout.widen-text","fate":"mapped","name":{"zh":"加宽正文","en":"Make text wider"}},{"oldFullId":"orbit-personal:toggle-margin","plugin":"orbit-personal","commandId":"toggle-margin","editions":["personal"],"newFullId":"orbit:comment.toggle-margin","fate":"mapped","name":{"zh":"显示或收起正文旁边的评论","en":"Show or hide comments beside the text"}},{"oldFullId":"orbit-personal:undo-normalize-document-properties","plugin":"orbit-personal","commandId":"undo-normalize-document-properties","editions":["personal"],"newFullId":"orbit:ops.undo","fate":"mapped","name":{"zh":"撤销 Orbit 刚做的修改","en":"Undo Orbit's last change"}},{"oldFullId":"orbit-projects:bind-folder","plugin":"orbit-projects","commandId":"bind-folder","editions":["personal","team"],"newFullId":null,"fate":"place","says":{"zh":"在项目的弹窗里，或文件夹的菜单里。","en":"In the dialog of the project or the menu of the folder."}},{"oldFullId":"orbit-projects:clear-cache","plugin":"orbit-projects","commandId":"clear-cache","editions":["team"],"newFullId":null,"fate":"place","says":{"zh":"设置，维护，修复 Orbit。","en":"Settings, Maintenance, Repair Orbit."}},{"oldFullId":"orbit-projects:connect","plugin":"orbit-projects","commandId":"connect","editions":["team"],"newFullId":null,"fate":"place","says":{"zh":"设置，GitHub。","en":"Settings, GitHub."}},{"oldFullId":"orbit-projects:open","plugin":"orbit-projects","commandId":"open","editions":["team"],"newFullId":"orbit:project.open","fate":"mapped","name":{"zh":"打开项目","en":"Open projects"}},{"oldFullId":"orbit-projects:open-projects","plugin":"orbit-projects","commandId":"open-projects","editions":["personal"],"newFullId":"orbit:project.open","fate":"mapped","name":{"zh":"打开项目","en":"Open projects"}},{"oldFullId":"orbit-projects:publish","plugin":"orbit-projects","commandId":"publish","editions":["team"],"newFullId":"orbit:forge.publish-note","fate":"mapped","name":{"zh":"把这篇笔记发布到 GitHub","en":"Publish this note to GitHub"}},{"oldFullId":"orbit-projects:publish-note","plugin":"orbit-projects","commandId":"publish-note","editions":["personal"],"newFullId":"orbit:forge.publish-note","fate":"mapped","name":{"zh":"把这篇笔记发布到 GitHub","en":"Publish this note to GitHub"}},{"oldFullId":"orbit-projects:refresh","plugin":"orbit-projects","commandId":"refresh","editions":["team"],"newFullId":null,"fate":"gone","says":{"zh":"项目视图自己更新，视图里有“重新加载”。","en":"The projects view stays fresh; it has Reload inside."}},{"oldFullId":"orbit-split-explorer:move-to-agent","plugin":"orbit-split-explorer","commandId":"move-to-agent","editions":["personal","team"],"newFullId":"orbit:split.move-to-agent","fate":"mapped","name":{"zh":"把这个文件换到 Agent 分区","en":"Put this file into the Agent section"}},{"oldFullId":"orbit-split-explorer:move-to-folder","plugin":"orbit-split-explorer","commandId":"move-to-folder","editions":["personal","team"],"newFullId":null,"fate":"menu","says":{"zh":"Obsidian 自带同样的命令：将文件移动到…","en":"Obsidian has the same command: Move current file to…"}},{"oldFullId":"orbit-split-explorer:move-to-human","plugin":"orbit-split-explorer","commandId":"move-to-human","editions":["personal","team"],"newFullId":"orbit:split.move-to-human","fate":"mapped","name":{"zh":"把这个文件换到人工分区","en":"Put this file into the Human section"}},{"oldFullId":"orbit-split-explorer:save-split","plugin":"orbit-split-explorer","commandId":"save-split","editions":["personal","team"],"newFullId":null,"fate":"place","says":{"zh":"在分栏视图的菜单里。","en":"In the menu of split view."}},{"oldFullId":"orbit-split-explorer:show-agent-section","plugin":"orbit-split-explorer","commandId":"show-agent-section","editions":["personal","team"],"newFullId":"orbit:split.open-agent","fate":"mapped","name":{"zh":"打开 Agent 栏","en":"Open the Agent pane"}},{"oldFullId":"orbit-split-explorer:show-audits","plugin":"orbit-split-explorer","commandId":"show-audits","editions":["personal","team"],"newFullId":null,"fate":"place","says":{"zh":"在 Agent 栏的顶部切换。","en":"At the top of the Agent pane."}},{"oldFullId":"orbit-split-explorer:show-history","plugin":"orbit-split-explorer","commandId":"show-history","editions":["personal","team"],"newFullId":null,"fate":"place","says":{"zh":"在分栏视图的菜单里。","en":"In the menu of split view."}},{"oldFullId":"orbit-split-explorer:show-records","plugin":"orbit-split-explorer","commandId":"show-records","editions":["personal","team"],"newFullId":null,"fate":"place","says":{"zh":"在 Agent 栏的顶部切换。","en":"At the top of the Agent pane."}},{"oldFullId":"orbit-split-explorer:show-review","plugin":"orbit-split-explorer","commandId":"show-review","editions":["personal","team"],"newFullId":null,"fate":"place","says":{"zh":"在 Agent 栏的顶部切换。","en":"At the top of the Agent pane."}},{"oldFullId":"orbit-split-explorer:toggle-section-agent","plugin":"orbit-split-explorer","commandId":"toggle-section-agent","editions":["personal","team"],"newFullId":null,"fate":"place","says":{"zh":"按一下这一栏的标题。","en":"Press the heading of the pane."}},{"oldFullId":"orbit-split-explorer:toggle-section-middle","plugin":"orbit-split-explorer","commandId":"toggle-section-middle","editions":["personal","team"],"newFullId":null,"fate":"place","says":{"zh":"按一下这一栏的标题。","en":"Press the heading of the pane."}},{"oldFullId":"orbit-split-explorer:toggle-section-upper","plugin":"orbit-split-explorer","commandId":"toggle-section-upper","editions":["personal","team"],"newFullId":null,"fate":"place","says":{"zh":"按一下这一栏的标题。","en":"Press the heading of the pane."}},{"oldFullId":"orbit-split-explorer:toggle-unified-view","plugin":"orbit-split-explorer","commandId":"toggle-unified-view","editions":["personal","team"],"newFullId":"orbit:split.toggle-unified","fate":"mapped","name":{"zh":"切换分栏和单个列表","en":"Switch between panes and one list"}},{"oldFullId":"orbit-split-explorer:undo-last-change","plugin":"orbit-split-explorer","commandId":"undo-last-change","editions":["personal","team"],"newFullId":"orbit:ops.undo","fate":"mapped","name":{"zh":"撤销 Orbit 刚做的修改","en":"Undo Orbit's last change"}},{"oldFullId":"orbit-sync:apply-team-layout","plugin":"orbit-sync","commandId":"apply-team-layout","editions":["team"],"newFullId":null,"fate":"place","says":{"zh":"设置，团队，团队推荐的布局。","en":"Settings, Team, The team's layout."}},{"oldFullId":"orbit-sync:clean-up","plugin":"orbit-sync","commandId":"clean-up","editions":["team"],"newFullId":null,"fate":"place","says":{"zh":"设置，维护，修复 Orbit。","en":"Settings, Maintenance, Repair Orbit."}},{"oldFullId":"orbit-sync:open-status","plugin":"orbit-sync","commandId":"open-status","editions":["team"],"newFullId":"orbit:sync.open","fate":"mapped","name":{"zh":"查看同步状态","en":"Show the state of sync"}},{"oldFullId":"orbit-sync:pause-sync","plugin":"orbit-sync","commandId":"pause-sync","editions":["team"],"newFullId":"orbit:sync.pause","fate":"mapped","name":{"zh":"暂停同步","en":"Pause sync"}},{"oldFullId":"orbit-sync:resume-sync","plugin":"orbit-sync","commandId":"resume-sync","editions":["team"],"newFullId":"orbit:sync.resume","fate":"mapped","name":{"zh":"继续同步","en":"Resume sync"}},{"oldFullId":"orbit-sync:sync-now","plugin":"orbit-sync","commandId":"sync-now","editions":["team"],"newFullId":"orbit:sync.run","fate":"mapped","name":{"zh":"立即同步","en":"Sync now"}},{"oldFullId":"orbit-tweet-card:line-card-menu","plugin":"orbit-tweet-card","commandId":"line-card-menu","editions":["team"],"newFullId":null,"fate":"place","says":{"zh":"在卡片上按右键或菜单键。","en":"Right-click the card or press the menu key."}},{"oldFullId":"orbit-tweet-card:refresh-cards","plugin":"orbit-tweet-card","commandId":"refresh-cards","editions":["personal","team"],"newFullId":"orbit:card.refresh","fate":"mapped","name":{"zh":"更新这篇笔记的链接卡片","en":"Renew the link cards of this note"}},{"oldFullId":"orbit-tweet-card:switch-card-link","plugin":"orbit-tweet-card","commandId":"switch-card-link","editions":["personal"],"newFullId":"orbit:card.toggle","fate":"mapped","name":{"zh":"把链接变成卡片或变回链接","en":"Turn a link into a card or back"}},{"oldFullId":"orbit-tweet-card:toggle-line-card","plugin":"orbit-tweet-card","commandId":"toggle-line-card","editions":["team"],"newFullId":"orbit:card.toggle","fate":"mapped","name":{"zh":"把链接变成卡片或变回链接","en":"Turn a link into a card or back"}},{"oldFullId":"orbit-tweet-card:toggle-offline","plugin":"orbit-tweet-card","commandId":"toggle-offline","editions":["personal"],"newFullId":null,"fate":"place","says":{"zh":"设置，写作与导出，这台设备会联网加载链接卡片。","en":"Settings, Writing and export, This device goes online to load link cards."}}];

export const LEGACY_COMMAND_MAP: ReadonlyMap<string, LegacyCommandMapping> = new Map(
  LEGACY_COMMAND_ENTRIES.map(entry => [entry.oldFullId, entry]),
);

const COMMENT_SELECTION_DEFAULT: readonly HotkeySpec[] = [{ modifiers: ["Mod", "Shift"], key: "m" }];
const COMMENT_STRUCTURE_DEFAULT: readonly HotkeySpec[] = [{ modifiers: ["Mod", "Shift"], key: "k" }];

export const LEGACY_DEFAULT_HOTKEYS: ReadonlyMap<string, readonly HotkeySpec[]> = new Map([
  ["orbit-comments:comment-selection", COMMENT_SELECTION_DEFAULT],
  ["orbit-comments:comment-structure", COMMENT_STRUCTURE_DEFAULT],
  ["orbit-personal:comment-selection", COMMENT_SELECTION_DEFAULT],
  ["orbit-personal:comment-structure", COMMENT_STRUCTURE_DEFAULT],
]);

export const ORBIT_DEFAULT_HOTKEYS: ReadonlyMap<string, readonly HotkeySpec[]> = new Map([
  ["orbit:comment.open-new", COMMENT_SELECTION_DEFAULT],
  ["orbit:comment.create-on-block", COMMENT_STRUCTURE_DEFAULT],
]);

export interface HotkeyConflict {
  readonly kind: "merge-conflict" | "target-conflict" | "chord-collision" | "removed-default-overridden";
  readonly targetId: string;
  readonly sources: readonly string[];
  readonly chord?: string;
  readonly otherCommand?: string;
  readonly message: Name;
}

export interface UntranslatableHotkey {
  readonly oldFullId: string;
  readonly fate: "menu" | "place" | "gone" | "unknown";
  readonly hotkeys: readonly HotkeySpec[];
  readonly says: Name;
}

export interface HotkeyTakeoverRecord {
  readonly legacyEntries: HotkeysMap;
  readonly writtenNewEntries: HotkeysMap;
  readonly preExistingNewEntries: HotkeysMap;
  readonly translatedMap: Readonly<Record<string, readonly string[]>>;
}

export interface HotkeyTranslationResult {
  readonly next: Record<string, readonly HotkeySpec[]>;
  readonly translated: ReadonlyArray<{ readonly oldFullId: string; readonly newFullId: string; readonly hotkeys: readonly HotkeySpec[]; readonly removedDefault: boolean }>;
  readonly untranslatable: readonly UntranslatableHotkey[];
  readonly conflicts: readonly HotkeyConflict[];
  readonly preservedOtherCount: number;
  readonly record: HotkeyTakeoverRecord;
}

const MODIFIER_ORDER = ["Mod", "Ctrl", "Meta", "Alt", "Shift"] as const;

export function normalizeChord(spec: HotkeySpec): string {
  const mods = [...new Set(spec.modifiers)].sort((a, b) => {
    const ia = (MODIFIER_ORDER as readonly string[]).indexOf(a);
    const ib = (MODIFIER_ORDER as readonly string[]).indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
  });
  return [...mods, spec.key.toLowerCase()].join("+");
}

function dedupeSpecs(specs: readonly HotkeySpec[]): HotkeySpec[] {
  const seen = new Set<string>();
  const out: HotkeySpec[] = [];
  for (const spec of specs) {
    const key = normalizeChord(spec);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ modifiers: [...spec.modifiers], key: spec.key });
  }
  return out;
}

function isLegacyCommandId(fullId: string): boolean {
  const colon = fullId.indexOf(":");
  if (colon <= 0) return false;
  return isLegacyPluginId(fullId.slice(0, colon));
}

function sameHotkeys(a: readonly HotkeySpec[] | undefined, b: readonly HotkeySpec[] | undefined): boolean {
  if (!a && !b) return true;
  if (!a || !b || a.length !== b.length) return false;
  return a.every((spec, idx) => normalizeChord(spec) === normalizeChord(b[idx]!));
}

export function translateHotkeys(
  source: HotkeysMap,
  options: { readonly includeLegacyKeys?: boolean } = {},
): HotkeyTranslationResult {
  const includeLegacyKeys = options.includeLegacyKeys ?? true;
  const next: Record<string, readonly HotkeySpec[]> = {};
  const legacyEntries: Record<string, readonly HotkeySpec[]> = {};
  const preExistingNewEntries: Record<string, readonly HotkeySpec[]> = {};
  const writtenNewEntries: Record<string, readonly HotkeySpec[]> = {};
  const otherChords = new Map<string, string[]>();
  const grouped = new Map<string, Array<{ readonly oldFullId: string; readonly hotkeys: readonly HotkeySpec[] }>>();
  const untranslatable: UntranslatableHotkey[] = [];
  const conflicts: HotkeyConflict[] = [];
  const translated: Array<{ readonly oldFullId: string; readonly newFullId: string; readonly hotkeys: readonly HotkeySpec[]; readonly removedDefault: boolean }> = [];
  let preservedOtherCount = 0;

  for (const fullId of Object.keys(source)) {
    const specs = source[fullId]!;
    if (fullId.startsWith("orbit:")) {
      preExistingNewEntries[fullId] = specs.map(spec => ({ modifiers: [...spec.modifiers], key: spec.key }));
      next[fullId] = preExistingNewEntries[fullId]!;
      continue;
    }
    if (!isLegacyCommandId(fullId)) {
      const copy = specs.map(spec => ({ modifiers: [...spec.modifiers], key: spec.key }));
      next[fullId] = copy;
      preservedOtherCount++;
      for (const spec of copy) {
        const chord = normalizeChord(spec);
        const holders = otherChords.get(chord) ?? [];
        holders.push(fullId);
        otherChords.set(chord, holders);
      }
      continue;
    }

    const copy = specs.map(spec => ({ modifiers: [...spec.modifiers], key: spec.key }));
    legacyEntries[fullId] = copy;
    if (includeLegacyKeys) next[fullId] = copy;

    const mapping = LEGACY_COMMAND_MAP.get(fullId);
    if (!mapping) {
      untranslatable.push({
        oldFullId: fullId,
        fate: "unknown",
        hotkeys: copy,
        says: {
          zh: `未识别的旧版命令：${fullId}。`,
          en: `Unrecognized legacy command: ${fullId}.`,
        },
      });
      continue;
    }
    if (!mapping.newFullId || mapping.fate !== "mapped") {
      untranslatable.push({
        oldFullId: fullId,
        fate: mapping.fate === "mapped" ? "unknown" : mapping.fate,
        hotkeys: copy,
        says: mapping.says ?? {
          zh: "此旧版命令在新版中已合并或移除。",
          en: "This legacy command was retired or moved in the new plugin.",
        },
      });
      continue;
    }

    const list = grouped.get(mapping.newFullId) ?? [];
    list.push({ oldFullId: fullId, hotkeys: copy });
    grouped.set(mapping.newFullId, list);
  }

  const translatedMap: Record<string, string[]> = {};

  for (const [newFullId, items] of [...grouped.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    translatedMap[newFullId] = items.map(item => item.oldFullId);
    const nonEmpty = items.filter(item => item.hotkeys.length > 0);
    const empty = items.filter(item => item.hotkeys.length === 0);

    let combined: HotkeySpec[];
    if (nonEmpty.length === 0) {
      combined = [];
    } else {
      const distinctGroups = new Set(nonEmpty.map(item => item.hotkeys.map(normalizeChord).join(",")));
      if (distinctGroups.size > 1) {
        conflicts.push({
          kind: "merge-conflict",
          targetId: newFullId,
          sources: nonEmpty.map(item => item.oldFullId),
          message: {
            zh: `多个旧命令合并到了 ${newFullId}，且各自设了不同的快捷键，已合并保留。`,
            en: `Multiple legacy commands merged into ${newFullId} with different hotkeys; all bindings were combined.`,
          },
        });
      }
      if (empty.length > 0) {
        conflicts.push({
          kind: "removed-default-overridden",
          targetId: newFullId,
          sources: items.map(item => item.oldFullId),
          message: {
            zh: `${newFullId} 同时承接了“清除默认快捷键”与自定义快捷键，已优先保留自定义快捷键。`,
            en: `${newFullId} received both a cleared default and custom hotkeys; kept the custom hotkeys.`,
          },
        });
      }
      combined = dedupeSpecs(nonEmpty.flatMap(item => item.hotkeys));
    }

    if (Object.hasOwn(preExistingNewEntries, newFullId)) {
      if (!sameHotkeys(preExistingNewEntries[newFullId], combined)) {
        conflicts.push({
          kind: "target-conflict",
          targetId: newFullId,
          sources: items.map(item => item.oldFullId),
          message: {
            zh: `新版命令 ${newFullId} 已有自定义快捷键，保留现有设置未覆盖。`,
            en: `New command ${newFullId} already had custom hotkeys; kept existing bindings without overwriting.`,
          },
        });
      }
      continue;
    }

    next[newFullId] = combined;
    writtenNewEntries[newFullId] = combined;
    for (const item of items) {
      translated.push({
        oldFullId: item.oldFullId,
        newFullId,
        hotkeys: item.hotkeys,
        removedDefault: item.hotkeys.length === 0,
      });
    }
  }

  const effectiveOrbitChords = new Map<string, readonly HotkeySpec[]>();
  for (const [orbitId, defaults] of ORBIT_DEFAULT_HOTKEYS) {
    effectiveOrbitChords.set(orbitId, Object.hasOwn(next, orbitId) ? next[orbitId]! : defaults);
  }
  for (const [orbitId, specs] of Object.entries(next)) {
    if (orbitId.startsWith("orbit:")) effectiveOrbitChords.set(orbitId, specs);
  }

  for (const [orbitId, specs] of [...effectiveOrbitChords.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    for (const spec of specs) {
      const chord = normalizeChord(spec);
      const others = otherChords.get(chord);
      if (!others?.length) continue;
      for (const otherCommand of others) {
        conflicts.push({
          kind: "chord-collision",
          targetId: orbitId,
          sources: translatedMap[orbitId] ?? [orbitId],
          chord,
          otherCommand,
          message: {
            zh: `快捷键 ${chord} 同时绑定在 ${orbitId} 与其他插件命令 ${otherCommand} 上，未改动其他插件的快捷键。`,
            en: `Hotkey ${chord} collides between ${orbitId} and third-party command ${otherCommand}; left the other plugin's hotkey untouched.`,
          },
        });
      }
    }
  }

  return {
    next,
    translated,
    untranslatable,
    conflicts,
    preservedOtherCount,
    record: {
      legacyEntries,
      writtenNewEntries,
      preExistingNewEntries,
      translatedMap,
    },
  };
}

export interface HotkeyRestoreResult {
  readonly next: Record<string, readonly HotkeySpec[]>;
  readonly restoredLegacyCount: number;
  readonly preservedThirdPartyCount: number;
  readonly carriedBackEdits: readonly string[];
  readonly warnings: readonly string[];
}

export function restoreHotkeys(
  current: HotkeysMap,
  record: HotkeyTakeoverRecord,
): HotkeyRestoreResult {
  const next: Record<string, readonly HotkeySpec[]> = {};
  const carriedBackEdits: string[] = [];
  const warnings: string[] = [];
  let preservedThirdPartyCount = 0;

  const singleOriginOf = new Map<string, string>();
  for (const [newFullId, origins] of Object.entries(record.translatedMap)) {
    if (origins.length === 1) singleOriginOf.set(origins[0]!, newFullId);
  }

  let restoredLegacyCount = 0;
  const restoredLegacy = new Set<string>();
  const restoreOneLegacy = (oldFullId: string): void => {
    const original = record.legacyEntries[oldFullId];
    if (!original) return;
    restoredLegacy.add(oldFullId);
    const mappedNewId = singleOriginOf.get(oldFullId);
    if (mappedNewId && Object.hasOwn(record.writtenNewEntries, mappedNewId)) {
      const written = record.writtenNewEntries[mappedNewId]!;
      const nowSpecs = current[mappedNewId];
      if (nowSpecs && !sameHotkeys(nowSpecs, written)) {
        next[oldFullId] = nowSpecs.map(spec => ({ modifiers: [...spec.modifiers], key: spec.key }));
        carriedBackEdits.push(oldFullId);
        restoredLegacyCount++;
        return;
      }
    }
    next[oldFullId] = original.map(spec => ({ modifiers: [...spec.modifiers], key: spec.key }));
    restoredLegacyCount++;
  };

  for (const fullId of Object.keys(current)) {
    const specs = current[fullId]!;
    if (fullId.startsWith("orbit:") && Object.hasOwn(record.writtenNewEntries, fullId) && !Object.hasOwn(record.preExistingNewEntries, fullId)) {
      continue;
    }
    if (isLegacyCommandId(fullId)) {
      restoreOneLegacy(fullId);
      continue;
    }
    next[fullId] = specs.map(spec => ({ modifiers: [...spec.modifiers], key: spec.key }));
    if (!fullId.startsWith("orbit:")) preservedThirdPartyCount++;
  }
  for (const oldFullId of Object.keys(record.legacyEntries)) {
    if (!restoredLegacy.has(oldFullId)) restoreOneLegacy(oldFullId);
  }

  for (const [newFullId, origins] of Object.entries(record.translatedMap)) {
    if (origins.length <= 1 || !Object.hasOwn(record.writtenNewEntries, newFullId)) continue;
    const written = record.writtenNewEntries[newFullId]!;
    const nowSpecs = current[newFullId];
    if (nowSpecs && !sameHotkeys(nowSpecs, written)) {
      warnings.push(`Edited hotkey on merged command ${newFullId} could not be split across ${origins.join(", ")}; restored original legacy bindings.`);
    }
  }

  return {
    next,
    restoredLegacyCount,
    preservedThirdPartyCount,
    carriedBackEdits,
    warnings,
  };
}

export interface ExportedShortcut {
  readonly id: string;
  readonly label?: string;
  readonly source?: string;
  readonly hotkeys?: readonly HotkeySpec[];
}

export interface ExportedShortcutTranslation {
  readonly translated: ReadonlyArray<ExportedShortcut & { readonly from?: string }>;
  readonly untranslatable: ReadonlyArray<{ readonly entry: ExportedShortcut; readonly fate: "menu" | "place" | "gone" | "unknown"; readonly says: Name }>;
  readonly externalUnchanged: readonly ExportedShortcut[];
}

export function translateExportedShortcuts(entries: readonly ExportedShortcut[]): ExportedShortcutTranslation {
  const translated: Array<ExportedShortcut & { readonly from?: string }> = [];
  const untranslatable: Array<{ readonly entry: ExportedShortcut; readonly fate: "menu" | "place" | "gone" | "unknown"; readonly says: Name }> = [];
  const externalUnchanged: ExportedShortcut[] = [];

  for (const entry of entries) {
    if (!isLegacyCommandId(entry.id)) {
      externalUnchanged.push(entry);
      continue;
    }
    const mapping = LEGACY_COMMAND_MAP.get(entry.id);
    if (!mapping) {
      untranslatable.push({
        entry,
        fate: "unknown",
        says: {
          zh: `外部快捷方式引用了未识别的旧版命令：${entry.id}。`,
          en: `Exported shortcut references unrecognized legacy command: ${entry.id}.`,
        },
      });
      continue;
    }
    if (!mapping.newFullId || mapping.fate !== "mapped") {
      untranslatable.push({
        entry,
        fate: mapping.fate === "mapped" ? "unknown" : mapping.fate,
        says: mapping.says ?? {
          zh: "此旧版命令没有一一对应的新命令。",
          en: "This legacy command has no direct replacement command.",
        },
      });
      continue;
    }
    translated.push({ ...entry, id: mapping.newFullId, from: entry.id });
  }

  return { translated, untranslatable, externalUnchanged };
}
