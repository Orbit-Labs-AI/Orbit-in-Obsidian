import { describeAuthor, peerOf, peersOf, samePeerAuthor, sharedLineError } from "./identity.ts";
import type {
  Capability, DayAction, JourneyOrder, Look, NamedCheck, Plan, Report, Side, Step, UnprovenGap, VaultFileEntry
} from "./types.ts";

export const DEFAULT_ORDER_SEED = "orbit-day-2026-12-29";
export const DAY_OPEN_NOTE = "产品与研发/协作测试/并发编辑.md";
export const DAY_OPEN_QUOTE = "春天的早晨，团队在讨论第一段的内容。";

const sides: readonly Side[] = ["here", "mini"];
const CONFLICT_MARKERS = /^(<{7}|={7}|>{7})( |$)/m;

const pass = (name: string, reason: string): NamedCheck => ({ name, word: "passed", reason });
const fail = (name: string, reason: string): NamedCheck => ({ name, word: "failed", reason });
const unproven = (name: string, reason: string): NamedCheck => ({ name, word: "unproven", reason });

function hashSeed(seed: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h || 1;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(items: readonly T[], rng: () => number): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = copy[i]!;
    copy[i] = copy[j]!;
    copy[j] = tmp;
  }
  return copy;
}

function findGap(reports: Record<Side, Report>, capability: Capability): UnprovenGap | undefined {
  for (const side of sides) {
    const gap = reports[side].unproven?.find(entry => entry.capability === capability);
    if (gap) return gap;
  }
  return undefined;
}

export function makeDayActions(orderSeed: string, token: () => string): DayAction[] {
  const rng = mulberry32(hashSeed(orderSeed));
  const hereBase: Omit<DayAction, "phase" | "order">[] = [
    { id: "here-edit-1", side: "here", kind: "edit-note", path: "公司/会议记录/2026-11-01-周会.md", words: `甲组周会纪要补充：${token()}。` },
    { id: "here-edit-2", side: "here", kind: "edit-note", path: "产品与研发/示例项目/项目说明.md", words: `甲组项目目标更新：${token()}。` },
    { id: "here-edit-3", side: "here", kind: "edit-note", path: "知识与指南/使用说明.md", words: `甲组使用说明补充：${token()}。` },
    (() => {
      const id = token();
      return { id: "here-new-note", side: "here", kind: "new-note", path: `产品与研发/协作测试/甲组日报-${id}.md`, words: `甲组新建日报正文：${id}。` };
    })(),
    (() => {
      const id = token();
      return { id: "here-rename-note", side: "here", kind: "rename-note", path: "团队/分工.md", to: `团队/成员分工-${id}.md` };
    })(),
    (() => {
      const id = token();
      return {
        id: "here-move-folder",
        side: "here",
        kind: "move-folder",
        path: "产品与研发/示例项目/设计",
        to: `产品与研发/归档设计-${id}`,
        expectedFile: `产品与研发/归档设计-${id}/接口设计.md`,
      };
    })(),
    { id: "here-delete-note", side: "here", kind: "delete-note", path: "产品与研发/示例项目/迭代记录/2026-10-20-ADR 存储格式.md" },
    { id: "here-task", side: "here", kind: "task", words: `甲组当日任务 ${token()}` },
    { id: "here-comment", side: "here", kind: "comment", path: DAY_OPEN_NOTE, words: `甲组当日批注：${token()}。` },
    { id: "here-decision", side: "here", kind: "decision", words: `甲组当日方案 ${token()}？` },
  ];

  const miniBase: Omit<DayAction, "phase" | "order">[] = [
    { id: "mini-edit-1", side: "mini", kind: "edit-note", path: "市场与增长/推广计划.md", words: `乙组推广渠道补充：${token()}。` },
    { id: "mini-edit-2", side: "mini", kind: "edit-note", path: "公司/会议记录/2026-11-01-周会.md", words: `乙组周会纪要补充：${token()}。` },
    { id: "mini-edit-3", side: "mini", kind: "edit-note", path: "产品与研发/示例项目/项目说明.md", words: `乙组项目目标更新：${token()}。` },
    (() => {
      const id = token();
      return { id: "mini-new-note", side: "mini", kind: "new-note", path: `产品与研发/协作测试/乙组纪要-${id}.md`, words: `乙组新建纪要正文：${id}。` };
    })(),
    (() => {
      const id = token();
      return {
        id: "mini-rename-note",
        side: "mini",
        kind: "rename-note",
        path: "产品与研发/示例项目/迭代记录/2026-11-01-Feature 1.md",
        to: `产品与研发/示例项目/迭代记录/Feature1-归档-${id}.md`,
      };
    })(),
    (() => {
      const id = token();
      return {
        id: "mini-move-folder",
        side: "mini",
        kind: "move-folder",
        path: "Archive/项目/旧项目",
        to: `Archive/已整理-${id}`,
        expectedFile: `Archive/已整理-${id}/记录.md`,
      };
    })(),
    { id: "mini-delete-note", side: "mini", kind: "delete-note", path: "产品与研发/示例项目/Agent 调研/2026-11-02-竞品调研.md" },
    { id: "mini-task", side: "mini", kind: "task", words: `乙组当日任务 ${token()}` },
    { id: "mini-comment", side: "mini", kind: "comment", path: DAY_OPEN_NOTE, words: `乙组当日批注：${token()}。` },
    { id: "mini-decision", side: "mini", kind: "decision", words: `乙组当日方案 ${token()}？` },
  ];

  const h = shuffle(hereBase, rng);
  const m = shuffle(miniBase, rng);
  const first1 = rng() < 0.5 ? "here" : "mini";
  const first2 = rng() < 0.5 ? "here" : "mini";
  const first3 = rng() < 0.5 ? "here" : "mini";

  const interleave = (
    hs: Omit<DayAction, "phase" | "order">[],
    ms: Omit<DayAction, "phase" | "order">[],
    first: Side,
    phase: DayAction["phase"]
  ): Omit<DayAction, "order">[] => {
    const out: Omit<DayAction, "order">[] = [];
    for (let i = 0; i < Math.max(hs.length, ms.length); i += 1) {
      const pair = first === "here" ? [hs[i], ms[i]] : [ms[i], hs[i]];
      for (const item of pair) {
        if (item) out.push({ ...item, phase });
      }
    }
    return out;
  };

  const ordered: Omit<DayAction, "order">[] = [
    ...interleave(h.slice(0, 3), m.slice(0, 3), first1, "awake-1"),
    ...m.slice(3, 6).map(item => ({ ...item, phase: "while-other-asleep" as const })),
    ...interleave(h.slice(3, 5), m.slice(6, 8), first2, "awake-2"),
    ...h.slice(5, 8).map(item => ({ ...item, phase: "while-other-asleep" as const })),
    ...interleave(h.slice(8, 10), m.slice(8, 10), first3, "awake-3"),
  ];

  return ordered.map((item, index) => ({ ...item, order: index + 1 }));
}

