import type { OldPlace } from "../../contracts/transfer.ts";

const own = { zh: "旧版为自己生成的文件，需要时会重新生成。", en: "The old version made it for itself and would make it again." };
const look = { zh: "只是旧界面的样子；新界面会记住自己的。", en: "Only how an old view looked. The new ones remember their own." };
const settled = { zh: "旧版同步在切换前已处理完；没处理完时不会提供切换。", en: "The old Sync is done with it before the switch. Until then the switch is not offered." };
const file = { zh: "就是普通文件，照常打开。", en: "They are ordinary files and open as before." };
const decisionsLeft = { zh: "旧版决策留在原文件中，仍可在原处阅读。", en: "The old decisions stay in their files and can be read there." };
const syncAside = { zh: "旧版同步搁置的文件仍留在 .git/orbit-sync 原处，不带入新版。", en: "These files stay in .git/orbit-sync where the old Sync set them aside." };

const read = (id: string, zh: string, en: string, where: OldPlace["in"], at: RegExp, by: string): OldPlace => ({ id, name: { zh, en }, in: where, at, by });
const left = (id: string, zh: string, en: string, where: OldPlace["in"], at: RegExp, stays: OldPlace["name"]): OldPlace => ({ id, name: { zh, en }, in: where, at, stays });

/**
 * Everything that dev.20 to dev.23 and Personal 0.0.11 and 0.0.12 kept, each with whoever takes it over or the reason why it stays.
 * Paths are those of the newer layout. A thing may stand in two lines when two parts need it; one line without its reader closes the switch.
 */
