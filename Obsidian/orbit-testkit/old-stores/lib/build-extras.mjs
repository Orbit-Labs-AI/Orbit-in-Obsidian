import { createBuildHost, collectDiskFiles } from "./env.mjs";
import { PERSONAL_DEVICES, TEAM_MEMBERS, buildRosterNote } from "./fixtures-data.mjs";
import { readPersonalStore } from "./read-personal.mjs";
import { readTeamStore } from "./read-team.mjs";

const REFERENCE_CLOCK = "2026-09-15T12:00:00.000Z";

const AGED_IDS = Object.freeze({
  taskCanceled: "a1000000-0000-4000-8000-000000000001",
  taskArchived: "a1000000-0000-4000-8000-000000000002",
  taskFollowsMoved: "a1000000-0000-4000-8000-000000000003",
  decisionPackGen1: "a2000000-0000-4000-8000-000000000001",
  decisionPackGen2: "a2000000-0000-4000-8000-000000000002",
  commentPackGen1: "a3000000-0000-4000-8000-000000000001",
  commentPackGen1Reply: "a3000000-0000-4000-8000-000000000002",
  commentPackGen2: "a3000000-0000-4000-8000-000000000003",
  docMoved: "a4000000-0000-4000-8000-000000000001",
  docLegacy: "a4000000-0000-4000-8000-000000000002",
  histGen1A: "a5000000-0000-4000-8000-000000000001",
  histGen1B: "a5000000-0000-4000-8000-000000000002",
  histGen2A: "a5000000-0000-4000-8000-000000000003",
  histGen2B: "a5000000-0000-4000-8000-000000000004",
  histActive: "a5000000-0000-4000-8000-000000000005",
  retiredDevice: "11111111-1111-4111-8111-000000000099",
});

const OVERLAY_IDS = Object.freeze({
  decisionOverlay: "b1000000-0000-4000-8000-000000000001",
  lifePartialOp: "b2000000-0000-4000-8000-000000000001",
  lifeActionId: "b2000000-0000-4000-8000-000000000002",
  docOverlay: "b3000000-0000-4000-8000-000000000001",
  docPendingArchive: "b3000000-0000-4000-8000-000000000002",
  personalTask: "c1000000-0000-4000-8000-000000000001",
  personalPubDeleted: "c2000000-0000-4000-8000-000000000001",
  personalPubActive: "c2000000-0000-4000-8000-000000000002",
});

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

async function initTeamShell(env, { build, clock }) {
  const { host, requireFromBuild } = env;
  const { adapter } = host.vault;
  const storeLayout = requireFromBuild("orbit-core/collab/store-layout.js");
  storeLayout.setStoreRoot("Collaboration");
  storeLayout.setLayout(2);

  const { DEFAULT_SCOPE, validateScope } = requireFromBuild("orbit-core/collab/markdown.js");
  const { validateTeam, validateDevice, DECISION_FORMAT } = requireFromBuild("orbit-core/collab/core-constants.js");
  const { serializeAccess } = requireFromBuild("orbit-core/collab/access.js");
  const { catalogText } = requireFromBuild("orbit-collab-core/store-catalog.js");

  await writeJson(adapter, "Collaboration/store.json", { schema: 1, layout: 2 });
  await writeText(adapter, "Collaboration/team/catalog.json", catalogText(2));
  const teamSettings = {
    schema: 1,
    tieBreaker: "linwei",
    decisionFormat: DECISION_FORMAT,
    decisionFormatBy: "linwei",
    decisionFormatAt: "2026-06-01T09:00:00.000Z",
    changedBy: "linwei",
    changedAt: "2026-06-01T09:00:00.000Z",
  };
  const teamObj = validateTeam(teamSettings);
  await writeJson(adapter, "Collaboration/team/team.json", teamSettings);
  const scopeObj = validateScope({
    ...DEFAULT_SCOPE,
    watchedFolders: [""],
    rosterSource: "团队/团队成员名册.md",
  });
  await writeJson(adapter, "Collaboration/team/scope.json", scopeObj);
  await writeJson(adapter, "Collaboration/team/members.json", {
    schema: 1,
    members: TEAM_MEMBERS.map(m => ({ id: m.login, label: m.name, role: m.role })),
  });
  await writeText(adapter, "团队/团队成员名册.md", buildRosterNote());
  for (const m of TEAM_MEMBERS) {
    await writeJson(adapter, `Collaboration/team/folders/${m.login}.json`, {
      schema: 1,
      login: m.login,
      token: `tok-${m.login}`,
      folders: {
        member: { path: m.folder },
        weekly: { path: m.weeklyFolder },
      },
    });
  }
  await writeJson(adapter, "Tools/obsidian/sync.json", {
    schema: 1,
    maintainers: ["linwei"],
    plugins: {
      "orbit-identity": { policy: "keys", keys: ["memberRoot", "weeklyFolder"], local: ["language"], defaults: {} },
    },
    startup: [],
  });
  await writeText(adapter, "Tools/obsidian/access.json", serializeAccess({
    enforce: true,
    rules: {
      "Docs/": { owners: ["linwei"], editors: ["mayabrooks", "chenmo"], duty: "Shared docs" },
    },
  }));

  const devFile = `${TEAM_MEMBERS[0].login}--${TEAM_MEMBERS[0].devices[0].id}.json`;
  await writeJson(
    adapter,
    `Collaboration/state/devices/${devFile}`,
    validateDevice({
      schema: 1,
      login: TEAM_MEMBERS[0].login,
      device: TEAM_MEMBERS[0].devices[0].id,
      build,
      decisionFormat: DECISION_FORMAT,
      at: "2026-09-14T10:00:00.000Z",
    }, devFile),
  );

  return { storeLayout, teamObj, validateDevice, DECISION_FORMAT };
}