function actionStep(action: DayAction): Step {
  switch (action.kind) {
    case "edit-note":
      return { do: "appendNote", path: action.path!, text: action.words! };
    case "new-note":
      return { do: "createNote", path: action.path!, content: `# ${action.id}\n\n${action.words!}\n` };
    case "rename-note":
      return { do: "renameNote", from: action.path!, to: action.to! };
    case "move-folder":
      return { do: "moveFolder", from: action.path!, to: action.to! };
    case "delete-note":
      return { do: "deleteNote", path: action.path! };
    case "task":
      return { do: "createTask", title: action.words! };
    case "comment":
      return { do: "commentText", note: action.path ?? DAY_OPEN_NOTE, anchor: "## 第一段", text: action.words! };
    case "decision":
      return { do: "createDecision", question: action.words!, options: ["方案甲", "方案乙"] };
  }
}

export function dayReadPaths(actions: readonly DayAction[]): string[] {
  const paths = new Set<string>([DAY_OPEN_NOTE]);
  for (const action of actions) {
    if (action.kind === "edit-note" || action.kind === "new-note") {
      if (action.path) paths.add(action.path);
    } else if (action.kind === "rename-note") {
      if (action.to) paths.add(action.to);
    } else if (action.kind === "move-folder") {
      if (action.expectedFile) paths.add(action.expectedFile);
    }
  }
  return [...paths].sort();
}

