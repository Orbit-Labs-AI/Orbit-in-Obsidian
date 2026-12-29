import type { Page, PageId } from "../../contracts/config.ts";

declare const ORBIT_USAGE: unknown;

export const PAGES: readonly Page[] = [
  {
    "id": "general",
    "icon": "sliders-horizontal",
    "name": {
      "zh": "通用",
      "en": "General"
    },
    "what": [
      {
        "of": [
          "ui.language"
        ],
        "zh": "界面语言",
        "en": "Orbit's language"
      },
      {
        "of": [
          "ui.look"
        ],
        "zh": "窗口的外观",
        "en": "the look of the window"
      },
      {
        "of": [
          "identity.workspace"
        ],
        "zh": "这个仓库给谁用",
        "en": "whom this vault is for"
      },
      {
        "of": [
          "layout.text-width-default"
        ],
        "zh": "笔记正文的宽度",
        "en": "how wide note text is"
      }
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
          }
        ]
      },
      {
        "id": "window",
        "level": "advanced",
        "name": {
          "zh": "窗口",
          "en": "Window"
        }
      }
    ],
    "advanced": [
      {
        "of": [
          "layout.status-bar-entries"
        ],
        "zh": "状态栏条目",
        "en": "status bar items"
      },
      {
        "of": [
          "config.keep-own-appearance"
        ],
        "zh": "这台设备的外观",
        "en": "this device's own appearance"
      },
      {
        "of": [
          "calendar.holidays"
        ],
        "zh": "法定节假日标记",
        "en": "public holiday markers"
      }
    ],
    "lead": {
      "zh": "设置界面语言、窗口外观、新任务的默认截止日期与正文宽度。这些设置只影响显示和默认值，不会修改笔记内容。",
      "en": "Set the interface language, window appearance, default due date of new tasks, and note text width. They affect display and defaults only and never change your notes."
    }
  },
  {
    "id": "features",
    "icon": "blocks",
    "name": {
      "zh": "功能",
      "en": "Features"
    },
    "what": [
      {
        "zh": "停用功能不会删除笔记和记录",
        "en": "Switch off what you don't use; notes and records stay"
      }
    ],
    "parts": [
      "config.modules"
    ],
    "groups": [],
    "tells": "config.modules",
    "lead": {
      "zh": "按需启用或停用 Orbit 的各个功能模块。停用功能只会隐藏对应的界面和命令，不会删除已有的笔记和记录。",
      "en": "Enable or disable individual Orbit modules as needed. Disabling a module hides its views and commands without deleting existing notes or records."
    }
  },
  {
    "id": "sync",
    "icon": "refresh-cw",
    "name": {
      "zh": "同步与备份",
      "en": "Sync and backup"
    },
    "what": [
      {
        "of": [
          "sync.",
          "obsidian-sync."
        ],
        "zh": "这台设备怎样与其他设备保持一致",
        "en": "how this device stays in step with your others"
      },
      {
        "of": [
          "guard.",
          "sync.state"
        ],
        "zh": "哪些文件保持私有、何时确认删除",
        "en": "which files stay private and when to confirm deletions"
      }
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
      {
        "id": "protection",
        "level": "advanced",
        "name": {
          "zh": "保护规则",
          "en": "Protection"
        },
        "says": {
          "zh": "设置批量删除确认限额及需要保持私有的文件夹规则。",
          "en": "Set the mass-deletion confirmation limit and rules for folders that stay private."
        },
        "scope": "team"
      },
      {
        "id": "git",
        "level": "advanced",
        "as": "lines",
        "name": {
          "zh": "这台设备上的 Git",
          "en": "Git on this device"
        },
        "scope": "device",
        "says": {
          "zh": "配置这台设备的 Git 远程检查间隔、同步分支、程序路径与执行方式。",
          "en": "Configure this device's Git remote check interval, synced branch, executable path, and runner."
        }
      }
    ],
    "advanced": [
      {
        "of": [
          "guard.private-sort"
        ],
        "zh": "是否在这台设备上整理 Git 忽略文件",
        "en": "whether to sort Git-ignored files on this device"
      },
      {
        "of": [
          "guard."
        ],
        "zh": "批量删除限额",
        "en": "the mass-deletion limit"
      },
      {
        "of": [
          "git."
        ],
        "zh": "Git 的检查间隔、分支和程序",
        "en": "how often Git looks, its branch and program"
      }
    ],
    "lead": {
      "zh": "配置这台设备与其他设备保持同步的方式，以及批量删除时的保护规则。修改这些设置不会影响已保存的笔记。",
      "en": "Configure how this device stays in sync with your other devices, and the protection rules for mass deletions. Changing these settings does not alter saved notes."
    }
  },
  {
    "id": "files",
    "icon": "folder-tree",
    "name": {
      "zh": "文件",
      "en": "Files"
    },
    "what": [
      {
        "of": [
          "split."
        ],
        "zh": "文件怎样列出",
        "en": "how files are listed"
      },
      {
        "of": [
          "lifecycle.archive-folder",
          "lifecycle.archive-days",
          "lifecycle.attachment-lists"
        ],
        "zh": "归档和附件清单",
        "en": "archives and attachment lists"
      },
      {
        "of": [
          "document.",
          "property."
        ],
        "zh": "Orbit 读取和写入什么",
        "en": "what Orbit reads and writes"
      }
    ],
    "tells": "split.layout",
    "groups": [
      {
        "id": "file-list",
        "level": "main",
        "module": "split",
        "scope": "device"
      },
      {
        "id": "file-list-more",
        "level": "advanced",
        "module": "split",
        "name": {
          "zh": "文件列表与分区",
          "en": "File list and sections"
        },
        "says": {
          "zh": "控制隐藏文件后缀、点开头隐藏项与分区规则，仅影响文件在列表中的显示方式。",
          "en": "Control hidden extensions, dot-prefixed items, and section rules; affects how files are listed only."
        }
      },
      {
        "id": "folders",
        "level": "advanced",
        "name": {
          "zh": "文件夹",
          "en": "Folders"
        },
        "says": {
          "zh": "指定 Orbit 扫描任务和提及的目录范围，以及归档笔记的存放位置和保留期限。",
          "en": "Choose which folders Orbit scans for tasks and mentions, and where archived notes are stored and retained."
        },
        "scope": "team"
      },
      {
        "id": "into-notes",
        "level": "advanced",
        "name": {
          "zh": "写入笔记的属性",
          "en": "Note properties"
        },
        "says": {
          "zh": "控制 Orbit 自动写入笔记属性的信息；停用后不影响其他功能。",
          "en": "Control which properties Orbit writes into notes; disabling them leaves all other features working."
        },
        "scope": "team"
      }
    ],
    "advanced": [
      {
        "of": [
          "split.hidden-",
          "split.show-hidden"
        ],
        "zh": "不显示哪些文件",
        "en": "which files stay hidden"
      },
      {
        "of": [
          "split.section-property",
          "split.default-move-scope",
          "split.device-rules",
          "split.keep-history"
        ],
        "zh": "分区规则",
        "en": "section rules"
      },
      {
        "of": [
          "document.watched-folders",
          "document.excluded-folders"
        ],
        "zh": "读取哪些文件夹",
        "en": "which folders are read"
      },
      {
        "of": [
          "lifecycle.archive-folder",
          "lifecycle.archive-days",
          "lifecycle.attachment-lists"
        ],
        "zh": "归档和附件清单",
        "en": "archives and attachment lists"
      },
      {
        "of": [
          "property.",
          "document.write-page-id"
        ],
        "zh": "写进笔记的内容",
        "en": "what is written into notes"
      }
    ],
    "lead": {
      "zh": "配置文件列表的分栏与隐藏规则、扫描与归档文件夹，以及写入笔记的属性。更改列表或显示规则不会移动或删除实际文件。",
      "en": "Configure file list panes and visibility rules, scanned and archive folders, and properties written into notes. Changing list or visibility rules never moves or deletes files."
    }
  },
  {
    "id": "writing",
    "icon": "pen-line",
    "name": {
      "zh": "写作与导出",
      "en": "Writing and export"
    },
    "what": [
      {
        "of": [
          "comment."
        ],
        "zh": "评论",
        "en": "comments"
      },
      {
        "of": [
          "card."
        ],
        "zh": "链接卡片",
        "en": "link cards"
      },
      {
        "of": [
          "diagram."
        ],
        "zh": "示意图",
        "en": "diagrams"
      },
      {
        "of": [
          "export."
        ],
        "zh": "导出",
        "en": "export"
      }
    ],
    "groups": [
      {
        "id": "everyday",
        "level": "main"
      },
      {
        "id": "comments",
        "level": "advanced",
        "module": "comment",
        "name": {
          "zh": "评论",
          "en": "Comments"
        },
        "says": {
          "zh": "调整页边评论的自动收起方式、宽度及已解决讨论的显示。",
          "en": "Adjust how margin comments collapse, how wide the margin is, and whether resolved threads appear."
        },
        "scope": "device"
      },
      {
        "id": "card-look",
        "level": "advanced",
        "as": "lines",
        "module": "card",
        "name": {
          "zh": "链接卡片外观",
          "en": "Link card appearance"
        },
        "says": {
          "zh": "设置链接卡片的显示视图、尺寸、配色以及 X 帖子的展示内容。",
          "en": "Set where link cards appear, their size and color scheme, and what X post cards show."
        }
      },
      {
        "id": "card-load",
        "level": "advanced",
        "module": "card",
        "name": {
          "zh": "链接卡片加载与缓存",
          "en": "Link card loading and cache"
        },
        "says": {
          "zh": "控制哪些链接转为卡片，以及这台设备的缓存刷新间隔和离线保存上限。",
          "en": "Choose which links become cards, and set this device's refresh interval and offline cache limit."
        }
      },
      {
        "id": "diagrams",
        "level": "advanced",
        "module": "diagram",
        "name": {
          "zh": "示意图",
          "en": "Diagrams"
        },
        "says": {
          "zh": "设置笔记中 Mermaid 与 Orbit 示意图的配色、宽度缩放和全尺寸按钮。",
          "en": "Configure the color theme, width scaling, and full-size button for Mermaid and Orbit diagrams."
        },
        "scope": "person"
      },
      {
        "id": "export",
        "level": "advanced",
        "module": "export",
        "name": {
          "zh": "导出",
          "en": "Export"
        },
        "says": {
          "zh": "为导出为 PDF 添加自定义 CSS，不影响编辑器内的显示。",
          "en": "Add custom CSS applied only when exporting to PDF, leaving the editor unchanged."
        },
        "scope": "person"
      }
    ],
    "advanced": [
      {
        "of": [
          "comment."
        ],
        "zh": "评论",
        "en": "comments"
      },
      {
        "of": [
          "card."
        ],
        "zh": "链接卡片外观",
        "en": "link card appearance"
      },
      {
        "of": [
          "diagram."
        ],
        "zh": "示意图",
        "en": "diagrams"
      },
      {
        "of": [
          "export."
        ],
        "zh": "PDF 的 CSS",
        "en": "CSS for PDFs"
      }
    ],
    "lead": {
      "zh": "配置笔记页边评论、链接卡片的样式与缓存策略、示意图主题与缩放，以及 PDF 导出选项。显示与排版设置不会修改笔记正文。",
      "en": "Configure margin comments, link card appearance and caching, diagram styling and scaling, and PDF export options. Display settings never alter note content."
    }
  },
  {
    "id": "notify",
    "icon": "bell",
    "name": {
      "zh": "通知",
      "en": "Notifications"
    },
    "what": [
      {
        "of": [
          "notify.",
          "calendar."
        ],
        "zh": "什么事情通知你，在这台设备上怎样通知",
        "en": "what you are told about, and how on this device"
      }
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
        "name": {
          "zh": "通知事件",
          "en": "Notification events"
        },
        "says": {
          "zh": "选择需要发送通知的事件类型；启用后会在收件箱和系统横幅中提醒。",
          "en": "Choose which events trigger notifications in your Inbox and system banners."
        },
        "scope": "person"
      },
      {
        "id": "tuning",
        "level": "advanced",
        "name": {
          "zh": "合并与提醒",
          "en": "Grouping and reminders"
        },
        "says": {
          "zh": "调整同类通知的合并时间窗口、免打扰时段以及到期提醒的处理位置。",
          "en": "Configure how repeated notifications are grouped, quiet hours, and where due reminders are handled."
        },
        "scope": "person"
      }
    ],
    "advanced": [
      {
        "of": [
          "notify.group-minutes"
        ],
        "zh": "多次修改怎样合成一条通知",
        "en": "how several edits become one notification"
      },
      {
        "of": [
          "calendar.reminders-in"
        ],
        "zh": "我的提醒放在哪里",
        "en": "where my reminders stand"
      }
    ],
    "lead": {
      "zh": "管理这台设备的系统通知横幅、需要提醒的事件类型、通知合并间隔与提醒处理位置。修改这些设置不会删除已有的收件箱记录。",
      "en": "Manage system notification banners on this device, which events notify you, grouping intervals, and where reminders appear. Changing these settings never deletes Inbox items."
    }
  },
  {
    "id": "agents",
    "icon": "sparkles",
    "name": {
      "zh": "Agent",
      "en": "Agents"
    },
    "what": [
      {
        "of": [
          "model.accounts"
        ],
        "zh": "用哪个模型",
        "en": "which model answers"
      },
      {
        "of": [
          "alphaino."
        ],
        "zh": "AlphainO 怎样回答",
        "en": "how AlphainO answers"
      },
      {
        "of": [
          "model.month-limit"
        ],
        "zh": "每月最多花多少",
        "en": "what a month may cost"
      },
      {
        "of": [
          "agent."
        ],
        "zh": "Agent 什么时候可以自己动手",
        "en": "what agents may do alone"
      }
    ],
    "parts": [
      "model.accounts"
    ],
    "groups": [
      {
        "id": "answers",
        "level": "main",
        "module": "alphaino",
        "name": {
          "zh": "回答与费用",
          "en": "Answers and spending"
        },
        "says": {
          "zh": "设定 AlphainO 的默认回答详略、长期说明及这台设备的每月费用限额。",
          "en": "Set AlphainO's default answer length, persistent instructions, and this device's monthly spending limit."
        }
      },
      {
        "id": "starting",
        "level": "main",
        "module": "agent",
        "name": {
          "zh": "自主权限",
          "en": "Permissions"
        },
        "parts": [
          {
            "part": "agent.rules",
            "after": "agent.full-access"
          }
        ],
        "says": {
          "zh": "控制 Agent 是否可以直接修改笔记与任务，以及具体允许执行的操作规则。",
          "en": "Control whether agents can edit notes and tasks directly and which actions require approval."
        },
        "scope": "person"
      },
      {
        "id": "runs",
        "level": "advanced",
        "as": "lines",
        "module": "agent",
        "name": {
          "zh": "运行参数",
          "en": "Run limits"
        },
        "parts": [
          {
            "part": "agent.programs",
            "after": "agent.program-paths"
          }
        ],
        "says": {
          "zh": "配置发送快捷键、单次回答上限、并发数、最长运行时长与外部 Agent 程序路径。",
          "en": "Configure send shortcuts, per-answer token limits, concurrency, run duration, and external agent paths."
        }
      }
    ],
    "tells": "model.accounts",
    "advanced": [
      {
        "of": [
          "alphaino.enter-sends"
        ],
        "zh": "怎样发送",
        "en": "how a message is sent"
      },
      {
        "of": [
          "model.longest-answer"
        ],
        "zh": "一次回答多长",
        "en": "how long an answer may get"
      },
      {
        "of": [
          "agent.at-once"
        ],
        "zh": "同时处理几个请求",
        "en": "how many requests run at once"
      },
      {
        "of": [
          "agent.minutes"
        ],
        "zh": "最长多久",
        "en": "how long one may take"
      },
      {
        "of": [
          "agent.try-again"
        ],
        "zh": "中断后怎么办",
        "en": "what follows a break"
      },
      {
        "of": [
          "agent.program-paths",
          "agent.programs"
        ],
        "zh": "程序在哪里",
        "en": "where programs are"
      }
    ],
    "lead": {
      "zh": "管理模型账号、AlphainO 的回答设置与费用限额，以及 Agent 的自主权限和运行限制。API 密钥仅保存在系统钥匙串中，不会写入笔记。",
      "en": "Manage model accounts, AlphainO's response settings and spending limit, and agent permissions and run limits. API keys stay in your system keychain and are never written to notes."
    }
  },
  {
    "id": "github",
    "icon": "github",
    "name": {
      "zh": "GitHub",
      "en": "GitHub"
    },
    "what": [
      {
        "of": [
          "forge."
        ],
        "zh": "Orbit 怎样连接 GitHub",
        "en": "how Orbit connects to GitHub"
      }
    ],
    "parts": [
      "forge.account"
    ],
    "module": "forge",
    "groups": [
      {
        "id": "connection",
        "level": "advanced",
        "as": "lines",
        "name": {
          "zh": "连接",
          "en": "Connection"
        },
        "says": {
          "zh": "指定这台设备的连接方式、API 地址及后台检查策略。",
          "en": "Set the connection source, API address, and background checking behavior for this device."
        },
        "scope": "device"
      }
    ],
    "tells": "forge.account",
    "advanced": [
      {
        "of": [
          "forge."
        ],
        "zh": "怎样连接，连到哪个地址",
        "en": "how to connect, and to which address"
      }
    ],
    "lead": {
      "zh": "配置这台设备连接 GitHub 的方式与 API 地址，用于关联议题、拉取请求及发布内容。访问令牌仅保存在系统钥匙串中。",
      "en": "Configure how this device connects to GitHub and which API endpoint it uses for issues, pull requests, and publishing. Access tokens are stored only in the system keychain."
    }
  },
  {
    "id": "identity",
    "icon": "user-round",
    "name": {
      "zh": "身份与设备",
      "en": "Identity and devices"
    },
    "what": [
      {
        "of": [
          "identity."
        ],
        "zh": "我是谁，哪些设备和 Agent 是我的",
        "en": "who I am, my devices and my agents"
      }
    ],
    "parts": [
      "identity.overview"
    ],
    "groups": [],
    "tells": "identity.overview",
    "lead": {
      "zh": "查看当前身份、已确认的设备与可调用的 Agent，并管理设备核对码、移除设备或重新初始化这台设备的身份。",
      "en": "View your identity, confirmed devices, and available agents, and manage verification codes, device removal, or renewing this device's identity."
    }
  },
  {
    "id": "team",
    "icon": "users-round",
    "when": {
      "workspace": "team"
    },
    "name": {
      "zh": "团队",
      "en": "Team"
    },
    "what": [
      {
        "zh": "对所有成员都有效的规则和约定，由维护者修改",
        "en": "rules and arrangements for all members, changed by maintainers"
      }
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
      {
        "id": "team-ways",
        "level": "advanced",
        "as": "lines",
        "name": {
          "zh": "团队约定",
          "en": "Team conventions"
        },
        "parts": [
          {
            "part": "guard.trust",
            "after": "system.guide-note"
          }
        ],
        "says": {
          "zh": "设置平票拍板人、成员与周报文件夹路径、名单笔记、团队指南和信任密钥。",
          "en": "Configure the tie-breaker, member and weekly report folders, roster note, team guide, and trust keys."
        },
        "scope": "team"
      }
    ],
    "advanced": [
      {
        "of": [
          "decision.tie-breaker"
        ],
        "zh": "平票",
        "en": "ties"
      },
      {
        "of": [
          "identity.member-folder",
          "identity.weekly-folder"
        ],
        "zh": "文件夹",
        "en": "folders"
      },
      {
        "of": [
          "identity.roster-note"
        ],
        "zh": "名单",
        "en": "the list of members"
      },
      {
        "of": [
          "system.guide-note"
        ],
        "zh": "指南",
        "en": "the guide"
      },
      {
        "of": [
          "guard."
        ],
        "zh": "密钥",
        "en": "the key"
      }
    ],
    "lead": {
      "zh": "管理面向所有成员生效的文件夹编辑规则、投票平票拍板人与共享目录约定。以下设置由维护者修改并同步至所有成员设备。",
      "en": "Manage workspace-wide folder edit rules, vote tie-breakers, and shared directory conventions. Maintainers configure these settings for all team members."
    }
  },
  {
    "id": "maintenance",
    "icon": "wrench",
    "name": {
      "zh": "维护",
      "en": "Maintenance"
    },
    "what": [
      {
        "of": [
          "system.",
          "store."
        ],
        "zh": "Orbit 的版本、存储和修复",
        "en": "Orbit's version, store and repair"
      },
      ...(typeof ORBIT_USAGE === "undefined" || ORBIT_USAGE ? [{
        "of": [
          "telemetry."
        ],
        "zh": "是否发送使用数据",
        "en": "whether usage data is sent"
      }] : [])
    ],
    "parts": [
      "system.state",
      "store.state"
    ],
    "tells": "system.state",
    "groups": [
      ...(typeof ORBIT_USAGE === "undefined" || ORBIT_USAGE ? [{
        "id": "usage",
        "level": "main",
        "parts": [
          {
            "part": "telemetry.sent",
            "after": "telemetry.send"
          }
        ],
        "scope": "person"
      }] as const : [])
    ],
    "lead": {
      "zh": "查看 Orbit 的版本状态、存储健康检查与修复工具，并决定是否向开发者发送匿名使用数据。",
      "en": "Inspect Orbit's version status, storage health checks, and repair tools, and choose whether to send anonymous usage data."
    }
  }
] as const;

export const PAGES_BY_ID: ReadonlyMap<PageId, Page> = new Map(PAGES.map(page => [page.id, page]));

export function pageById(id: PageId): Page {
  const page = PAGES_BY_ID.get(id);
  if (!page) throw new Error(`Unknown settings page: ${id}`);
  return page;
}
