import fs from "node:fs";
import path from "node:path";

import { createBuildHost, createStandaloneSandbox, collectDiskFiles } from "./env.mjs";
import { TEAM_MEMBERS, BUILD_META, buildLargeSpecNote, buildRosterNote } from "./fixtures-data.mjs";
import { readTeamStore } from "./read-team.mjs";

const FENCE = "```";

const FIXED_IDS = Object.freeze({
  taskOpen: "30000000-0000-4000-8000-000000000001",
  taskChild: "30000000-0000-4000-8000-000000000002",
  taskDone: "30000000-0000-4000-8000-000000000003",
  taskRolled: "30000000-0000-4000-8000-000000000004",
  taskMaya: "30000000-0000-4000-8000-000000000005",
  taskChenmo: "30000000-0000-4000-8000-000000000006",
  taskSingleNote: "30000000-0000-4000-8000-000000000007",
  decisionOpen: "40000000-0000-4000-8000-000000000001",
  decisionPacked: "40000000-0000-4000-8000-000000000002",
  decisionArchived: "40000000-0000-4000-8000-000000000003",
  decisionTiebreak: "40000000-0000-4000-8000-000000000004",
  commentOpenRoot: "50000000-0000-4000-8000-000000000001",
  commentOpenReply1: "50000000-0000-4000-8000-000000000002",
  commentOpenReplyAgent: "50000000-0000-4000-8000-000000000003",
  commentPackedRoot: "50000000-0000-4000-8000-000000000004",
  commentPackedReply: "50000000-0000-4000-8000-000000000005",
  commentPurged: "50000000-0000-4000-8000-000000000006",
  commentAdminTarget: "50000000-0000-4000-8000-000000000007",
  commentOnDecision: "50000000-0000-4000-8000-000000000008",
  viewMain: "60000000-0000-4000-8000-000000000001",
  noticeUnread: "70000000-0000-4000-8000-000000000001",
  noticeRead: "70000000-0000-4000-8000-000000000002",
  noticeAgent: "70000000-0000-4000-8000-000000000003",
  noticeExpired: "70000000-0000-4000-8000-000000000004",
  noticeWithdrawn: "70000000-0000-4000-8000-000000000005",
  pubMain: "71000000-0000-4000-8000-000000000001",
  canvasMain: "72000000-0000-4000-8000-000000000001",
  conflictMain: "73000000-0000-4000-8000-000000000001",
  lifeArchiveOp: "74000000-0000-4000-8000-000000000001",
  lifeDeleteOp: "74000000-0000-4000-8000-000000000002",
  lifeRestoreOp: "74000000-0000-4000-8000-000000000003",
  lifePartialOp: "74000000-0000-4000-8000-000000000004",
  docIdMain: "75000000-0000-4000-8000-000000000001",
  docIdRenamed: "75000000-0000-4000-8000-000000000002",
  docIdArchived: "75000000-0000-4000-8000-000000000003",
  docIdDeleted: "75000000-0000-4000-8000-000000000004",
  docIdRestored: "75000000-0000-4000-8000-000000000005",
  docIdPartial: "75000000-0000-4000-8000-000000000006",
  memberTokenLinwei: "76000000-0000-4000-8000-000000000001",
  memberTokenMaya: "76000000-0000-4000-8000-000000000002",
  memberTokenChenmo: "76000000-0000-4000-8000-000000000003",
});

const MEMBER_TOKENS = Object.freeze({
  linwei: FIXED_IDS.memberTokenLinwei,
  mayabrooks: FIXED_IDS.memberTokenMaya,
  chenmo: FIXED_IDS.memberTokenChenmo,
});

function hasFile(root, rel) {
  return fs.existsSync(path.resolve(root, rel));
}

async function ensureDir(adapter, folder) {
  const parts = String(folder || "").split("/").filter(Boolean);
  let cur = "";
  for (const part of parts) {
    cur = cur ? `${cur}/${part}` : part;
    if (!(await adapter.exists(cur))) await adapter.mkdir(cur);
  }
}

async function writeText(adapter, filePath, text) {
  const slash = filePath.lastIndexOf("/");
  if (slash > 0) await ensureDir(adapter, filePath.slice(0, slash));
  await adapter.write(filePath, text);
}

async function writeJson(adapter, filePath, value) {
  await writeText(adapter, filePath, `${JSON.stringify(value, null, 2)}\n`);
}

function decisionBlockText(id, title, options) {
  return [
    `${FENCE}orbit-decision`,
    `id: ${id}`,
    `title: ${title}`,
    "options:",
    ...options.map(opt => `  - ${opt.id}: ${opt.label}`),
    FENCE,
  ].join("\n");
}

function makePlanNoteBefore() {
  return [
    "---",
    "added: 2026-08-18",
    "updated: 2026-09-12",
    "Author:",
    "  - linwei",
    "  - mayabrooks",
    "Owner: linwei",
    "Agent:",
    "  - Orbit Agent/Synthetic-Pro",
    "Reviewer:",
    "  - chenmo",
    "Types:",
    "  - Plan",
    "  - Design",
    "---",
    "# 季度方案：统一存储与跨端协作 🧭",
    "",
    "本段落是评论锚点的原始位置：跨端同步必须保证离线写入与因果折叠不丢数据。",
    "",
    "第二段用于已解决评论的打包测试：旧版日志在归档七天后应进入稳定分片包。",
    "",
    "- [ ] 核对数据迁移方案 @mayabrooks 📅 2026-09-25",
    "- [x] 确认表情符号与中文编码 🚀 @chenmo",
    "",
    decisionBlockText(FIXED_IDS.decisionOpen, "统一存储文件夹命名策略", [
      { id: "keep-existing", label: "保留既有目录，新建库统一用 Orbit" },
      { id: "rename-all", label: "全部迁移改名" },
    ]),
    "",
  ].join("\n");
}

function makePlanNoteAfter() {
  return makePlanNoteBefore().replace(
    "# 季度方案：统一存储与跨端协作 🧭\n\n",
    "# 季度方案：统一存储与跨端协作 🧭\n\n> 新增导语：本段落插入在首段之前，用于让第一条评论的原文偏移发生位移，验证锚点追踪与位置提示。\n\n",
  );
}

function makeSingleTaskNote() {
  return [
    "---",
    "Owner: mayabrooks",
    "orbit_kind: task",
    `orbit_id: ${FIXED_IDS.taskSingleNote}`,
    "orbit_status: todo",
    "orbit_priority: medium",
    "orbit_due: 2026-09-28",
    "orbit_assignees:",
    "  - mayabrooks",
    "---",
    "# 早期单文件任务：整理同步诊断样例",
    "",
    `- [ ] 早期单文件任务：整理同步诊断样例 ^orbit-${FIXED_IDS.taskSingleNote}`,
    "",
    "这是一条早期的单文件任务记录（records/tasks/<uuid>.md），用于验证向后兼容读取。",
    "",
  ].join("\n");
}

function makeDecisionRefNote(id, title, summary) {
  return [
    "---",
    "Owner: linwei",
    "orbit_kind: decision",
    `orbit_decision: ${id}`,
    "---",
    "# Decision proposal",
    "",
    `## ${title}`,
    "",
    summary,
    "",
  ].join("\n");
}

