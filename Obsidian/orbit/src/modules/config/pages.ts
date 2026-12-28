import type { Page, PageId } from "../../contracts/config.ts";

export const PAGES: readonly Page[] = [
  {
    "id": "general",
    "icon": "sliders-horizontal",
    "name": {
      "zh": "通用",
      "en": "General"
    },
    "what": {
      "zh": "Orbit 说什么语言、长什么样子，这个仓库给谁用。",
      "en": "How Orbit speaks and looks, and whom this vault is for."
    },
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
    "advanced": {
      "zh": "状态栏里显示什么，外观由谁决定。",
      "en": "What the status bar shows, and who decides the look."
    }
  },
  {
    "id": "features",
    "icon": "blocks",
    "name": {
      "zh": "功能",
      "en": "Features"
    },
    "what": {
      "zh": "Orbit 能做的事。不用的可以停用，笔记和记录都会留着。",
      "en": "Switch off what you don't use; notes and records stay."
    },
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
    "what": {
      "zh": "这台设备怎样与其他设备保持一致，旧版本在哪里。",
      "en": "How devices stay in step, and earlier versions."
    },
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
    "advanced": {
      "zh": "这台设备上的 Git：检查间隔、分支和程序。",
      "en": "Git on this device: how often it looks, branch and program."
    }
  },
  {
    "id": "files",
    "icon": "folder-tree",
    "name": {
      "zh": "文件",
      "en": "Files"
    },
    "what": {
      "zh": "文件怎样列出，归档放在哪里，Orbit 读取哪些笔记。",
      "en": "How files are listed, and what Orbit reads."
    },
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
    "advanced": {
      "zh": "不显示哪些文件、分区规则、归档和读取的文件夹。",
      "en": "Hidden files, section rules, the archive and what Orbit reads."
    }
  },
  {
    "id": "writing",
    "icon": "pen-line",
    "name": {
      "zh": "写作与导出",
      "en": "Writing and export"
    },
    "what": {
      "zh": "评论、链接卡片、示意图和导出。",
      "en": "Comments, link cards, diagrams and export."
    },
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
    "advanced": {
      "zh": "评论、链接卡片的样子、示意图和 PDF 的 CSS。",
      "en": "Comments, how link cards look, diagrams and CSS for PDFs."
    }
  },
  {
    "id": "notify",
    "icon": "bell",
    "name": {
      "zh": "通知",
      "en": "Notifications"
    },
    "what": {
      "zh": "什么事情通知你，在这台设备上怎样通知。",
      "en": "What you are told about, and how on this device."
    },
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
    "advanced": {
      "zh": "多次修改怎样合成一条通知。",
      "en": "How several edits become one notification."
    }
  },
  {
    "id": "agents",
    "icon": "sparkles",
    "name": {
      "zh": "Agent",
      "en": "Agents"
    },
    "what": {
      "zh": "AlphainO 用哪个模型，怎样回答，什么时候可以自己动手。",
      "en": "Which model, how it answers, what it may do alone."
    },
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
            "part": "agent.rules",
            "after": "agent.full-access"
          }
        ]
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
            "part": "agent.programs",
            "after": "agent.program-paths"
          }
        ]
      }
    ],
    "tells": "model.accounts",
    "advanced": {
      "zh": "同时处理几个请求，最长多久，中断后怎么办。",
      "en": "How many requests at once, how long, and what follows a break."
    }
  },
  {
    "id": "github",
    "icon": "github",
    "name": {
      "zh": "GitHub",
      "en": "GitHub"
    },
    "what": {
      "zh": "用哪个账号查看和发布仓库里的内容。",
      "en": "Which account reads and publishes to repositories."
    },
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
    "advanced": {
      "zh": "怎样连接，连到哪个地址。",
      "en": "How to connect, and to which address."
    }
  },
  {
    "id": "identity",
    "icon": "user-round",
    "name": {
      "zh": "身份与设备",
      "en": "Identity and devices"
    },
    "what": {
      "zh": "我是谁，哪些设备和 Agent 是我的。",
      "en": "Who I am, my devices and my agents."
    },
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
    "what": {
      "zh": "对所有成员都有效的规则和约定，由维护者修改。",
      "en": "Rules and arrangements for all members, changed by maintainers."
    },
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
        }
      }
    ],
    "advanced": {
      "zh": "平票、文件夹、名单、指南和密钥。",
      "en": "Ties, folders, the list of members, the guide and the key."
    }
  },
  {
    "id": "maintenance",
    "icon": "wrench",
    "name": {
      "zh": "维护",
      "en": "Maintenance"
    },
    "what": {
      "zh": "版本、修复和使用数据。",
      "en": "Version, repair and usage data."
    },
    "parts": [
      "system.state"
    ],
    "tells": "system.state",
    "groups": [
      {
        "id": "usage",
        "level": "main",
        "parts": [
          {
            "part": "telemetry.sent",
            "after": "telemetry.send"
          }
        ]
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
