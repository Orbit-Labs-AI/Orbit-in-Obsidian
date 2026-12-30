import type { Page } from "../../contracts/config.ts";
import { advanced, topic, words } from "./page-topics.ts";

export const collaborationPages: readonly Page[] = [
  {
    "id": "agents",
    "icon": "sparkles",
    "name": { zh: "Agent", en: "Agents" },
    "what": [
      topic(["model.accounts"], "模型与账号", "models and accounts"),
      topic(["alphaino."], "AlphainO 的回答方式", "AlphainO’s answer preferences"),
      topic(["memory.along", "memory.by-itself"], "Agent 记忆", "agent memory"),
      topic(["model.month-limit"], "每月费用限额", "monthly spending limits"),
      topic(["agent.", "tool.approvals"], "Agent 自主权限", "agent permissions")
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
        "says": words("设置 AlphainO 的默认回答篇幅、个人说明及这台设备的每月费用限额。", "Set AlphainO’s default answer length, personal instructions and the monthly spending limit for this device.")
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
        "says": words("指定 Agent 可以直接执行的操作，以及修改笔记或任务前需要审批的情形。", "Choose which actions agents can perform directly and when they need approval to edit notes or tasks."),
        "scope": "person"
      },
      { "id": "chat", "level": "advanced", "name": { zh: "对话和记忆", en: "Chat and memory" } },
      advanced("runs", { zh: "运行参数", en: "Run limits" },
        words("设置单次回答的 Token 上限、并行任务数、单次运行时长与外部 Agent 程序路径。", "Set the token limit per answer, concurrent task limit, maximum run duration and paths to external agent programs."), {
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
      topic(["alphaino.enter-sends"], "发送快捷键", "send shortcut"),
      topic(["memory.most-along"], "每次提问附带的记忆数量上限", "limit on memories included per question"),
      topic(["model.longest-answer"], "单次回答 Token 上限", "token limit per answer"),
      topic(["agent.at-once"], "并行 Swarm 子任务数", "concurrent Swarm subtasks"),
      topic(["agent.daily-remote"], "每日异地请求限额", "daily limit on remote requests"),
      topic(["agent.minutes"], "单次运行时长上限", "maximum run duration"),
      topic(["agent.try-again"], "中断后的自动重试", "automatic retries after interruptions"),
      topic(["agent.program-paths", "agent.programs"], "Agent 程序路径", "agent program paths"),
      topic(["tool.programs"], "其他程序", "other programs")
    ],
    "lead": words("管理模型账号、AlphainO 的回答设置与费用限额，以及 Agent 的自主权限和运行限制。API 密钥仅保存在系统钥匙串中，不会写入笔记。", "Manage model accounts, AlphainO's response settings and spending limit, and agent permissions and run limits. API keys stay in your system keychain and are never written to notes.")
  },
  {
    "id": "github",
    "icon": "github",
    "name": { zh: "GitHub", en: "GitHub" },
    "what": [
      topic(["forge."], "GitHub 连接设置", "GitHub connection settings")
    ],
    "parts": [
      "forge.account"
    ],
    "module": "forge",
    "groups": [
      advanced("connection", { zh: "连接", en: "Connection" },
        words("设置这台设备连接 GitHub 的方式、API 地址与自动检查选项。", "Set the connection method, API address and automatic checks for GitHub on this device."), {
          "as": "lines",
          "scope": "device"
        })
    ],
    "tells": "forge.account",
    "advanced": [
      topic(["forge."], "连接方式与服务器地址", "connection method and server address")
    ],
    "lead": words("配置这台设备连接 GitHub 的方式与 API 地址，用于关联议题、拉取请求及发布内容。访问令牌仅保存在系统钥匙串中。", "Configure how this device connects to GitHub and which API endpoint it uses for issues, pull requests, and publishing. Access tokens are stored only in the system keychain.")
  },
  {
    "id": "identity",
    "icon": "user-round",
    "name": { zh: "身份与设备", en: "Identity and devices" },
    "what": [
      topic(["identity."], "当前身份、设备与 Agent", "your identity, devices and agents")
    ],
    "parts": [
      "identity.overview"
    ],
    "groups": [],
    "tells": "identity.overview",
    "lead": words("查看当前身份、已确认的设备与可调用的 Agent。可以在此核对或移除设备，也可以重新初始化这台设备的身份。", "View your identity, confirmed devices and available agents. Verify or remove a device, or reinitialize this device’s identity.")
  },
  {
    "id": "team",
    "icon": "users-round",
    "when": {
      "workspace": "team"
    },
    "name": { zh: "团队", en: "Team" },
    "what": [
      words("团队编辑规则与共享设置", "team editing rules and shared settings")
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
      topic(["metrics.by-member"], "成员统计", "member statistics"),
      topic(["decision.tie-breaker"], "平票处理规则", "tie-breaking rules"),
      topic(["identity.member-folder", "identity.weekly-folder"], "成员与周报文件夹", "member and weekly report folders"),
      topic(["identity.roster-note"], "成员名单", "the member roster"),
      topic(["system.guide-note"], "指南", "the guide"),
      topic(["guard."], "信任密钥", "trust keys")
    ],
    "lead": words("设置文件夹编辑规则、投票平票时的裁决人以及共享文件夹的使用约定。维护者修改后，设置将同步到所有成员的设备。", "Manage folder editing rules, vote tie-breakers and shared folder conventions. Changes made by maintainers sync to all members’ devices.")
  },
];