export async function buildTeamStore({ name, obsidianRoot, peerObsidianRoot = null }) {
  const meta = BUILD_META[name];
  if (!meta) throw new Error(`Unknown team store build: ${name}`);
  const isMixed = Boolean(peerObsidianRoot);
  const startTime = "2026-08-18T09:00:00.000Z";
  const env = createBuildHost({ obsidianRoot, now: startTime, seed: meta.seed, appId: `orbit-${name}` });
  const { host, clock, disk, ids, requireFromBuild } = env;
  const peer = isMixed ? createStandaloneSandbox({ obsidianRoot: peerObsidianRoot, host, ids }) : null;
  const reqPrimary = rel => requireFromBuild(rel);
  const reqPeer = rel => (peer ? peer.requireFromBuild(rel) : requireFromBuild(rel));

  try {
    const storeLayout = reqPrimary("orbit-core/collab/store-layout.js");
    storeLayout.setStoreRoot("Collaboration");
    storeLayout.setLayout(2);
    if (peer) {
      const peerLayout = reqPeer("orbit-core/collab/store-layout.js");
      peerLayout.setStoreRoot("Collaboration");
      peerLayout.setLayout(2);
    }

    const { adapter } = host.vault;
    const { storeReadme } = reqPrimary("orbit-collab-core/store-pages.js");
    const { catalogText } = reqPrimary("orbit-collab-core/store-catalog.js");
    const { DEFAULT_SCOPE, validateScope, digest } = reqPrimary("orbit-core/collab/markdown.js");
    const { validateTeam, validateDevice, DECISION_FORMAT } = reqPrimary("orbit-core/collab/core-constants.js");
    const { appendTask, updatePersonalTask, rolledTaskPath } = reqPrimary("orbit-core/collab/personal-tasks.js");
    const { captureAnchor } = reqPrimary("orbit-core/collab/comment-anchor.js");
    const { makeHint, hintPath } = reqPrimary("orbit-collab-core/anchor-hints.js");
    const { createNotice, createAddresses } = reqPrimary("orbit-core/collab/notices.js");
    const { parseIdentities } = reqPrimary("orbit-core/collab/identities.js");
    const { validRelease } = reqPrimary("orbit-notify/src/releases.js");
    const { createPublication } = reqPrimary("orbit-projects/src/publications.js");
    const { canvasData } = reqPrimary("orbit-collab-core/canvas.js");
    const { ReplicatedState } = reqPrimary("orbit-core/storage/account-state.js");
    const { HistoryStore, PACK_LIMITS } = reqPrimary("orbit-collab-core/history-store.js");
    const { recordId: docRecordId, recordText: docRecordText } = reqPrimary("orbit-collab-core/document-lifecycle.js");
    const { serialize: serializeBoardLayout, fileName: boardFileName } = reqPrimary("orbit-collab-core/board-layout.js");
    const { DeliveryStore } = reqPrimary("orbit-notify/src/delivery-store.js");
    const { sinkOf, createLogger, fileWriter } = reqPrimary("orbit-core/runtime/diagnostics.js");
    const splitHistory = reqPrimary("orbit-core/split-explorer/history.js");
    const lifeMod = hasFile(obsidianRoot, "orbit-collab-core/lifecycle-records.js")
      ? reqPrimary("orbit-collab-core/lifecycle-records.js")
      : reqPrimary("orbit-collab-core/lifecycle-service.js");

    await writeJson(adapter, "Collaboration/store.json", {
      schema: 1,
      layout: 2,
      movedBy: "linwei",
      movedAt: "2026-08-18T09:00:00.000Z",
    });
    await writeText(adapter, "Collaboration/README.md", storeReadme(2));
    await writeText(adapter, "Collaboration/catalog.json", catalogText(2));

    const scopeObj = validateScope({
      ...DEFAULT_SCOPE,
      rosterSource: "Team/成员名册.md",
      watchedFolders: [""],
    });
    await writeJson(adapter, "Collaboration/team/scope.json", scopeObj);

    const teamSettings = {
      schema: 1,
      tieBreaker: "linwei",
      decisionFormat: DECISION_FORMAT,
      decisionFormatBy: "linwei",
      decisionFormatAt: "2026-08-18T09:00:00.000Z",
      changedBy: "linwei",
      changedAt: "2026-08-18T09:00:00.000Z",
    };
    validateTeam(teamSettings);
    await writeJson(adapter, "Collaboration/team/team.json", teamSettings);

    const rosterRaw = buildRosterNote();
    await writeText(adapter, "Team/成员名册.md", rosterRaw);
    await writeJson(adapter, "Collaboration/team/members.json", {
      schema: 1,
      source: "Team/成员名册.md",
      sourceHash: digest(rosterRaw),
      members: [...TEAM_MEMBERS]
        .sort((a, b) => a.login.localeCompare(b.login))
        .map(m => ({ id: m.login, label: m.login, source: "roster" })),
    });

    for (const member of TEAM_MEMBERS) {
      const token = MEMBER_TOKENS[member.login];
      await writeJson(adapter, `Collaboration/team/folders/${member.login}.json`, {
        schema: 1,
        login: member.login,
        token,
        folders: {
          member: { path: member.folder },
          weekly: { path: member.weeklyFolder },
        },
      });
      await writeJson(adapter, `${member.folder}/orbit-member-folder.json`, {
        schema: 1,
        login: member.login,
        token,
        kind: "member",
      });
      await writeJson(adapter, `${member.weeklyFolder}/orbit-member-folder.json`, {
        schema: 1,
        login: member.login,
        token,
        kind: "weekly",
      });
    }

    const planBefore = makePlanNoteBefore();
    await writeText(adapter, "Docs/季度方案.md", planBefore);
    await writeText(adapter, "Docs/长文档规格.md", buildLargeSpecNote());
    await writeText(adapter, "Docs/公开手册.md", "---\nOwner: linwei\n---\n# 公开协作手册 📖\n\n面向外部同步发布的合成手册内容。\n");
    await writeText(adapter, "Docs/同步冲突页.md", "---\nOwner: mayabrooks\n---\n# 同步冲突样例页\n\n本地保留版本：按设备分文件追加写入。\n");
    await writeText(adapter, "Docs/原名页面.md", "---\nOwner: chenmo\n---\n# 更名并移动后的页面\n\n最初位于 Drafts/草稿.md，先移至 Docs/原名页面.md，再更名为当前路径。\n");
    await writeText(adapter, "Archive/2026-09-12-归档/Docs/已归档页面.md", "---\nOwner: linwei\n---\n# 已归档页面\n\n该页面已通过生命周期操作归档。\n");
    await writeText(adapter, "Docs/已恢复页面.md", "---\nOwner: mayabrooks\n---\n# 已恢复页面\n\n该页面曾被删除，随后通过恢复操作放回原位。\n");
    await writeText(adapter, "Docs/半途中断页面.md", "---\nOwner: linwei\n---\n# 半途中断页面\n\n该页面的归档操作在完成部分步骤后中断，状态停留在 partial。\n");
    await writeText(adapter, `Collaboration/records/tasks/${FIXED_IDS.taskSingleNote}.md`, makeSingleTaskNote());
    await writeText(adapter, "Attachments/架构简图.svg", "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"120\" height=\"40\"><text x=\"8\" y=\"24\">Orbit</text></svg>\n");
    await writeJson(adapter, "Attachments/清单.json", {
      schema: 1,
      updatedAt: "2026-09-12T10:00:00.000Z",
      items: [{ path: "Attachments/架构简图.svg", linkedFrom: ["Docs/季度方案.md"] }],
    });
    await writeText(adapter, ".split-explorer", "Docs/ : shared\nArchive/ : archive\n");
    const { parseSync } = reqPrimary("orbit-sync/src/config-policy.js");
    const { serializeAccess } = reqPrimary("orbit-core/collab/access.js");
    const syncConfig = {
      schema: 1,
      maintainers: ["linwei"],
      plugins: {
        "orbit-identity": { policy: "keys", keys: ["memberRoot", "weeklyFolder"], local: [], defaults: {} },
        "orbit-board": { policy: "keys", keys: ["layout"], local: [], defaults: {} },
      },
      startup: [],
    };
    const syncText = `${JSON.stringify(syncConfig, null, 2)}\n`;
    const checkedSync = parseSync(syncText);
    if (checkedSync.error) throw new Error(`Invalid sync.json: ${checkedSync.error} ${checkedSync.detail || ""}`);
    await writeText(adapter, "Tools/obsidian/sync.json", syncText);
    await writeText(adapter, "Tools/obsidian/access.json", serializeAccess({
      enforce: true,
      rules: {
        "Docs/": { owners: ["linwei"], editors: ["*"], duty: "Shared documentation" },
      },
    }));

    const linweiFront = "---\nOwner: linwei\norbit_kind: personal-tasks\n---\n";
    let linweiTasks = linweiFront;
    linweiTasks = appendTask(linweiTasks, {
      version: 1,
      id: FIXED_IDS.taskOpen,
      owner: "linwei",
      title: "完成旧版存储兼容验证 🚀",
      status: "todo",
      assignees: ["linwei"],
      permission: "team",
      editors: ["mayabrooks"],
      priority: "high",
      due: "2026-09-25",
      links: ["Docs/季度方案.md"],
      related: [FIXED_IDS.taskMaya],
      createdAt: "2026-08-20T09:00:00.000Z",
      updatedAt: "2026-09-10T11:00:00.000Z",
    }, "覆盖 dev.20 到 dev.23 全部存储集合的读取与回归测试。");
    linweiTasks = appendTask(linweiTasks, {
      version: 1,
      id: FIXED_IDS.taskChild,
      owner: "linwei",
      title: "校验子任务嵌套与阻塞依赖",
      status: "in-progress",
      assignees: ["linwei", "chenmo"],
      permission: "team",
      editors: [],
      priority: "medium",
      parentId: FIXED_IDS.taskOpen,
      blockedBy: [FIXED_IDS.taskMaya],
      due: "2026-09-22",
      createdAt: "2026-08-22T10:00:00.000Z",
      updatedAt: "2026-09-11T15:30:00.000Z",
    }, "依赖 Maya 的数据样本确认完成后收尾。");
    linweiTasks = appendTask(linweiTasks, {
      version: 1,
      id: FIXED_IDS.taskDone,
      owner: "linwei",
      title: "建立合成数据生成流水线 ✅",
      status: "done",
      assignees: ["linwei"],
      permission: "team",
      editors: [],
      priority: "low",
      createdAt: "2026-08-19T08:00:00.000Z",
      updatedAt: "2026-09-05T16:00:00.000Z",
    }, "已确认完全离线与可重复字节输出。");
    const linweiTasksPath = `${TEAM_MEMBERS[0].folder}/任务与待办.md`;
    await writeText(adapter, linweiTasksPath, linweiTasks);

    const rolledPath = rolledTaskPath(linweiTasksPath, Date.parse("2026-08-25T10:00:00.000Z"));
    const rolledRaw = appendTask(linweiFront, {
      version: 1,
      id: FIXED_IDS.taskRolled,
      owner: "linwei",
      title: "第三季度归档已完成任务",
      status: "done",
      assignees: ["linwei"],
      permission: "team",
      editors: [],
      priority: "none",
      createdAt: "2026-07-15T09:00:00.000Z",
      updatedAt: "2026-08-25T10:00:00.000Z",
    }, "按季度自动归档的已完成任务记录。");
    await writeText(adapter, rolledPath, rolledRaw);

    const mayaTasksPath = `${TEAM_MEMBERS[1].folder}/任务与待办.md`;
    const mayaTasks = appendTask("---\nOwner: mayabrooks\norbit_kind: personal-tasks\n---\n", {
      version: 1,
      id: FIXED_IDS.taskMaya,
      owner: "mayabrooks",
      title: "Audit cross-device conflict fixtures",
      status: "todo",
      assignees: ["mayabrooks"],
      permission: "team",
      editors: ["linwei"],
      priority: "urgent",
      due: "2026-09-20",
      decisionId: FIXED_IDS.decisionOpen,
      createdAt: "2026-08-21T14:00:00.000Z",
      updatedAt: "2026-09-09T09:45:00.000Z",
    }, "Verify conflict cards and Obsidian Sync text merge edge cases.");
    await writeText(adapter, mayaTasksPath, mayaTasks);

    const chenmoTasksPath = `${TEAM_MEMBERS[2].folder}/任务与待办.md`;
    let chenmoTasks = appendTask("---\nOwner: chenmo\norbit_kind: personal-tasks\n---\n", {
      version: 1,
      id: FIXED_IDS.taskChenmo,
      owner: "chenmo",
      title: "审阅跨设备时间偏差与锚点重定位",
      status: "in-review",
      assignees: ["chenmo"],
      permission: "team",
      editors: [],
      priority: "high",
      blockedBy: [FIXED_IDS.taskOpen],
      due: "2026-09-26",
      createdAt: "2026-08-24T11:20:00.000Z",
      updatedAt: "2026-09-12T18:00:00.000Z",
    }, "待主任务确认后合并审查意见。");
    chenmoTasks = updatePersonalTask(chenmoTasks, FIXED_IDS.taskChenmo, { priority: "urgent" });
    await writeText(adapter, chenmoTasksPath, chenmoTasks);

    await host.start();
    await host.metadataCache.flush();

    let currentActor = "linwei";
    const makeJournal = mod => new (mod.Journal)({
      adapter,
      actor: () => currentActor,
      isAdmin: login => login === "linwei",
      team: () => teamSettings,
      checkIgnore: async () => false,
      externalDocument: () => ({ values: { owner: "linwei", permission: "team", editors: [] }, conflicts: {} }),
    });

    const journalPrimary = makeJournal(reqPrimary("orbit-core/collab/journal.js"));
    const journalPeer = isMixed ? makeJournal(reqPeer("orbit-core/collab/journal.js")) : journalPrimary;
    await journalPrimary.refresh();

    for (const member of TEAM_MEMBERS) {
      currentActor = member.login;
      const targetJournal = isMixed && member.login === "mayabrooks" ? journalPeer : journalPrimary;
      await targetJournal.refresh();
      await targetJournal.mutate("member", member.login, { label: member.name, aliases: [member.login] });
    }

    currentActor = "linwei";
    await journalPrimary.refresh();
    await journalPrimary.mutate("view", FIXED_IDS.viewMain, {
      name: "季度主视图",
      filters: { status: "todo", priority: "high" },
      groupBy: "status",
      sortBy: "due",
    });

    clock.setWallClock("2026-08-20T10:00:00.000Z");
    currentActor = "linwei";
    await journalPrimary.refresh();
    await journalPrimary.mutate("decision", FIXED_IDS.decisionPacked, {
      title: "历史打包验证：选择基准测试时钟格式",
      options: [{ id: "iso-utc", label: "统一使用 ISO-8601 UTC" }, { id: "epoch-ms", label: "毫秒时间戳" }],
      mode: "single",
      allowOther: false,
      eligible: ["linwei", "mayabrooks", "chenmo"],
      quorum: 2,
      closesAt: "2026-08-25T10:00:00.000Z",
      status: "open",
      outcome: "",
      rationale: "用于验证已结案投票进入打包分片。",
      taskId: "",
      priority: "medium",
      permission: "team",
      editors: [],
      links: [{ kind: "page", relation: "link", target: "Docs/季度方案.md" }],
    });
    await writeText(adapter, `Collaboration/records/decisions/${FIXED_IDS.decisionPacked}.md`, makeDecisionRefNote(FIXED_IDS.decisionPacked, "历史打包验证：选择基准测试时钟格式", "用于验证已结案投票进入打包分片。"));

    clock.setWallClock("2026-08-21T10:00:00.000Z");
    currentActor = "mayabrooks";
    await journalPeer.refresh();
    await journalPeer.mutate("ballot", `${FIXED_IDS.decisionPacked}--mayabrooks`, {
      decisionId: FIXED_IDS.decisionPacked,
      choices: ["iso-utc"],
      otherText: "",
      withdrawn: false,
    });
    currentActor = "chenmo";
    await journalPrimary.refresh();
    await journalPrimary.mutate("ballot", `${FIXED_IDS.decisionPacked}--chenmo`, {
      decisionId: FIXED_IDS.decisionPacked,
      choices: ["iso-utc"],
      otherText: "",
      withdrawn: false,
    });

    clock.setWallClock("2026-08-22T12:00:00.000Z");
    currentActor = "linwei";
    await journalPrimary.refresh();
    await journalPrimary.mutate("decision", FIXED_IDS.decisionPacked, {
      status: "closed",
      outcome: "iso-utc",
      rationale: "全票通过，采用 ISO-8601 UTC 格式。",
    });

    const packedQuote = "旧版日志在归档七天后应进入稳定分片包。";
    const packedFrom = planBefore.indexOf(packedQuote);
    const packedAnchor = captureAnchor("Docs/季度方案.md", planBefore, { from: packedFrom, to: packedFrom + packedQuote.length });
    clock.setWallClock("2026-08-20T14:00:00.000Z");
    currentActor = "linwei";
    await journalPrimary.refresh();
    await journalPrimary.mutate("comment", FIXED_IDS.commentPackedRoot, {
      taskId: "",
      decisionId: "",
      documentId: FIXED_IDS.commentPackedRoot,
      parentId: "",
      text: "确认七天窗口后的打包与索引校验逻辑。",
      deleted: false,
      anchor: packedAnchor,
      resolved: false,
    });
    clock.setWallClock("2026-08-21T15:00:00.000Z");
    currentActor = "mayabrooks";
    await journalPeer.refresh();
    await journalPeer.mutate("comment", FIXED_IDS.commentPackedReply, {
      taskId: "",
      decisionId: "",
      documentId: FIXED_IDS.commentPackedRoot,
      parentId: FIXED_IDS.commentPackedRoot,
      text: "Confirmed, ready to resolve and compact.",
      deleted: false,
      anchor: null,
      resolved: false,
    });
    clock.setWallClock("2026-08-22T16:00:00.000Z");
    currentActor = "linwei";
    await journalPrimary.refresh();
    await journalPrimary.mutate("comment", FIXED_IDS.commentPackedRoot, { resolved: true });

    clock.setWallClock("2026-09-02T10:00:00.000Z");
    currentActor = "linwei";
    await journalPrimary.refresh();
    const compactRes = await journalPrimary.compact({ now: clock.now(), force: true });
    if (!compactRes?.packs?.length) {
      throw new Error(`Expected journal.compact to write at least one pack for ${name}, got ${JSON.stringify(compactRes)}`);
    }

    clock.setWallClock("2026-09-05T09:00:00.000Z");
    currentActor = "linwei";
    await journalPrimary.refresh();
    await journalPrimary.mutate("decision", FIXED_IDS.decisionOpen, {
      title: "统一存储文件夹命名策略",
      options: [
        { id: "keep-existing", label: "保留既有目录，新建库统一用 Orbit" },
        { id: "rename-all", label: "全部迁移改名" },
      ],
      mode: "single",
      allowOther: true,
      eligible: ["linwei", "mayabrooks", "chenmo"],
      quorum: 2,
      closesAt: "2026-09-30T12:00:00.000Z",
      status: "open",
      outcome: "",
      rationale: "避免旧设备因目录搬迁受损。",
      taskId: "",
      priority: "high",
      permission: "team",
      editors: ["mayabrooks"],
      links: [{ kind: "page", relation: "link", target: "Docs/季度方案.md" }],
    });
    await writeText(adapter, `Collaboration/records/decisions/${FIXED_IDS.decisionOpen}.md`, makeDecisionRefNote(FIXED_IDS.decisionOpen, "统一存储文件夹命名策略", "避免旧设备因目录搬迁受损。"));

    clock.setWallClock("2026-09-06T10:00:00.000Z");
    currentActor = "mayabrooks";
    await journalPeer.refresh();
    await journalPeer.mutate("ballot", `${FIXED_IDS.decisionOpen}--mayabrooks`, {
      decisionId: FIXED_IDS.decisionOpen,
      choices: ["keep-existing"],
      otherText: "",
      withdrawn: false,
    });
    clock.setWallClock("2026-09-06T11:00:00.000Z");
    currentActor = "chenmo";
    await journalPrimary.refresh();
    await journalPrimary.mutate("ballot", `${FIXED_IDS.decisionOpen}--chenmo`, {
      decisionId: FIXED_IDS.decisionOpen,
      choices: ["other"],
      otherText: "保留既有目录，并为新仓库提供一键别名引导",
      withdrawn: false,
    });
    clock.setWallClock("2026-09-06T11:30:00.000Z");
    currentActor = "mayabrooks";
    await journalPeer.refresh();
    await journalPeer.mutate("comment", FIXED_IDS.commentOnDecision, {
      taskId: "",
      decisionId: FIXED_IDS.decisionOpen,
      documentId: "",
      parentId: "",
      text: "Keeping Collaboration/ avoids breaking older dev.20 laptops.",
      deleted: false,
      anchor: null,
      resolved: false,
    });

    clock.setWallClock("2026-09-03T09:00:00.000Z");
    currentActor = "linwei";
    await journalPrimary.refresh();
    await journalPrimary.mutate("decision", FIXED_IDS.decisionTiebreak, {
      title: "平票裁决示例：默认打包阈值",
      options: [
        { id: "limit-4mb", label: "单片上限 4 MiB" },
        { id: "limit-2mb", label: "单片上限 2 MiB" },
      ],
      mode: "single",
      allowOther: false,
      eligible: ["mayabrooks", "chenmo"],
      quorum: 2,
      closesAt: "2026-09-05T09:00:00.000Z",
      status: "open",
      outcome: "",
      rationale: "用于验证平票裁决标志（tiebreak flag）。",
      taskId: "",
      priority: "medium",
      permission: "team",
      editors: [],
      links: [],
    });
    clock.setWallClock("2026-09-04T09:00:00.000Z");
    currentActor = "mayabrooks";
    await journalPeer.refresh();
    await journalPeer.mutate("ballot", `${FIXED_IDS.decisionTiebreak}--mayabrooks`, {
      decisionId: FIXED_IDS.decisionTiebreak,
      choices: ["limit-4mb"],
      otherText: "",
      withdrawn: false,
    });
    currentActor = "chenmo";
    await journalPrimary.refresh();
    await journalPrimary.mutate("ballot", `${FIXED_IDS.decisionTiebreak}--chenmo`, {
      decisionId: FIXED_IDS.decisionTiebreak,
      choices: ["limit-2mb"],
      otherText: "",
      withdrawn: false,
    });
    clock.setWallClock("2026-09-06T12:00:00.000Z");
    currentActor = "linwei";
    await journalPrimary.refresh();
    await journalPrimary.tiebreak(FIXED_IDS.decisionTiebreak, "limit-4mb");

    clock.setWallClock("2026-09-07T09:00:00.000Z");
    currentActor = "mayabrooks";
    await journalPeer.refresh();
    await journalPeer.mutate("decision", FIXED_IDS.decisionArchived, {
      title: "已撤回并归档的备选提案",
      options: [
        { id: "opt-x", label: "方案 X" },
        { id: "opt-y", label: "方案 Y" },
      ],
      mode: "single",
      allowOther: false,
      eligible: ["linwei", "mayabrooks"],
      quorum: 1,
      closesAt: "2026-09-28T09:00:00.000Z",
      status: "open",
      outcome: "",
      rationale: "后续撤回并归档。",
      taskId: "",
      priority: "low",
      permission: "team",
      editors: [],
      links: [],
    });
    clock.setWallClock("2026-09-07T11:00:00.000Z");
    currentActor = "linwei";
    await journalPrimary.refresh();
    await journalPrimary.mutate("ballot", `${FIXED_IDS.decisionArchived}--linwei`, {
      decisionId: FIXED_IDS.decisionArchived,
      choices: ["opt-x"],
      otherText: "",
      withdrawn: false,
    });
    clock.setWallClock("2026-09-07T12:00:00.000Z");
    await journalPrimary.mutate("ballot", `${FIXED_IDS.decisionArchived}--linwei`, {
      choices: [],
      otherText: "",
      withdrawn: true,
    });
    clock.setWallClock("2026-09-08T09:00:00.000Z");
    currentActor = "mayabrooks";
    await journalPeer.refresh();
    await journalPeer.archive("decision", FIXED_IDS.decisionArchived, { expectedHeads: journalPeer.get("decision", FIXED_IDS.decisionArchived).heads });

    const movedQuote = "跨端同步必须保证离线写入与因果折叠不丢数据。";
    const movedFromBefore = planBefore.indexOf(movedQuote);
    const openAnchor = captureAnchor("Docs/季度方案.md", planBefore, { from: movedFromBefore, to: movedFromBefore + movedQuote.length });
    clock.setWallClock("2026-09-08T10:00:00.000Z");
    currentActor = "linwei";
    await journalPrimary.refresh();
    await journalPrimary.mutate("comment", FIXED_IDS.commentOpenRoot, {
      taskId: "",
      decisionId: "",
      documentId: FIXED_IDS.commentOpenRoot,
      parentId: "",
      text: "请确认这段正文位移后评论锚点仍能定位 📍",
      deleted: false,
      anchor: openAnchor,
      resolved: false,
    });

    clock.setWallClock("2026-09-08T11:00:00.000Z");
    currentActor = "mayabrooks";
    await journalPeer.refresh();
    await journalPeer.mutate("comment", FIXED_IDS.commentOpenReply1, {
      taskId: "",
      decisionId: "",
      documentId: FIXED_IDS.commentOpenRoot,
      parentId: FIXED_IDS.commentOpenRoot,
      text: "Checked — anchor hint will track the shifted paragraph.",
      deleted: false,
      anchor: null,
      resolved: false,
    });

    clock.setWallClock("2026-09-08T12:00:00.000Z");
    currentActor = "chenmo";
    await journalPrimary.refresh();
    await journalPrimary.mutate("comment", FIXED_IDS.commentOpenReplyAgent, {
      taskId: "",
      decisionId: "",
      documentId: FIXED_IDS.commentOpenRoot,
      parentId: FIXED_IDS.commentOpenRoot,
      text: "陈默助手已完成段落偏移检测，确认原文完整。",
      deleted: false,
      anchor: null,
      resolved: false,
    }, { agent: { harness: TEAM_MEMBERS[2].agent.harness, model: TEAM_MEMBERS[2].agent.model } });
    await journalPrimary.mutate("reaction", `${FIXED_IDS.commentOpenRoot}--chenmo`, {
      commentId: FIXED_IDS.commentOpenRoot,
      value: "like",
    }, { expectedHeads: [] });

    const planAfter = makePlanNoteAfter();
    await writeText(adapter, "Docs/季度方案.md", planAfter);
    const movedFromAfter = planAfter.indexOf(movedQuote);
    const hint = makeHint({
      topicId: FIXED_IDS.commentOpenRoot,
      writer: "linwei",
      device: TEAM_MEMBERS[0].devices[0].short,
      source: "mapped",
      anchor: openAnchor,
      path: "Docs/季度方案.md",
      raw: planAfter,
      from: movedFromAfter,
      to: movedFromAfter + movedQuote.length,
      at: "2026-09-09T09:00:00.000Z",
    });
    await writeJson(adapter, hintPath(FIXED_IDS.commentOpenRoot, "linwei", TEAM_MEMBERS[0].devices[0].short), hint);

    clock.setWallClock("2026-09-09T10:00:00.000Z");
    currentActor = "mayabrooks";
    await journalPeer.refresh();
    await journalPeer.mutate("comment", FIXED_IDS.commentAdminTarget, {
      taskId: "",
      decisionId: "",
      documentId: FIXED_IDS.commentAdminTarget,
      parentId: "",
      text: "待管理员关闭的讨论项。",
      deleted: false,
      anchor: captureAnchor("Docs/公开手册.md", await adapter.read("Docs/公开手册.md"), { from: 0, to: 0 }),
      resolved: false,
    });
    clock.setWallClock("2026-09-09T11:00:00.000Z");
    currentActor = "linwei";
    await journalPrimary.refresh();
    await journalPrimary.mutate("comment", FIXED_IDS.commentAdminTarget, { resolved: true });

    clock.setWallClock("2026-09-10T09:00:00.000Z");
    currentActor = "chenmo";
    await journalPrimary.refresh();
    await journalPrimary.mutate("comment", FIXED_IDS.commentPurged, {
      taskId: "",
      decisionId: "",
      documentId: FIXED_IDS.commentPurged,
      parentId: "",
      text: "这条临时评论随后会被彻底删除（purge）。",
      deleted: false,
      anchor: captureAnchor("Docs/公开手册.md", await adapter.read("Docs/公开手册.md"), { from: 0, to: 0 }),
      resolved: false,
    });
    clock.setWallClock("2026-09-10T09:30:00.000Z");
    await journalPrimary.purge("comment", FIXED_IDS.commentPurged, { expectedHeads: journalPrimary.get("comment", FIXED_IDS.commentPurged).heads });

    clock.setWallClock("2026-09-11T10:00:00.000Z");
    await host.metadataCache.flush();
    if (hasFile(obsidianRoot, "orbit-core/collab/document-store.js")) {
      const { openTaskStore, taskStoreOf } = reqPrimary("orbit-core/collab/document-store.js");
      const closeDocStore = openTaskStore(host.app, {
        actor: () => "linwei",
        device: () => TEAM_MEMBERS[0].devices[0].id,
        isAdmin: login => login === "linwei",
      });
      const docStore = taskStoreOf(host.app);
      await docStore.whenReady();
      await docStore.saveDocument("Docs/季度方案.md", {
        permission: "team",
        editors: ["linwei", "mayabrooks"],
        priority: "high",
        assignees: ["linwei"],
        decisionId: FIXED_IDS.decisionOpen,
        documentId: FIXED_IDS.docIdMain,
      });
      await docStore.saveDocument("Docs/原名页面.md", {
        permission: "participants",
        editors: ["chenmo"],
        priority: "medium",
        documentId: FIXED_IDS.docIdRenamed,
      });
      await host.vault.rename(host.vault.getAbstractFileByPath("Docs/原名页面.md"), "Docs/更名后页面.md");
      await docStore.documentMoved("Docs/更名后页面.md", "Docs/原名页面.md");
      closeDocStore();
    } else {
      await host.vault.rename(host.vault.getAbstractFileByPath("Docs/原名页面.md"), "Docs/更名后页面.md");
      const { createUnifiedStore } = reqPrimary("orbit-core/storage/unified-store.js");
      const uStore = createUnifiedStore({
        adapter,
        folderOf: col => storeLayout.place(col),
        actor: () => "linwei",
        device: () => TEAM_MEMBERS[0].devices[0].id,
      });
      await uStore.load();
      await uStore.setDocMeta("Docs/季度方案.md", {
        permission: "team",
        editors: ["linwei", "mayabrooks"],
        priority: "high",
        assignees: ["linwei"],
        decisionId: FIXED_IDS.decisionOpen,
        documentId: FIXED_IDS.docIdMain,
      });
      await uStore.setDocMeta("Docs/更名后页面.md", {
        permission: "participants",
        editors: ["chenmo"],
        priority: "medium",
        documentId: FIXED_IDS.docIdRenamed,
      });
      uStore.dispose();
    }

    if (isMixed) {
      clock.setWallClock("2026-09-11T12:00:00.000Z");
      const { createUnifiedStore } = reqPeer("orbit-core/storage/unified-store.js");
      const peerUStore = createUnifiedStore({
        adapter,
        folderOf: col => storeLayout.place(col),
        actor: () => "mayabrooks",
        device: () => TEAM_MEMBERS[1].devices[0].id,
      });
      await peerUStore.load();
      await peerUStore.setDocMeta("Docs/公开手册.md", {
        permission: "team",
        editors: ["linwei", "mayabrooks"],
        priority: "low",
      });
      peerUStore.dispose();
    }

    const historyStore = new HistoryStore(adapter);
    const oldHistoryEntries = [
      {
        schema: 1,
        id: ids.nextUuid(),
        observedBy: "linwei",
        at: "2026-08-19T08:05:00.000Z",
        action: "task-created",
        actor: "linwei",
        before: [],
        after: [{ id: FIXED_IDS.taskDone, title: "建立合成数据生成流水线 ✅", status: "todo" }],
        ids: [FIXED_IDS.taskDone],
        note: "初始任务创建观测记录。",
      },
      {
        schema: 1,
        id: ids.nextUuid(),
        observedBy: "linwei",
        at: "2026-08-25T10:05:00.000Z",
        action: "task-updated",
        actor: "linwei",
        before: [{ id: FIXED_IDS.taskRolled, status: "in-progress" }],
        after: [{ id: FIXED_IDS.taskRolled, status: "done" }],
        ids: [FIXED_IDS.taskRolled],
        note: "季度任务完成并进入打包。",
      },
    ];
    for (const entry of oldHistoryEntries) {
      await writeJson(adapter, storeLayout.recordAt("history", entry.id, entry.at), entry);
    }
    await ensureDir(adapter, "Collaboration/log/packs/history");
    clock.setWallClock("2026-09-14T10:00:00.000Z");
    const histPackRes = await historyStore.pack("linwei", {
      now: clock.now(),
      limits: { ...PACK_LIMITS, minFiles: 2, minAge: 7 * 864e5 },
      ignored: async () => false,
    });
    if (!histPackRes.packs.length) {
      throw new Error(`Expected historyStore.pack to create a pack for ${name}`);
    }
    const activeHistoryEntry = {
      schema: 1,
      id: ids.nextUuid(),
      observedBy: "linwei",
      at: "2026-09-12T10:00:00.000Z",
      action: "task-updated",
      actor: "chenmo",
      before: [{ id: FIXED_IDS.taskChenmo, priority: "high" }],
      after: [{ id: FIXED_IDS.taskChenmo, priority: "urgent" }],
      ids: [FIXED_IDS.taskChenmo],
      note: "优先级上调至 urgent。",
    };
    await writeJson(adapter, storeLayout.recordAt("history", activeHistoryEntry.id, activeHistoryEntry.at), activeHistoryEntry);
    historyStore.dispose();

    const docEvents = [
      { event: "moved", path: "Drafts/草稿.md", to: "Docs/原名页面.md", documentId: FIXED_IDS.docIdRenamed, at: "2026-09-02T09:00:00.000Z", by: "chenmo", commit: "1111111111111111111111111111111111111111" },
      { event: "moved", path: "Docs/原名页面.md", to: "Docs/更名后页面.md", documentId: FIXED_IDS.docIdRenamed, at: "2026-09-04T09:00:00.000Z", by: "chenmo", commit: "2222222222222222222222222222222222222222" },
      { event: "deleted", path: "Docs/已删除页面.md", to: "", documentId: FIXED_IDS.docIdDeleted, at: "2026-09-12T11:00:00.000Z", by: "linwei", commit: "4444444444444444444444444444444444444444" },
      { event: "deleted", path: "Docs/已恢复页面.md", to: "", documentId: FIXED_IDS.docIdRestored, at: "2026-09-11T08:00:00.000Z", by: "mayabrooks", commit: "5555555555555555555555555555555555555555" },
      { event: "restored", path: "Docs/已恢复页面.md", to: "", documentId: FIXED_IDS.docIdRestored, at: "2026-09-11T15:00:00.000Z", by: "mayabrooks", commit: "6666666666666666666666666666666666666666" },
    ];
    for (const ev of docEvents) {
      const rec = { schema: 1, id: docRecordId(ev.commit, ev.event, ev.path), ...ev };
      await writeText(adapter, storeLayout.recordAt("documents", rec.id, rec.at), docRecordText(rec));
    }

    const opArchive = lifeMod.withState(lifeMod.createOperation({
      id: FIXED_IDS.lifeArchiveOp,
      action: "archive",
      actor: "linwei",
      device: TEAM_MEMBERS[0].devices[0].id,
      at: "2026-09-12T09:00:00.000Z",
      documents: [{ path: "Docs/已归档页面.md", to: "Archive/2026-09-12-归档/Docs/已归档页面.md", documentId: FIXED_IDS.docIdArchived }],
      items: [],
      attachments: [],
    }), "applied");
    const opDelete = lifeMod.withState(lifeMod.createOperation({
      id: FIXED_IDS.lifeDeleteOp,
      action: "delete",
      actor: "mayabrooks",
      device: TEAM_MEMBERS[1].devices[0].id,
      at: "2026-09-11T08:00:00.000Z",
      documents: [{ path: "Docs/已恢复页面.md", to: "", documentId: FIXED_IDS.docIdRestored }],
      items: [],
      attachments: [],
    }), "applied");
    const opRestore = lifeMod.withState(lifeMod.createOperation({
      id: FIXED_IDS.lifeRestoreOp,
      action: "restore",
      actor: "mayabrooks",
      device: TEAM_MEMBERS[1].devices[0].id,
      at: "2026-09-11T15:00:00.000Z",
      documents: [{ path: "Docs/已恢复页面.md", to: "", documentId: FIXED_IDS.docIdRestored }],
      items: [],
      attachments: [],
      restores: [FIXED_IDS.lifeDeleteOp],
    }), "applied");
    const opPartial = lifeMod.withState(lifeMod.createOperation({
      id: FIXED_IDS.lifePartialOp,
      action: "archive",
      actor: "linwei",
      device: TEAM_MEMBERS[0].devices[0].id,
      at: "2026-09-13T16:00:00.000Z",
      documents: [{ path: "Docs/半途中断页面.md", to: "Archive/2026-09-13-归档/Docs/半途中断页面.md", documentId: FIXED_IDS.docIdPartial }],
      items: [
        { kind: "decision", id: FIXED_IDS.decisionArchived, choice: "archive", step: "flag", done: true, ref: FIXED_IDS.decisionArchived },
        { kind: "comment", id: FIXED_IDS.commentOpenRoot, choice: "archive", step: "fact", done: false, ref: "" },
      ],
      attachments: [],
    }), "partial", [{ target: "Docs/半途中断页面.md", error: "Process interrupted before final move." }]);

    for (const op of [opArchive, opDelete, opRestore, opPartial]) {
      await writeText(adapter, storeLayout.recordAt("lifecycle", op.id, op.at), lifeMod.operationText(op));
    }
    if (typeof lifeMod.createAction === "function") {
      const act = lifeMod.createAction({
        id: "act-001",
        at: "2026-09-13T16:05:00.000Z",
        device: TEAM_MEMBERS[0].devices[0].id,
        actor: "linwei",
        action: "operation.resume",
        target: FIXED_IDS.lifePartialOp,
        cause: "partial-archive",
        summary: "Pending resume of interrupted archive operation.",
        undo: "Restore page if needed.",
        changes: [{ path: "Docs/半途中断页面.md", state: "partial" }],
      });
      await writeText(adapter, lifeMod.actionFile(storeLayout.place("lifecycle"), act.device, act.at), lifeMod.actionLine(act));
    }

    const noticeUnread = createNotice({
      id: FIXED_IDS.noticeUnread,
      at: "2026-09-13T10:00:00.000Z",
      by: "linwei",
      to: ["mayabrooks", "chenmo"],
      title: "季度方案待确认 📣",
      body: "请两位同事在周五前查看季度方案并完成投票。",
      paths: ["Docs/季度方案.md"],
      tasks: [FIXED_IDS.taskOpen],
      decisions: [FIXED_IDS.decisionOpen],
      days: 30,
    });
    await writeJson(adapter, storeLayout.recordAt("notices", noticeUnread.id, noticeUnread.at), noticeUnread);

    const noticeRead = createNotice({
      id: FIXED_IDS.noticeRead,
      at: "2026-09-10T08:00:00.000Z",
      by: "mayabrooks",
      to: ["linwei", "chenmo"],
      title: "Conflict fixture checklist updated",
      body: "Updated synthetic test notes for conflict resolution.",
      paths: ["Docs/同步冲突页.md"],
      days: 30,
    });
    await writeJson(adapter, storeLayout.recordAt("notices", noticeRead.id, noticeRead.at), noticeRead);

    const agentRecipients = parseIdentities([
      { login: "chenmo", harness: TEAM_MEMBERS[2].agent.harness, model: TEAM_MEMBERS[2].agent.model },
      "chenmo",
    ]);
    const noticeAgent = createNotice({
      id: FIXED_IDS.noticeAgent,
      at: "2026-09-14T08:30:00.000Z",
      by: "linwei",
      agent: { harness: TEAM_MEMBERS[0].agent.harness, model: TEAM_MEMBERS[0].agent.model },
      to: ["chenmo"],
      title: "Agent 协同校验通知 🤖",
      body: "林微助手已完成旧版打包校验，请陈默助手复核长文档偏移。",
      paths: ["Docs/长文档规格.md"],
      days: 30,
    });
    const agentAddr = createAddresses({
      id: noticeAgent.id,
      at: noticeAgent.at,
      by: noticeAgent.by,
      to: agentRecipients,
    });
    await writeJson(adapter, storeLayout.recordAt("notices", noticeAgent.id, noticeAgent.at), noticeAgent);
    await writeJson(adapter, storeLayout.recordAt("noticeAddresses", noticeAgent.id, noticeAgent.at), agentAddr.record);

    const noticeExpired = createNotice({
      id: FIXED_IDS.noticeExpired,
      at: "2026-08-20T09:00:00.000Z",
      by: "chenmo",
      to: ["*"],
      title: "已过期公告（保留 30 天内）",
      body: "本公告已于 2026-08-25 过期，仍处于 30 天清理缓冲期内。",
      days: 5,
    });
    await writeJson(adapter, storeLayout.recordAt("notices", noticeExpired.id, noticeExpired.at), noticeExpired);

    const withdrawnNotice = createNotice({
      id: FIXED_IDS.noticeWithdrawn,
      at: "2026-09-12T07:00:00.000Z",
      by: "linwei",
      to: ["*"],
      title: "已撤回的草稿通知",
      body: "发出后由发送者撤回。",
      days: 7,
    });
    const withdrawnPath = storeLayout.recordAt("notices", withdrawnNotice.id, withdrawnNotice.at);
    await writeJson(adapter, withdrawnPath, withdrawnNotice);
    clock.setWallClock("2026-09-12T07:30:00.000Z");
    if (hasFile(obsidianRoot, "orbit-core/collab/store-removals.js")) {
      const { removeRecord } = reqPrimary("orbit-core/collab/store-removals.js");
      await removeRecord(host.app, withdrawnPath);
    } else {
      await adapter.remove(withdrawnPath);
    }

    const releaseRec = validRelease({
      schema: 1,
      tool: "orbit-collab",
      version: meta.version,
      build: meta.build,
      plugins: {
        "orbit-identity": "0.0.9",
        "orbit-board": "0.0.9",
        "orbit-comments": "0.0.8",
        "orbit-decisions": "0.0.9",
        "orbit-notify": "0.0.8",
        "orbit-projects": "0.0.1",
        "orbit-sync": "0.0.8",
        "orbit-split-explorer": "0.0.7",
        "orbit-diagrams": "0.0.2",
        "orbit-tweet-card": "0.0.5",
      },
      at: "2026-09-14T12:00:00.000Z",
      by: "linwei",
      title: `Orbit Team ${meta.tag}`,
      summary: "Synthetic release record for migration and reader verification.",
      notes: "Docs/季度方案.md",
      guide: "Docs/公开手册.md",
    }, `orbit-collab-v${meta.version}.json`);
    await writeJson(adapter, `Collaboration/records/releases/orbit-collab-v${meta.version}.json`, releaseRec);

    const pubRec = createPublication({
      id: FIXED_IDS.pubMain,
      at: "2026-09-13T14:00:00.000Z",
      by: "linwei",
      page: "Docs/公开手册.md",
      repo: "orbit-synthetic/handbook",
      path: "docs/handbook.md",
      hash: "abcdef012345",
      pr: 14,
    });
    await writeJson(adapter, `Collaboration/records/publications/${pubRec.id}.json`, pubRec);

    const canvasJson = canvasData([
      { id: FIXED_IDS.taskOpen, values: { title: "完成旧版存储兼容验证 🚀", status: "todo", assignee: "linwei", blockedBy: [] }, assignees: ["linwei"], source: { path: linweiTasksPath, linkId: `orbit-${FIXED_IDS.taskOpen}` } },
      { id: FIXED_IDS.taskChild, values: { title: "校验子任务嵌套与阻塞依赖", status: "in-progress", assignee: "linwei", blockedBy: [FIXED_IDS.taskMaya] }, assignees: ["linwei", "chenmo"], source: { path: linweiTasksPath, linkId: `orbit-${FIXED_IDS.taskChild}` } },
      { id: FIXED_IDS.taskMaya, values: { title: "Audit cross-device conflict fixtures", status: "todo", assignee: "mayabrooks", blockedBy: [] }, assignees: ["mayabrooks"], source: { path: mayaTasksPath, linkId: `orbit-${FIXED_IDS.taskMaya}` } },
    ], { title: "季度协作看板快照", actor: "linwei" });
    await writeJson(adapter, `Collaboration/records/canvases/${FIXED_IDS.canvasMain}.canvas`, canvasJson);

    await writeText(adapter, "Collaboration/reports/2026-09-14-agent-check.md", [
      "---",
      "Owner: linwei",
      "Agent:",
      "  - Orbit Agent/Synthetic-Pro",
      "---",
      "# Agent 巡检报告（合成）",
      "",
      "已完成 3 名成员、6 台设备的存储完整性抽检。",
      "",
    ].join("\n"));

    clock.setWallClock("2026-09-15T10:00:00.000Z");
    for (const member of TEAM_MEMBERS) {
      for (let i = 0; i < member.devices.length; i += 1) {
        const dev = member.devices[i];
        const devBuild = isMixed && member.login === "mayabrooks" ? BUILD_META["team-dev20"].build : meta.build;
        const devRecord = validateDevice({
          schema: 1,
          login: member.login,
          device: dev.id,
          build: devBuild,
          decisionFormat: DECISION_FORMAT,
          at: `2026-09-15T10:0${i}:00.000Z`,
        }, `${member.login}--${dev.id}.json`);
        await writeJson(adapter, `Collaboration/state/devices/${member.login}--${dev.id}.json`, devRecord);
      }
    }

    const { NotificationDelivery, initialState: initialDeliveryState, rowId: notifRowId } = reqPrimary("orbit-core/collab/notifications.js");
    const { Notices } = reqPrimary("orbit-notify/src/notices.js");
    const noticeReadPath = storeLayout.recordAt("notices", noticeRead.id, noticeRead.at);
    const noticeReadRowLinwei = Notices.prototype.noticeRowOf.call(
      { noticeRecipientsOf: () => parseIdentities(["linwei", "chenmo"]) },
      "linwei",
      noticeReadPath,
      noticeRead,
      parseIdentities(["linwei", "chenmo"]),
    );
    const commentPackedRowLinwei = notifRowId("linwei", "comment", FIXED_IDS.commentPackedRoot);
    const expiredRowMaya = notifRowId("mayabrooks", "message", FIXED_IDS.noticeExpired);

    const linweiNotifyState = new ReplicatedState(host.app, {
      login: "linwei",
      namespace: "notify",
      device: TEAM_MEMBERS[0].devices[0].id,
      folder: () => "Collaboration/state/accounts/linwei",
      clock: () => Date.parse("2026-09-14T11:00:00.000Z"),
      debounce: 0,
    });
    await linweiNotifyState.load();
    linweiNotifyState.set(`r:${noticeReadRowLinwei.id}`, 1, Date.parse("2026-09-11T09:00:00.000Z"));
    linweiNotifyState.set(`r:${commentPackedRowLinwei}`, 1, Date.parse("2026-08-22T16:10:00.000Z"));
    await linweiNotifyState.flush();
    await linweiNotifyState.dispose();

    const mayaNotifyState = new ReplicatedState(host.app, {
      login: "mayabrooks",
      namespace: "notify",
      device: TEAM_MEMBERS[1].devices[0].id,
      folder: () => "Collaboration/state/accounts/mayabrooks",
      clock: () => Date.parse("2026-09-14T11:00:00.000Z"),
      debounce: 0,
    });
    await mayaNotifyState.load();
    mayaNotifyState.set(`r:${expiredRowMaya}`, 1, Date.parse("2026-08-21T09:05:00.000Z"));
    await mayaNotifyState.flush();
    await mayaNotifyState.dispose();

    const boardText = serializeBoardLayout([
      { id: FIXED_IDS.taskOpen, x: 120, y: 80, at: "2026-09-12T09:00:00.000Z" },
      { id: FIXED_IDS.taskChild, x: 420, y: 180, at: "2026-09-12T09:05:00.000Z" },
      { id: FIXED_IDS.taskMaya, x: 120, y: 300, at: "2026-09-12T09:10:00.000Z" },
    ]);
    await writeText(adapter, `Collaboration/state/boards/default/${boardFileName("linwei", TEAM_MEMBERS[0].devices[0].id)}`, boardText);

    const conflictRaw = await adapter.read("Docs/同步冲突页.md");
    const conflictQuote = "本地保留版本：按设备分文件追加写入。";
    const cFrom = conflictRaw.indexOf(conflictQuote);
    await writeJson(adapter, `Collaboration/state/conflicts/${FIXED_IDS.conflictMain}.json`, {
      schema: 1,
      id: FIXED_IDS.conflictMain,
      path: "Docs/同步冲突页.md",
      kind: "text",
      at: Date.parse("2026-09-14T15:00:00.000Z"),
      line: 7,
      from: cFrom,
      to: cFrom + conflictQuote.length,
      quote: conflictQuote,
      prefix: "# 同步冲突样例页\n\n",
      suffix: "\n",
      base: "初始版本：按设备分文件写入。",
      ours: conflictQuote,
      theirs: "远端版本：按主题合并写入。",
      oursLogin: "linwei",
      theirsLogin: "mayabrooks",
      copyPath: "",
      pointer: null,
      deletedBy: "theirs",
    });

    clock.setWallClock("2026-09-14T12:00:00.000Z");
    const diagSink = sinkOf(host.app);
    const diagWrite = fileWriter({
      adapter,
      folder: () => "Collaboration/log/diagnostics",
      login: "linwei",
      device: TEAM_MEMBERS[0].devices[0].id,
      mkdir: p => ensureDir(adapter, p.slice(0, p.lastIndexOf("/"))),
    });
    diagSink.configure({
      login: "linwei",
      device: TEAM_MEMBERS[0].devices[0].id,
      write: diagWrite,
      shared: true,
    });
    const diagLog = createLogger(host.app, {
      plugin: "orbit-identity",
      build: meta.build,
    });
    const diagError = Object.assign(new Error("Synthetic diagnostic warning"), {
      code: "E_SYNTHETIC_CHECK",
      stack: "Error: Synthetic diagnostic warning\n    at storeCheck (orbit-identity/main.js:1:1)",
    });
    diagLog.warn("sync.delayed", { path: "Docs/同步冲突页.md", count: 1 });
    diagLog.error("store.check", diagError, { layout: 2 });
    await diagSink.flush();
    await diagLog.dispose?.();

    const explorerDevHex = TEAM_MEMBERS[0].devices[0].short;
    const explorerEntries = [
      {
        v: 1,
        id: "exp-0001",
        time: "2026-09-04T09:00:00.000Z",
        sequence: 1,
        clock: 1,
        refs: [],
        device: explorerDevHex,
        type: "rename",
        from: "Docs/原名页面.md",
        to: "Docs/更名后页面.md",
      },
      {
        v: 1,
        id: "exp-0002",
        time: "2026-09-12T09:00:00.000Z",
        sequence: 2,
        clock: 2,
        refs: ["exp-0001"],
        device: explorerDevHex,
        type: "rename",
        from: "Docs/已归档页面.md",
        to: "Archive/2026-09-12-归档/Docs/已归档页面.md",
      },
    ];
    const explorerPath = splitHistory.historyFile(explorerEntries[0], "Collaboration", "log/explorer");
    await writeText(adapter, explorerPath, `${explorerEntries.map(e => JSON.stringify(e)).join("\n")}\n`);

    const pluginDataEntries = {
      "orbit-identity": { language: "en", memberRoot: "团队/成员与分工", weeklyFolder: "团队/进展汇报/周报/{name}" },
      "orbit-board": { layout: "board", groupBy: "priority", showDone: false },
      "orbit-comments": { margin: true, marginAutoFold: false, marginWidth: 340 },
      "orbit-projects": { source: "auto", openIn: "tab", lastProject: "handbook" },
      "orbit-sync": { remoteHeadProbe: true },
      "orbit-split-explorer": { history: true, property: "section", rules: ["Docs/ : shared"] },
      "orbit-diagrams": { theme: false, fit: true, fullView: true, language: "auto" },
      "orbit-tweet-card": { settings: { width: 640, scheme: "dark" } },
    };
    for (const [pluginId, data] of Object.entries(pluginDataEntries)) {
      await writeJson(adapter, `.obsidian/plugins/${pluginId}/data.json`, data);
    }

    const { parseYaml } = await import("../../obsidian/yaml.mjs");
    const { scanMarkdown } = reqPrimary("orbit-core/collab/markdown.js");
    const scannedLinweiTasks = scanMarkdown(
      linweiTasksPath,
      linweiTasks,
      parseYaml,
      TEAM_MEMBERS.map(m => ({ id: m.login, label: m.name })),
    );
    await writeJson(adapter, ".obsidian/plugins/orbit-identity/index/linwei.json", {
      schema: 1,
      observer: "linwei",
      observedAt: "2026-09-14T10:00:00.000Z",
      items: scannedLinweiTasks.map(r => ({
        id: r.id,
        nativeKind: r.nativeKind,
        source: { kind: "managed-note", path: linweiTasksPath, stable: true },
        values: {
          title: r.values.title,
          status: r.values.status,
          priority: r.values.priority || "none",
          owner: r.values.owner || "linwei",
          due: r.values.due || "",
        },
      })),
    });
    await writeJson(adapter, ".obsidian/plugins/orbit-identity/index/sources.cache.json", {
      schema: 1,
      identity: digest(`1\0${meta.build}\0Collaboration:2`),
      context: "synthetic-rebuildable-cache",
      entries: [],
    });
    await writeJson(adapter, ".obsidian/plugins/orbit-identity/history-entries.json", {
      schema: 1,
      entries: [activeHistoryEntry.id],
    });
    await writeJson(adapter, ".obsidian/plugins/orbit-identity/journal-cache/events.json", {
      schema: 1,
      entries: {},
    });
    await writeJson(adapter, `.obsidian/plugins/orbit-identity/snapshots/moves-index.${TEAM_MEMBERS[0].devices[0].id}.json`, {
      schema: 1,
      head: "6666666666666666666666666666666666666666",
      moves: [["Drafts/草稿.md", "Docs/原名页面.md"], ["Docs/原名页面.md", "Docs/更名后页面.md"]],
    });
    await writeJson(adapter, ".obsidian/plugins/orbit-identity/rollover.json", {
      schema: 1,
      lastQuarter: "2026 Q3",
      rolledAt: "2026-08-25T10:00:00.000Z",
    });

    clock.setWallClock("2026-09-11T09:00:00.000Z");
    const deliveryFolder = disk.at(`.obsidian/plugins/orbit-notify/delivery/${TEAM_MEMBERS[0].devices[0].id}`);
    let notifyDataSnapshot = initialDeliveryState();
    const deliveryStore = new DeliveryStore({
      folder: deliveryFolder,
      initial: initialDeliveryState,
      readData: () => notifyDataSnapshot,
      writeData: async data => {
        notifyDataSnapshot = data;
        await writeJson(adapter, ".obsidian/plugins/orbit-notify/data.json", data);
      },
    });
    const loadedDelivery = await deliveryStore.load();
    const deliverySvc = new NotificationDelivery({
      state: loadedDelivery,
      save: (s, c) => deliveryStore.save(s, c),
      notify: async () => ({ status: "delivered" }),
      clock: () => clock.now(),
    });
    await deliverySvc.ingest("linwei", { rows: [noticeReadRowLinwei], quiet: true });
    await deliverySvc.settings({ previews: true });
    await writeJson(adapter, ".obsidian/plugins/orbit-notify/data.json", notifyDataSnapshot);

    await writeJson(adapter, ".obsidian/plugins/orbit-sync/device.json", {
      enabled: true,
      gitBinary: "",
      fetchSeconds: 10,
      letObsidianGit: false,
      obsidianGit: null,
      branch: "collab",
      upstream: "origin/collab",
    });
    await writeJson(adapter, ".obsidian/plugins/orbit-sync/config-state.json", {
      schema: 1,
      appliedHead: "6666666666666666666666666666666666666666",
    });

    await writeJson(adapter, ".git/orbit-sync/signers-pin.json", {
      schema: 1,
      root: "1111111111111111111111111111111111111111",
      commit: "6666666666666666666666666666666666666666",
      fingerprints: ["SHA256:syntheticKeyLinwei0000000000000000000000000"],
      how: "pinned",
      at: Date.parse("2026-09-01T00:00:00.000Z"),
    });
    await writeJson(adapter, ".git/orbit-sync/transport.json", {
      proactiveAuth: false,
      at: Date.parse("2026-09-15T09:50:00.000Z"),
    });
    await writeJson(adapter, ".git/orbit-sync/trust-cache.json", {
      schema: 1,
      verifiedHead: "6666666666666666666666666666666666666666",
    });
    await writeJson(adapter, ".git/orbit-sync/held-merges.json", {
      schema: 1,
      paths: {
        "Docs/同步冲突页.md": {
          at: Date.parse("2026-09-14T15:00:00.000Z"),
          from: "Docs/同步冲突页.md",
        },
      },
    });
    await writeJson(adapter, ".git/orbit-sync/held-deletes.json", { schema: 1, paths: {} });
    await writeText(adapter, ".git/orbit-sync/private-moves.jsonl", `${JSON.stringify({ from: "Drafts/草稿.md", to: "Docs/原名页面.md", at: "2026-09-02T09:00:00.000Z" })}\n`);
    await writeJson(adapter, ".git/orbit-sync/maintenance.json", { at: Date.parse("2026-09-14T00:00:00.000Z") });
    await writeJson(adapter, ".git/orbit-sync/access-audit.json", {
      schema: 1,
      cursor: "6666666666666666666666666666666666666666",
      crossed: [{ commit: "5555555555555555555555555555555555555555", path: "Docs/公开手册.md" }],
    });
    if (hasFile(obsidianRoot, "orbit-sync/src/half-moves.js")) {
      const { HalfMoves } = reqPrimary("orbit-sync/src/half-moves.js");
      const hm = new HalfMoves();
      await hm.keep(
        {
          writeJson: async (rel, val) => writeJson(adapter, `.git/${rel}`, val),
          removeJson: async () => {},
        },
        new Map([["Docs/半途中断页面.md", "Archive/2026-09-13-归档/Docs/半途中断页面.md"]]),
      );
      await writeJson(adapter, ".git/orbit-sync/held-config.json", {
        schema: 1,
        paths: {
          ".obsidian/plugins/orbit-board/data.json": {
            head: "6666666666666666666666666666666666666666",
            disk: "7777777777777777777777777777777777777777",
            reason: "waiting",
            at: Date.parse("2026-09-14T13:00:00.000Z"),
          },
        },
        ran: {},
        pending: {},
      });
      await writeJson(adapter, ".git/orbit-sync/held-since.json", {
        schema: 1,
        paths: {
          "Docs/同步冲突页.md": {
            action: "edit",
            since: Date.parse("2026-09-14T15:00:00.000Z"),
          },
        },
      });
      await writeJson(adapter, ".git/orbit-sync/disk-names.json", {
        schema: 1,
        following: ["docs/季度方案.md"],
      });
      await writeJson(adapter, ".git/orbit-sync/renames.json", {
        schema: 1,
        renames: [["Docs/原名页面.md", "Docs/更名后页面.md", Date.parse("2026-09-04T09:00:00.000Z")]],
      });
    }

    clock.setWallClock("2026-09-14T16:30:00.000Z");
    host.app.saveLocalStorage("orbit-ui-draft:notice", {
      text: "下周例会同步 dev.24 进展",
      at: Date.parse("2026-09-14T16:30:00.000Z"),
    });
    if (hasFile(obsidianRoot, "orbit-core/collab/kept-settings.js")) {
      const { KeptSettings } = reqPrimary("orbit-core/collab/kept-settings.js");
      new KeptSettings(host.app).put("Docs/季度方案.md", FIXED_IDS.docIdMain);
    }

    const localStorageSnapshot = {
      "orbit-identity-device": TEAM_MEMBERS[0].devices[0].id,
      "orbit-comments-device": TEAM_MEMBERS[0].devices[0].short,
      "orbit-projects-device": TEAM_MEMBERS[0].devices[0].id,
      "split-explorer-device": TEAM_MEMBERS[0].devices[0].short,
      "orbit-identity-team": { tieBreaker: "linwei" },
      "orbit-comments-drafts:linwei": {
        version: 1,
        compose: { "Docs/季度方案.md::document": "草稿：待补充离线冲突测试用例" },
        replies: {},
      },
      "orbit-ui-draft:notice": host.app.loadLocalStorage("orbit-ui-draft:notice"),
      ...(host.app.loadLocalStorage("orbit-store-removals")
        ? { "orbit-store-removals": host.app.loadLocalStorage("orbit-store-removals") }
        : {}),
      ...(host.app.loadLocalStorage("orbit-kept-settings")
        ? { "orbit-kept-settings": host.app.loadLocalStorage("orbit-kept-settings") }
        : {}),
    };
    const secretStorageSnapshot = {
      "orbit-projects-github-linwei": "synthetic-token-placeholder-linwei",
    };

    journalPrimary.dispose();
    if (journalPeer !== journalPrimary) journalPeer.dispose();

    const files = collectDiskFiles(disk, { excludePrefixes: [".obsidian/app.json", ".obsidian/appearance.json"] });
    const bundle = {
      name,
      meta: {
        edition: "team",
        build: meta.tag,
        buildVersion: meta.build,
        layout: 2,
        storeRoot: "Collaboration",
        referenceClock: "2026-09-15T12:00:00.000Z",
        mixed: isMixed,
      },
      files,
      localStorage: localStorageSnapshot,
      secretStorage: secretStorageSnapshot,
    };

    const expected = await readTeamStore({
      obsidianRoot,
      bundle,
      now: "2026-09-15T12:00:00.000Z",
      description: isMixed
        ? "Team vault where a dev.20 device (mayabrooks) and a dev.23 device (linwei/chenmo) wrote alternately."
        : `Team vault written by ${meta.tag} with 3 members, 6 devices, and 3 agents.`,
    });

    return { bundle, expected };
  } finally {
    await host.dispose();
  }
}

export { FIXED_IDS };
