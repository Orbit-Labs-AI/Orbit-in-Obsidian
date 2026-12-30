import { openSettings } from "../../contracts/config.ts";
import {
  backupChanged,
  backupStatus,
  backUpNow,
  clearGitLock,
  confirmBackup,
  gitBackup,
  listBackupHolds,
  listSavedStates,
  listWorktrees,
  openBackups,
  restoreGitTimers,
  reviewGit,
  updateIgnoreBlock,
} from "../../contracts/git-backup.ts";
import { surroundingsChanged } from "../../contracts/services.ts";
import { heldReasons } from "../../contracts/sync.ts";
import { Refusal, type Draw, type Line, type Lines, type Name, type Of, type Stay } from "../../kernel/index.ts";
import {
  ActionRow,
  AlertBar,
  asWritten,
  Button,
  Disclosure,
  EmptyState,
  fill,
  h,
  list,
  LoadingState,
  mount,
  Page,
  sentence,
  state,
  StateMark,
  type Fold,
  type ListProps,
  type Words,
} from "../../ui/index.ts";

type Status = Of<typeof backupStatus.output>;
type Saves = Of<typeof listSavedStates.output>;
type Worktrees = Of<typeof listWorktrees.output>;
type Holds = Of<typeof listBackupHolds.output>;
type Review = Of<typeof reviewGit.output>;

const pair = ({ zh, en }: Name): Words => [zh, en];
const why = (error: unknown): Words =>
  error instanceof Refusal ? pair(error.says) : ["操作未完成，请重试。", "Could not complete that action. Try again."];

const title: Words = ["Git 备份", "Git backups"];

const phaseText: Record<string, Words> = {
  settled: ["已确认", "Confirmed"],
  working: ["正在备份", "Backing up"],
  waiting: ["等待备份", "Waiting"],
  paused: ["已暂停", "Paused"],
  stopped: ["已停止", "Stopped"],
  failed: ["备份失败", "Backup failed"],
  "not-set-up": ["尚未启用", "Not set up"],
};

function backupFold<T>(
  id: string,
  entries: () => readonly T[],
  options: Pick<ListProps<T>, "label" | "id" | "name" | "more"> & { heading: Words; reason: Words; detail: Words },
): Fold {
  const { heading, reason, detail, ...fields } = options;
  return {
    id,
    says: fill(heading, { count: entries().length }),
    draw: () => {
      const rows = entries();
      return rows.length
        ? list({ ...fields, place: `git.${id}`, rows, facts: [], empty: null })
        : h(EmptyState, { reason, detail });
    },
  };
}

function markState(phase: string): "done" | "waiting" | "failed" | "running" | "locked" {
  if (phase === "settled") return "done";
  if (phase === "working") return "running";
  if (phase === "failed" || phase === "stopped") return "failed";
  if (phase === "paused") return "locked";
  return "waiting";
}

function followBackup(stay: Stay, read: () => void): void {
  stay.on(backupChanged, read);
  stay.on(surroundingsChanged, read);
  read();
}

