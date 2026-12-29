import type { Page } from "../../contracts/config.ts";

export const collaborationPages: readonly Page[] = [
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
];