export function buildDayOfWorkSteps(order: JourneyOrder): Record<Side, Step[]> {
  const actions = order.dayActions ?? [];
  const readPaths = dayReadPaths(actions);
  const here: Step[] = [{ do: "lookVault", moment: "before", readPaths }, { do: "say", cue: "ready" }, { do: "hear", cue: "ready" }];
  const mini: Step[] = [{ do: "lookVault", moment: "before", readPaths }, { do: "hear", cue: "ready" }, { do: "say", cue: "ready" }];

  const awake1 = actions.filter(a => a.phase === "awake-1");
  const whileHereAsleep = actions.filter(a => a.phase === "while-other-asleep" && a.side === "mini");
  const awake2 = actions.filter(a => a.phase === "awake-2");
  const whileMiniAsleep = actions.filter(a => a.phase === "while-other-asleep" && a.side === "here");
  const awake3 = actions.filter(a => a.phase === "awake-3");

  const pushTurn = (action: DayAction) => {
    const actor = action.side === "here" ? here : mini;
    const listener = action.side === "here" ? mini : here;
    const cue = `turn-${action.order}-${action.id}`;
    actor.push(actionStep(action), { do: "pull", goal: { vaultWide: true } }, { do: "say", cue }, { do: "hear", cue: `${cue}-pulled` });
    listener.push({ do: "hear", cue }, { do: "pull", goal: { vaultWide: true } }, { do: "say", cue: `${cue}-pulled` });
  };

  for (const action of awake1) pushTurn(action);

  here.push({ do: "quit" }, { do: "markLidClosed", side: "here" }, { do: "say", cue: "hereAsleep" }, { do: "hear", cue: "miniAsleepDone" }, { do: "reopen" }, { do: "pull", goal: { vaultWide: true } }, { do: "lookVault", moment: "afterHereWake", readPaths }, { do: "say", cue: "hereAwake" });
  mini.push({ do: "hear", cue: "hereAsleep" });
  for (const action of whileHereAsleep) {
    mini.push(actionStep(action), { do: "pull", goal: { vaultWide: true } });
  }
  mini.push({ do: "lookVault", moment: "afterHereWake", readPaths }, { do: "say", cue: "miniAsleepDone" }, { do: "hear", cue: "hereAwake" });

  for (const action of awake2) pushTurn(action);

  mini.push({ do: "quit" }, { do: "markLidClosed", side: "mini" }, { do: "say", cue: "miniAsleep" }, { do: "hear", cue: "hereAsleepDone" }, { do: "reopen" }, { do: "pull", goal: { vaultWide: true } }, { do: "lookVault", moment: "afterMiniWake", readPaths }, { do: "say", cue: "miniAwake" });
  here.push({ do: "hear", cue: "miniAsleep" });
  for (const action of whileMiniAsleep) {
    here.push(actionStep(action), { do: "pull", goal: { vaultWide: true } });
  }
  here.push({ do: "lookVault", moment: "afterMiniWake", readPaths }, { do: "say", cue: "hereAsleepDone" }, { do: "hear", cue: "miniAwake" });

  for (const action of awake3) pushTurn(action);

  here.push({ do: "pull", goal: { vaultWide: true } }, { do: "say", cue: "finalSync1" }, { do: "hear", cue: "finalSync2" }, { do: "pull", goal: { vaultWide: true } }, { do: "lookVault", moment: "after", readPaths }, { do: "shot", name: "day-of-work-after" }, { do: "say", cue: "finalDone" });
  mini.push({ do: "hear", cue: "finalSync1" }, { do: "pull", goal: { vaultWide: true } }, { do: "say", cue: "finalSync2" }, { do: "hear", cue: "finalDone" }, { do: "pull", goal: { vaultWide: true } }, { do: "lookVault", moment: "after", readPaths }, { do: "shot", name: "day-of-work-after" });

  return { here, mini };
}

export function diffVaultFiles(hereFiles: readonly VaultFileEntry[], miniFiles: readonly VaultFileEntry[]): string | null {
  const hereMap = new Map(hereFiles.map(entry => [entry.path, entry]));
  const miniMap = new Map(miniFiles.map(entry => [entry.path, entry]));
  const allPaths = [...new Set([...hereMap.keys(), ...miniMap.keys()])].sort();
  for (const path of allPaths) {
    const a = hereMap.get(path);
    const b = miniMap.get(path);
    if (!a) return `file ${path} exists on mini (${b!.size} B) but is missing on here`;
    if (!b) return `file ${path} exists on here (${a.size} B) but is missing on mini`;
    if (a.sha256 !== b.sha256 || a.size !== b.size) {
      return `file ${path} differs between here (${a.size} B, ${a.sha256.slice(0, 12)}) and mini (${b.size} B, ${b.sha256.slice(0, 12)})`;
    }
  }
  return null;
}

