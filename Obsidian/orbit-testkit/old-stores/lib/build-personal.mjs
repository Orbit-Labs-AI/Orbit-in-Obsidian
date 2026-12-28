import fs from "node:fs";
import path from "node:path";

import { createBuildHost, collectDiskFiles } from "./env.mjs";
import { PERSONAL_DEVICES, BUILD_META, buildLargeSpecNote } from "./fixtures-data.mjs";
import { readPersonalStore } from "./read-personal.mjs";

const FIXED_IDS = Object.freeze({
  taskOpen: "80000000-0000-4000-8000-000000000001",
  taskChild: "80000000-0000-4000-8000-000000000002",
  taskDone: "80000000-0000-4000-8000-000000000003",
  taskPad: "80000000-0000-4000-8000-000000000004",
  taskArchived: "80000000-0000-4000-8000-000000000005",
  taskDocNote: "80000000-0000-4000-8000-000000000006",
  taskCancelled: "80000000-0000-4000-8000-000000000007",
  taskDeletedCrossDevice: "80000000-0000-4000-8000-000000000008",
  noticeAgentId: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  choiceOpen: "81000000-0000-4000-8000-000000000001",
  choiceSettled: "81000000-0000-4000-8000-000000000002",
  choiceArchived: "81000000-0000-4000-8000-000000000003",
  choiceDeleted: "81000000-0000-4000-8000-000000000004",
  pubMain: "82000000-0000-4000-8000-000000000001",
  lifePartialOp: "83000000-0000-4000-8000-000000000001",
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

function makeStudyNoteBefore() {
  return [
    "---",
    "added: 2026-08-20",
    "updated: 2026-09-10",
    "orbit_review: pending",
    "---",
    "# 个人学习与存储迁移笔记 📚",
    "",
    "本段落用于个人版评论锚点测试：即使顶部插入导语，批注依然可以准确跟随段落位置。",
    "",
    "第二段用于已解决批注测试：记录双设备离线编辑与历史留痕的边界情形。",
    "",
    "架构参考图：![[架构简图.svg]]",
    "",
    "- [ ] 整理双设备离线合并清单",
    "- [x] 核对个人版任务数据库字段 ✅",
    "",
  ].join("\n");
}

function makeStudyNoteAfter() {
  return makeStudyNoteBefore().replace(
    "# 个人学习与存储迁移笔记 📚\n\n",
    "# 个人学习与存储迁移笔记 📚\n\n> 新增前置说明：用于制造正文偏移，验证个人版评论锚点追踪。\n\n",
  );
}

function makeDocumentTaskNote() {
  return [
    "---",
    "added: 2026-08-22",
    "orbit_kind: document-task",
    `orbit_id: ${FIXED_IDS.taskDocNote}`,
    "orbit_status: in-progress",
    "orbit_priority: high",
    "orbit_due: 2026-09-28",
    "---",
    "# 独立文档任务：验证个人版导出与属性整理",
    "",
    "本笔记作为 document-task 存在，不依赖团队成员字段。",
    "",
  ].join("\n");
}

export async function buildPersonalStore({ name, obsidianRoot }) {
  const meta = BUILD_META[name];
  if (!meta) throw new Error(`Unknown personal store build: ${name}`);
  const startTime = "2026-08-20T09:00:00.000Z";
  const env = createBuildHost({ obsidianRoot, now: startTime, seed: meta.seed, appId: `orbit-${name}` });
  const { host, clock, disk, requireFromBuild } = env;

  let currentDevice = PERSONAL_DEVICES[0].id;
  let ws = null;
  let commentService = null;
  let choiceService = null;
  let lifecycleService = null;
  try {
    const { adapter } = host.vault;
    const { ensureStore } = requireFromBuild("orbit-personal/plugins/orbit-personal/src/store-start.js");
    const { WorkspaceService } = requireFromBuild("orbit-personal/plugins/orbit-personal/src/workspace.js");
    const { CommentService } = requireFromBuild("orbit-personal/plugins/orbit-personal/src/comment-service.js");
    const { ChoiceService } = requireFromBuild("orbit-personal/plugins/orbit-personal/src/choice-service.js");
    const { LifecycleService } = requireFromBuild("orbit-personal/plugins/orbit-personal/src/lifecycle-service.js");
    const bindingsMod = requireFromBuild("orbit-personal/plugins/orbit-projects/src/bindings.js");
    const { savePublication } = bindingsMod;
    const { ReplicatedState } = requireFromBuild("orbit-core/storage/account-state.js");
    const { sinkOf, createLogger, fileWriter } = requireFromBuild("orbit-core/runtime/diagnostics.js");
    const splitHistory = requireFromBuild("orbit-core/split-explorer/history.js");

    await ensureStore(host.app, { today: () => "2026-08-20" });

    await writeText(adapter, "Docs/学习计划.md", makeStudyNoteBefore());
    await writeText(adapter, "Docs/长文档规格.md", buildLargeSpecNote());
    await writeText(adapter, "Docs/独立任务页.md", makeDocumentTaskNote());
    await writeText(adapter, "Docs/公开随笔.md", "---\nadded: 2026-08-25\n---\n# 个人公开随笔 ✍️\n\n发布到合成仓库的个人笔记。\n");
    await writeText(adapter, "Docs/已整理笔记.md", "---\nadded: 2026-08-24\n---\n# 已整理笔记\n\n由 Docs/原名草稿.md 更名迁移而来。\n");
    await writeText(adapter, "Docs/待归档笔记.md", "---\nadded: 2026-08-26\n---\n# 待归档笔记\n\n归档后移入 Archive/2026-09/。\n");
    await writeText(adapter, "Docs/曾归档后恢复.md", "---\nadded: 2026-08-27\n---\n# 曾归档后恢复\n\n归档后再恢复回原路径。\n");
    await writeText(adapter, "Docs/待删除笔记.md", "---\nadded: 2026-08-28\n---\n# 待删除笔记\n\n将被生命周期服务删除。\n");
    await writeText(adapter, "Docs/半途中断归档.md", "---\nadded: 2026-08-29\n---\n# 半途中断归档\n\n归档操作在中途中断的样例页面。\n");
    await writeText(
      adapter,
      "Attachments/架构简图.svg",
      "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"120\" height=\"60\"><rect width=\"120\" height=\"60\" fill=\"#eef\"/><text x=\"12\" y=\"34\">Orbit</text></svg>\n",
    );
    await writeText(adapter, ".split-explorer", "Docs/ : Notes\nArchive/ : Archive\n");

    await host.start();
    await host.metadataCache.flush();

    const pluginStub = {
      app: host.app,
      settings: { language: "zh-CN", remindersEnabled: true },
      deviceId: () => currentDevice,
      setIssue: () => {},
      registerEvent: () => {},
      logger: { warn: () => {}, error: () => {}, info: () => {} },
    };

    ws = new WorkspaceService(pluginStub);
    pluginStub.workspaceService = ws;
    await ws.start();

    clock.setWallClock("2026-09-01T09:00:00.000Z");
    await ws.configure({ watchedFolders: [], excludedFolders: ["Templates"] });

    clock.setWallClock("2026-09-02T09:00:00.000Z");
    await ws.createTask({
      title: "完成个人版数据迁移核对 🚀",
      description: "验证双设备 JSONL 任务日志合并与字段完整性。",
      status: "todo",
      priority: "high",
      due: "2026-09-25",
      labels: ["migration", "personal"],
      note: "Docs/学习计划.md",
      links: ["Docs/长文档规格.md"],
    }, FIXED_IDS.taskOpen);

    clock.setWallClock("2026-09-02T11:00:00.000Z");
    await ws.createTask({
      title: "搭建个人版基准样例 ✅",
      status: "done",
      priority: "low",
      note: "Docs/学习计划.md",
    }, FIXED_IDS.taskDone);

    clock.setWallClock("2026-09-03T10:00:00.000Z");
    if (hasFile(obsidianRoot, "orbit-personal/plugins/orbit-personal/src/device-lines.js")) {
      await ws.createTask({
        title: "检查子任务嵌套与依赖关系",
        status: "in-progress",
        priority: "medium",
        due: "2026-09-22",
        parentId: FIXED_IDS.taskOpen,
        blockedBy: [FIXED_IDS.taskDone],
        note: "Docs/学习计划.md",
      }, FIXED_IDS.taskChild);
    } else {
      const pt = requireFromBuild("orbit-personal/core/personal-tasks.js");
      const childData = pt.taskData({
        id: FIXED_IDS.taskChild,
        title: "检查子任务嵌套与依赖关系",
        status: "in-progress",
        priority: "medium",
        due: "2026-09-22",
        parentId: FIXED_IDS.taskOpen,
        blockedBy: [FIXED_IDS.taskDone],
        note: "Docs/学习计划.md",
        createdAt: "2026-09-03T10:00:00.000Z",
        updatedAt: "2026-09-03T10:00:00.000Z",
      });
      const legacyText = pt.insertBlocks(pt.taskListText(), [{
        data: childData,
        text: pt.taskBlock(childData),
      }]);
      await writeText(adapter, "Orbit/任务.md", legacyText);
      await ws.migrateFromMarkdown("Orbit/任务.md");
    }

    clock.setWallClock("2026-09-03T12:00:00.000Z");
    await ws.createTask({
      title: "待归档页面的关联任务",
      status: "todo",
      priority: "low",
      note: "Docs/待归档笔记.md",
    }, FIXED_IDS.taskArchived);

    currentDevice = PERSONAL_DEVICES[1].id;
    clock.setWallClock("2026-09-05T14:00:00.000Z");
    await ws.createTask({
      title: "第二台设备新建的离线任务 📱",
      description: "由平板设备写入，检验跨设备任务文件合并。",
      status: "todo",
      priority: "medium",
      due: "2026-09-29",
      labels: ["pad"],
      project: "个人知识库",
      cycle: "2026-W38",
      related: [FIXED_IDS.taskChild],
      rank: 4096,
      note: "Docs/已整理笔记.md",
    }, FIXED_IDS.taskPad);

    clock.setWallClock("2026-09-04T09:00:00.000Z");
    currentDevice = PERSONAL_DEVICES[0].id;
    await ws.createTask({
      title: "已取消的旧版备选任务",
      description: "在规划阶段取消，保留在任务日志中。",
      status: "canceled",
      priority: "low",
      labels: ["cancelled"],
      note: "Docs/学习计划.md",
    }, FIXED_IDS.taskCancelled);

    clock.setWallClock("2026-09-04T10:00:00.000Z");
    await ws.createTask({
      title: "跨设备更新后删除的临时任务",
      description: "由设备 1 创建，设备 2 更新后再删除。",
      status: "todo",
      priority: "medium",
      note: "Docs/已整理笔记.md",
    }, FIXED_IDS.taskDeletedCrossDevice);

    currentDevice = PERSONAL_DEVICES[1].id;
    clock.setWallClock("2026-09-05T16:00:00.000Z");
    await ws.updateTask(FIXED_IDS.taskDeletedCrossDevice, {
      priority: "high",
      description: "设备 2 已补充备注，随后确认删除。",
    });
    clock.setWallClock("2026-09-05T17:00:00.000Z");
    await ws.removeTask(FIXED_IDS.taskDeletedCrossDevice);

    clock.setWallClock("2026-09-06T09:30:00.000Z");
    await ws.updateTask(FIXED_IDS.taskOpen, {
      priority: "urgent",
      labels: ["migration", "personal", "verified"],
    });
    await (ws.historyStore.flush ? ws.historyStore.flush() : ws.historyStore.lock);

    currentDevice = PERSONAL_DEVICES[0].id;
    clock.setWallClock("2026-09-07T09:00:00.000Z");
    choiceService = new ChoiceService(pluginStub);
    pluginStub.choiceService = choiceService;
    await choiceService.start();

    await choiceService.create({
      id: FIXED_IDS.choiceOpen,
      title: "个人笔记同步方式选择",
      context: "评估本地优先与跨端同步方案。",
      priority: "high",
      revisitAt: "2026-09-24",
      options: [
        { id: "obsidian-sync", label: "Obsidian Sync", pros: "手机端开箱即用", cons: "需要开启同步全部文件类型" },
        { id: "git-backup", label: "Git 实时备份", pros: "完整历史版本", cons: "移动端配置较复杂" },
      ],
      links: { notes: ["Docs/学习计划.md"], tasks: [FIXED_IDS.taskOpen] },
    });

    clock.setWallClock("2026-09-07T11:00:00.000Z");
    await choiceService.create({
      id: FIXED_IDS.choiceSettled,
      title: "附件目录命名规范",
      context: "统一图片与 SVG 附件保存目录。",
      options: [
        { id: "attachments-root", label: "统一放在 Attachments/" },
        { id: "colocate", label: "按笔记同级存放" },
      ],
      links: { notes: ["Docs/学习计划.md"] },
    });
    clock.setWallClock("2026-09-07T15:00:00.000Z");
    await choiceService.conclude(FIXED_IDS.choiceSettled, "attachments-root", "集中目录便于清单维护与孤儿附件检查。");

    clock.setWallClock("2026-09-08T09:00:00.000Z");
    await choiceService.create({
      id: FIXED_IDS.choiceArchived,
      title: "已归档旧方案备选",
      options: [
        { id: "opt-a", label: "保留旧草稿" },
        { id: "opt-b", label: "直接清理" },
      ],
      links: { notes: ["Docs/待归档笔记.md"] },
    });
    clock.setWallClock("2026-09-08T10:00:00.000Z");
    await choiceService.archive(FIXED_IDS.choiceArchived, true);

    clock.setWallClock("2026-09-08T11:00:00.000Z");
    await choiceService.create({
      id: FIXED_IDS.choiceDeleted,
      title: "已软删除的测试选择项",
      options: [
        { id: "opt-1", label: "方案一" },
        { id: "opt-2", label: "方案二" },
      ],
    });
    clock.setWallClock("2026-09-08T12:00:00.000Z");
    await choiceService.remove(FIXED_IDS.choiceDeleted);

    clock.setWallClock("2026-09-09T09:00:00.000Z");
    commentService = new CommentService(pluginStub);
    pluginStub.commentService = commentService;
    await commentService.start();

    const studyFileBefore = host.vault.getAbstractFileByPath("Docs/学习计划.md");
    const studyRawBefore = await host.vault.cachedRead(studyFileBefore);
    const quoteOpen = "即使顶部插入导语，批注依然可以准确跟随段落位置。";
    const openFrom = studyRawBefore.indexOf(quoteOpen);
    const openThread = await commentService.createThread({
      file: studyFileBefore,
      path: studyFileBefore.path,
      raw: studyRawBefore,
      from: openFrom,
      to: openFrom + quoteOpen.length,
      text: "确认正文位移后批注仍能稳定附着 📍",
    });
    const openRoot = commentService.rootOf(openThread.id);
    clock.setWallClock("2026-09-09T10:00:00.000Z");
    await commentService.personReply({
      threadId: openThread.id,
      parentId: openThread.id,
      text: "补充一条人工回复，记录验证步骤。",
      expectedHeads: openRoot.heads,
    });
    const openRootAfter = commentService.rootOf(openThread.id);
    clock.setWallClock("2026-09-09T11:00:00.000Z");
    await commentService.reply({
      threadId: openThread.id,
      parentId: openThread.id,
      text: "个人助手已完成段落锚点偏移校验。",
      agent: { harness: "Orbit Agent", model: "Synthetic-Pro" },
      expectedHeads: openRootAfter.heads,
    });

    clock.setWallClock("2026-09-09T12:00:00.000Z");
    const quoteResolved = "记录双设备离线编辑与历史留痕的边界情形。";
    const resolvedFrom = studyRawBefore.indexOf(quoteResolved);
    const resolvedThread = await commentService.createThread({
      file: studyFileBefore,
      path: studyFileBefore.path,
      raw: studyRawBefore,
      from: resolvedFrom,
      to: resolvedFrom + quoteResolved.length,
      text: "这段已核对完成，可以标记解决。",
    });
    const resolvedRoot = commentService.rootOf(resolvedThread.id);
    clock.setWallClock("2026-09-09T12:30:00.000Z");
    await commentService.personReply({
      threadId: resolvedThread.id,
      parentId: resolvedThread.id,
      text: "收到，关闭该批注线索。",
      expectedHeads: resolvedRoot.heads,
    });
    const resolvedRoot2 = commentService.rootOf(resolvedThread.id);
    clock.setWallClock("2026-09-09T13:00:00.000Z");
    await commentService.personState({
      id: resolvedThread.id,
      resolved: true,
      expectedHeads: resolvedRoot2.heads,
    });

    clock.setWallClock("2026-09-09T14:00:00.000Z");
    const studyFile = host.vault.getAbstractFileByPath("Docs/学习计划.md");
    await host.vault.modify(studyFile, makeStudyNoteAfter());
    await host.metadataCache.flush();

    lifecycleService = new LifecycleService(pluginStub);
    pluginStub.lifecycleService = lifecycleService;
    await lifecycleService.ensureLoaded();

    clock.setWallClock("2026-09-10T09:00:00.000Z");
    await lifecycleService.apply({ action: "archive", paths: ["Docs/待归档笔记.md"] });

    clock.setWallClock("2026-09-10T10:00:00.000Z");
    const restoreArchive = await lifecycleService.apply({ action: "archive", paths: ["Docs/曾归档后恢复.md"] });
    clock.setWallClock("2026-09-10T11:00:00.000Z");
    await lifecycleService.restore({ operationId: restoreArchive.operationId });

    clock.setWallClock("2026-09-10T12:00:00.000Z");
    await lifecycleService.apply({ action: "delete", paths: ["Docs/待删除笔记.md"] });

    clock.setWallClock("2026-09-10T13:00:00.000Z");
    const partialOp = {
      id: FIXED_IDS.lifePartialOp,
      action: "archive",
      at: "2026-09-10T13:00:00.000Z",
      state: "started",
      roots: [{ from: "Docs/半途中断归档.md", to: "Archive/2026-09/半途中断归档.md" }],
      moves: [{ from: "Docs/半途中断归档.md", to: "Archive/2026-09/半途中断归档.md" }],
      tasks: [],
      choices: [],
    };
    if (typeof lifecycleService.keep === "function") {
      await lifecycleService.keep(partialOp);
    } else {
      lifecycleService.ops.set(partialOp.id, partialOp);
      await lifecycleService.saveOps();
    }

    await lifecycleService.scanAttachments();
    await (ws.historyStore.flush ? ws.historyStore.flush() : ws.historyStore.lock);

    clock.setWallClock("2026-09-11T09:00:00.000Z");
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
    await savePublication(host.vault, {
      id: FIXED_IDS.pubMain,
      path: "Docs/公开随笔.md",
      repo: "orbit-synthetic/personal-notes",
      kind: "pr",
      number: 7,
      title: "Publish synthetic personal essay",
      url: "https://github.com/orbit-synthetic/personal-notes/pull/7",
      updatedAt: "2026-09-11T09:30:00.000Z",
    });

    clock.setWallClock("2026-09-12T09:00:00.000Z");
    currentDevice = PERSONAL_DEVICES[0].id;
    await ws.setBoardLayout({
      nodes: [
        { id: FIXED_IDS.taskOpen, x: 100, y: 80, at: "2026-09-12T09:00:00.000Z" },
        { id: FIXED_IDS.taskChild, x: 380, y: 160, at: "2026-09-12T09:05:00.000Z" },
      ],
    });
    currentDevice = PERSONAL_DEVICES[1].id;
    await ws.setBoardLayout({
      nodes: [
        { id: FIXED_IDS.taskPad, x: 120, y: 320, at: "2026-09-12T10:00:00.000Z" },
      ],
    });
    currentDevice = PERSONAL_DEVICES[0].id;

    clock.setWallClock("2026-09-12T12:00:00.000Z");
    await ws.exportCanvas([FIXED_IDS.taskOpen, FIXED_IDS.taskChild, FIXED_IDS.taskPad], { title: "个人任务总览" });

    clock.setWallClock("2026-09-13T09:00:00.000Z");
    const personalState = new ReplicatedState(host.app, {
      namespace: "personal",
      device: PERSONAL_DEVICES[0].id,
      folder: () => "Orbit/data/state",
      forever: ["onboarding.v1"],
    });
    await personalState.load();
    personalState.setMany({
      "onboarding.v1": 1,
      [`reminder.shown:${FIXED_IDS.taskOpen}`]: Date.parse("2026-09-13T09:00:00.000Z"),
    });
    await personalState.flush();
    personalState.dispose?.();

    const notifyState1 = new ReplicatedState(host.app, {
      namespace: "notify",
      device: PERSONAL_DEVICES[0].id,
      folder: () => "Orbit/data/state",
    });
    await notifyState1.load();
    notifyState1.setMany({
      [`r:${FIXED_IDS.noticeAgentId}`]: 1,
      [`t:${FIXED_IDS.taskOpen}`]: 1,
    });
    await notifyState1.flush();
    notifyState1.dispose?.();

    const notifyState2 = new ReplicatedState(host.app, {
      namespace: "notify",
      device: PERSONAL_DEVICES[1].id,
      folder: () => "Orbit/data/state",
    });
    await notifyState2.load();
    notifyState2.setMany({
      [`b:${FIXED_IDS.noticeAgentId}`]: 1,
    });
    await notifyState2.flush();
    notifyState2.dispose?.();

    const expEntries = [
      {
        v: 1,
        id: "pexp-0001",
        time: "2026-09-04T09:00:00.000Z",
        sequence: 1,
        clock: 1,
        refs: [],
        device: PERSONAL_DEVICES[0].id.slice(0, 8),
        type: "rename",
        from: "Docs/原名草稿.md",
        to: "Docs/已整理笔记.md",
      },
    ];
    const expPath = splitHistory.historyFile(expEntries[0], "Orbit", "data/explorer");
    await writeText(adapter, expPath, `${expEntries.map(e => JSON.stringify(e)).join("\n")}\n`);

    clock.setWallClock("2026-09-14T12:00:00.000Z");
    const diagSink = sinkOf(host.app);
    const diagWrite = fileWriter({
      adapter,
      folder: () => ".obsidian/plugins/orbit-personal/diagnostics",
      mkdir: p => ensureDir(adapter, p.slice(0, p.lastIndexOf("/"))),
    });
    diagSink.configure({
      device: PERSONAL_DEVICES[0].id,
      write: diagWrite,
    });
    const diagLog = createLogger(host.app, {
      plugin: "orbit-personal",
      build: meta.build,
    });
    const diagError = Object.assign(new Error("Synthetic personal diagnostic check"), {
      code: "E_SYNTHETIC_PERSONAL",
      stack: "Error: Synthetic personal diagnostic check\n    at check (orbit-personal/main.js:1:1)",
    });
    diagLog.warn("personal.sync-check", { device: PERSONAL_DEVICES[0].id.slice(0, 8) });
    diagLog.error("personal.store-check", diagError, { layout: 1 });
    await diagSink.flush();
    await diagLog.dispose?.();

    const deliveryPayload = {
      notices: [
        {
          id: FIXED_IDS.noticeAgentId,
          at: Date.parse("2026-09-13T08:00:00.000Z"),
          summary: "合成助手完成了学习计划锚点校验",
          paths: ["Docs/学习计划.md"],
          tasks: [FIXED_IDS.taskOpen],
        },
      ],
      receipts: {
        [FIXED_IDS.noticeAgentId]: "submitted",
      },
    };
    const hasDeviceFileMod = hasFile(obsidianRoot, "orbit-personal/plugins/orbit-notify/src/device-file.js");
    const BoardPlugin = requireFromBuild("orbit-personal/plugins/orbit-board/src/plugin.js");
    const hasBoardProjectRoot = typeof BoardPlugin?.prototype?.loadProjectRoot === "function";
    const pluginDataEntries = {
      "orbit-personal": { language: "en", remindersEnabled: false, textWidthDefault: 70 },
      ...(hasBoardProjectRoot ? { "orbit-board": { projectRoot: "Docs" } } : {}),
      "orbit-diagrams": { theme: false },
      "orbit-notify": hasDeviceFileMod
        ? { enabled: true, previews: true, kinds: { review: true, agent: true } }
        : { enabled: true, previews: true, kinds: { review: true, agent: true }, ...deliveryPayload },
      "orbit-pdf": { pageSize: "A5", margin: "narrow" },
      "orbit-split-explorer": { history: true, property: "section", rules: ["Docs/ : Notes"] },
    };
    for (const [pluginId, data] of Object.entries(pluginDataEntries)) {
      await writeJson(adapter, `.obsidian/plugins/${pluginId}/data.json`, data);
    }
    if (hasDeviceFileMod) {
      const { writeDeviceFile } = requireFromBuild("orbit-personal/plugins/orbit-notify/src/device-file.js");
      await writeDeviceFile(
        disk.at(`.obsidian/plugins/orbit-notify/delivery/${PERSONAL_DEVICES[0].id}.json`),
        `${JSON.stringify(deliveryPayload)}\n`,
      );
    }
    await writeJson(adapter, ".obsidian/plugins/orbit-projects/snapshots/cache.json", {
      schema: 1,
      updatedAt: "2026-09-13T10:00:00.000Z",
      repos: ["orbit-synthetic/personal-notes"],
    });

    const localStorageSnapshot = {
      "orbit-personal-device": PERSONAL_DEVICES[0].id,
      "orbit-personal-started": "1",
      "split-explorer-device": PERSONAL_DEVICES[0].id.slice(0, 8),
      "orbit-comments-drafts": {
        version: 1,
        compose: { "Docs/学习计划.md::document": "草稿：待补充个人版双设备冲突验证" },
        replies: {},
      },
      "orbit-ui-draft:choice": {
        text: "未保存选择草稿",
        at: Date.parse("2026-09-14T15:30:00.000Z"),
      },
    };
    const secretStorageSnapshot = {
      "orbit-projects-token": "synthetic-personal-token-placeholder",
    };

    lifecycleService.dispose();
    commentService.dispose();
    ws.dispose();
    lifecycleService = null;
    commentService = null;
    ws = null;

    const files = collectDiskFiles(disk, { excludePrefixes: [".obsidian/app.json", ".obsidian/appearance.json"] });
    const bundle = {
      name,
      meta: {
        edition: "personal",
        build: meta.tag,
        layout: 1,
        storeRoot: "Orbit",
        referenceClock: "2026-09-15T12:00:00.000Z",
      },
      files,
      localStorage: localStorageSnapshot,
      secretStorage: secretStorageSnapshot,
    };

    const description = `Personal vault written by ${meta.tag} with 2 devices and every Personal collection.`;
    const expected = await readPersonalStore({
      obsidianRoot,
      bundle,
      now: "2026-09-15T12:00:00.000Z",
      description,
    });
    return { bundle, expected };
  } finally {
    lifecycleService?.dispose?.();
    commentService?.dispose?.();
    ws?.dispose?.();
    await host.dispose();
  }
}