export const backupSummaryLines: Lines = (stay, show) => {
  let seq = 0;
  const refresh = () => {
    const at = ++seq;
    stay.call(backupStatus, {}).then(({ out }) => {
      if (at !== seq || stay.signal.aborted) return;
      const lines: Line[] = [];
      const openAct = { by: openBackups, input: {}, name: openBackups.name };
      if (!out.local) {
        lines.push({
          kind: "state",
          id: "git.summary.mobile",
          act: openAct,
          ...out.receipt ? {
            tone: "good",
            name: { zh: `电脑于 ${out.receipt.at} 完成备份${out.receipt.partial ? "（部分文件）" : ""}`, en: `A computer backed up at ${out.receipt.at}${out.receipt.partial ? " (partial)" : ""}` },
            says: { zh: "这不保证这台设备的最新修改已备份。", en: "This does not guarantee newer edits on this phone are backed up." },
          } : {
            tone: "off",
            name: { zh: "尚无 Git 备份", en: "No Git backup yet" },
            says: {
              zh: "手机和平板无法运行 Git。请在电脑上启用 Git 备份，此处会显示最近确认的回执时间。",
              en: "Phones and tablets cannot run Git. Enable Git backup on a computer to see verified receipts here.",
            },
          },
        });
        show(lines);
        return;
      }
      const { phase, says, branch, waiting, held } = out.local;
      if (phase === "stopped" || phase === "failed" || phase === "paused") {
        lines.push({
          kind: "state",
          id: "git.summary.stopped",
          tone: "warn",
          name: { zh: "Git 备份已暂停", en: "Git backup is paused" },
          says: says ?? { zh: "Git 备份需要核对后才能继续。", en: "Git backup needs checking before continuing." },
          act: openAct,
        });
      } else if (phase === "not-set-up") {
        if (stay.workspace.kind === "solo" && !stay.setting(gitBackup)) return show([]);
        lines.push({
          kind: "state",
          id: "git.summary.off",
          tone: "warn",
          name: { zh: "Git 备份尚未开始", en: "Git backup hasn't begun" },
          says: { zh: "核对备份位置后开始备份。", en: "It begins once you have checked where it saves." },
          act: openAct,
        });
      } else {
        const label = phaseText[phase] ?? ["已就绪", "Ready"];
        const details = [
          ...branch ? [[`分支 ${branch}`, `Branch ${branch}`]] : [],
          ...waiting ? [[`待备份 ${waiting} 项`, `${waiting} waiting`]] : [],
          ...held ? [[`未备份 ${held} 项`, `${held} held`]] : [],
        ];
        lines.push({
          kind: "state",
          id: "git.summary.state",
          tone: phase === "working" ? "busy" : held ? "warn" : "good",
          name: { zh: `Git 备份：${label[0]}`, en: `Git backup: ${label[1]}` },
          ...details.length && { says: { zh: details.map(([zh]) => zh).join("，") + "。", en: details.map(([, en]) => en).join(", ") + "." } },
          act: { by: backUpNow, input: {}, name: backUpNow.name },
          or: [openAct],
        });
      }
      show(lines);
    }, why => {
      if (at !== seq || stay.signal.aborted) return;
      console.error(why);
      show([{ kind: "state", id: "git.summary.unavailable", tone: "warn", name: { zh: "无法读取 Git 备份状态", en: "Git backup status is unavailable" } }]);
    });
  };
  stay.on(backupChanged, refresh);
  stay.on(surroundingsChanged, refresh);
  refresh();
  return () => {};
};