export const oldPlaces: readonly OldPlace[] = [
  // Tasks, projects, discussions, decisions
  read("tasks", "任务", "Tasks", "vault", /^Collaboration\/records\/tasks(?:-db)?\/|^Orbit\/data\/tasks\/|^Orbit\/任务\.md$|\/(?:任务与待办|已完成任务 \d{4} Q\d)\.md$/, "task.old"),
  read("projects", "项目", "Projects", "vault", /^Tools\/obsidian\/projects\.json$|^Orbit\/projects\.json$/, "project.old"),
  read("comments", "评论", "Comments", "event", /^(?:comment|reaction)$/, "comment.old-comments"),
  read("own-comments", "个人版评论", "Comments of Personal", "vault", /^Orbit\/data\/comments\//, "comment.old-comments"),
  read("deleted-comments", "已删除的评论", "Deleted comments", "vault", /^Collaboration\/log\/purged\//, "comment.old-comments"),
  read("passages", "评论所在的段落", "The passages of comments", "vault", /^Collaboration\/state\/anchors\//, "anchor.old-passages"),
  left("decisions", "决策和投票", "Decisions and votes", "event", /^(?:decision|ballot)$/, decisionsLeft),
  left("decision-marks", "决策的归档、延期、平票与代改记录", "Archive, extension, tie and proxy marks of decisions", "vault", /^Collaboration\/log\/(?:flags|admin)\//, decisionsLeft),
  left("choices", "个人版决策", "Decisions of Personal", "vault", /^Orbit\/data\/choices\//, decisionsLeft),
  left("decision-notes", "显示决策的笔记", "Notes that show a decision", "vault", /^Collaboration\/records\/decisions\//, file),
  read("reviews", "审阅", "Reviews", "event", /^decision$/, "review.old"),
  read("views", "共享的看板视图", "Shared views of the board", "event", /^view$/, "board.old-views"),
  read("last-view", "看板最后的样子", "How the board looked last", "storage", /^orbit-board-view/, "board.old-views"),
  read("card-places", "白板上卡片的位置", "Card positions on the canvas", "vault", /^Collaboration\/state\/boards\/|^Orbit\/data\/state\/whiteboard--/, "graph.old"),

  // People, devices, rights
  read("names", "成员、别名和成员文件夹", "Members, earlier names and member folders", "event", /^member$/, "identity.old"),
  read("roster", "成员名单", "The list of members", "vault", /^Collaboration\/team\/(?:members\.json$|folders\/)|\/orbit-member-folder\.json$/, "identity.old"),
  read("devices", "旧版设备", "Devices of the old version", "vault", /^Collaboration\/state\/devices\/|^Orbit\/data\/devices\//, "transfer.list-devices"),
  read("device-ids", "这台设备的旧编号", "The old IDs of this device", "storage", /^(?:orbit-(?:identity|comments|projects|personal|personal-history)|split-explorer)-device$/, "transfer.set-device"),
  read("rules", "文件夹的编辑规则", "Edit rules of folders", "vault", /^Tools\/obsidian\/access\.json$/, "access.old"),
  read("page-rules", "单篇笔记的编辑权限", "Who may edit single notes", "vault", /^Collaboration\/records\/tasks-db\//, "access.old"),
  read("waiting-rules", "私人文件夹中笔记的权限", "Permissions of notes in the private folder", "storage", /^orbit-kept-settings$/, "access.old"),
  read("protected", "受保护的路径、私人文件夹、批准的插件和签名密钥", "Protected paths, private folder, approved plugins and signing keys", "vault", /^Tools\/obsidian\/(?:protection|collaboration-plugins|team-plugins)\.json$|^Tools\/obsidian\/allowed_signers$/, "guard.old"),
  read("maintainers", "维护者名单", "The maintainers", "vault", /^Tools\/obsidian\/sync\.json$/, "guard.old"),

  // Messages, marks, what has happened
  read("messages", "消息和收件人", "Messages and whom they were for", "vault", /^Collaboration\/records\/notice(?:s|-addresses)\//, "message.old"),
  read("personal-messages", "个人版的消息和送达记录", "Personal reports and delivery records", "plugins", /^orbit-notify\/(?:delivery\/[a-f0-9-]+|data)\.json$/, "message.old"),
  read("message-device", "个人版的消息设备编号", "Device used for Personal reports", "storage", /^orbit-notify-device-id$/, "message.old"),
  read("marks", "已读、归档和稍后提醒标记", "What was read, archived, and snoozed", "vault", /^Collaboration\/state\/accounts\/[^/]+\/(?:notify|identity)--|^Orbit\/data\/state\/(?:notify|personal)--/, "inbox.take-over"),
  read("told", "这台设备已提醒过的内容", "What this device has announced", "plugins", /^orbit-notify\/delivery\//, "inbox.take-over"),
  read("history", "以前的任务变化", "How tasks changed before", "vault", /^Collaboration\/log\/(?:packs\/)?history\/|^Orbit\/data\/history\//, "activity.old"),
  read("numbers", "以前每天的数字", "The numbers of earlier days", "vault", /^Collaboration\/log\/(?:packs\/)?history\/|^Orbit\/data\/history\//, "metrics.old"),
  read("own-numbers", "个人版每天的字数", "Words per day of Personal", "plugins", /^orbit-notify\/activity\/[^/]+\/stats\//, "metrics.old"),
  read("own-changes", "个人版的笔记修改日志", "The log of changed notes of Personal", "plugins", /^orbit-notify\/activity\/[^/]+\/log\.jsonl$/, "activity.take-over"),

  // Pages and files
  read("pages", "移动、删除和恢复过的笔记", "Notes that were moved, deleted or brought back", "vault", /^Collaboration\/log\/documents\//, "document.old"),
  read("archives", "归档、删除和恢复操作", "What was archived, deleted and restored together", "vault", /^Collaboration\/log\/lifecycle\/|^Orbit\/data\/state\/lifecycle-ops/, "lifecycle.old"),
  read("unfinished", "没有做完的归档或删除", "An archive or a deletion that stopped halfway", "storage", /^orbit-lifecycle-retries$/, "lifecycle.old"),
  read("moves", "Git 历史中的移动记录", "Moves from Git’s history", "plugins", /^orbit-identity\/snapshots\/moves-index\./, "transfer.start"),
  read("published", "发布到 GitHub 的笔记", "Notes that were published on GitHub", "vault", /^Collaboration\/records\/publications\/|^Orbit\/data\/publications\//, "forge.old"),
  read("conflicts", "还没有选定的两种写法", "Two versions of which nobody has chosen one", "vault", /^Collaboration\/state\/conflicts\//, "sync.old-conflicts"),
  read("sections", "文件列表的分区规则", "Sections of the file list", "vault", /^\.split-explorer$/, "split"),
  read("section-history", "分区的历史和保存的状态", "History and saved states of the sections", "vault", /^Collaboration\/log\/explorer\/|^Orbit\/data\/explorer\/|^\.split-explorer-history\//, "split.take-over"),
  read("section-look", "分区的高度、折叠和筛选", "Height, folds and filter of the sections", "storage", /^split-explorer-(?!device$)/, "split.take-over"),
  read("section-move", "没有做完的文件移动", "A move of files that stopped halfway", "plugins", /^orbit-split-explorer\/pending-drop-/, "split.take-over"),

  // Choices, drafts, layout, keys
  read("settings", "设置", "Settings", "plugins", /^orbit-[a-z-]+\/data\.json$|^orbit-sync\/(?:device|local|config-state)\.json$|^obsidian-git\/data\.json$/, "transfer.retry"),
  read("team-settings", "团队共享的设置", "Settings that the team shares", "vault", /^Tools\/obsidian\/(?:(?:sync|registries)\.json$|plugins\/)|^Collaboration\/team\/(?:scope|team)\.json$|^Orbit\/data\/scope\.json$/, "transfer.retry"),
  read("loose-settings", "单独保存的设置", "Settings that were kept apart", "storage", /^(?:orbit-(?:tweet-card|cards)-offline|orbit-projects:apiBase|orbit-identity-team|obsidian-git:gitPath)$/, "transfer.retry"),
  read("drafts", "没有发出的草稿", "Drafts that were not sent", "storage", /^(?:orbit-comments-(?:drafts|unsent)|orbit-decisions-drafts|orbit-ui-draft:|orbit-projects-outbox:|orbit-projects:(?!apiBase$|device:))/, "transfer.retry"),
  read("layout", "团队的侧边栏", "The sidebars of the team", "vault", /^Tools\/obsidian\/layout\.json$/, "transfer.retry"),
  read("tabs", "其他设备上打开的标签页", "Tabs that were open on another device", "vault", /^Collaboration\/state\/accounts\/[^/]+\/workspace--/, "transfer.retry"),
  read("widths", "正文宽度", "Text width", "storage", /^orbit-(?:identity-)?text-width/, "layout"),
  read("cards", "已下载的链接卡片", "Link cards that were loaded", "plugins", /^orbit-tweet-card\/cache\.json$/, "card.take-over"),
  read("tidyings", "整理属性的记录", "Runs that tidied properties", "plugins", /^orbit-personal\/properties\/last-run\.json$/, "property.take-over"),
  read("github-key", "GitHub 登录", "The sign-in at GitHub", "secret", /^orbit-projects-(?:github-|token$)/, "forge"),
  read("first-events", "最早版本的隐藏记录", "Hidden records of the first builds", "vault", /^\.orbit-collab\/events\//, "transfer.start"),

  // What stays where it is
  left("canvases", "导出的白板", "Exported canvases", "vault", /^Collaboration\/records\/canvases\/|^Orbit\/画布\//, file),
  left("reports", "Agent 的报告", "Reports of agents", "vault", /^Collaboration\/reports\//, file),
  left("releases", "旧插件的更新通知", "News about old plugin builds", "vault", /^Collaboration\/records\/releases\//, { zh: "说的是旧插件的版本；新版自己更新。", en: "It is about builds of the old plugins. The new Orbit updates itself." }),
  left("made-files", "旧版生成的说明、目录和索引", "Guides, catalogs, and indexes", "vault", /^Collaboration\/(?:README\.md|catalog\.json|store\.json|team\/catalog\.json|records\/tasks\.base|state\/index\/|log\/staging\/)|^Collaboration\/log\/packs\/.+\.index\.json$|^Orbit\/(?:README\.md|store\.json|data\/attachments\.json)$|^Attachments\/清单\.json$/, own),
  left("errors", "旧版的错误记录", "Errors of the old version", "vault", /^Collaboration\/log\/diagnostics\//, { zh: "旧版只保留三个月，与新版无关。", en: "The old version kept them for three months; they say nothing about the new one." }),
  left("device-errors", "旧版在这台设备上的错误记录", "Errors of the old version on this device", "plugins", /^orbit-personal\/diagnostics\//, { zh: "旧版只保留三个月，与新版无关。", en: "The old version kept them for three months; they say nothing about the new one." }),
  left("caches", "旧插件的缓存", "Caches of the old plugins", "plugins", /^orbit-identity\/(?:index|journal-cache)\/|^orbit-identity\/(?:history-entries|rollover)\.json$|^orbit-(?:projects|comments)\/(?:snapshots|cache)|^orbit-notify\/(?:stats-cache\/|delivery\/.+cursors\.json$|activity\/[^/]+\/snapshot\.json$)/, own),
  left("programs", "旧插件本身", "The old plugins themselves", "plugins", /^orbit-[a-z-]+\/(?:main\.js|manifest\.json|styles\.css)$/, { zh: "保留安装但保持停用；如在第三方插件中重新启用，新版会自动暂停。", en: "They remain installed and disabled; re-enabling them in Community plugins pauses Orbit." }),
  left("damaged-settings", "损坏设置的副本", "Copies of damaged settings", "plugins", /\.unreadable-/, { zh: "旧版也无法读取，已原样保留。", en: "The earlier version could not read them either. They remain as they are." }),
  left("put-aside", "旧版同步搁置的版本", "Versions that the old Sync had put aside", "git", /^kept\//, { zh: "仍在 .git/orbit-sync/kept 中，按时间分文件夹；旧版不再清理它们。", en: "They are still in .git/orbit-sync/kept, a folder for each time. The old Sync no longer clears them away." }),
  left("sync-notes", "旧版同步自己的记录", "Notes of the old Sync", "git", /^(?:signers-pin\.json$|held-|half-moves|pull\.json|emptied|commit-token|index-lock|remote-tip|renames|disk-names|private-moves|maintenance|transport|trust-cache|access-audit|(?:protection|access)-last|diagnostics\/)/, syncAside),
  left("sync-memory", "旧版同步在这台设备上的记录", "What the old Sync remembered here", "storage", /^orbit-(?:store-removals|sync-team-layout|sync-workspace-applied|sync-choice:|identity-(?:access|protection)|projects-publications?(?::|$))/, settled),
  left("looks", "旧界面的显示方式", "How old views looked", "storage", /^orbit-(?:projects-view:|sidebar-tabs|comments-show-resolved|personal-comments-show-resolved|changes-seen|guide|notify-device$|personal-started$|projects:device:|projects-last-login$)/, look),
  left("storage-caches", "旧插件在这台设备上的缓存", "Caches of the old plugins on this device", "storage", /^orbit-(?:comments-anchor-follow|decisions-homes|notify-releases|view-snapshot)/, own),
];

export const placesOf = (where: OldPlace["in"], name: string): readonly OldPlace[] => oldPlaces.filter(place => place.in === where && place.at.test(name));