function checkSettledAfter(reports: Record<Side, Report>): NamedCheck {
  for (const side of sides) {
    const report = reports[side];
    const look = report.looks.after!;
    if (look.sync.onlyLocal) {
      return fail("settled", `at the end of the day, the app of ${report.person} (${side}) still had unsent local changes (dirty=${look.sync.dirty}, files=${look.sync.dirtyFiles.join(",")})`);
    }
    if (!look.sync.saysSynced) {
      return fail("settled", `at the end of the day, the app of ${report.person} (${side}) did not settle as synced (state=${look.sync.state}, bar=${look.sync.statusLabel})`);
    }
    if (look.sync.conflicts > 0) {
      return fail("settled", `at the end of the day, the app of ${report.person} (${side}) still had ${look.sync.conflicts} held/conflicted file(s) (state=${look.sync.state})`);
    }
  }
  return pass("settled", "both apps settled as synced with zero held or unsent files at the end of the day");
}

export function evaluateDayOfWork(plan: Plan, reports: Record<Side, Report>): { checks: NamedCheck[] } {
  const actions = plan.dayActions ?? [];
  const checks: NamedCheck[] = [];
  const tasksGap = findGap(reports, "tasks");
  const decisionsGap = findGap(reports, "decisions");
  const commentsGap = findGap(reports, "comments");


  let cleanDiff: string | null = null;
  for (const side of sides) {
    const before = reports[side].looks.before!;
    const beforePaths = new Set((before.vaultFiles ?? []).map(f => f.path));
    for (const action of actions) {
      if (action.kind === "new-note" && action.path && beforePaths.has(action.path)) {
        cleanDiff = `before the day began, ${reports[side].person} (${side}) already had new note ${action.path}`;
        break;
      }
      if (action.kind === "edit-note" && action.path && action.words && (before.notes?.[action.path] ?? "").includes(action.words)) {
        cleanDiff = `before the day began, ${reports[side].person} (${side}) already had planned edit ${action.id}`;
        break;
      }
    }
    if (cleanDiff) break;
  }
  checks.push(cleanDiff ? fail("clean-start", cleanDiff) : pass("clean-start", "neither planned day-of-work change existed before the day began"));


  const hereFiles = reports.here.looks.after?.vaultFiles;
  const miniFiles = reports.mini.looks.after?.vaultFiles;
  if (!hereFiles || !miniFiles) {
    checks.push(unproven("vault-equal", "vault file manifests were not captured on both Macs"));
  } else {
    const diff = diffVaultFiles(hereFiles, miniFiles);
    checks.push(
      diff
        ? fail("vault-equal", `at the end of the day, the two vaults differed: ${diff}`)
        : pass("vault-equal", `both vaults matched identically file by file (${hereFiles.length} shared files)`)
    );
  }


  let keptDiff: string | null = null;
  let keptUnproven: string | null = null;
  for (const side of sides) {
    const report = reports[side];
    const after: Look = report.looks.after!;
    const fileSet = new Set((after.vaultFiles ?? []).map(f => f.path));
    const notes = after.notes ?? {};
    for (const [notePath, text] of Object.entries(notes)) {
      if (CONFLICT_MARKERS.test(text)) {
        keptDiff = `at the end of the day, ${report.person} (${side}) had conflict markers in ${notePath}`;
        break;
      }
    }
    if (keptDiff) break;

    for (const action of actions) {
      if (action.kind === "edit-note" || action.kind === "new-note") {
        const target = action.path!;
        if (!fileSet.has(target)) {
          keptDiff = `at the end of the day, ${report.person} (${side}) was missing ${action.kind} ${target} (${action.id})`;
          break;
        }
        if (!(notes[target] ?? "").includes(action.words!)) {
          keptDiff = `at the end of the day, ${report.person} (${side}) was missing text of ${action.id} in ${target}`;
          break;
        }
      } else if (action.kind === "rename-note") {
        if (!fileSet.has(action.to!)) {
          keptDiff = `at the end of the day, ${report.person} (${side}) was missing renamed note ${action.to} (${action.id})`;
          break;
        }
        if (fileSet.has(action.path!)) {
          keptDiff = `at the end of the day, ${report.person} (${side}) still had pre-rename note ${action.path} (${action.id})`;
          break;
        }
      } else if (action.kind === "move-folder") {
        if (!fileSet.has(action.expectedFile!)) {
          keptDiff = `at the end of the day, ${report.person} (${side}) was missing moved-folder file ${action.expectedFile} (${action.id})`;
          break;
        }
        const stalePrefix = `${action.path!}/`;
        const leftover = [...fileSet].find(p => p.startsWith(stalePrefix));
        if (leftover) {
          keptDiff = `at the end of the day, ${report.person} (${side}) still had old folder file ${leftover} (${action.id})`;
          break;
        }
      } else if (action.kind === "delete-note") {
        if (fileSet.has(action.path!)) {
          keptDiff = `at the end of the day, ${report.person} (${side}) still had deleted note ${action.path} (${action.id})`;
          break;
        }
      } else if (action.kind === "task") {
        if (tasksGap) {
          keptUnproven ||= tasksGap.reason;
        } else if (!(after.tasks ?? []).some(t => t.text === action.words)) {
          keptDiff = `at the end of the day, ${report.person} (${side}) was missing task "${action.words}" (${action.id})`;
          break;
        }
      } else if (action.kind === "decision") {
        if (decisionsGap) {
          keptUnproven ||= decisionsGap.reason;
        } else if (!(after.decisions ?? []).some(d => d.text === action.words)) {
          keptDiff = `at the end of the day, ${report.person} (${side}) was missing decision "${action.words}" (${action.id})`;
          break;
        }
      } else if (action.kind === "comment") {
        if (commentsGap) {
          keptUnproven ||= commentsGap.reason;
        } else if (!after.comments.some(c => c.words === action.words)) {
          keptDiff = `at the end of the day, ${report.person} (${side}) was missing comment "${action.words}" (${action.id})`;
          break;
        }
      }
    }
    if (keptDiff) break;
  }
  checks.push(
    keptDiff
      ? fail("changes-kept", keptDiff)
      : keptUnproven
        ? unproven("changes-kept", keptUnproven)
        : pass("changes-kept", `all ${actions.length} changes from both people were present on both Macs`)
  );


  let authDiff: string | null = null;
  let authUnproven: string | null = null;
  const peers = peersOf(plan, reports);
  for (const side of sides) {
    const report = reports[side];
    const after = report.looks.after!;
    for (const action of actions) {
      const expectedAuthor = plan.people[action.side];
      const expectedPeer = peerOf(plan, reports, action.side);
      if (action.kind === "task") {
        if (tasksGap) authUnproven ||= tasksGap.reason;
        else {
          const found = (after.tasks ?? []).find(t => t.text === action.words);
          if (found && found.author && !samePeerAuthor(found.author, expectedPeer)) {
            authDiff = `at the end of the day, ${report.person} (${side}) attributed task ${action.id} to ${describeAuthor(found.author, peers)} instead of ${expectedAuthor}`;
            break;
          }
        }
      } else if (action.kind === "decision") {
        if (decisionsGap) authUnproven ||= decisionsGap.reason;
        else {
          const found = (after.decisions ?? []).find(d => d.text === action.words);
          if (found && found.author && !samePeerAuthor(found.author, expectedPeer)) {
            authDiff = `at the end of the day, ${report.person} (${side}) attributed decision ${action.id} to ${describeAuthor(found.author, peers)} instead of ${expectedAuthor}`;
            break;
          }
        }
      } else if (action.kind === "comment") {
        if (commentsGap) authUnproven ||= commentsGap.reason;
        else {
          const found = after.comments.find(c => c.words === action.words);
          if (found && !samePeerAuthor(found.author, expectedPeer)) {
            authDiff = `at the end of the day, ${report.person} (${side}) attributed comment ${action.id} to ${describeAuthor(found.author, peers)} instead of ${expectedAuthor}`;
            break;
          }
        }
      }
    }
    if (authDiff) break;
  }
  if (!authDiff && reports.mini.adapter === "orbit") {
    for (const action of actions) {
      if (action.kind !== "edit-note" && action.kind !== "new-note") continue;
      authDiff = sharedLineError(reports.mini, action.path!, action.words!, plan.people[action.side], action.id);
      if (authDiff) break;
    }
  }
  checks.push(
    authDiff
      ? fail("authorship", authDiff)
      : authUnproven
        ? unproven("authorship", authUnproven)
        : pass("authorship", reports.mini.adapter === "orbit"
          ? "git blame credited every edited and new note line to its writer; tasks, decisions, and comments had the right authors on both Macs"
          : "all tasks, decisions, and comments had the right author on both Macs")
  );


  checks.push(checkSettledAfter(reports));

  return { checks };
}
