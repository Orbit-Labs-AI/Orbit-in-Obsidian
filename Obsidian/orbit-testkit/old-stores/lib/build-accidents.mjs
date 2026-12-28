import { parseYaml } from "../../obsidian/yaml.mjs";
import { createBuildHost, collectDiskFiles } from "./env.mjs";
import { TEAM_MEMBERS, BUILD_META, buildRosterNote } from "./fixtures-data.mjs";
import { readTeamStore } from "./read-team.mjs";

const ACCIDENT_IDS = Object.freeze({
  decValid: "90000000-0000-4000-8000-000000000001",
  decSecond: "90000000-0000-4000-8000-000000000002",
  decThird: "90000000-0000-4000-8000-000000000003",
  comValid: "91000000-0000-4000-8000-000000000001",
  comSecond: "91000000-0000-4000-8000-000000000002",
  comReply1: "91000000-0000-4000-8000-000000000003",
  comReply2: "91000000-0000-4000-8000-000000000004",
  noticeValid: "92000000-0000-4000-8000-000000000001",
  noticeSecond: "92000000-0000-4000-8000-000000000002",
  taskOne: "93000000-0000-4000-8000-000000000001",
  taskTwo: "93000000-0000-4000-8000-000000000002",
  badEventId: "94000000-0000-4000-8000-000000000001",
  badNoticeId: "94000000-0000-4000-8000-000000000002",
});

async function mutateEvent(journal, kind, id, patch, options) {
  return eventOf(await journal.mutate(kind, id, patch, options));
}

