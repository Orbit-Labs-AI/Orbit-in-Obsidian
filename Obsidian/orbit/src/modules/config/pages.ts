import type { Page, PageId } from "../../contracts/config.ts";

declare const ORBIT_USAGE: unknown;

const archiveList: NonNullable<Page["advanced"]>[number] = {
  "of": [
    "lifecycle.archive-folder",
    "lifecycle.archive-days",
    "lifecycle.attachment-lists"
  ],
  "zh": "归档和附件清单",
  "en": "archives and attachment lists"
};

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
      },
      {
        "of": ["task.default-due"],
        "zh": "新任务的默认截止日期",
        "en": "when new tasks are due"
      },
      {
        "of": [
          "system.guide"
        ],
        "zh": "指南",
        "en": "the guide"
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
        "name": {
          "zh": "窗口",
          "en": "Window"
        },
        "parts": [
          {
            "part": "layout.window",
            "after": "layout.status-bar-entries"
          }
        ]
      },
      {
        "id": "work",
        "level": "advanced",
        "name": {
          "zh": "任务和决策",
          "en": "Tasks and decisions"
        }
      }
    ],
    "advanced": [
      {
        "of": [
          "layout.window"
        ],
        "zh": "窗口布局和标签页",
        "en": "window layout and tabs"
      },
      {
        "of": [
          "layout.status-bar-entries"
        ],
        "zh": "状态栏里不显示什么",
        "en": "what the status bar leaves out"
      },
      {
        "of": [
          "config.keep-own-appearance"
        ],
        "zh": "外观由谁决定",
        "en": "who decides the look"
      },
      {
        "of": [
          "calendar.holidays"
        ],
        "zh": "日历标不标节假日",
        "en": "whether the calendar marks holidays"
      },
      {
        "of": [
          "detail.open-notes"
        ],
        "zh": "从条目打开的笔记用哪个标签页",
        "en": "which tab a note opens in"
      }
    ]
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
    "tells": "config.modules"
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
          "obsidian-sync.",
          "git.backup"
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
        "id": "git",
        "level": "advanced",
        "as": "lines",
        "name": {
          "zh": "这台设备上的 Git",
          "en": "Git on this device"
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
          "git."
        ],
        "zh": "这台设备上 Git 的检查间隔、分支和程序",
        "en": "how often Git looks on this device, its branch and program"
      }
    ]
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
          "search."
        ],
        "zh": "怎样搜索",
        "en": "how to search"
      },
      archiveList,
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
        "module": "split"
      },
      {
        "id": "file-list-more",
        "level": "advanced",
        "module": "split",
        "name": {
          "zh": "文件列表",
          "en": "File list"
        }
      },
      {
        "id": "search",
        "module": "search",
        "level": "main",
        "name": {
          "zh": "搜索",
          "en": "Search"
        }
      },
      {
        "id": "search-more",
        "level": "advanced",
        "module": "search",
        "name": {
          "zh": "搜索记录和索引",
          "en": "Search history and index"
        },
        "parts": [
          {
            "part": "search.index",
            "after": "search.keep-recent"
          }
        ]
      },
      {
        "id": "folders",
        "level": "advanced",
        "name": {
          "zh": "文件夹",
          "en": "Folders"
        }
      },
      {
        "id": "into-notes",
        "level": "advanced",
        "name": {
          "zh": "写进笔记的信息",
          "en": "What Orbit writes into notes"
        }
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
          "split.member-folders"
        ],
        "zh": "成员文件夹",
        "en": "member folders"
      },
      {
        "of": [
          "document.watched-folders",
          "document.excluded-folders"
        ],
        "zh": "读取哪些文件夹",
        "en": "which folders are read"
      },
      archiveList,
      {
        "of": [
          "property.",
          "document.write-page-id"
        ],
        "zh": "写进笔记的内容",
        "en": "what is written into notes"
      },
      {
        "of": [
          "search."
        ],
        "zh": "最近的搜索和索引",
        "en": "recent searches and the index"
      }
    ]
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
          "cite."
        ],
        "zh": "文献引用",
        "en": "citations"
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
      },
      {
        "of": [
          "lint."
        ],
        "zh": "笔记检查",
        "en": "note checks"
      },
      {
        "of": [
          "template."
        ],
        "zh": "模板",
        "en": "templates"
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
        }
      },
      {
        "id": "citations",
        "level": "advanced",
        "module": "cite",
        "name": {
          "zh": "文献引用",
          "en": "Citations"
        }
      },
      {
        "id": "card-look",
        "level": "advanced",
        "as": "lines",
        "module": "card",
        "name": {
          "zh": "链接卡片的样子",
          "en": "How link cards look"
        }
      },
      {
        "id": "card-load",
        "level": "advanced",
        "module": "card",
        "name": {
          "zh": "哪些链接变成卡片，何时更新",
          "en": "Which links become cards, and when they are renewed"
        }
      },
      {
        "id": "diagrams",
        "level": "advanced",
        "module": "diagram",
        "name": {
          "zh": "示意图",
          "en": "Diagrams"
        }
      },
      {
        "id": "export",
        "level": "advanced",
        "module": "export",
        "name": {
          "zh": "导出",
          "en": "Export"
        }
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
        "zh": "链接卡片的样子",
        "en": "how link cards look"
      },
      {
        "of": [
          "cite."
        ],
        "zh": "文献引用",
        "en": "citations"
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
    ]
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
          "calendar.",
          "forge.pull-news"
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
        "level": "main"
      },
      {
        "id": "kinds",
        "level": "main",
        "as": "checks",
        "name": {
          "zh": "有这些事时通知我",
          "en": "Tell me when"
        }
      },
      {
        "id": "tuning",
        "level": "advanced",
        "name": {
          "zh": "合并",
          "en": "Grouping"
        }
      }
    ],
    "advanced": [
      {
        "of": [
          "notify.group-minutes",
          "notify.quiet-hours"
        ],
        "zh": "多次修改怎样合成一条通知，以及免打扰时段",
        "en": "how several edits become one notification, and quiet hours"
      },
      {
        "of": [
          "calendar.reminders-in"
        ],
        "zh": "我的提醒放在哪里",
        "en": "where my reminders stand"
      }
    ]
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
        "of": ["memory.along", "memory.by-itself"],
        "zh": "Agent 会记住什么",
        "en": "what agents remember"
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
          "agent.",
          "tool.approvals"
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
          "zh": "回答",
          "en": "Answers"
        }
      },
      {
        "id": "starting",
        "level": "main",
        "module": "agent",
        "name": {
          "zh": "开始和修改",
          "en": "Starting and changing"
        },
        "parts": [
          {
            "part": "tool.approvals",
            "after": "agent.full-access"
          },
          {
            "part": "agent.rules",
            "after": "agent.full-access"
          }
        ]
      },
      {
        "id": "chat",
        "level": "advanced",
        "name": { "zh": "对话和记忆", "en": "Chat and memory" }
      },
      {
        "id": "runs",
        "level": "advanced",
        "as": "lines",
        "module": "agent",
        "name": {
          "zh": "运行",
          "en": "Runs"
        },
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
        "of": ["memory.most-along"],
        "zh": "一次提问带上几条记忆",
        "en": "how many memories accompany a question"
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
          "agent.daily-remote"
        ],
        "zh": "每天接收多少成员请求",
        "en": "daily requests from members"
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
      },
      {
        "of": [
          "tool.programs"
        ],
        "zh": "其他程序",
        "en": "other programs"
      }
    ]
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
        }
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
    ]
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
    "tells": "identity.overview"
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
        ]
      },
      {
        "id": "team-ways",
        "level": "advanced",
        "as": "lines",
        "name": {
          "zh": "团队的约定",
          "en": "Arrangements of the team"
        },
        "parts": [
          {
            "part": "guard.trust",
            "after": "system.guide-note"
          }
        ]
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
    ]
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
        "zh": "Orbit 版本、记录、存储与本机诊断",
        "en": "Orbit's version, records, storage and device diagnostics"
      },
      ...(typeof ORBIT_USAGE === "undefined" || ORBIT_USAGE ? [{
        "of": ["telemetry."],
        "zh": "是否发送使用数据",
        "en": "whether usage data is sent"
      }] : []),
      {
        "of": ["forge.maintenance"],
        "zh": "GitHub 本机副本",
        "en": "GitHub device copies"
      }
    ],
    "parts": [
      "system.state",
      "system.build",
      "store.state",
      "forge.maintenance"
    ],
    "tells": "system.state",
    "groups": [
      ...(typeof ORBIT_USAGE === "undefined" || ORBIT_USAGE ? [{
        "id": "usage",
        "level": "main",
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
    ]
  }
] as const;

export const PAGES_BY_ID: ReadonlyMap<PageId, Page> = new Map(PAGES.map(page => [page.id, page]));

export function pageById(id: PageId): Page {
  const page = PAGES_BY_ID.get(id);
  if (!page) throw new Error(`Unknown settings page: ${id}`);
  return page;
}
