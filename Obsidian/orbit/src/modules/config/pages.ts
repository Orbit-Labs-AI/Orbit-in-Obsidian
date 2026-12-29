import type { Page, PageId } from "../../contracts/config.ts";
import { advanced, archiveList, comments, diagrams, topic, words } from "./page-topics.ts";

declare const ORBIT_USAGE: unknown;

export const PAGES: readonly Page[] = [
  {
    "id": "general",
    "icon": "sliders-horizontal",
    "name": { zh: "通用", en: "General" },
    "what": [
      topic(["ui.language"], "界面语言", "Orbit's language"),
      topic(["ui.look"], "窗口的外观", "the look of the window"),
      topic(["identity.workspace"], "这个仓库给谁用", "whom this vault is for"),
      topic(["layout.text-width-default"], "笔记正文的宽度", "how wide note text is"),
      topic(["task.default-due"], "新任务的默认截止日期", "when new tasks are due"),
      topic(["system.guide"], "指南", "the guide")
    ],
    "tells": "identity.workspace",
    "groups": [
      {
        "id": "basics",
        "level": "main",
        "parts": [
          {
            "part": "ui.look",
            "after": "ui.language"
          },
          {
            "part": "identity.workspace",
            "after": "ui.look"
          },
          {
            "part": "system.guide",
            "after": "identity.workspace"
          }
        ]
      },
      {
        "id": "window",
        "level": "advanced",
        "name": { zh: "窗口", en: "Window" },
        "parts": [{ "part": "layout.window", "after": "layout.status-bar-entries" }]
      },
      {
        "id": "work",
        "level": "advanced",
        "name": { zh: "任务和决策", en: "Tasks and decisions" }
      }
    ],
    "advanced": [
      topic(["layout.window"], "窗口布局和标签页", "window layout and tabs"),
      topic(["layout.status-bar-entries"], "状态栏条目", "status bar items"),
      topic(["config.keep-own-appearance"], "这台设备的外观", "this device's own appearance"),
      topic(["calendar.holidays"], "法定节假日标记", "public holiday markers"),
      topic(["compose.leave"], "移走内容后原处留下什么", "what stays after moving text"),
      topic(["metrics.share-writing"], "写作字数是否计入团队统计", "whether writing counts towards team statistics"),
      topic(["detail.open-notes"], "从条目打开的笔记用哪个标签页", "which tab a note opens in")
    ],
    "lead": words("设置界面语言、窗口外观、新任务的默认截止日期与正文宽度。这些设置只影响显示和默认值，不会修改笔记内容。", "Set the interface language, window appearance, default due date of new tasks, and note text width. They affect display and defaults only and never change your notes.")
  },
  {
    "id": "features",
    "icon": "blocks",
    "name": { zh: "功能", en: "Features" },
    "what": [
      words("停用功能不会删除笔记和记录", "Switch off what you don't use; notes and records stay")
    ],
    "parts": [
      "config.modules"
    ],
    "groups": [],
    "tells": "config.modules",
    "lead": words("按需启用或停用 Orbit 的各个功能模块。停用功能只会隐藏对应的界面和命令，不会删除已有的笔记和记录。", "Enable or disable individual Orbit modules as needed. Disabling a module hides its views and commands without deleting existing notes or records.")
  },
  {
    "id": "sync",
    "icon": "refresh-cw",
    "name": { zh: "同步与备份", en: "Sync and backup" },
    "what": [
      topic(["sync.", "obsidian-sync.", "git.backup"], "这台设备怎样与其他设备保持一致", "how this device stays in step with your others"),
      topic(["guard.", "sync.state"], "哪些文件保持私有、何时确认删除", "which files stay private and when to confirm deletions")
    ],
    "tells": "sync.method",
    "module": "sync",
    "groups": [
      {
        "id": "method",
        "level": "main",
        "parts": [
          {
            "part": "sync.state",
            "after": "sync.method"
          }
        ]
      },
      advanced("protection", { zh: "保护规则", en: "Protection" },
        words("设置批量删除确认限额及需要保持私有的文件夹规则。", "Set the mass-deletion confirmation limit and rules for folders that stay private."), {
          "scope": "team"
        }),
      advanced("git", { zh: "这台设备上的 Git", en: "Git on this device" },
        words("配置这台设备的 Git 远程检查间隔、同步分支、程序路径与执行方式。", "Configure this device's Git remote check interval, synced branch, executable path, and runner."), {
          "as": "lines",
          "scope": "device"
        })
    ],
    "advanced": [
      topic(["guard.private-sort"], "是否在这台设备上整理 Git 忽略文件", "whether to sort Git-ignored files on this device"),
      topic(["guard."], "批量删除限额", "the mass-deletion limit"),
      topic(["git."], "Git 的检查间隔、分支和程序", "how often Git looks, its branch and program")
    ],
    "lead": words("配置这台设备与其他设备保持同步的方式，以及批量删除时的保护规则。修改这些设置不会影响已保存的笔记。", "Configure how this device stays in sync with your other devices, and the protection rules for mass deletions. Changing these settings does not alter saved notes.")
  },
  {
    "id": "files",
    "icon": "folder-tree",
    "name": { zh: "文件", en: "Files" },
    "what": [
      topic(["split."], "文件怎样列出", "how files are listed"),
      topic(["search."], "怎样搜索", "how to search"),
      archiveList,
      topic(["document.", "property."], "Orbit 读取和写入什么", "what Orbit reads and writes")
    ],
    "tells": "split.layout",
    "groups": [
      {
        "id": "file-list",
        "level": "main",
        "module": "split",
        "scope": "device"
      },
      advanced("file-list-more", { zh: "文件列表与分区", en: "File list and sections" },
        words("控制隐藏文件后缀、点开头隐藏项与分区规则，仅影响文件在列表中的显示方式。", "Control hidden extensions, dot-prefixed items, and section rules; affects how files are listed only."), {
          "module": "split"
        }),
      {
        "id": "search",
        "module": "search",
        "level": "main",
        "name": { zh: "搜索", en: "Search" }
      },
      {
        "id": "search-more",
        "level": "advanced",
        "module": "search",
        "name": { zh: "搜索记录和索引", en: "Search history and index" },
        "parts": [
          {
            "part": "search.index",
            "after": "search.keep-recent"
          }
        ]
      },
      advanced("folders", { zh: "文件夹", en: "Folders" },
        words("指定 Orbit 扫描任务和提及的目录范围，以及归档笔记的存放位置和保留期限。", "Choose which folders Orbit scans for tasks and mentions, and where archived notes are stored and retained."), {
          "scope": "team"
        }),
      advanced("into-notes", { zh: "写入笔记的属性", en: "Note properties" },
        words("控制 Orbit 自动写入笔记属性的信息；停用后不影响其他功能。", "Control which properties Orbit writes into notes; disabling them leaves all other features working."), {
          "scope": "team"
        })
    ],
    "advanced": [
      topic(["split.hidden-", "split.show-hidden"], "不显示哪些文件", "which files stay hidden"),
      topic(["split.section-property", "split.default-move-scope", "split.device-rules", "split.keep-history"], "分区规则", "section rules"),
      topic(["split.member-folders"], "成员文件夹", "member folders"),
      topic(["document.watched-folders", "document.excluded-folders"], "读取哪些文件夹", "which folders are read"),
      archiveList,
      topic(["property.", "document.write-page-id"], "写进笔记的内容", "what is written into notes"),
      topic(["search."], "最近的搜索和索引", "recent searches and the index")
    ],
    "lead": words("配置文件列表的分栏与隐藏规则、扫描与归档文件夹，以及写入笔记的属性。更改列表或显示规则不会移动或删除实际文件。", "Configure file list panes and visibility rules, scanned and archive folders, and properties written into notes. Changing list or visibility rules never moves or deletes files.")
  },
  {
    "id": "writing",
    "icon": "pen-line",
    "name": { zh: "写作与导出", en: "Writing and export" },
    "what": [
      comments,
      topic(["card."], "链接卡片", "link cards"),
      topic(["cite."], "文献引用", "citations"),
      diagrams,
      topic(["export."], "导出", "export"),
      topic(["lint."], "笔记检查", "note checks"),
      topic(["template."], "模板", "templates")
    ],
    "groups": [
      {
        "id": "everyday",
        "level": "main"
      },
      advanced("comments", { zh: "评论", en: "Comments" },
        words("调整页边评论的自动收起方式、宽度及已解决讨论的显示。", "Adjust how margin comments collapse, how wide the margin is, and whether resolved threads appear."), {
          "module": "comment",
          "scope": "device"
        }),
      {
        "id": "reviews",
        "level": "advanced",
        "module": "review",
        "name": {
          "zh": "审阅",
          "en": "Reviews"
        }
      },
      {
        "id": "citations",
        "level": "advanced",
        "module": "cite",
        "name": { zh: "文献引用", en: "Citations" }
      },
      advanced("card-look", { zh: "链接卡片外观", en: "Link card appearance" },
        words("设置链接卡片的显示视图、尺寸与配色。", "Set where link cards appear, their size and color scheme."), {
          "as": "lines",
          "module": "card"
        }),
      advanced("card-x", { zh: "X 帖子卡片显示的内容", en: "What cards of X posts show" },
        words("选择是否显示视频、引用和互动数据。", "Choose whether to show videos, quotes and engagement counts."), {
          "as": "checks",
          "module": "card"
        }),
      advanced("card-load", { zh: "链接卡片加载与缓存", en: "Link card loading and cache" },
        words("控制哪些链接转为卡片，以及这台设备的缓存刷新间隔和离线保存上限。", "Choose which links become cards, and set this device's refresh interval and offline cache limit."), {
          "module": "card"
        }),
      advanced("diagrams", { zh: "示意图", en: "Diagrams" },
        words("设置笔记中 Mermaid 与 Orbit 示意图的配色、宽度缩放和全尺寸按钮。", "Configure the color theme, width scaling, and full-size button for Mermaid and Orbit diagrams."), {
          "module": "diagram",
          "scope": "person"
        }),
      advanced("export", { zh: "导出", en: "Export" },
        words("为导出为 PDF 添加自定义 CSS，不影响编辑器内的显示。", "Add custom CSS applied only when exporting to PDF, leaving the editor unchanged."), {
          "module": "export",
          "scope": "person"
        })
    ],
    "advanced": [
      comments,
      topic(["review.free-properties"], "哪些属性不影响审阅", "properties that can change after approval"),
      topic(["card."], "链接卡片外观", "link card appearance"),
      topic(["cite."], "文献引用", "citations"),
      diagrams,
      topic(["export."], "PDF 的 CSS", "CSS for PDFs")
    ],
    "lead": words("配置笔记页边评论、链接卡片的样式与缓存策略、示意图主题与缩放，以及 PDF 导出选项。显示与排版设置不会修改笔记正文。", "Configure margin comments, link card appearance and caching, diagram styling and scaling, and PDF export options. Display settings never alter note content.")
  },
  {
    "id": "notify",
    "icon": "bell",
    "name": { zh: "通知", en: "Notifications" },
    "what": [
      topic(["notify.", "calendar.", "forge.pull-news"], "什么事情通知你，在这台设备上怎样通知", "what you are told about, and how on this device")
    ],
    "tells": "notify.system-banners",
    "module": "notify",
    "groups": [
      {
        "id": "banners",
        "level": "main",
        "scope": "device"
      },
      {
        "id": "kinds",
        "level": "main",
        "as": "checks",
        "name": { zh: "通知事件", en: "Notification events" },
        "says": words("选择需要发送通知的事件类型；启用后会在收件箱和系统横幅中提醒。", "Choose which events trigger notifications in your Inbox and system banners."),
        "scope": "person"
      },
      advanced("tuning", { zh: "合并与提醒", en: "Grouping and reminders" },
        words("调整同类通知的合并时间窗口、免打扰时段以及状态栏的到期提醒数量。", "Configure how repeated notifications are grouped, quiet hours, and the due reminder count in the status bar."), {
          "scope": "person"
        })
    ],
    "advanced": [
      topic(["notify.group-minutes", "notify.quiet-hours"], "多次修改怎样合成一条通知，以及免打扰时段", "how several edits become one notification, and quiet hours"),
      topic(["activity.open-on-start"], "启动时是否显示动态", "whether activity opens on startup"),
      topic(["calendar.reminder-count"], "状态栏里的提醒数量", "the reminder count in the status bar")
    ],
    "lead": words("管理这台设备的系统通知横幅、需要提醒的事件类型、通知合并间隔与状态栏提醒数量。修改这些设置不会删除已有的收件箱记录。", "Manage system notification banners on this device, which events notify you, grouping intervals, and whether to show the reminder count. Changing these settings never deletes Inbox items.")
  },
  {
    "id": "agents",
    "icon": "sparkles",
    "name": { zh: "Agent", en: "Agents" },
    "what": [
      topic(["model.accounts"], "用哪个模型", "which model answers"),
      topic(["alphaino."], "AlphainO 怎样回答", "how AlphainO answers"),
      topic(["memory.along", "memory.by-itself"], "Agent 会记住什么", "what agents remember"),
      topic(["model.month-limit"], "每月最多花多少", "what a month may cost"),
      topic(["agent.", "tool.approvals"], "Agent 什么时候可以自己动手", "what agents may do alone")
    ],
    "parts": [
      "model.accounts"
    ],
    "groups": [
      {
        "id": "answers",
        "level": "main",
        "module": "alphaino",
        "name": { zh: "回答与费用", en: "Answers and spending" },
        "says": words("设定 AlphainO 的默认回答详略、长期说明及这台设备的每月费用限额。", "Set AlphainO's default answer length, persistent instructions, and this device's monthly spending limit.")
      },
      {
        "id": "starting",
        "level": "main",
        "module": "agent",
        "name": { zh: "自主权限", en: "Permissions" },
        "parts": [
          {
            "part": "tool.approvals",
            "after": "agent.full-access"
          },
          {
            "part": "agent.rules",
            "after": "agent.full-access"
          }
        ],
        "says": words("控制 Agent 是否可以直接修改笔记与任务，以及具体允许执行的操作规则。", "Control whether agents can edit notes and tasks directly and which actions require approval."),
        "scope": "person"
      },
      { "id": "chat", "level": "advanced", "name": { zh: "对话和记忆", en: "Chat and memory" } },
      advanced("runs", { zh: "运行参数", en: "Run limits" },
        words("配置发送快捷键、单次回答上限、并发数、最长运行时长与外部 Agent 程序路径。", "Configure send shortcuts, per-answer token limits, concurrency, run duration, and external agent paths."), {
          "as": "lines",
          "module": "agent",
          "parts": [
            {
              "part": "tool.programs",
              "after": "agent.program-paths"
            },
            {
              "part": "agent.programs",
              "after": "agent.program-paths"
            }
          ]
        })
    ],
    "tells": "model.accounts",
    "advanced": [
      topic(["alphaino.enter-sends"], "怎样发送", "how a message is sent"),
      topic(["memory.most-along"], "一次提问带上几条记忆", "how many memories accompany a question"),
      topic(["model.longest-answer"], "一次回答多长", "how long an answer may get"),
      topic(["agent.at-once"], "同时运行几个分工子任务", "how many Swarm subtasks run at once"),
      topic(["agent.daily-remote"], "每天接收多少成员请求", "daily requests from members"),
      topic(["agent.minutes"], "最长多久", "how long one may take"),
      topic(["agent.try-again"], "中断后怎么办", "what follows a break"),
      topic(["agent.program-paths", "agent.programs"], "程序在哪里", "where programs are"),
      topic(["tool.programs"], "其他程序", "other programs")
    ],
    "lead": words("管理模型账号、AlphainO 的回答设置与费用限额，以及 Agent 的自主权限和运行限制。API 密钥仅保存在系统钥匙串中，不会写入笔记。", "Manage model accounts, AlphainO's response settings and spending limit, and agent permissions and run limits. API keys stay in your system keychain and are never written to notes.")
  },
  {
    "id": "github",
    "icon": "github",
    "name": { zh: "GitHub", en: "GitHub" },
    "what": [
      topic(["forge."], "Orbit 怎样连接 GitHub", "how Orbit connects to GitHub")
    ],
    "parts": [
      "forge.account"
    ],
    "module": "forge",
    "groups": [
      advanced("connection", { zh: "连接", en: "Connection" },
        words("指定这台设备的连接方式、API 地址及后台检查策略。", "Set the connection source, API address, and background checking behavior for this device."), {
          "as": "lines",
          "scope": "device"
        })
    ],
    "tells": "forge.account",
    "advanced": [
      topic(["forge."], "怎样连接，连到哪个地址", "how to connect, and to which address")
    ],
    "lead": words("配置这台设备连接 GitHub 的方式与 API 地址，用于关联议题、拉取请求及发布内容。访问令牌仅保存在系统钥匙串中。", "Configure how this device connects to GitHub and which API endpoint it uses for issues, pull requests, and publishing. Access tokens are stored only in the system keychain.")
  },
  {
    "id": "identity",
    "icon": "user-round",
    "name": { zh: "身份与设备", en: "Identity and devices" },
    "what": [
      topic(["identity."], "我是谁，哪些设备和 Agent 是我的", "who I am, my devices and my agents")
    ],
    "parts": [
      "identity.overview"
    ],
    "groups": [],
    "tells": "identity.overview",
    "lead": words("查看当前身份、已确认的设备与可调用的 Agent，并管理设备核对码、移除设备或重新初始化这台设备的身份。", "View your identity, confirmed devices, and available agents, and manage verification codes, device removal, or renewing this device's identity.")
  },
  {
    "id": "team",
    "icon": "users-round",
    "when": {
      "workspace": "team"
    },
    "name": { zh: "团队", en: "Team" },
    "what": [
      words("对所有成员都有效的规则和约定，由维护者修改", "rules and arrangements for all members, changed by maintainers")
    ],
    "parts": [
      "config.shared"
    ],
    "groups": [
      {
        "id": "rules",
        "level": "main",
        "module": "access",
        "parts": [
          {
            "part": "access.folders",
            "after": "access.enforce-rules"
          }
        ],
        "scope": "team"
      },
      advanced("team-ways", { zh: "团队约定", en: "Team conventions" },
        words("设置平票拍板人、成员与周报文件夹路径、名单笔记、团队指南和信任密钥。", "Configure the tie-breaker, member and weekly report folders, roster note, team guide, and trust keys."), {
          "as": "lines",
          "parts": [
            {
              "part": "guard.trust",
              "after": "system.guide-note"
            }
          ],
          "scope": "team"
        })
    ],
    "advanced": [
      topic(["metrics.by-member"], "是否显示每位成员的统计", "whether to show statistics by member"),
      topic(["decision.tie-breaker"], "平票", "ties"),
      topic(["identity.member-folder", "identity.weekly-folder"], "文件夹", "folders"),
      topic(["identity.roster-note"], "名单", "the list of members"),
      topic(["system.guide-note"], "指南", "the guide"),
      topic(["guard."], "密钥", "the key")
    ],
    "lead": words("管理面向所有成员生效的文件夹编辑规则、投票平票拍板人与共享目录约定。以下设置由维护者修改并同步至所有成员设备。", "Manage workspace-wide folder edit rules, vote tie-breakers, and shared directory conventions. Maintainers configure these settings for all team members.")
  },
  {
    "id": "maintenance",
    "icon": "wrench",
    "name": { zh: "维护", en: "Maintenance" },
    "what": [
      topic(["property.maintenance"], "整理笔记属性", "tidying note properties"),
      topic(["system.", "store."], "Orbit 版本、记录、存储与本机诊断", "Orbit's version, records, storage and device diagnostics"),
      ...(typeof ORBIT_USAGE === "undefined" || ORBIT_USAGE ? [topic(["telemetry."], "是否发送使用数据", "whether usage data is sent")] : []),
      topic(["forge.maintenance"], "GitHub 本机副本", "GitHub device copies")
    ],
    "parts": [
      "system.state",
      "system.build",
      "store.state",
      "property.maintenance",
      "forge.maintenance"
    ],
    "tells": "system.state",
    "groups": [
      ...(typeof ORBIT_USAGE === "undefined" || ORBIT_USAGE ? [{
        "id": "usage",
        "level": "main",
        "scope": "person",
        "parts": [{ "part": "telemetry.sent", "after": "telemetry.send" }]
      }] as const : []),
      {
        "id": "tools",
        "level": "advanced",
        "parts": [
          {
            "part": "system.log"
          },
          {
            "part": "system.care"
          }
        ]
      }
    ],
    "advanced": [
      {
        "of": [
          "system.log",
          "system.care"
        ],
        "zh": "本机日志与缓存重建",
        "en": "the device log and rebuilding caches"
      }
    ],
    "lead": words("查看 Orbit 的版本状态、存储健康检查与修复工具，并决定是否向开发者发送匿名使用数据。", "Inspect Orbit's version status, storage health checks, and repair tools, and choose whether to send anonymous usage data.")
  }
] as const;

export const PAGES_BY_ID: ReadonlyMap<PageId, Page> = new Map(PAGES.map(page => [page.id, page]));

export function pageById(id: PageId): Page {
  const page = PAGES_BY_ID.get(id);
  if (!page) throw new Error(`Unknown settings page: ${id}`);
  return page;
}
