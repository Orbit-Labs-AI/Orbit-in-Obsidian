import type { Page, PageId } from "../../contracts/config.ts";
import { collaborationPages } from "./collaboration-pages.ts";
import { advanced, archiveTopics, comments, diagrams, foldersToScan, topic, words } from "./page-topics.ts";

declare const ORBIT_USAGE: unknown;

export const PAGES: readonly Page[] = [
  {
    "id": "general",
    "icon": "sliders-horizontal",
    "name": { zh: "通用", en: "General" },
    "what": [
      topic(["ui.language"], "界面语言", "Orbit's language"),
      topic(["ui.look"], "窗口外观", "window appearance"),
      topic(["identity.workspace"], "空间类型", "workspace type"),
      topic(["layout.text-width-default"], "笔记正文的宽度", "note text width"),
      topic(["task.default-due"], "新任务的默认截止日期", "default due dates for new tasks"),
      topic(["system.guide"], "指南", "the guide")
    ],
    "tells": "identity.workspace",
    "parts": ["identity.workspace"],
    "groups": [
      {
        "id": "basics",
        "level": "main",
        "parts": [{ "part": "ui.look", "after": "ui.language" }]
      },
      { "id": "help", "level": "main", "parts": [{ "part": "system.guide" }] },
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
      topic(["layout.window"], "窗口布局与标签页", "window layout and tabs"),
      topic(["layout.status-bar-entries"], "状态栏条目", "status bar items"),
      topic(["config.keep-own-appearance"], "本机外观", "device appearance"),
      topic(["calendar.holidays"], "法定节假日标记", "public holiday markers"),
      topic(["compose.leave"], "移出内容后原处保留的信息", "information retained after moving content"),
      topic(["metrics.share-writing"], "团队写作统计", "team writing statistics"),
      topic(["system.module-guides"], "模块操作引导", "module guides")
    ],
    "lead": words("设置界面语言、窗口外观、新任务的默认截止日期与正文宽度。这些设置只影响显示和默认值，不会修改笔记内容。", "Set the interface language, window appearance, default due date of new tasks, and note text width. They affect display and defaults only and never change your notes.")
  },
  {
    "id": "features",
    "icon": "blocks",
    "name": { zh: "功能", en: "Features" },
    "what": [
      words("功能模块的启用与停用", "enabled and disabled modules")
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
      topic(["sync.", "obsidian-sync.", "git.backup"], "设备间的同步方式", "device sync methods"),
      topic(["guard.", "sync.state"], "私有文件与批量删除确认", "safeguards for private files and bulk deletions")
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
      topic(["guard.private-sort"], "本机 Git 忽略文件的整理", "local handling of Git-ignored files"),
      topic(["guard."], "批量删除限额", "the mass-deletion limit"),
      topic(["git."], "Git 检查间隔、同步分支与程序路径", "Git check interval, branch and executable path")
    ],
    "lead": words("配置这台设备与其他设备保持同步的方式，以及批量删除时的保护规则。修改这些设置不会影响已保存的笔记。", "Configure how this device stays in sync with your other devices, and the protection rules for mass deletions. Changing these settings does not alter saved notes.")
  },
  {
    "id": "files",
    "icon": "folder-tree",
    "name": { zh: "文件", en: "Files" },
    "what": [
      topic(["split."], "文件列表的样式", "file list layout"),
      topic(["search."], "搜索方式", "search options"),
      ...archiveTopics,
      foldersToScan,
      topic(["property.", "document.write-page-id"], "笔记属性", "note properties")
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
        words("设置文件隐藏规则与分区方式。隐藏文件不会删除或移动文件。", "Set visibility and section rules for the file list. Hiding a file does not delete or move it."), {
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
        words("指定 Orbit 扫描任务和提及的文件夹，并设置归档文件夹与保留期限。", "Choose which folders Orbit scans for tasks and mentions, where to archive notes and how long to keep them."), {
          "scope": "team"
        }),
      advanced("into-notes", { zh: "写入笔记的属性", en: "Note properties" },
        words("选择 Orbit 自动写入笔记的属性。", "Choose which properties Orbit writes to notes automatically."), {
          "scope": "team"
        })
    ],
    "advanced": [
      topic(["split.hidden-", "split.show-"], "隐藏的文件", "hidden files"),
      topic(["split.section-property", "split.default-move-scope", "split.device-rules", "split.keep-history"], "分区规则", "section rules"),
      topic(["split.member-folders"], "成员文件夹", "member folders"),
      foldersToScan,
      ...archiveTopics,
      topic(["property.", "document.write-page-id"], "自动写入笔记的属性", "properties written to notes automatically"),
      topic(["search."], "搜索记录与索引", "search history and indexing")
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
        words("设置页边评论栏的宽度与已解决讨论的显示方式。", "Set the width of the comment margin and the visibility of resolved discussions."), {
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
        words("设置链接卡片的显示位置、尺寸与配色。", "Set the position, size and color scheme of link cards."), {
          "as": "lines",
          "module": "card"
        }),
      advanced("card-x", { zh: "X 帖子卡片的内容", en: "Content of X post cards" },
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
      {
        "id": "templates",
        "level": "advanced",
        "module": "template",
        "scope": "team",
        "name": { zh: "模板", en: "Templates" }
      },
      advanced("export", { zh: "导出", en: "Export" },
        words("为 PDF 导出设置自定义 CSS。样式仅用于导出的文件，不影响编辑器中的显示。", "Set custom CSS for PDF export. These styles apply only to exported files, not to the editor."), {
          "module": "export",
          "scope": "person"
        })
    ],
    "advanced": [
      comments,
      topic(["review.free-properties"], "豁免重审的笔记属性", "note properties exempt from repeat review"),
      topic(["card."], "链接卡片外观", "link card appearance"),
      topic(["cite."], "文献引用", "citations"),
      diagrams,
      topic(["template.for-folders"], "文件夹的默认模板", "default templates for folders"),
      topic(["export."], "PDF 导出样式", "PDF export styles")
    ],
    "lead": words("配置笔记页边评论、链接卡片的样式与缓存策略、示意图主题与缩放，以及 PDF 导出选项。显示与排版设置不会修改笔记正文。", "Configure margin comments, link card appearance and caching, diagram styling and scaling, and PDF export options. Display settings never alter note content.")
  },
  {
    "id": "notify",
    "icon": "bell",
    "name": { zh: "通知", en: "Notifications" },
    "what": [
      topic(["notify.", "calendar.", "forge.pull-news"], "通知的事项与方式", "notification events and delivery methods")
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
        "says": words("选择需要通知的事件类型。是否弹出系统横幅取决于这台设备的横幅设置。", "Choose which events trigger notifications. System banners follow this device’s banner settings."),
        "scope": "person"
      },
      advanced("tuning", { zh: "合并与提醒", en: "Grouping and reminders" },
        words("设置同类通知的合并间隔与免打扰时段。", "Set the grouping interval for similar notifications and choose quiet hours."), {
          "scope": "person"
        })
    ],
    "advanced": [
      topic(["notify.group-minutes", "notify.quiet-hours"], "同类通知的合并间隔与免打扰时段", "notification grouping and quiet hours")
    ],
    "lead": words("管理这台设备的系统通知横幅、需要提醒的事件类型与通知合并间隔。修改这些设置不会删除已有的收件箱记录。", "Manage system notification banners on this device, which events notify you, and how repeated notifications are grouped. Changing these settings never deletes Inbox items.")
  },
  ...collaborationPages,
  {
    "id": "maintenance",
    "icon": "wrench",
    "name": { zh: "维护", en: "Maintenance" },
    "what": [
      topic(["property.maintenance"], "笔记属性整理", "note property maintenance"),
      topic(["lifecycle.care"], "归档与恢复", "archiving and recovery"),
      topic(["system.", "store.", "guard.kept-files"], "Orbit 版本、记录、存储、本机文件副本与诊断", "Orbit's version, records, storage, local file copies and diagnostics"),
      ...(typeof ORBIT_USAGE === "undefined" || ORBIT_USAGE ? [topic(["telemetry."], "使用数据共享", "usage data sharing")] : []),
      topic(["forge.maintenance"], "GitHub 本机副本", "local GitHub copies")
    ],
    "parts": [
      "system.state",
      "system.build",
      "store.state",
      "guard.kept-files",
      "property.maintenance",
      "forge.maintenance"
    ],
    "tells": "system.state",
    "groups": [
      {
        "id": "files",
        "level": "main",
        "name": { zh: "归档、回收站与附件", en: "Archive, trash and attachments" },
        "parts": [{ "part": "lifecycle.care" }]
      },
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