export const page: Draw = (screen, stay) => {
  mount(screen, stay, surface => {
    surface.title(title);
    const status = state<Status | null>(null);
    const saves = state<Saves | null>(null);
    const worktrees = state<Worktrees | null>(null);
    const holds = state<Holds | null>(null);
    const review = state<Review | null>(null);
    const failure = state<Words | null>(null);
    const notice = state<Words | null>(null);
    const busy = state(false);

    let seq = 0;
    const refresh = () => {
      const at = ++seq;
      stay.call(backupStatus, {}).then(({ out }) => {
        if (at !== seq || stay.signal.aborted) return;
        status.value = out;
        failure.value = null;
        if (out.local) {
          stay.call(listSavedStates, {}).then(res => { if (!stay.signal.aborted) saves.value = res.out; }, () => {});
          stay.call(listWorktrees, {}).then(res => { if (!stay.signal.aborted) worktrees.value = res.out; }, () => {});
          if (out.local.held > 0) {
            stay.call(listBackupHolds, {}).then(res => { if (!stay.signal.aborted) holds.value = res.out; }, () => {});
          } else {
            holds.value = { entries: [], next: null };
          }
        }
      }, error => {
        if (at === seq && !stay.signal.aborted) failure.value = why(error);
      });
    };

    followBackup(stay, refresh);

    const runAction = (fn: (event?: Event) => Promise<void>) => async (input?: { readonly event?: Event }) => {
      if (busy.peek()) return;
      busy.value = true;
      failure.value = null;
      notice.value = null;
      try {
        await fn(input?.event);
        refresh();
      } catch (error) {
        failure.value = why(error);
      } finally {
        busy.value = false;
      }
    };

    const doBackupNow = runAction(async () => {
      await stay.call(backUpNow, {});
      notice.value = ["已完成这台设备的备份检查。", "Backup check finished."];
    });

    const doReview = runAction(async () => {
      const { out } = await stay.call(reviewGit, {});
      review.value = out;
      if (!out.backup && !out.lock && !out.restore && !out.ignore) {
        notice.value = ["当前 Git 设置没有待确认的事项。", "No Git setup changes need confirmation."];
      }
    });

    const confirmSetup = (
      op: typeof confirmBackup | typeof clearGitLock | typeof restoreGitTimers | typeof updateIgnoreBlock,
      version: string,
    ) => runAction(async event => {
      const press = screen.pressed(event);
      const { out } = await stay.call(op, { version }, press ? { press } : {});
      review.value = null;
      notice.value = out.accepted
        ? op === updateIgnoreBlock
          ? [
              "已更新 .gitignore 规则，现已在这台电脑上生效。其他电脑上使用普通 Git 的成员需在提交并推送 .gitignore 后才会生效。",
              "Updated .gitignore rules on this computer. Others who work with plain Git get them once .gitignore is committed and pushed.",
            ]
          : ["已确认并应用设置。", "Confirmed and applied."]
        : ["设置已修改，请重新核对。", "Setup changed before confirmation. Check again."];
    });

    const openSyncSettings = runAction(async () => {
      await stay.call(openSettings, { page: "sync" });
    });

    return () => {
      const current = status.value;
      if (!current) {
        return h(Page, { title }, failure.value ? h(AlertBar, { tone: "crit", text: failure.value }) : h(LoadingState, {}));
      }

      const local = current.local;
      if (!local) {
        const receipt = current.receipt;
        return h(
          Page,
          {
            title,
            news: sentence(
              receipt
                ? ["手机和平板无法运行 Git。下方为电脑最近签发的仓库备份回执，不代表这台设备的最新修改已备份。", "Phones and tablets cannot run Git. Below is the last signed backup receipt from a computer; it does not claim newer edits on this device are backed up."]
                : ["手机和平板无法运行 Git。在电脑上启用 Git 备份后，这里会显示核实后的备份时间。", "Phones and tablets cannot run Git. Enable Git backup on a computer to view verified backup receipts here."],
              {},
            ),
            act: { icon: "settings", label: ["同步设置", "Sync settings"], onPress: openSyncSettings },
          },
          failure.value && h(AlertBar, { tone: "crit", text: failure.value }),
          receipt
            ? h(StateMark, {
                state: receipt.partial ? "waiting" : "done",
                label: fill(
                  receipt.partial
                    ? ["最近确认的电脑备份（部分文件）：{at}", "Last verified computer backup (partial): {at}"]
                    : ["最近确认的电脑备份：{at}", "Last verified computer backup: {at}"],
                  { at: receipt.at },
                ),
              })
            : h(EmptyState, {
                reason: ["尚无备份回执", "No backup receipt yet"],
                detail: ["请先在接收本仓库的电脑上完成一次 Git 备份。", "Complete a Git backup on a computer that receives this vault first."],
              }),
        );
      }

      const rev = review.value;
      const reviewBlocks = rev
        ? ([
            rev.backup && { key: "backup", item: rev.backup, op: confirmBackup, label: ["在这里保存备份", "Use this destination for backup"] as Words },
            rev.lock && { key: "lock", item: rev.lock, op: clearGitLock, label: ["移除失效的 Git 锁", "Remove stale Git lock"] as Words },
            rev.restore && { key: "restore", item: rev.restore, op: restoreGitTimers, label: ["恢复 Obsidian Git 定时", "Restore Obsidian Git timers"] as Words },
            rev.ignore && { key: "ignore", item: rev.ignore, op: updateIgnoreBlock, label: ["更新 .gitignore 中的 Orbit 规则", "Update Orbit .gitignore rules"] as Words },
          ].filter(Boolean) as { key: string; item: { version: string; says: Name }; op: typeof confirmBackup; label: Words }[])
        : [];

      const folds = [
        backupFold("saves", () => saves.value?.entries ?? [], {
          heading: ["已保存的版本（{count}）", "Saved states ({count})"],
          reason: ["尚无已保存的版本", "No saved states yet"],
          detail: ["完成首次备份后，这里会列出每个版本与确认状态。", "Backup commits and their confirmation status will appear here after the first save."],
          label: ["已保存的版本", "Saved states"],
          id: row => row.commit,
          name: row => row.title,
          more: row => fill(
            row.confirmed ? ["{branch} · 已确认 · {commit} · {at}", "{branch} · Confirmed · {commit} · {at}"] : ["{branch} · 仅在这台设备 · {commit} · {at}", "{branch} · Local only · {commit} · {at}"],
            { branch: row.branch, commit: row.commit.slice(0, 8), at: row.at },
          ),
        }),
        backupFold("worktrees", () => worktrees.value?.entries ?? [], {
          heading: ["工作树（{count}）", "Worktrees ({count})"],
          reason: ["没有检测到其他工作树", "No worktrees found"],
          detail: ["连接 Git 工作副本后，这里会只读展示所有工作树。", "Connect a Git working copy to inspect worktrees here read-only."],
          label: ["工作树", "Worktrees"],
          id: row => row.folder,
          name: row => row.folder,
          more: row => fill(
            row.here
              ? ["{branch} · 当前仓库", "{branch} · This vault"]
              : row.locked
                ? ["{branch} · 已锁定", "{branch} · Locked"]
                : row.bare
                  ? ["{branch} · 裸仓库", "{branch} · Bare"]
                  : ["{branch} · 副本", "{branch} · Checkout"],
            { branch: row.branch ?? "HEAD" },
          ),
        }),
        ...(local.held > 0
          ? [{
              id: "holds",
              says: fill(["未备份的文件（{count}）", "Files not backed up ({count})"], { count: holds.value?.entries.length ?? local.held }),
              draw: () => list({
                label: ["未备份的文件", "Files not backed up"],
                place: "git.holds",
                rows: holds.value?.entries ?? [],
                id: row => row.path,
                name: row => row.path,
                facts: [],
                more: row => pair(heldReasons[row.why]),
                empty: null,
              }),
            }]
          : []),
      ];

      return h(
        Page,
        {
          title,
          news: local.branch
            ? sentence(
                local.separate
                  ? ["这台电脑只备份到自己的分支 {branch}，不写回远端修改。", "This computer publishes only to its own branch {branch} and never brings remote files back."]
                  : ["这台电脑向分支 {branch} 备份修改，不写回远端文件。", "This computer backs up changes to {branch} without fetching edits back."],
                { branch: asWritten(local.branch) },
              )
            : sentence(["只从这台设备保存修改到 Git 仓库，不写回其他设备的修改。", "Saves changes from this device to Git without writing remote edits back."], {}),
          act: { label: ["立即备份", "Back up now"], icon: "upload", onPress: doBackupNow },
          tools: [
            { id: "review", label: ["核对 Git 设置", "Check Git setup"], icon: "shield-check", onPress: doReview },
            { id: "settings", label: ["同步设置", "Sync settings"], icon: "settings", onPress: openSyncSettings },
          ],
        },
        failure.value && h(AlertBar, { tone: "crit", text: failure.value }),
        notice.value && h(AlertBar, { tone: "ink", text: notice.value }),
        local.says && h(AlertBar, { tone: local.phase === "failed" || local.phase === "stopped" ? "warn" : "ink", text: pair(local.says) }),
        h(StateMark, {
          state: markState(local.phase),
          label: local.last
            ? fill(["{phase} · 最近提交 {at}", "{phase} · last saved {at}"], { phase: phaseText[local.phase] ?? ["已就绪", "Ready"], at: local.last.at })
            : (phaseText[local.phase] ?? ["已就绪", "Ready"]),
        }),
        ...reviewBlocks.map(block =>
          h(
            ActionRow,
            { key: block.key, label: pair(block.item.says) },
            h(Button, { label: block.label, tone: "main", onPress: confirmSetup(block.op, block.item.version) }),
          ),
        ),
        h(Disclosure, { place: "git.backups.details", label: ["版本与工作树", "Saved states and worktrees"], folds }),
      );
    };
  });
};