export async function buildAgedTeamStore({ obsidianRoot }) {
  const name = "team-dev23-aged";
  const build = "0.1.0+2026.09.15-dev.23";
  const env = createBuildHost({ obsidianRoot, now: "2026-06-01T09:00:00.000Z", seed: 2301, appId: `build-${name}` });
  const { host, disk, clock, requireFromBuild } = env;
  const { adapter } = host.vault;

  try {
    const { storeLayout, teamObj, validateDevice, DECISION_FORMAT } = await initTeamShell(env, { build, clock });
    const { Journal } = requireFromBuild("orbit-core/collab/journal.js");
    const { appendTask } = requireFromBuild("orbit-core/collab/personal-tasks.js");
    const { captureAnchor } = requireFromBuild("orbit-core/collab/comment-anchor.js");
    const { HistoryStore, PACK_LIMITS } = requireFromBuild("orbit-collab-core/history-store.js");
    const { recordId: docRecordId, recordText: docRecordText } = requireFromBuild("orbit-collab-core/document-lifecycle.js");

    const retiredFile = `linwei--${AGED_IDS.retiredDevice}.json`;
    await writeJson(
      adapter,
      `Collaboration/state/devices/${retiredFile}`,
      validateDevice({
        schema: 1,
        login: "linwei",
        device: AGED_IDS.retiredDevice,
        build: "0.1.0+2026.01.10-dev.18",
        decisionFormat: DECISION_FORMAT,
        at: "2026-01-10T08:00:00.000Z",
      }, retiredFile),
    );

    const movedFinalText = [
      "---",
      "Owner: linwei",
      "---",
      "# 最终命名页：历经两步迁移的文档 🧭",
      "",
      "此段落承载了第一代打包评论并在打包之后再次修订。",
      "",
      "第二段用于第二代事件包的独立归档验证。",
      "",
    ].join("\n");
    await writeText(adapter, "Docs/最终命名页.md", movedFinalText);

    const legacyNoteText = [
      "---",
      "Owner: linwei",
      `orbit_folder_token: "legacy-folder-token-01"`,
      `orbit_document_id: "${AGED_IDS.docLegacy}"`,
      "orbit_published: true",
      "orbit_owner: linwei",
      "orbit_member: mayabrooks",
      "orbit_editors:",
      "  - mayabrooks",
      "  - chenmo",
      "orbit_reviewers:",
      "  - chenmo",
      "orbit_review_round: 2",
      "orbit_review_decision: approved",
      "orbit_related:",
      "  - Drafts/旧草案.md",
      "orbit_period: 2026 Q3",
      "orbit_author: linwei",
      "---",
      "# 旧版前置属性与历史链接兼容样例",
      "",
      "参见历史路径 [[Drafts/旧草案.md]]（历经两次重命名，最终指向 Docs/最终命名页.md）。",
      "",
    ].join("\n");
    await writeText(adapter, "Docs/旧版属性样例.md", legacyNoteText);

    const linweiTasksPath = `${TEAM_MEMBERS[0].folder}/任务与待办.md`;
    let tasksRaw = "---\nOwner: linwei\norbit_kind: personal-tasks\n---\n";
    tasksRaw = appendTask(tasksRaw, {
      version: 1,
      id: AGED_IDS.taskCanceled,
      owner: "linwei",
      title: "已取消的旧方案验证任务",
      status: "canceled",
      assignees: ["linwei"],
      permission: "team",
      editors: [],
      priority: "low",
      createdAt: "2026-07-02T09:00:00.000Z",
      updatedAt: "2026-07-10T11:00:00.000Z",
    }, "改用新架构后取消此任务。");
    tasksRaw = appendTask(tasksRaw, {
      version: 1,
      id: AGED_IDS.taskArchived,
      owner: "linwei",
      title: "已归档的季度复盘任务",
      status: "done",
      assignees: ["mayabrooks"],
      permission: "team",
      editors: ["mayabrooks"],
      priority: "medium",
      archived: true,
      createdAt: "2026-06-15T09:00:00.000Z",
      updatedAt: "2026-07-01T10:00:00.000Z",
    }, "季度结束后显式归档。");
    tasksRaw = appendTask(tasksRaw, {
      version: 1,
      id: AGED_IDS.taskFollowsMoved,
      owner: "linwei",
      title: "跟进两步更名文档的旧路径引用",
      status: "todo",
      assignees: ["chenmo"],
      permission: "team",
      editors: [],
      priority: "high",
      links: ["Drafts/旧草案.md"],
      createdAt: "2026-08-01T09:00:00.000Z",
      updatedAt: "2026-09-05T10:00:00.000Z",
    }, "任务仍保留最初指向 Drafts/旧草案.md 的旧链接。");
    await writeText(adapter, linweiTasksPath, tasksRaw);

    const docMoves = [
      { event: "moved", path: "Drafts/旧草案.md", to: "Docs/过渡页面.md", documentId: AGED_IDS.docMoved, at: "2026-06-10T09:00:00.000Z", by: "linwei", commit: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" },
      { event: "moved", path: "Docs/过渡页面.md", to: "Docs/最终命名页.md", documentId: AGED_IDS.docMoved, at: "2026-07-15T09:00:00.000Z", by: "mayabrooks", commit: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" },
    ];
    for (const ev of docMoves) {
      const rec = { schema: 1, id: docRecordId(ev.commit, ev.event, ev.path), ...ev };
      await writeText(adapter, storeLayout.recordAt("documents", rec.id, rec.at), docRecordText(rec));
    }

    let actor = "linwei";
    const journal = new Journal({
      adapter,
      actor: () => actor,
      isAdmin: login => login === "linwei",
      team: () => teamObj,
      checkIgnore: async () => false,
      externalDocument: () => ({ values: { owner: "linwei", permission: "team", editors: [] }, conflicts: {} }),
    });
    await journal.refresh();

    clock.setWallClock("2026-06-05T09:00:00.000Z");
    await journal.mutate("member", "linwei", { label: "林微", aliases: ["Lin Wei"] });
    actor = "mayabrooks";
    await journal.refresh();
    await journal.mutate("member", "mayabrooks", { label: "Maya B.", aliases: ["MB"] });
    actor = "chenmo";
    await journal.refresh();
    await journal.mutate("member", "chenmo", { label: "陈默", aliases: ["Chen Mo"] });
    actor = "linwei";
    await journal.refresh();

    clock.setWallClock("2026-06-12T09:00:00.000Z");
    await journal.mutate("decision", AGED_IDS.decisionPackGen1, {
      title: "第一代归档决议：日志保留周期",
      options: [
        { id: "90d", label: "保留 90 天" },
        { id: "180d", label: "保留 180 天" },
      ],
      mode: "single",
      allowOther: false,
      eligible: ["linwei", "mayabrooks", "chenmo"],
      quorum: 2,
      closesAt: "2026-06-20T12:00:00.000Z",
      status: "open",
      outcome: "",
      rationale: "第一代事件包样本。",
      taskId: "",
      priority: "low",
      permission: "team",
      editors: [],
      links: [],
    });
    actor = "mayabrooks";
    await journal.refresh();
    await journal.mutate("ballot", `${AGED_IDS.decisionPackGen1}--mayabrooks`, {
      decisionId: AGED_IDS.decisionPackGen1,
      choices: ["90d"],
      otherText: "",
      withdrawn: false,
    });
    actor = "chenmo";
    await journal.refresh();
    await journal.mutate("ballot", `${AGED_IDS.decisionPackGen1}--chenmo`, {
      decisionId: AGED_IDS.decisionPackGen1,
      choices: ["90d"],
      otherText: "",
      withdrawn: false,
    });
    clock.setWallClock("2026-06-18T12:00:00.000Z");
    actor = "linwei";
    await journal.refresh();
    await journal.mutate("decision", AGED_IDS.decisionPackGen1, { status: "closed", outcome: "90d" });

    const q1 = "此段落承载了第一代打包评论并在打包之后再次修订。";
    const from1 = movedFinalText.indexOf(q1);
    clock.setWallClock("2026-06-14T10:00:00.000Z");
    await journal.mutate("comment", AGED_IDS.commentPackGen1, {
      taskId: "",
      decisionId: "",
      documentId: AGED_IDS.commentPackGen1,
      parentId: "",
      text: "第一代打包前的初始评论正文。",
      deleted: false,
      anchor: captureAnchor("Docs/最终命名页.md", movedFinalText, { from: from1, to: from1 + q1.length }),
      resolved: false,
    });
    clock.setWallClock("2026-06-15T10:00:00.000Z");
    actor = "mayabrooks";
    await journal.refresh();
    await journal.mutate("comment", AGED_IDS.commentPackGen1Reply, {
      taskId: "",
      decisionId: "",
      documentId: AGED_IDS.commentPackGen1,
      parentId: AGED_IDS.commentPackGen1,
      text: "First-generation reply before compaction.",
      deleted: false,
      anchor: null,
      resolved: false,
    });
    clock.setWallClock("2026-06-16T10:00:00.000Z");
    actor = "linwei";
    await journal.refresh();
    await journal.mutate("comment", AGED_IDS.commentPackGen1, { resolved: true });

    clock.setWallClock("2026-07-01T10:00:00.000Z");
    await journal.refresh();
    const pack1 = await journal.compact({ now: clock.now(), force: true });
    if (!pack1?.packs?.length) throw new Error("Expected first event pack generation in team-dev23-aged");

    clock.setWallClock("2026-07-20T09:00:00.000Z");
    await journal.mutate("decision", AGED_IDS.decisionPackGen2, {
      title: "第二代归档决议：附件校验方式",
      options: [
        { id: "sha256", label: "SHA-256 摘要" },
        { id: "size-only", label: "仅比对大小" },
      ],
      mode: "single",
      allowOther: false,
      eligible: ["linwei", "mayabrooks", "chenmo"],
      quorum: 2,
      closesAt: "2026-07-28T12:00:00.000Z",
      status: "open",
      outcome: "",
      rationale: "第二代事件包样本。",
      taskId: "",
      priority: "medium",
      permission: "team",
      editors: [],
      links: [],
    });
    actor = "mayabrooks";
    await journal.refresh();
    await journal.mutate("ballot", `${AGED_IDS.decisionPackGen2}--mayabrooks`, {
      decisionId: AGED_IDS.decisionPackGen2,
      choices: ["sha256"],
      otherText: "",
      withdrawn: false,
    });
    actor = "chenmo";
    await journal.refresh();
    await journal.mutate("ballot", `${AGED_IDS.decisionPackGen2}--chenmo`, {
      decisionId: AGED_IDS.decisionPackGen2,
      choices: ["sha256"],
      otherText: "",
      withdrawn: false,
    });
    clock.setWallClock("2026-07-25T12:00:00.000Z");
    actor = "linwei";
    await journal.refresh();
    await journal.mutate("decision", AGED_IDS.decisionPackGen2, { status: "closed", outcome: "sha256" });

    const q2 = "第二段用于第二代事件包的独立归档验证。";
    const from2 = movedFinalText.indexOf(q2);
    clock.setWallClock("2026-07-22T10:00:00.000Z");
    await journal.mutate("comment", AGED_IDS.commentPackGen2, {
      taskId: "",
      decisionId: "",
      documentId: AGED_IDS.commentPackGen2,
      parentId: "",
      text: "第二代事件包内的独立已解决评论。",
      deleted: false,
      anchor: captureAnchor("Docs/最终命名页.md", movedFinalText, { from: from2, to: from2 + q2.length }),
      resolved: false,
    });
    clock.setWallClock("2026-07-24T10:00:00.000Z");
    await journal.mutate("comment", AGED_IDS.commentPackGen2, { resolved: true });

    clock.setWallClock("2026-08-10T10:00:00.000Z");
    await journal.refresh();
    const pack2 = await journal.compact({ now: clock.now(), force: true });
    if (!pack2?.packs?.length) throw new Error("Expected second event pack generation in team-dev23-aged");

    clock.setWallClock("2026-08-28T11:00:00.000Z");
    actor = "mayabrooks";
    await journal.refresh();
    await journal.mutate("member", "mayabrooks", { label: "Maya Brooks", aliases: ["Maya B.", "MB"] });

    clock.setWallClock("2026-09-08T15:00:00.000Z");
    actor = "linwei";
    await journal.refresh();
    await journal.mutate("comment", AGED_IDS.commentPackGen1, {
      text: "第一代打包后的修订正文：确认已打包线程可被后续事件更新。",
      resolved: false,
    });
    journal.dispose();

    const historyStore = new HistoryStore(adapter);
    await ensureDir(adapter, "Collaboration/log/packs/history");
    const gen1Hist = [
      {
        schema: 1,
        id: AGED_IDS.histGen1A,
        at: "2026-06-16T09:00:00.000Z",
        observedBy: "linwei",
        actor: "linwei",
        action: "created",
        ids: [AGED_IDS.taskArchived],
        note: "第一代历史包记录 1。",
      },
      {
        schema: 1,
        id: AGED_IDS.histGen1B,
        at: "2026-06-20T09:00:00.000Z",
        observedBy: "linwei",
        actor: "mayabrooks",
        action: "completed",
        ids: [AGED_IDS.taskArchived],
        note: "第一代历史包记录 2。",
      },
    ];
    for (const rec of gen1Hist) {
      await writeJson(adapter, storeLayout.recordAt("history", rec.id, rec.at), rec);
    }
    clock.setWallClock("2026-07-05T10:00:00.000Z");
    const hPack1 = await historyStore.pack("linwei", {
      now: clock.now(),
      limits: { ...PACK_LIMITS, minFiles: 2, minAge: 7 * 864e5 },
      ignored: async () => false,
    });
    if (!hPack1.packs.length) throw new Error("Expected first history pack generation in team-dev23-aged");

    const gen2Hist = [
      {
        schema: 1,
        id: AGED_IDS.histGen2A,
        at: "2026-07-08T09:00:00.000Z",
        observedBy: "linwei",
        actor: "linwei",
        action: "created",
        ids: [AGED_IDS.taskCanceled],
        note: "第二代历史包记录 1。",
      },
      {
        schema: 1,
        id: AGED_IDS.histGen2B,
        at: "2026-07-10T11:00:00.000Z",
        observedBy: "linwei",
        actor: "linwei",
        action: "canceled",
        ids: [AGED_IDS.taskCanceled],
        note: "第二代历史包记录 2。",
      },
    ];
    for (const rec of gen2Hist) {
      await writeJson(adapter, storeLayout.recordAt("history", rec.id, rec.at), rec);
    }
    clock.setWallClock("2026-08-15T10:00:00.000Z");
    const hPack2 = await historyStore.pack("linwei", {
      now: clock.now(),
      limits: { ...PACK_LIMITS, minFiles: 2, minAge: 7 * 864e5 },
      ignored: async () => false,
    });
    if (!hPack2.packs.length) throw new Error("Expected second history pack generation in team-dev23-aged");

    const activeHist = {
      schema: 1,
      id: AGED_IDS.histActive,
      at: "2026-09-12T09:00:00.000Z",
      observedBy: "linwei",
      actor: "chenmo",
      action: "updated",
      ids: [AGED_IDS.taskFollowsMoved],
      note: "最近活跃历史记录。",
    };
    await writeJson(adapter, storeLayout.recordAt("history", activeHist.id, activeHist.at), activeHist);
    historyStore.dispose();

    const files = collectDiskFiles(disk, { excludePrefixes: [".obsidian/app.json", ".obsidian/appearance.json"] });
    const bundle = {
      name,
      meta: {
        edition: "team",
        build: "orbit-collab-v0.1.0-dev.23",
        layout: 2,
        storeRoot: "Collaboration",
        referenceClock: REFERENCE_CLOCK,
      },
      files,
      localStorage: {
        "orbit-identity-device": TEAM_MEMBERS[0].devices[0].id,
      },
      secretStorage: {},
    };
    const expected = await readTeamStore({
      obsidianRoot,
      bundle,
      now: REFERENCE_CLOCK,
      description: "Aged Team dev.23 store with two event pack generations, a post-pack edit to a packed comment thread, two history pack generations, a renamed member, a retired device, a two-step moved page with old links, cancelled and archived tasks, and all 12 surveyed legacy frontmatter keys.",
      peopleMustStillSee: null,
      knownReaderDefects: [],
    });
    return { bundle, expected };
  } finally {
    await host.dispose();
  }
}

export async function buildTeamDeviceOverlayStore({ obsidianRoot }) {
  const name = "team-dev23-device-overlay";
  const build = "0.1.0+2026.09.15-dev.23";
  const env = createBuildHost({ obsidianRoot, now: "2026-09-10T09:00:00.000Z", seed: 2302, appId: `build-${name}` });
  const { host, disk, clock, requireFromBuild } = env;
  const { adapter } = host.vault;

  try {
    const { storeLayout, teamObj } = await initTeamShell(env, { build, clock });
    const { Journal } = requireFromBuild("orbit-core/collab/journal.js");
    const { serialize: serializeProjectBindings } = requireFromBuild("orbit-projects/src/bindings.js");
    const { rememberVerifiedLayout } = requireFromBuild("orbit-sync/src/layout-sync.js");
    const { syncDevice } = requireFromBuild("orbit-collab-core/sync-device.js");
    const { Retries } = requireFromBuild("orbit-collab-core/lifecycle-retries.js");
    const { discussionDrafts } = requireFromBuild("orbit-core/comments/draft-store.js");
    const { OwnHistory } = requireFromBuild("orbit-core/split-explorer/own-history.js");
    const lifeRec = requireFromBuild("orbit-collab-core/lifecycle-records.js");
    const splitHistory = requireFromBuild("orbit-core/split-explorer/history.js");

    await writeText(adapter, "Docs/overlay-note.md", "---\nOwner: linwei\n---\n# 设备叠加配置样例\n\n引用附件 ![[Attachments/diagram.svg]]。\n");
    await writeText(adapter, "Docs/待重试归档页.md", "---\nOwner: linwei\n---\n# 待重试归档页\n\n用于验证部分完成后的设备重试队列。\n");
    await writeText(adapter, "Attachments/diagram.svg", "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"80\" height=\"40\"><text x=\"8\" y=\"24\">orbit</text></svg>\n");
    await writeJson(adapter, "Attachments/清单.json", {
      schema: 1,
      updatedAt: "2026-09-12T09:00:00.000Z",
      items: [
        { path: "Attachments/diagram.svg", linkedFrom: ["Docs/overlay-note.md"] },
      ],
    });

    await writeJson(adapter, "Tools/obsidian/protection.json", {
      schema: 1,
      paths: ["AGENTS.md", "Tools/obsidian/"],
      allow: ["Memory/members/{login}.md"],
      topLevel: true,
      gitHook: false,
      privateFolder: "私有",
    });

    const teamLayout = {
      schema: 1,
      left: {
        id: "left-split",
        type: "split",
        direction: "horizontal",
        children: [
          {
            id: "left-tabs",
            type: "tabs",
            children: [
              { id: "explorer-leaf", type: "leaf", state: { type: "file-explorer", state: {} } },
            ],
          },
        ],
      },
      right: {
        id: "right-split",
        type: "split",
        direction: "horizontal",
        children: [
          {
            id: "right-tabs",
            type: "tabs",
            children: [
              { id: "notify-leaf", type: "leaf", state: { type: "orbit-notify-view", state: {} } },
            ],
          },
        ],
      },
      "left-ribbon": {
        hiddenItems: {
          "orbit-notify:Orbit Notify": false,
          "orbit-board:Orbit Board": false,
        },
      },
    };
    await writeJson(adapter, "Tools/obsidian/layout.json", teamLayout);

    await writeText(adapter, "Tools/obsidian/projects.json", serializeProjectBindings({
      projects: {
        handbook: {
          name: "Orbit Synthetic Handbook",
          folder: "Docs",
          repo: "orbit-synthetic/handbook",
          docs: "docs",
        },
      },
    }));

    await writeJson(adapter, "Tools/obsidian/registries.json", {
      version: 1,
      archive: { retentionDays: 45 },
      registries: [
        {
          id: "attachments",
          path: "Attachments/清单.json",
          format: "teamhub-attachments",
          files: "Attachments",
          excluded: ["Archive", "私有", "系统/私有"],
        },
      ],
    });

    await writeText(adapter, ".split-explorer", "Docs/ : shared\nDrafts/ : workspace\n");
    const outsideEntry = {
      v: 1,
      id: "ext-exp-0001",
      time: "2026-09-12T08:30:00.000Z",
      sequence: 1,
      clock: 1,
      refs: [],
      device: TEAM_MEMBERS[0].devices[0].short,
      type: "rename",
      from: "Drafts/临时草稿.md",
      to: "Docs/overlay-note.md",
    };
    await writeText(
      adapter,
      splitHistory.historyFile(outsideEntry, ".split-explorer-history", ""),
      `${JSON.stringify(outsideEntry)}\n`,
    );

    const journal = new Journal({
      adapter,
      actor: () => "linwei",
      isAdmin: login => login === "linwei",
      team: () => teamObj,
      checkIgnore: async () => false,
      externalDocument: () => ({ values: { owner: "linwei", permission: "team", editors: [] }, conflicts: {} }),
    });
    await journal.refresh();
    await journal.mutate("member", "linwei", { label: "林微", aliases: ["Lin Wei"] });
    await journal.mutate("decision", OVERLAY_IDS.decisionOverlay, {
      title: "设备叠加样例决议：统一工作区标签栏",
      options: [
        { id: "apply", label: "同步侧栏结构" },
        { id: "manual", label: "各自维护" },
      ],
      mode: "single",
      allowOther: false,
      eligible: ["linwei", "mayabrooks", "chenmo"],
      quorum: 2,
      closesAt: "2026-09-25T12:00:00.000Z",
      status: "open",
      outcome: "",
      rationale: "用于绑定 per-actor 决策讨论草稿。",
      taskId: "",
      priority: "medium",
      permission: "team",
      editors: [],
      links: [{ kind: "page", relation: "link", target: "Docs/overlay-note.md" }],
    });
    journal.dispose();

    const partialOp = lifeRec.withState(lifeRec.createOperation({
      id: OVERLAY_IDS.lifePartialOp,
      action: "archive",
      actor: "linwei",
      device: TEAM_MEMBERS[0].devices[0].id,
      at: "2026-09-14T11:00:00.000Z",
      documents: [{ path: "Docs/待重试归档页.md", to: "Archive/2026-09-14-归档/Docs/待重试归档页.md", documentId: OVERLAY_IDS.docPendingArchive }],
      items: [{ kind: "decision", id: OVERLAY_IDS.decisionOverlay, choice: "archive", step: "flag", done: false }],
      attachments: [{ path: "Attachments/diagram.svg", to: "Archive/2026-09-14-归档/Attachments/diagram.svg", choice: "archive", done: false }],
    }), "partial", [{ target: "Attachments/diagram.svg", error: "interrupted before attachment move" }]);
    await writeText(adapter, storeLayout.recordAt("lifecycle", partialOp.id, partialOp.at), lifeRec.operationText(partialOp));
    const actionEntry = lifeRec.createAction({
      id: OVERLAY_IDS.lifeActionId,
      action: "operation.resume",
      actor: "linwei",
      device: TEAM_MEMBERS[0].devices[0].id,
      at: "2026-09-14T11:01:00.000Z",
      target: "Docs/待重试归档页.md",
      cause: partialOp.id,
      summary: "Interrupted archive awaiting retry on device.",
      undo: "lifecycle.revert",
      changes: [{ path: "Docs/待重试归档页.md", step: "staged" }],
    });
    const actionPath = lifeRec.actionFile("Collaboration/log/lifecycle", TEAM_MEMBERS[0].devices[0].id, actionEntry.at);
    await writeText(adapter, actionPath, lifeRec.actionLine(actionEntry));

    await syncDevice(host.app).write({
      enabled: true,
      gitBinary: "/opt/homebrew/bin/git",
      fetchSeconds: 15,
      letObsidianGit: false,
      obsidianGit: null,
      branch: "main",
      upstream: "origin/main",
    });
    await writeJson(adapter, ".obsidian/plugins/orbit-sync/local.json", {
      enabled: true,
      gitBinary: "/opt/homebrew/bin/git",
      fetchSeconds: 15,
      letObsidianGit: false,
      obsidianGit: null,
      branch: "main",
      upstream: "origin/main",
    });
    await writeJson(adapter, ".obsidian/plugins/orbit-sync/config-state.json", {
      schema: 1,
      appliedHead: "7777777777777777777777777777777777777777",
      keepsAppearance: true,
      appearance: { baseFontSize: 16, cssTheme: "Synthetic Theme" },
    });
    await writeJson(adapter, ".obsidian/plugins/orbit-projects/data.json", {
      source: "auto",
      openIn: "tab",
      lastProject: "handbook",
    });
    await writeJson(adapter, ".obsidian/plugins/orbit-projects/snapshots/handbook.json", {
      schema: 1,
      updatedAt: "2026-09-14T08:00:00.000Z",
      items: [{ path: "Docs/overlay-note.md", sha: "abcdef123456" }],
    });

    clock.setWallClock("2026-09-14T11:05:00.000Z");
    const retries = new Retries(host.app);
    retries.begin(OVERLAY_IDS.lifePartialOp, "linwei");

    rememberVerifiedLayout(host.app, teamLayout, "Tools/obsidian/layout.json");
    host.app.saveLocalStorage("orbit-sync-workspace-applied", Date.parse("2026-09-14T11:06:00.000Z"));
    host.app.saveLocalStorage("orbit-identity-device", TEAM_MEMBERS[0].devices[0].id);
    host.app.saveLocalStorage("orbit-projects-last-login", "linwei");
    host.app.saveLocalStorage("split-explorer-sections-account", "linwei");
    host.app.saveLocalStorage("split-explorer-sections:linwei", {
      v: 1,
      grows: [55, 25, 20],
      folded: [false, false, true],
    });
    host.app.saveLocalStorage("split-explorer-history-pruned", "2026-06");
    const ownHistory = new OwnHistory(host.app);
    ownHistory.keep(outsideEntry);

    const decisionDraftKeeper = discussionDrafts(host.app, () => "linwei", () => {});
    const decReplies = decisionDraftKeeper.open("orbit-decisions");
    decReplies.set(`decision:${OVERLAY_IDS.decisionOverlay}`, {
      text: "未发送的决议讨论草稿：建议先在测试库验证布局。",
      open: true,
      compose: true,
      parentId: "",
      actor: "linwei",
      at: Date.parse("2026-09-14T14:20:00.000Z"),
    });
    decisionDraftKeeper.dispose();

    const publishScope = { page: "Docs/overlay-note.md", repo: "orbit-synthetic/handbook" };
    host.app.saveLocalStorage(
      `orbit-projects-publication:${JSON.stringify(publishScope)}`,
      JSON.stringify({
        branch: "orbit/publish-overlay-note",
        hash: "a1b2c3d4e5f6",
        head: "8888888888888888888888888888888888888888",
        created: true,
        uploaded: false,
        commit: "",
        number: 0,
      }),
    );

    const overlayKeys = [
      "orbit-lifecycle-retries",
      "orbit-sync-team-layout",
      "orbit-sync-workspace-applied",
      "orbit-identity-device",
      "orbit-projects-last-login",
      "split-explorer-sections-account",
      "split-explorer-sections:linwei",
      "split-explorer-history-pruned",
      "split-explorer-own-history",
      "orbit-decisions-drafts:linwei",
      "orbit-decisions-unsent:linwei",
      `orbit-projects-publication:${JSON.stringify(publishScope)}`,
    ];
    const localStorageSnapshot = {};
    for (const key of overlayKeys.sort()) {
      const value = host.app.loadLocalStorage(key);
      if (value !== null && value !== undefined) localStorageSnapshot[key] = value;
    }

    const files = collectDiskFiles(disk, { excludePrefixes: [".obsidian/app.json", ".obsidian/appearance.json"] });
    const bundle = {
      name,
      meta: {
        edition: "team",
        build: "orbit-collab-v0.1.0-dev.23",
        layout: 2,
        storeRoot: "Collaboration",
        referenceClock: REFERENCE_CLOCK,
      },
      files,
      localStorage: localStorageSnapshot,
      secretStorage: {
        "orbit-projects-github-linwei": "synthetic-overlay-token-placeholder",
      },
    };
    const expected = await readTeamStore({
      obsidianRoot,
      bundle,
      now: REFERENCE_CLOCK,
      description: "Team dev.23 device and team-config overlay covering the four remaining managed files (layout, protection, projects, registries), plugin-local sync settings with custom gitBinary, lifecycle retry state, verified layout cache and workspace latch, split sections/own-history/pruned state and outside-store .split-explorer-history, last login, per-actor decision draft, and publish outbox.",
      peopleMustStillSee: null,
      knownReaderDefects: [],
    });
    return { bundle, expected };
  } finally {
    await host.dispose();
  }
}

export async function buildPersonalDeviceOverlayStore({ obsidianRoot }) {
  const name = "personal-0.0.12-device-overlay";
  const build = "0.0.12+2026.09.15";
  const env = createBuildHost({ obsidianRoot, now: "2026-09-10T09:00:00.000Z", seed: 1202, appId: `build-${name}` });
  const { host, disk, clock, requireFromBuild } = env;
  const { adapter } = host.vault;

  let ws = null;
  try {
    const { ensureStore } = requireFromBuild("orbit-personal/plugins/orbit-personal/src/store-start.js");
    const { WorkspaceService } = requireFromBuild("orbit-personal/plugins/orbit-personal/src/workspace.js");
    const { deviceNotes } = requireFromBuild("orbit-personal/plugins/orbit-projects/src/publish-run.js");
    const bindingsMod = requireFromBuild("orbit-personal/plugins/orbit-projects/src/bindings.js");
    const { savePublication } = bindingsMod;

    await ensureStore(host.app, { today: () => "2026-09-01" });
    const projectBindings = [
      {
        id: "orbit-synthetic/personal-notes",
        name: "Personal Notes",
        repo: "orbit-synthetic/personal-notes",
        folder: "Docs",
        branch: "main",
        host: "github.com",
        isDefault: true,
      },
    ];
    if (typeof bindingsMod.changeBindings === "function") {
      await bindingsMod.changeBindings(host.vault, () => projectBindings);
    } else {
      await bindingsMod.saveBindings(host.vault, projectBindings);
    }
    await writeJson(adapter, `Orbit/data/devices/${PERSONAL_DEVICES[0].id}.json`, {
      schema: 1,
      device: PERSONAL_DEVICES[0].id,
      build,
      at: "2026-09-14T10:00:00.000Z",
    });

    await writeText(adapter, "Docs/已发笔记.md", "---\ntags: [personal]\n---\n# 已发布笔记\n\n此笔记仍保留在库中，且有一条待同步的发送中记录。\n");
    await writeText(adapter, ".split-explorer", "Docs/ : Notes\n");

    await host.start();
    await host.metadataCache.flush();

    const pluginStub = {
      app: host.app,
      settings: { language: "zh-CN", remindersEnabled: true },
      deviceId: () => PERSONAL_DEVICES[0].id,
      setIssue: () => {},
      registerEvent: () => {},
      logger: { warn: () => {}, error: () => {}, info: () => {} },
    };
    ws = new WorkspaceService(pluginStub);
    pluginStub.workspaceService = ws;
    await ws.start();
    clock.setWallClock("2026-09-11T09:00:00.000Z");
    await ws.createTask({
      title: "核对个人版发布缓存与草稿恢复",
      status: "todo",
      priority: "medium",
      due: "2026-09-22",
      note: "Docs/已发笔记.md",
      links: ["Docs/已发笔记.md"],
    }, OVERLAY_IDS.personalTask);
    await (ws.historyStore.flush ? ws.historyStore.flush() : ws.historyStore.lock);
    ws.dispose();
    ws = null;
    const activePub = await savePublication(host.vault, {
      id: OVERLAY_IDS.personalPubActive,
      path: "Docs/已发笔记.md",
      repo: "orbit-synthetic/personal-notes",
      kind: "issue",
      number: 11,
      url: "https://github.com/orbit-synthetic/personal-notes/issues/11",
      title: "已发布笔记",
      updatedAt: "2026-09-12T09:00:00.000Z",
    });
    const deletedPub = await savePublication(host.vault, {
      id: OVERLAY_IDS.personalPubDeleted,
      path: "Docs/已删除发布页.md",
      repo: "orbit-synthetic/personal-notes",
      kind: "issue",
      number: 9,
      url: "https://github.com/orbit-synthetic/personal-notes/issues/9",
      title: "已删除发布页",
      updatedAt: "2026-09-10T09:00:00.000Z",
    });

    const notes = deviceNotes(host.app);
    notes.keep({
      path: activePub.path,
      repo: activePub.repo,
      hash: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
      number: activePub.number,
    });
    notes.noteDeleted("Docs/已删除发布页.md", [deletedPub]);

    host.app.saveLocalStorage("orbit-personal-device", PERSONAL_DEVICES[0].id);
    host.app.saveLocalStorage("orbit-personal-started", "1");
    host.app.saveLocalStorage("orbit-ui-draft:choice", {
      text: "个人版叠加样例中未发送的选择草稿。",
      at: Date.parse("2026-09-14T16:10:00.000Z"),
    });
    host.app.saveLocalStorage("orbit-comments-drafts", {
      version: 1,
      compose: { "Docs/已发笔记.md::document": "未发送的个人评论草稿" },
      replies: {},
    });

    await writeJson(adapter, ".obsidian/plugins/orbit-projects/data.json", { defaultHost: "github.com" });
    await writeJson(adapter, ".obsidian/plugins/orbit-projects/snapshots/notes.json", {
      schema: 1,
      updatedAt: "2026-09-14T09:00:00.000Z",
      repos: ["orbit-synthetic/personal-notes"],
    });

    const personalKeys = [
      "orbit-personal-device",
      "orbit-personal-started",
      "orbit-projects-publications",
      "orbit-ui-draft:choice",
      "orbit-comments-drafts",
    ];
    const localStorageSnapshot = {};
    for (const key of personalKeys.sort()) {
      const value = host.app.loadLocalStorage(key);
      if (value !== null && value !== undefined) localStorageSnapshot[key] = value;
    }

    const files = collectDiskFiles(disk, { excludePrefixes: [".obsidian/app.json", ".obsidian/appearance.json"] });
    const bundle = {
      name,
      meta: {
        edition: "personal",
        build: "orbit-personal-v0.0.12",
        layout: 1,
        storeRoot: "Orbit",
        referenceClock: REFERENCE_CLOCK,
      },
      files,
      localStorage: localStorageSnapshot,
      secretStorage: {
        "orbit-projects-token": "synthetic-personal-overlay-token",
      },
    };
    const expected = await readPersonalStore({
      obsidianRoot,
      bundle,
      now: REFERENCE_CLOCK,
      description: "Personal 0.0.12 device overlay covering the deleted-publication cache (sent + deleted entries via deviceNotes), surviving UI/comment drafts, and rebuildable project snapshot cache.",
      peopleMustStillSee: null,
      knownReaderDefects: [],
    });
    return { bundle, expected };
  } finally {
    ws?.dispose?.();
    await host.dispose();
  }
}
