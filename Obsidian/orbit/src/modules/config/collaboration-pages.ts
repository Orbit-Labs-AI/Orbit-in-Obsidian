import type { Page } from "../../contracts/config.ts";
import { advanced, topic, words } from "./page-topics.ts";

export const collaborationPages: readonly Page[] = [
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
      topic(["agent.at-once"], "同时运行几个 Swarm 子任务", "how many Swarm subtasks run at once"),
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
      "guard.team-protection",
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
];
