import { cleanShared, inspectShared, sharedFiles, type CleanupPreview } from "../../../contracts/system-care.ts";
import { syncHold, syncRelease, syncStatus } from "../../../contracts/sync.ts";
import { listDevices, transferStatus } from "../../../contracts/transfer.ts";
import { diagnostic } from "../../../contracts/system.ts";
import { Refusal, type Context, type Speaker } from "../../../kernel/index.ts";
import { confirm, screens, toast, type Screens } from "../../../ui/index.ts";

type Review = { id: string; until: number; stamp: string; plan: CleanupPreview };
type Reason = "stale" | "busy" | "failed";
const refused = (code: Reason) => new Refusal(code, cleanShared.refuses![code]!);

function ask(ui: Screens, review: Review, forget: () => void) {
  const { here } = ui, { files } = review.plan, at = here.win.peek().document.body;
  const count = files.length, bytes = files.reduce((sum, file) => sum + file.bytes, 0);
  const layer = confirm({
    title: [`为团队移除 ${count} 个过期文件（${bytes} 字节）？`, `Remove ${count} obsolete team ${count === 1 ? "file" : "files"} (${bytes} bytes)?`],
    says: ["一次提交只从共享分支移除列出的旧索引和设备标记。保留笔记、记录、设置和未同步的修改。本机可能仍有副本，可从 Git 历史恢复。",
      "One commit removes only the listed indexes and device markers from the shared branch. Notes, records, settings and unsynced changes stay. Local copies may remain. Git history keeps a copy."],
    items: files.map(file => `${file.path} · ${file.bytes} B`),
    act: {
      label: ["一次提交移除", "Remove in one commit"],
      onPress: async ({ event }) => {
        const press = ui.pressed(event);
        await ui.stay(here.view.signal).call(cleanShared, { preview: review.id, confirm: true }, { press });
      },
    },
  })({ at, ground: here, life: here.view, event: new (here.win.peek().Event)("review") });
  if (layer) layer.life.own(forget);
  else forget();
}

async function evidence(turn: Speaker, held: boolean) {
  const { out: move } = await turn.call(transferStatus, {});
  if (move.is === "nothing") return null;
  const last = move.later[0] ?? move.first;
  if (move.is !== "done" || move.waits || move.now || !last?.ended || last.store === "personal" || !move.store || move.store !== last.store ||
      last.counts.some(row => row.waiting || row.kind !== "unclaimed" && row.unread)) throw refused("busy");
  const { out: devices } = await turn.call(listDevices, {});
  const { out: sync } = await turn.call(syncStatus, {});
  if (sync.apart) throw new Refusal("busy", sync.says ?? cleanShared.refuses!.busy!);
  if (!devices.team || devices.problems.length || devices.storeWaiting.length || devices.waiting.length ||
      sync.by.length !== 1 || sync.by[0] !== "git" || sync.paused || sync.damaged || sync.teamGit ||
      sync.ownCommits || sync.waiting || sync.held || sync.asks || sync.conflicts ||
      (held ? sync.phase !== "paused" || sync.holds?.length !== 1 || sync.holds[0]?.operation !== cleanShared.id || sync.holds[0].interrupted
        : sync.phase !== "settled" || sync.holds?.length)) throw refused("busy");
  return { devices, stamp: JSON.stringify([last, move.looks, devices]) };
}

export function sharedHandlers(context: Context) {
  let current: Review | undefined;
  const maintains = (turn: Speaker) => !turn.by.agent && turn.by.person === context.me && context.workspace.kind === "team" &&
    context.role() === "maintainer" && !turn.signal.aborted && !context.signal.aborted;
  const notify = (turn: Speaker, error: unknown, fallback: "stale" | "failed") => {
    const reason = error instanceof Refusal && error.code === "busy" ? error
      : refused(error instanceof Refusal && error.code === "stale" ? "stale" : fallback);
    if (!turn.signal.aborted) context.emit(diagnostic, { step: "system.clean", level: reason.code === "failed" ? "error" : "refused" }, turn);
    return reason;
  };
  return {
    inspectShared: {
      async run(_: unknown, turn: Speaker & { readonly key: string }) {
        if (!maintains(turn)) throw refused("stale");
        current = undefined;
        const host = context.use(sharedFiles, turn);
        if (!host.ready()) throw refused("busy");
        try {
          const state = await evidence(turn, false);
          const plan = state && await host.review(state.devices);
          if (!maintains(turn)) throw refused("stale");
          const ui = context.has(screens) ? context.use(screens) : null;
          if (!plan?.files.length || !state) {
            if (ui) toast(ui.here, { key: inspectShared.id, text: ["没有可安全移除的共享文件。", "No shared files are safe to remove."] });
            return { preview: null, files: [] };
          }
          const review = current = { id: turn.key, until: context.now() + 120_000, stamp: state.stamp, plan };
          if (ui) ask(ui, review, () => { if (current === review) current = undefined; });
          return { preview: review.id, files: plan.files };
        } catch (error) {
          throw notify(turn, error, "stale");
        }
      },
    },
    cleanShared: {
      async run({ preview, confirm }: { preview: string; confirm: boolean }, turn: Speaker) {
        const reviewed = current;
        if (!reviewed || reviewed.id !== preview) throw refused("stale");
        current = undefined;
        if (!confirm) return { removed: 0 };
        const valid = () => maintains(turn) && context.now() < reviewed.until;
        const host = context.use(sharedFiles, turn);
        if (!valid() || !host.ready()) throw refused("stale");
        try {
          const job = { lane: "now", from: turn, keys: [cleanShared.id] } as const;
          let token: string | undefined;
          const commit = context.work.run(job, async owner => {
            token = (await owner.call(syncHold, { operation: cleanShared.id, for: cleanShared.name })).out.token;
            const validNow = async () => valid() && (await evidence(turn, true))?.stamp === reviewed.stamp && valid();
            if (!await host.commit(reviewed.plan, validNow)) throw refused("stale");
          });
          const release = context.work.run(job, async owner => {
            if (token) await owner.call(syncRelease, { token });
          });
          try { await commit; } finally { await release; }
        } catch (error) {
          throw notify(turn, error, "failed");
        }
        context.emit(diagnostic, { step: "system.clean", level: "info" }, turn);
        if (context.has(screens)) toast(context.use(screens).here, {
          key: cleanShared.id, text: ["已从共享分支移除这些文件。本机可能仍有副本。", "Removed from the shared branch. Local copies may remain."],
        });
        return { removed: reviewed.plan.files.length };
      },
    },
  };
}