function eventOf(res) {
  if (res?.event?.id && res?.event?.at) return res.event;
  if (Array.isArray(res?.history) && res.history.length) return res.history.at(-1);
  return res;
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

function makeBaseNote() {
  return [
    "---",
    "Owner: linwei",
    "---",
    "# 事故验证基准页 🧪",
    "",
    "本段落用于事故恢复验证：无论相邻文件出现何种损坏，有效批注与任务都应继续可见。",
    "",
    "- [ ] 核对事故样例中的有效待办 ✅ @linwei 📅 2026-09-25",
    "",
  ].join("\n");
}

async function createMiniTeamBase({ obsidianRoot, name, seed }) {
  const meta = BUILD_META["team-dev23"];
  const env = createBuildHost({ obsidianRoot, now: "2026-08-20T09:00:00.000Z", seed, appId: `orbit-${name}` });
  const { host, clock, disk, requireFromBuild } = env;
  const storeLayout = requireFromBuild("orbit-core/collab/store-layout.js");
  storeLayout.setStoreRoot("Collaboration");
  storeLayout.setLayout(2);

  const { adapter } = host.vault;
  const { DEFAULT_SCOPE, validateScope } = requireFromBuild("orbit-core/collab/markdown.js");
  const { validateTeam, validateDevice, DECISION_FORMAT } = requireFromBuild("orbit-core/collab/core-constants.js");
  const { captureAnchor } = requireFromBuild("orbit-core/collab/comment-anchor.js");
  const { createNotice, createAddresses } = requireFromBuild("orbit-core/collab/notices.js");
  const { parseIdentities } = requireFromBuild("orbit-core/collab/identities.js");
  const { appendTask } = requireFromBuild("orbit-core/collab/personal-tasks.js");
  const { scanMarkdown } = requireFromBuild("orbit-core/collab/markdown.js");
  const { initialState: initialDeliveryState } = requireFromBuild("orbit-core/collab/notifications.js");
  const { DeliveryStore } = requireFromBuild("orbit-notify/src/delivery-store.js");
  const { Journal } = requireFromBuild("orbit-core/collab/journal.js");
  const splitHistory = requireFromBuild("orbit-core/split-explorer/history.js");

  await writeJson(adapter, "Collaboration/store.json", {
    schema: 1,
    layout: 2,
    movedBy: "linwei",
    movedAt: "2026-08-18T09:00:00.000Z",
  });
  const scopeObj = validateScope({
    ...DEFAULT_SCOPE,
    watchedFolders: [""],
    rosterSource: "团队/成员名册.md",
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
  const teamObj = validateTeam(teamSettings);
  await writeJson(adapter, "Collaboration/team/team.json", teamSettings);
  await writeJson(adapter, "Collaboration/team/members.json", {
    schema: 1,
    members: TEAM_MEMBERS.map(m => ({ id: m.login, label: m.name, role: m.role })),
  });
  await writeText(adapter, "团队/成员名册.md", buildRosterNote());

  for (const member of TEAM_MEMBERS) {
    const dev = member.devices[0];
    const devRec = validateDevice({
      schema: 1,
      login: member.login,
      device: dev.id,
      build: meta.build,
      decisionFormat: DECISION_FORMAT,
      at: "2026-09-14T10:00:00.000Z",
    }, `${member.login}--${dev.id}.json`);
    await writeJson(adapter, `Collaboration/state/devices/${member.login}--${dev.id}.json`, devRec);
  }

  const noteText = makeBaseNote();
  await writeText(adapter, "Docs/季度方案.md", noteText);
  await host.start();
  await host.metadataCache.flush();

  let currentActor = "linwei";
  const journal = new Journal({
    adapter,
    actor: () => currentActor,
    isAdmin: login => login === "linwei",
    team: () => teamObj,
    checkIgnore: async () => false,
    externalDocument: () => ({ values: { owner: "linwei", permission: "team", editors: [] }, conflicts: {} }),
  });
  await journal.refresh();

  clock.setWallClock("2026-09-01T09:00:00.000Z");
  const decValidEv = await mutateEvent(journal, "decision", ACCIDENT_IDS.decValid, {
    title: "基准有效决议",
    options: [
      { id: "keep", label: "保留" },
      { id: "change", label: "调整" },
    ],
    mode: "single",
    allowOther: false,
    eligible: ["linwei", "mayabrooks", "chenmo"],
    quorum: 2,
    closesAt: "2026-09-30T12:00:00.000Z",
    status: "open",
    outcome: "",
    rationale: "用于验证受损文件旁边的有效决议仍完整可读。",
    taskId: "",
    priority: "medium",
    permission: "team",
    editors: [],
    links: [],
  });

  currentActor = "mayabrooks";
  clock.setWallClock("2026-09-02T09:00:00.000Z");
  await journal.mutate("ballot", `${ACCIDENT_IDS.decValid}--mayabrooks`, {
    decisionId: ACCIDENT_IDS.decValid,
    choices: ["keep"],
    otherText: "",
    withdrawn: false,
  });

  currentActor = "linwei";
  clock.setWallClock("2026-09-03T09:00:00.000Z");
  const quote = "无论相邻文件出现何种损坏，有效批注与任务都应继续可见。";
  const from = noteText.indexOf(quote);
  const anchor = captureAnchor("Docs/季度方案.md", noteText, { from, to: from + quote.length });
  const comValidEv = await mutateEvent(journal, "comment", ACCIDENT_IDS.comValid, {
    taskId: "",
    decisionId: "",
    documentId: ACCIDENT_IDS.comValid,
    parentId: "",
    text: "基准有效批注：不应受损坏文件影响。",
    resolved: false,
    deleted: false,
    anchor,
  });

  const noticeValid = createNotice({
    id: ACCIDENT_IDS.noticeValid,
    at: "2026-09-04T09:00:00.000Z",
    by: "linwei",
    to: ["mayabrooks", "chenmo"],
    title: "基准有效通知",
    body: "确认有效通知在事故场景下仍可见。",
    paths: ["Docs/季度方案.md"],
    days: 30,
  });
  const noticeValidPath = storeLayout.recordAt("notices", noticeValid.id, noticeValid.at);
  await writeJson(adapter, noticeValidPath, noticeValid);

  return {
    env,
    host,
    clock,
    disk,
    adapter,
    journal,
    storeLayout,
    teamObj,
    setActor: login => { currentActor = login; },
    mods: { captureAnchor, createNotice, createAddresses, parseIdentities, appendTask, scanMarkdown, initialDeliveryState, DeliveryStore, splitHistory },
    baseEvents: {
      decValidEv,
      comValidEv,
      decValidPath: storeLayout.recordAt("events", decValidEv.id, decValidEv.at),
      comValidPath: storeLayout.recordAt("events", comValidEv.id, comValidEv.at),
      noticeValid,
      noticeValidPath,
      noteText,
    },
  };
}

function finalizeBundle(base, name) {
  base.journal.dispose();
  const files = collectDiskFiles(base.disk, { excludePrefixes: [".obsidian/app.json", ".obsidian/appearance.json"] });
  return {
    name,
    meta: {
      edition: "team",
      build: BUILD_META["team-dev23"].tag,
      layout: 2,
      storeRoot: "Collaboration",
      referenceClock: "2026-09-15T12:00:00.000Z",
      accident: name,
    },
    files,
    localStorage: {
      "orbit-identity-device": TEAM_MEMBERS[0].devices[0].id,
    },
    secretStorage: {},
  };
}

const ACCIDENT_SPECS = [
  {
    name: "accident-cut-file",
    seed: 901,
    description: "Truncated JSON event file and truncated JSONL explorer line beside intact records.",
    peopleMustStillSee: "A person must still see the intact comment, decision, notice, task, and valid explorer line while the truncated event file is reported as unreadable rather than hiding valid records.",
    async apply(base) {
      const { adapter, clock, journal, storeLayout, mods } = base;
      clock.setWallClock("2026-09-05T09:00:00.000Z");
      const quote = "本段落用于事故恢复验证";
      const from = base.baseEvents.noteText.indexOf(quote);
      const ev = await mutateEvent(journal, "comment", ACCIDENT_IDS.comSecond, {
        taskId: "",
        decisionId: "",
        documentId: ACCIDENT_IDS.comSecond,
        parentId: "",
        text: "这条事件文件将被截断在半截。",
        resolved: false,
        deleted: false,
        anchor: mods.captureAnchor("Docs/季度方案.md", base.baseEvents.noteText, { from, to: from + quote.length }),
      });
      const evPath = storeLayout.recordAt("events", ev.id, ev.at);
      const raw = await adapter.read(evPath);
      await adapter.write(evPath, raw.slice(0, Math.floor(raw.length / 2)));

      const validExp = {
        v: 1,
        id: "exp-cut-1",
        time: "2026-09-05T09:00:00.000Z",
        sequence: 1,
        clock: 1,
        refs: [],
        device: TEAM_MEMBERS[0].devices[0].short,
        type: "rename",
        from: "Docs/旧草稿.md",
        to: "Docs/季度方案.md",
      };
      const expPath = mods.splitHistory.historyFile(validExp, "Collaboration", "log/explorer");
      await writeText(adapter, expPath, `${JSON.stringify(validExp)}\n{"v":1,"id":"exp-cut-2","time":"2026-09-05T09:01:00.000Z","type":"ren`);
    },
  },
  {
    name: "accident-empty-file",
    seed: 902,
    description: "Zero-byte event and notice files beside intact records.",
    peopleMustStillSee: "A person must still see every intact comment, decision, notice, and task; the zero-byte files are flagged as unreadable without breaking or hiding valid records.",
    async apply(base) {
      const { adapter } = base;
      await writeText(adapter, `Collaboration/log/events/2026-09/${ACCIDENT_IDS.badEventId}.json`, "");
      await writeText(adapter, `Collaboration/records/notices/2026-09/${ACCIDENT_IDS.badNoticeId}.json`, "");
    },
  },
  {
    name: "accident-git-conflict-markers",
    seed: 903,
    description: "Git conflict markers inside a JSON event file and a Markdown note beside intact records.",
    peopleMustStillSee: "A person must still see every intact comment, decision, notice, and undamaged task in sibling files; the JSON event file and note containing Git conflict markers are flagged or refused without breaking the rest of the store.",
    async apply(base) {
      const { adapter, clock, journal, storeLayout, mods } = base;
      clock.setWallClock("2026-09-05T10:00:00.000Z");
      const quote = "本段落用于事故恢复验证";
      const from = base.baseEvents.noteText.indexOf(quote);
      const ev = await mutateEvent(journal, "comment", ACCIDENT_IDS.comSecond, {
        taskId: "",
        decisionId: "",
        documentId: ACCIDENT_IDS.comSecond,
        parentId: "",
        text: "冲突前正文",
        resolved: false,
        deleted: false,
        anchor: mods.captureAnchor("Docs/季度方案.md", base.baseEvents.noteText, { from, to: from + quote.length }),
      });
      const evPath = storeLayout.recordAt("events", ev.id, ev.at);
      const raw = await adapter.read(evPath);
      await adapter.write(evPath, `<<<<<<< HEAD\n${raw}=======\n${raw.replace("冲突前正文", "远端修改正文")}>>>>>>> origin/collab\n`);
      await writeText(adapter, "Docs/冲突标记页.md", [
        "---",
        "Owner: mayabrooks",
        "---",
        "# 含 Git 冲突标记的文档",
        "",
        "<<<<<<< HEAD",
        "本地段落版本。",
        "=======",
        "远端段落版本。",
        ">>>>>>> origin/collab",
        "",
        "- [ ] 冲突块外的有效待办 @mayabrooks 📅 2026-09-26",
        "",
      ].join("\n"));
    },
  },
  {
    name: "accident-cloud-conflict-copies",
    seed: 904,
    description: "iCloud, Dropbox, and Obsidian Sync conflict copies placed beside valid originals, including one divergent Markdown copy with a unique edit.",
    peopleMustStillSee: "A person must still see the original comment, decision, notice, and task exactly once; iCloud, Dropbox, and Obsidian Sync conflict copies must neither duplicate records nor hide valid data, and the divergent copy's unique edit must remain surfaced once for recovery.",
    async apply(base) {
      const { adapter, baseEvents } = base;
      const comRaw = await adapter.read(baseEvents.comValidPath);
      const decRaw = await adapter.read(baseEvents.decValidPath);
      const noticeRaw = await adapter.read(baseEvents.noticeValidPath);
      const noteRaw = await adapter.read("Docs/季度方案.md");
      await writeText(adapter, baseEvents.comValidPath.replace(".json", " 2.json"), comRaw);
      await writeText(adapter, baseEvents.decValidPath.replace(".json", " (Maya's conflicted copy 2026-09-12).json"), decRaw);
      await writeText(adapter, baseEvents.noticeValidPath.replace(".json", " (Conflict 2026-09-12 10-00-00).json"), noticeRaw);
      const divergentCopy = `${noteRaw.trimEnd()}\n\n冲突副本独有补充：云盘离线设备追加了回滚检查说明。\n`;
      await writeText(adapter, "Docs/季度方案 (Conflict 2026-09-12).md", divergentCopy);
    },
  },
  {
    name: "accident-case-unicode-names",
    seed: 905,
    description: "Vault notes whose filenames differ only in letter case (Plan.md vs plan.md) or Unicode form (NFC caf\u00e9.md vs NFD cafe\u0301.md).",
    peopleMustStillSee: "A person must still see the distinct tasks and comments from Docs/Plan.md, Docs/plan.md, Docs/caf\u00e9.md (NFC), and Docs/cafe\u0301.md (NFD) without one path silently replacing another.",
    async apply(base) {
      const { adapter, clock, journal, mods } = base;
      const upperNote = "---\nOwner: linwei\n---\n# Uppercase Plan\n\nUppercase Plan body for anchor check.\n\n- [ ] Uppercase Plan task @linwei\n";
      const lowerNote = "---\nOwner: mayabrooks\n---\n# Lowercase plan\n\nLowercase plan body.\n\n- [ ] Lowercase plan task @mayabrooks\n";
      const nfcPath = "Docs/caf\u00e9.md";
      const nfdPath = "Docs/cafe\u0301.md";
      const nfcNote = "---\nOwner: linwei\n---\n# NFC Caf\u00e9\n\nNFC normalized note paragraph.\n\n- [ ] NFC cafe task @linwei\n";
      const nfdNote = "---\nOwner: chenmo\n---\n# NFD Cafe\u0301\n\nNFD decomposed note paragraph.\n\n- [ ] NFD cafe task @chenmo\n";
      await writeText(adapter, "Docs/Plan.md", upperNote);
      await writeText(adapter, "Docs/plan.md", lowerNote);
      await writeText(adapter, nfcPath, nfcNote);
      await writeText(adapter, nfdPath, nfdNote);

      clock.setWallClock("2026-09-05T11:00:00.000Z");
      const q1 = "Uppercase Plan body for anchor check.";
      const f1 = upperNote.indexOf(q1);
      await journal.mutate("comment", ACCIDENT_IDS.comSecond, {
        taskId: "",
        decisionId: "",
        documentId: ACCIDENT_IDS.comSecond,
        parentId: "",
        text: "Comment anchored specifically on Docs/Plan.md.",
        resolved: false,
        deleted: false,
        anchor: mods.captureAnchor("Docs/Plan.md", upperNote, { from: f1, to: f1 + q1.length }),
      });

      clock.setWallClock("2026-09-05T11:10:00.000Z");
      const q2 = "NFC normalized note paragraph.";
      const f2 = nfcNote.indexOf(q2);
      await journal.mutate("comment", ACCIDENT_IDS.comReply1, {
        taskId: "",
        decisionId: "",
        documentId: ACCIDENT_IDS.comReply1,
        parentId: "",
        text: "Comment anchored specifically on NFC Docs/caf\u00e9.md.",
        resolved: false,
        deleted: false,
        anchor: mods.captureAnchor(nfcPath, nfcNote, { from: f2, to: f2 + q2.length }),
      });
    },
  },
  {
    name: "accident-unknown-version",
    seed: 906,
    description: "Future schema version 99 event and notice records placed beside valid schema-1 records.",
    peopleMustStillSee: "A person must still see every known-version comment, decision, notice, and task intact while the schema-99 records from an unknown future build are held safely without breaking the rest.",
    async apply(base) {
      const { adapter } = base;
      await writeJson(adapter, `Collaboration/log/events/2026-09/${ACCIDENT_IDS.badEventId}.json`, {
        schema: 99,
        id: ACCIDENT_IDS.badEventId,
        entity: "comment",
        entityId: ACCIDENT_IDS.comSecond,
        actor: "linwei",
        at: "2026-09-06T09:00:00.000Z",
        parents: [],
        patch: { owner: "linwei", text: "Future format record", futureField: true },
      });
      await writeJson(adapter, `Collaboration/records/notices/2026-09/${ACCIDENT_IDS.badNoticeId}.json`, {
        schema: 99,
        id: ACCIDENT_IDS.badNoticeId,
        at: "2026-09-06T09:05:00.000Z",
        by: "linwei",
        to: ["*"],
        title: "Future notice",
        body: "Written by a future schema version.",
        futureFlag: "keep",
      });
    },
  },
  {
    name: "accident-concurrent-same-field",
    seed: 907,
    description: "Two devices of the same author concurrently edit the same field of a comment and a decision from the same parent head.",
    peopleMustStillSee: "A person must still see the comment and decision with both concurrent values of each conflicted field preserved until someone chooses the winner.",
    async apply(base) {
      const { adapter, clock, journal, baseEvents, storeLayout } = base;
      const baseCom = journal.get("comment", ACCIDENT_IDS.comValid);
      const baseParent = baseCom.heads[0];
      clock.setWallClock("2026-09-06T10:00:00.000Z");
      const evA = await mutateEvent(journal, "comment", ACCIDENT_IDS.comValid, {
        text: "林微在设备 A 离线修改后的正文",
      }, { expectedHeads: [baseParent] });
      const evBId = "95000000-0000-4000-8000-000000000001";
      const evB = {
        ...evA,
        id: evBId,
        at: "2026-09-06T10:00:05.000Z",
        parents: [baseParent],
        patch: { text: "林微在设备 B 并发修改后的正文" },
      };
      await writeJson(adapter, storeLayout.recordAt("events", evB.id, evB.at), evB);

      const baseDec = journal.get("decision", ACCIDENT_IDS.decValid);
      const decParent = baseDec.heads[0];
      clock.setWallClock("2026-09-06T10:10:00.000Z");
      const decA = await mutateEvent(journal, "decision", ACCIDENT_IDS.decValid, {
        title: "基准有效决议（设备 A 修订）",
      }, { expectedHeads: [decParent] });
      const decBId = "95000000-0000-4000-8000-000000000002";
      const decB = {
        ...decA,
        id: decBId,
        at: "2026-09-06T10:10:05.000Z",
        parents: [decParent],
        patch: { title: "基准有效决议（设备 B 修订）" },
      };
      await writeJson(adapter, storeLayout.recordAt("events", decB.id, decB.at), decB);
      void baseEvents;
    },
  },
  {
    name: "accident-clocks-year-apart",
    seed: 908,
    description: "Devices with clocks a year behind (2025) and a year ahead (2027) write replies and votes on records from 2026.",
    peopleMustStillSee: "A person must still see the root comment, both replies from devices whose clocks are a year behind and a year ahead, and all votes on the decision regardless of clock skew.",
    async apply(base) {
      const { clock, journal, setActor } = base;
      setActor("mayabrooks");
      clock.setWallClock("2025-09-03T09:05:00.000Z");
      await journal.mutate("comment", ACCIDENT_IDS.comReply1, {
        taskId: "",
        decisionId: "",
        documentId: ACCIDENT_IDS.comValid,
        parentId: ACCIDENT_IDS.comValid,
        text: "设备时钟慢了一年（2025）写出的回复。",
        resolved: false,
        deleted: false,
      });

      setActor("chenmo");
      clock.setWallClock("2027-09-03T09:10:00.000Z");
      await journal.mutate("comment", ACCIDENT_IDS.comReply2, {
        taskId: "",
        decisionId: "",
        documentId: ACCIDENT_IDS.comValid,
        parentId: ACCIDENT_IDS.comValid,
        text: "设备时钟快了一年（2027）写出的回复。",
        resolved: false,
        deleted: false,
      });

      setActor("linwei");
      clock.setWallClock("2026-09-01T10:00:00.000Z");
      await journal.mutate("decision", ACCIDENT_IDS.decSecond, {
        title: "无截止时间的跨时区决议",
        options: [{ id: "yes", label: "赞成" }, { id: "no", label: "反对" }],
        mode: "single",
        allowOther: false,
        eligible: ["linwei", "mayabrooks", "chenmo"],
        quorum: 2,
        closesAt: "",
        status: "open",
        outcome: "",
        rationale: "用于验证前后相差一年的两台设备投票。",
        taskId: "",
        priority: "medium",
        permission: "team",
        editors: [],
        links: [],
      });
      setActor("mayabrooks");
      clock.setWallClock("2025-09-02T09:30:00.000Z");
      await journal.mutate("ballot", `${ACCIDENT_IDS.decSecond}--mayabrooks`, {
        decisionId: ACCIDENT_IDS.decSecond,
        choices: ["yes"],
        otherText: "",
        withdrawn: false,
      });
      setActor("chenmo");
      clock.setWallClock("2027-09-02T09:30:00.000Z");
      await journal.mutate("ballot", `${ACCIDENT_IDS.decSecond}--chenmo`, {
        decisionId: ACCIDENT_IDS.decSecond,
        choices: ["yes"],
        otherText: "",
        withdrawn: false,
      });
      setActor("linwei");
    },
  },
  {
    name: "accident-pack-beside-events",
    seed: 909,
    description: "A real dev.23 event pack file present alongside the exact active loose event files it already contains.",
    peopleMustStillSee: "A person must still see every packed decision, vote, and comment exactly once with zero duplicate entries or errors while the original loose event files stay beside the pack.",
    async apply(base) {
      const { adapter, clock, journal, storeLayout, setActor, mods } = base;
      setActor("linwei");
      clock.setWallClock("2026-08-20T09:00:00.000Z");
      const evOpen = await mutateEvent(journal, "decision", ACCIDENT_IDS.decSecond, {
        title: "已打包但松散事件仍在的决议",
        options: [
          { id: "yes", label: "通过" },
          { id: "no", label: "驳回" },
        ],
        mode: "single",
        allowOther: false,
        eligible: ["linwei", "mayabrooks", "chenmo"],
        quorum: 2,
        closesAt: "2026-08-25T12:00:00.000Z",
        status: "open",
        outcome: "",
        rationale: "用于测试 pack 与原始事件并存去重。",
        taskId: "",
        priority: "low",
        permission: "team",
        editors: [],
        links: [],
      });
      setActor("mayabrooks");
      clock.setWallClock("2026-08-20T10:00:00.000Z");
      const evBallot1 = await mutateEvent(journal, "ballot", `${ACCIDENT_IDS.decSecond}--mayabrooks`, {
        decisionId: ACCIDENT_IDS.decSecond,
        choices: ["yes"],
        otherText: "",
        withdrawn: false,
      });
      setActor("chenmo");
      clock.setWallClock("2026-08-20T11:00:00.000Z");
      const evBallot2 = await mutateEvent(journal, "ballot", `${ACCIDENT_IDS.decSecond}--chenmo`, {
        decisionId: ACCIDENT_IDS.decSecond,
        choices: ["yes"],
        otherText: "",
        withdrawn: false,
      });
      setActor("linwei");
      clock.setWallClock("2026-08-20T12:00:00.000Z");
      const evClose = await mutateEvent(journal, "decision", ACCIDENT_IDS.decSecond, {
        status: "closed",
        outcome: "yes",
      }, { expectedHeads: [evOpen.id] });

      const quote = "本段落用于事故恢复验证";
      const from = base.baseEvents.noteText.indexOf(quote);
      clock.setWallClock("2026-08-20T13:00:00.000Z");
      const evCom = await mutateEvent(journal, "comment", ACCIDENT_IDS.comSecond, {
        taskId: "",
        decisionId: "",
        documentId: ACCIDENT_IDS.comSecond,
        parentId: "",
        text: "已解决并打包的批注（原始事件未删除）。",
        resolved: false,
        deleted: false,
        anchor: mods.captureAnchor("Docs/季度方案.md", base.baseEvents.noteText, { from, to: from + quote.length }),
      });
      clock.setWallClock("2026-08-20T13:30:00.000Z");
      const evComRes = await mutateEvent(journal, "comment", ACCIDENT_IDS.comSecond, {
        resolved: true,
      }, { expectedHeads: [evCom.id] });

      const savedLoose = new Map();
      for (const ev of [evOpen, evBallot1, evBallot2, evClose, evCom, evComRes]) {
        const p = storeLayout.recordAt("events", ev.id, ev.at);
        savedLoose.set(p, await adapter.read(p));
      }

      clock.setWallClock("2026-09-12T09:00:00.000Z");
      const compactRes = await journal.compact({ now: clock.now(), force: true });
      if (!compactRes?.packs?.length) throw new Error("Expected journal.compact to write a pack");

      for (const [p, raw] of savedLoose) {
        await writeText(adapter, p, raw);
      }
    },
  },
  {
    name: "accident-pack-without-index",
    seed: 910,
    description: "A real dev.23 event pack file arrived after its loose events were removed, but its companion .index.json file is missing.",
    peopleMustStillSee: "A person must still see every packed decision, vote, and comment inside the pack file even though its companion .index.json file has not arrived.",
    async apply(base) {
      const { adapter, clock, journal, setActor, mods } = base;
      setActor("linwei");
      clock.setWallClock("2026-08-20T09:00:00.000Z");
      const evOpen = await mutateEvent(journal, "decision", ACCIDENT_IDS.decSecond, {
        title: "缺少索引文件的已打包决议",
        options: [
          { id: "alpha", label: "方案甲" },
          { id: "beta", label: "方案乙" },
        ],
        mode: "single",
        allowOther: false,
        eligible: ["linwei", "mayabrooks", "chenmo"],
        quorum: 2,
        closesAt: "2026-08-25T12:00:00.000Z",
        status: "open",
        outcome: "",
        rationale: "用于测试缺少 .index.json 时是否仍可读出包内记录。",
        taskId: "",
        priority: "medium",
        permission: "team",
        editors: [],
        links: [],
      });
      setActor("mayabrooks");
      clock.setWallClock("2026-08-20T10:00:00.000Z");
      await journal.mutate("ballot", `${ACCIDENT_IDS.decSecond}--mayabrooks`, {
        decisionId: ACCIDENT_IDS.decSecond,
        choices: ["alpha"],
        otherText: "",
        withdrawn: false,
      });
      setActor("chenmo");
      clock.setWallClock("2026-08-20T11:00:00.000Z");
      await journal.mutate("ballot", `${ACCIDENT_IDS.decSecond}--chenmo`, {
        decisionId: ACCIDENT_IDS.decSecond,
        choices: ["alpha"],
        otherText: "",
        withdrawn: false,
      });
      setActor("linwei");
      clock.setWallClock("2026-08-20T12:00:00.000Z");
      await journal.mutate("decision", ACCIDENT_IDS.decSecond, {
        status: "closed",
        outcome: "alpha",
      }, { expectedHeads: [evOpen.id] });

      const quote = "本段落用于事故恢复验证";
      const from = base.baseEvents.noteText.indexOf(quote);
      clock.setWallClock("2026-08-20T13:00:00.000Z");
      const evCom = await mutateEvent(journal, "comment", ACCIDENT_IDS.comSecond, {
        taskId: "",
        decisionId: "",
        documentId: ACCIDENT_IDS.comSecond,
        parentId: "",
        text: "缺少索引文件时仍应从 pack 正文恢复的批注。",
        resolved: false,
        deleted: false,
        anchor: mods.captureAnchor("Docs/季度方案.md", base.baseEvents.noteText, { from, to: from + quote.length }),
      });
      clock.setWallClock("2026-08-20T13:30:00.000Z");
      await journal.mutate("comment", ACCIDENT_IDS.comSecond, {
        resolved: true,
      }, { expectedHeads: [evCom.id] });

      clock.setWallClock("2026-09-12T09:00:00.000Z");
      const compactRes = await journal.compact({ now: clock.now(), force: true });
      if (!compactRes?.packs?.length) throw new Error("Expected journal.compact to write a pack");

      const packFiles = (await adapter.list("Collaboration/log/packs/events")).files || [];
      for (const rel of packFiles) {
        if (rel.endsWith(".index.json")) await adapter.remove(rel);
      }
    },
  },
  {
    name: "accident-pack-deletions-first",
    seed: 911,
    description: "Survey #6 (stage 1): Obsidian Sync delivered deletions of packed loose events before the pack arrived (one decision missing its opening event, one missing its closing event).",
    peopleMustStillSee: "A person must still see the intact baseline decision, see the missing-open decision flagged as held, and see the missing-close decision with its visible ended phase and open resolution rather than a guessed winner until the pack arrives.",
    async apply(base) {
      const { adapter, clock, journal, storeLayout, setActor } = base;
      setActor("linwei");
      clock.setWallClock("2026-08-21T09:00:00.000Z");
      const d2Open = await mutateEvent(journal, "decision", ACCIDENT_IDS.decSecond, {
        title: "起始事件先被删除的决议",
        options: [{ id: "a", label: "选项 A" }, { id: "b", label: "选项 B" }],
        mode: "single",
        allowOther: false,
        eligible: ["linwei", "mayabrooks"],
        quorum: 1,
        closesAt: "2026-08-25T12:00:00.000Z",
        status: "open",
        outcome: "",
        rationale: "起始事件在 pack 到达前先被删除。",
        taskId: "",
        priority: "low",
        permission: "team",
        editors: [],
        links: [],
      });
      clock.setWallClock("2026-08-21T10:00:00.000Z");
      const d2Close = await mutateEvent(journal, "decision", ACCIDENT_IDS.decSecond, {
        status: "closed",
        outcome: "a",
      }, { expectedHeads: [d2Open.id] });

      clock.setWallClock("2026-08-21T11:00:00.000Z");
      const d3Open = await mutateEvent(journal, "decision", ACCIDENT_IDS.decThird, {
        title: "结案事件先被删除的决议",
        options: [{ id: "x", label: "选项 X" }, { id: "y", label: "选项 Y" }],
        mode: "single",
        allowOther: false,
        eligible: ["linwei", "mayabrooks"],
        quorum: 1,
        closesAt: "2026-08-25T12:00:00.000Z",
        status: "open",
        outcome: "",
        rationale: "结案事件在 pack 到达前先被删除。",
        taskId: "",
        priority: "low",
        permission: "team",
        editors: [],
        links: [],
      });
      clock.setWallClock("2026-08-21T12:00:00.000Z");
      const d3Close = await mutateEvent(journal, "decision", ACCIDENT_IDS.decThird, {
        status: "closed",
        outcome: "x",
      }, { expectedHeads: [d3Open.id] });

      const d2ClosePath = storeLayout.recordAt("events", d2Close.id, d2Close.at);
      const d3OpenPath = storeLayout.recordAt("events", d3Open.id, d3Open.at);
      const d2CloseRaw = await adapter.read(d2ClosePath);
      const d3OpenRaw = await adapter.read(d3OpenPath);

      clock.setWallClock("2026-09-12T09:00:00.000Z");
      const compactRes = await journal.compact({ now: clock.now(), force: true });
      if (!compactRes?.packs?.length) throw new Error("Expected journal.compact to write a pack for pack-deletions-first");

      const packFiles = (await adapter.list("Collaboration/log/packs/events")).files || [];
      for (const rel of packFiles) await adapter.remove(rel);
      await writeText(adapter, d2ClosePath, d2CloseRaw);
      await writeText(adapter, d3OpenPath, d3OpenRaw);
    },
  },
  {
    name: "accident-pack-deletions-first-stage2",
    seed: 911,
    description: "Survey #6 (stage 2): the delayed event pack arrives after deletions-first, restoring both decisions to their true concluded winners.",
    peopleMustStillSee: "A person must see the baseline decision plus both packed decisions restored to concluded state with outcomes a and x and zero held records once the delayed pack arrives.",
    async apply(base) {
      const { adapter, clock, journal, storeLayout, setActor } = base;
      setActor("linwei");
      clock.setWallClock("2026-08-21T09:00:00.000Z");
      const d2Open = await mutateEvent(journal, "decision", ACCIDENT_IDS.decSecond, {
        title: "起始事件先被删除的决议",
        options: [{ id: "a", label: "选项 A" }, { id: "b", label: "选项 B" }],
        mode: "single",
        allowOther: false,
        eligible: ["linwei", "mayabrooks"],
        quorum: 1,
        closesAt: "2026-08-25T12:00:00.000Z",
        status: "open",
        outcome: "",
        rationale: "起始事件在 pack 到达前先被删除。",
        taskId: "",
        priority: "low",
        permission: "team",
        editors: [],
        links: [],
      });
      clock.setWallClock("2026-08-21T10:00:00.000Z");
      const d2Close = await mutateEvent(journal, "decision", ACCIDENT_IDS.decSecond, {
        status: "closed",
        outcome: "a",
      }, { expectedHeads: [d2Open.id] });

      clock.setWallClock("2026-08-21T11:00:00.000Z");
      const d3Open = await mutateEvent(journal, "decision", ACCIDENT_IDS.decThird, {
        title: "结案事件先被删除的决议",
        options: [{ id: "x", label: "选项 X" }, { id: "y", label: "选项 Y" }],
        mode: "single",
        allowOther: false,
        eligible: ["linwei", "mayabrooks"],
        quorum: 1,
        closesAt: "2026-08-25T12:00:00.000Z",
        status: "open",
        outcome: "",
        rationale: "结案事件在 pack 到达前先被删除。",
        taskId: "",
        priority: "low",
        permission: "team",
        editors: [],
        links: [],
      });
      clock.setWallClock("2026-08-21T12:00:00.000Z");
      await mutateEvent(journal, "decision", ACCIDENT_IDS.decThird, {
        status: "closed",
        outcome: "x",
      }, { expectedHeads: [d3Open.id] });

      const d2ClosePath = storeLayout.recordAt("events", d2Close.id, d2Close.at);
      const d3OpenPath = storeLayout.recordAt("events", d3Open.id, d3Open.at);
      const d2CloseRaw = await adapter.read(d2ClosePath);
      const d3OpenRaw = await adapter.read(d3OpenPath);

      clock.setWallClock("2026-09-12T09:00:00.000Z");
      const compactRes = await journal.compact({ now: clock.now(), force: true });
      if (!compactRes?.packs?.length) throw new Error("Expected journal.compact to write a pack for stage 2");

      await writeText(adapter, d2ClosePath, d2CloseRaw);
      await writeText(adapter, d3OpenPath, d3OpenRaw);
    },
  },
  {
    name: "accident-notice-missing-address",
    seed: 912,
    description: "Survey #9 (stage 1): an agent-targeted notice whose companion notice-addresses file has not arrived or was deleted.",
    peopleMustStillSee: "A person must still see the baseline human-addressed notice and the full body of the agent-targeted notice with recipients explicitly open and no inferred human delivery or wake until its address file arrives.",
    async apply(base) {
      const { adapter, storeLayout, mods } = base;
      const agentRecipients = mods.parseIdentities([
        { login: "chenmo", harness: TEAM_MEMBERS[2].agent.harness, model: TEAM_MEMBERS[2].agent.model },
      ]);
      const notice = mods.createNotice({
        id: ACCIDENT_IDS.noticeSecond,
        at: "2026-09-10T09:00:00.000Z",
        by: "linwei",
        agent: { harness: TEAM_MEMBERS[0].agent.harness, model: TEAM_MEMBERS[0].agent.model },
        to: ["chenmo"],
        title: "仅发给陈默助手的定向通知 🤖",
        body: "此通知原本仅定向发给 chenmo 的助手；伴随的 notice-addresses 文件缺失。",
        paths: ["Docs/季度方案.md"],
        days: 30,
      });
      const addr = mods.createAddresses({
        id: notice.id,
        at: notice.at,
        by: notice.by,
        to: agentRecipients,
      });
      await writeJson(adapter, storeLayout.recordAt("notices", notice.id, notice.at), notice);
      const addrPath = storeLayout.recordAt("noticeAddresses", notice.id, notice.at);
      await writeJson(adapter, addrPath, addr.record);
      await adapter.remove(addrPath);
    },
  },
  {
    name: "accident-notice-missing-address-stage2",
    seed: 912,
    description: "Survey #9 (stage 2): the missing notice-addresses file arrives, resolving the exact same notice ID to chenmo's agent alone.",
    peopleMustStillSee: "A person must see the baseline notice unchanged and the exact same agent-targeted notice ID resolved exclusively to chenmo's agent with zero human delivery.",
    async apply(base) {
      const { adapter, storeLayout, mods } = base;
      const agentRecipients = mods.parseIdentities([
        { login: "chenmo", harness: TEAM_MEMBERS[2].agent.harness, model: TEAM_MEMBERS[2].agent.model },
      ]);
      const notice = mods.createNotice({
        id: ACCIDENT_IDS.noticeSecond,
        at: "2026-09-10T09:00:00.000Z",
        by: "linwei",
        agent: { harness: TEAM_MEMBERS[0].agent.harness, model: TEAM_MEMBERS[0].agent.model },
        to: ["chenmo"],
        title: "仅发给陈默助手的定向通知 🤖",
        body: "此通知原本仅定向发给 chenmo 的助手；伴随的 notice-addresses 文件缺失。",
        paths: ["Docs/季度方案.md"],
        days: 30,
      });
      const addr = mods.createAddresses({
        id: notice.id,
        at: notice.at,
        by: notice.by,
        to: agentRecipients,
      });
      await writeJson(adapter, storeLayout.recordAt("notices", notice.id, notice.at), notice);
      await writeJson(adapter, storeLayout.recordAt("noticeAddresses", notice.id, notice.at), addr.record);
    },
  },
  {
    name: "accident-zeroed-file",
    seed: 913,
    description: "Survey #8: NUL-byte zero-filled event and delivery state files left after a power cut without flush.",
    peopleMustStillSee: "A person must still see every intact comment, decision, notice, and task while NUL-filled files from a power cut are reported as unreadable without crashing.",
    async apply(base) {
      const { adapter, disk, mods } = base;
      const deliveryDir = `.obsidian/plugins/orbit-notify/delivery/${TEAM_MEMBERS[0].devices[0].id}`;
      await writeJson(adapter, ".obsidian/plugins/orbit-notify/data.json", mods.initialDeliveryState());
      const deliveryStore = new mods.DeliveryStore({
        folder: disk.at(deliveryDir),
        initial: mods.initialDeliveryState,
        readData: () => mods.initialDeliveryState(),
        writeData: async () => {},
      });
      await deliveryStore.save(mods.initialDeliveryState());
      disk.outside.write(`Collaboration/log/events/2026-09/${ACCIDENT_IDS.badEventId}.json`, Buffer.alloc(512, 0));
      disk.outside.write(`${deliveryDir}/state.json`, Buffer.alloc(256, 0));
    },
  },
  {
    name: "accident-mangled-task-page",
    seed: 914,
    description: "Survey #3: managed task page mangled by Obsidian Sync diff-match-patch merge on one task block while another task block on the same page remains intact.",
    peopleMustStillSee: "A person must still see the undamaged task on the managed task page and all tasks in other notes, with a warning about the corrupted task block rather than silently losing every task on that page.",
    async apply(base) {
      const { adapter, mods } = base;
      const taskPage = `${TEAM_MEMBERS[0].folder}/任务与待办.md`;
      let raw = "---\nOwner: linwei\norbit_kind: personal-tasks\n---\n";
      raw = mods.appendTask(raw, {
        version: 1,
        id: ACCIDENT_IDS.taskOne,
        owner: "linwei",
        title: "保持完好的托管任务一 ✅",
        status: "todo",
        assignees: ["linwei"],
        permission: "team",
        editors: [],
        priority: "high",
        due: "2026-09-25",
        createdAt: "2026-09-01T09:00:00.000Z",
        updatedAt: "2026-09-01T09:00:00.000Z",
      }, "该任务区块本身完全完好。");
      raw = mods.appendTask(raw, {
        version: 1,
        id: ACCIDENT_IDS.taskTwo,
        owner: "linwei",
        title: "被字符合并破坏的托管任务二",
        status: "done",
        assignees: ["linwei"],
        permission: "team",
        editors: [],
        priority: "low",
        createdAt: "2026-09-02T09:00:00.000Z",
        updatedAt: "2026-09-02T09:00:00.000Z",
      }, "该任务区块在字符级合并中被破坏。");
      const mangled = raw.replace(
        `"id":"${ACCIDENT_IDS.taskTwo}"`,
        `"id":"${ACCIDENT_IDS.taskTwo}",BROKEN_OBSIDIAN_SYNC_MERGE`,
      );
      await writeText(adapter, taskPage, mangled);
    },
  },
];

export const ACCIDENT_SPEC_NAMES = Object.freeze(ACCIDENT_SPECS.map(s => s.name));

function sortTasks(tasks) {
  return [...tasks].sort((a, b) => {
    const ka = `${a.oldFile}:${a.oldId}`;
    const kb = `${b.oldFile}:${b.oldId}`;
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
}

function sortWarnings(warnings) {
  return [...warnings].sort((a, b) => {
    const ka = `${a.path}:${a.kind}:${a.entityId || ""}:${a.reason}`;
    const kb = `${b.path}:${b.kind}:${b.entityId || ""}:${b.reason}`;
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
}

function applyRightExpectation(name, actual, { bundle, scanMarkdown }) {
  const expected = JSON.parse(JSON.stringify(actual));
  const members = expected.collections.people.map(p => ({ id: p.oldId, label: p.name }));
  if (name === "accident-cloud-conflict-copies") {
    expected.collections.tasks = expected.collections.tasks.filter(t => !t.oldFile.includes("(Conflict "));
    expected.expectedWarnings = sortWarnings([
      ...expected.expectedWarnings,
      {
        path: "Docs/季度方案 (Conflict 2026-09-12).md",
        kind: "conflict-copy",
        originalPath: "Docs/季度方案.md",
        uniqueEdit: "冲突副本独有补充：云盘离线设备追加了回滚检查说明。",
        reason: "Obsidian Sync conflict copy must not duplicate original tasks; preserve its unique edit once for recovery.",
      },
    ]);
    expected.knownReaderDefects = [{
      id: "dev23-cloud-conflict-copy-duplicates-note-tasks",
      collection: "tasks",
      summary: "dev.23 scanMarkdown scans Obsidian Sync conflict-copy Markdown files and duplicates note checkboxes.",
    }];
  } else if (name === "accident-case-unicode-names") {
    const nfdPath = "Docs/cafe\u0301.md";
    const nfdRaw = bundle.files.get(nfdPath).toString("utf8");
    const nfdScanned = scanMarkdown(nfdPath, nfdRaw, parseYaml, members);
    if (nfdScanned.length !== 1) throw new Error(`Expected 1 task in ${nfdPath}, got ${nfdScanned.length}`);
    const rec = nfdScanned[0];
    const nfdTask = {
      oldId: rec.id,
      oldFile: nfdPath,
      origin: "note-checkbox",
      title: rec.values?.title || "",
      state: rec.values?.status === "done" ? "done" : "open",
      priority: rec.values?.priority || "none",
      who: rec.values?.owner || "",
      assignees: [...(rec.assignees || [])].sort(),
      permission: rec.values?.permission || "team",
      editors: [...(rec.values?.editors || [])].sort(),
      due: rec.values?.due || "",
      parent: rec.values?.parentId || null,
      blockedBy: [...(rec.values?.blockedBy || [])].sort(),
      related: [...(rec.values?.related || [])].sort(),
      relatedPages: [...new Set([...(rec.values?.links || []), ...(rec.values?.note ? [rec.values.note] : [])])].sort(),
      relatedDecisions: rec.values?.decisionId ? [rec.values.decisionId] : [],
      archived: Boolean(rec.values?.archived),
      when: rec.values?.createdAt || "",
      updatedAt: rec.values?.updatedAt || "",
      text: rec.values?.description || "",
    };
    expected.collections.tasks = sortTasks([...expected.collections.tasks, nfdTask]);
    expected.knownReaderDefects = [{
      id: "dev23-obsidian-nfc-collapses-nfd-sibling-note",
      collection: "tasks",
      summary: "Obsidian normalizePath NFC normalization collapses NFD Docs/cafe\u0301.md onto NFC Docs/caf\u00e9.md, dropping tasks in the NFD sibling note.",
    }];
  } else if (name === "accident-pack-deletions-first") {
    for (const dec of expected.collections.decisions) {
      if (dec.oldId === ACCIDENT_IDS.decThird) {
        dec.resolution = "open";
        dec.missing = [`event pack containing closing event for ${ACCIDENT_IDS.decThird}`];
      }
    }
    expected.expectedWarnings = sortWarnings([
      ...expected.expectedWarnings,
      {
        path: "Collaboration/log/packs/events",
        kind: "missing-pack",
        entity: "decision",
        entityId: ACCIDENT_IDS.decThird,
        reason: "Closing event was deleted before its event pack arrived; outcome stays open until pack delivery.",
      },
    ]);
    expected.knownReaderDefects = [{
      id: "dev23-pack-deletions-first-hides-incomplete-close",
      collection: "decisions",
      summary: "When Obsidian Sync deletes a concluded decision's closing event before the pack arrives, dev.23 shows the decision as ended/waiting-for-owner with no incomplete-history flag.",
    }];
  } else if (name === "accident-notice-missing-address") {
    const missingAddrPath = `Collaboration/records/notice-addresses/2026-09/${ACCIDENT_IDS.noticeSecond}.json`;
    for (const msg of expected.collections.messages) {
      if (msg.oldId === ACCIDENT_IDS.noticeSecond) {
        msg.to = [];
        msg.recipientsStatus = "open";
        msg.missing = [missingAddrPath];
        msg.readBy = [];
        msg.unreadBy = [];
        msg.notify = false;
        msg.wake = false;
      }
    }
    expected.expectedWarnings = sortWarnings([
      ...expected.expectedWarnings,
      {
        path: missingAddrPath,
        kind: "missing-address",
        entity: "notice",
        entityId: ACCIDENT_IDS.noticeSecond,
        reason: "Companion notice-addresses file is missing; recipients remain open with no inferred human delivery or wake.",
      },
    ]);
    expected.knownReaderDefects = [{
      id: "dev23-notice-missing-address-broadens-to-human",
      collection: "messages",
      summary: "When notice-addresses/<month>/<id>.json is missing, dev.23 noticeRecipients silently falls back to projectedRecipients and broadens an agent-only notice to the human member.",
    }];
  } else if (name === "accident-mangled-task-page") {
    const taskPage = `${TEAM_MEMBERS[0].folder}/任务与待办.md`;
    const rawPage = bundle.files.get(taskPage).toString("utf8");
    const salvagedRaw = rawPage.slice(0, rawPage.lastIndexOf("<!-- orbit-task:{")) + rawPage.slice(rawPage.lastIndexOf("## 已取消"));
    const salvaged = scanMarkdown(taskPage, salvagedRaw, parseYaml, members);
    if (salvaged.length !== 1) throw new Error(`Expected 1 salvaged task in ${taskPage}, got ${salvaged.length}`);
    const rec = salvaged[0];
    const intactTask = {
      oldId: rec.id,
      oldFile: taskPage,
      origin: "managed-note",
      title: rec.values?.title || "",
      state: rec.values?.status === "done" ? "done" : "open",
      priority: rec.values?.priority || "none",
      who: rec.values?.owner || "",
      assignees: [...(rec.assignees || [])].sort(),
      permission: rec.values?.permission || "team",
      editors: [...(rec.values?.editors || [])].sort(),
      due: rec.values?.due || "",
      parent: rec.values?.parentId || null,
      blockedBy: [...(rec.values?.blockedBy || [])].sort(),
      related: [...(rec.values?.related || [])].sort(),
      relatedPages: [...new Set([...(rec.values?.links || []), ...(rec.values?.note ? [rec.values.note] : [])])].sort(),
      relatedDecisions: rec.values?.decisionId ? [rec.values.decisionId] : [],
      archived: Boolean(rec.values?.archived),
      when: rec.values?.createdAt || "",
      updatedAt: rec.values?.updatedAt || "",
      text: rec.values?.description || "",
    };
    expected.collections.tasks = sortTasks([...expected.collections.tasks, intactTask]);
    expected.knownReaderDefects = [{
      id: "dev23-mangled-task-page-drops-intact-siblings",
      collection: "tasks",
      summary: "When one task block's JSON comment on a managed task page is corrupted by Obsidian Sync merge, dev.23 parsePersonalTasks aborts the whole file and silently drops intact sibling tasks.",
    }];
  }
  return expected;
}

export async function buildAccidentStore({ name, obsidianRoot }) {
  const spec = ACCIDENT_SPECS.find(s => s.name === name);
  if (!spec) throw new Error(`Unknown accident store: ${name}`);
  const base = await createMiniTeamBase({ obsidianRoot, name, seed: spec.seed });
  try {
    await spec.apply(base);
    const bundle = finalizeBundle(base, name);
    const actual = await readTeamStore({
      obsidianRoot,
      bundle,
      now: "2026-09-15T12:00:00.000Z",
      description: spec.description,
      peopleMustStillSee: spec.peopleMustStillSee,
      knownReaderDefects: [],
    });
    const expected = applyRightExpectation(name, actual, { bundle, scanMarkdown: base.mods.scanMarkdown });
    return { bundle, expected, actual, spec };
  } finally {
    await base.host.dispose();
  }
}
