import { askToEdit, clearCrossings, listCrossings } from "../../contracts/access.ts";
import { openSettings } from "../../contracts/config.ts";
import { decideDeletions, guardStatus } from "../../contracts/guard.ts";
import { gitCarries, heldActions, heldPage, syncChoose, syncHeld, syncNow, syncStatus, syncChanged, takeHeld, type HeldAction, type HeldBack } from "../../contracts/sync.ts";
import { Refusal, updateSettings, type Draw, type Name, type Of } from "../../kernel/index.ts";
import {
  ActionRow, AlertBar, asWritten, Button, Disclosure, EmptyState, FailedState, fill, h, list, LoadingState, mount, Page, sentence, state, StateMark, type From, type Words,
} from "../../ui/index.ts";
import { follow } from "./follow.ts";
import { calm, said, stillHere, together, troubled, turns, type Status } from "./said.ts";
import { steps, type Step } from "./ways-out.ts";

type Held = Of<typeof syncHeld.output>;
type Waiting = Of<typeof guardStatus.output>["waiting"][number];
const pair = ({ zh, en }: Name): Words => [zh, en];
const why = (error: unknown): Words => error instanceof Refusal ? pair(error.says) : ["没有完成，请再试一次。", "That didn't work. Try again."];
const title: Words = ["同步", "Sync"];
const settings: Words = ["同步设置", "Sync settings"];
const carriers = {
  git: ["这台设备用 Git 同步。", "This device syncs through Git."],
  "obsidian-sync": ["这台设备用 Obsidian Sync 同步，进度见 Obsidian 自己的同步图标。", "This device uses Obsidian Sync. Obsidian's own sync icon shows how far it is."],
  both: ["这台设备同时开着 Obsidian Sync 和 Git。", "Obsidian Sync and Git are both on here."],
} as const satisfies Record<string, Words>;
const groups = [
  { id: "you", name: ["等你决定", "For you to decide"] }, { id: "orbit", name: ["正在等待", "Waiting"] }, { id: "rule", name: ["只留在这台设备上", "Stays on this device"] },
] as const;

export const page: Draw = (screen, stay) => {
  mount(screen, stay, surface => {
    surface.title(title);
    const now = state<Status | null>(null), held = state<Held | null>(null), waiting = state<readonly Waiting[]>([]), offset = state(0);
    const failure = state<Words | null>(null), told = state<Words | null>(null), busy = (error: unknown) => { failure.value = why(error); };
    const nothing = () => { held.value = null; };
    follow(stay, syncStatus, () => ({}), next => { now.value = calm(now.peek(), next); }, busy);
    const again = follow(stay, syncHeld, () => ({ offset: offset.peek() }), next => { held.value = next; }, nothing);
    follow(stay, guardStatus, () => ({}), next => { waiting.value = next.waiting; }, () => { waiting.value = []; });
    const checks = state<Of<typeof listCrossings.output>["rows"]>([]);
    const review = () => {
      if (stay.workspace.kind !== "team" || stay.role() !== "maintainer") { checks.value = []; return; }
      void stay.call(listCrossings, {}).then(({ out }) => { if (stay.role() === "maintainer") checks.value = out.rows; }, busy);
    };
    stay.rights(review);
    stay.on(syncChanged, review);
    const turn = (to: number) => { offset.value = to; again(); };

    const attempt = (work: (from: From) => PromiseLike<unknown>) => async (from: From) => {
      failure.value = told.value = null;
      try { await work(from); } catch (error) { busy(error); }
    };
    const git = (on: boolean) => stay.call(updateSettings, { set: { [gitCarries.id]: on }, for: "device" });
    const take: Readonly<Record<Step, () => PromiseLike<unknown>>> = {
      again: () => stay.call(syncNow, {}), on: () => git(true), off: () => git(false),
      follow: async () => { await git(false); await git(true); },
    };
    const button = (step: Step) => ({ label: steps[step], onPress: attempt(take[step]) });
    const choose = ({ path, version }: HeldBack, action: HeldAction) => attempt(async () => {
      const { out: { accepted } } = await stay.call(syncChoose, { path, version, action });
      told.value = !accepted ? ["文件刚刚又变了，请再看一次后选择。", "The file has just changed. Look at it again, then choose."]
        : action === "take" ? fill(["“{path}”已采用另一个版本。这里原来的内容会在本机保留 30 天。", "“{path}” now has the other version. What was here is kept on this device for 30 days."], { path }) : null;
      again();
    });
    const decide = ({ batch }: Waiting, action: "confirm" | "restore") => attempt(({ event }) => {
      const press = screen.pressed(event);
      return stay.call(decideDeletions, { batch, action }, press ? { press } : {});
    });
    const openSetting = attempt(() => stay.call(openSettings, { page: "sync" }));

    const deletions = (one: Waiting) => {
      const label: Words = one.earlier ? ["这里退回旧版或删除的文件", "Files set back or deleted here"]
        : one.direction === "going" ? ["这里删除的文件", "Files deleted here"] : ["别处删除的文件", "Files deleted elsewhere"];
      return h(Disclosure, {
        key: one.batch, place: "sync:" + one.batch, label,
        folds: [{
          id: one.batch,
          says: fill(["{label}（{count} 个）：{why}", "{label} ({count}): {why}"], { label, count: one.count, why: one.says }),
          draw: () => list({
            label: ["涉及的文件", "The files concerned"], place: "sync.deletions." + one.direction, rows: one.files, id: ({ path }) => path, name: ({ path }) => path, facts: [],
            more: ({ record, earlier }) => earlier ? ["退回到了以前的版本", "Set back to an earlier version"] : record ? ["Orbit 的记录，例如评论或任务", "A record of Orbit, such as a comment or a task"] : null, empty: null,
          }),
        }],
      });
    };
    const answers = (one: Waiting) => one.decided
      ? h(StateMark, { state: "waiting", label: ["已选择，正在处理", "Chosen, under way"] })
      : h(ActionRow, { label: ["怎样处理这些文件", "What to do about these files"] },
        h(Button, { label: one.earlier ? ["采用服务器上的版本", "Use the server's version"] : ["恢复文件", "Restore the files"], tone: "main", onPress: decide(one, "restore") }),
        h(Button, { label: one.earlier ? ["发出这些改动", "Send these changes"] : ["确认删除", "Confirm the deletion"], onPress: decide(one, "confirm") }));

    const ask = (rows: readonly HeldBack[]) => attempt(async () => {
      const { out } = await stay.call(askToEdit, { paths: rows.map(row => row.path) });
      told.value = fill(["已提出或仍在等待的申请：{n}", "Requests sent or already open: {n}"], { n: out.tasks.length + out.open.length });
    });
    const confirmed = state("");
    const files = ({ total, files: all }: Held) => {
      const files = waiting.value.length ? all.filter(({ why }) => !together(why)) : all, more = files.length === all.length && offset.value + heldPage < total;
      const restricted = files.filter(row => row.why === "rights" && row.actions.includes("take"));
      const canAsk = stay.workspace.kind === "team", batch = restricted.map(({ path, version }) => ({ path, version })), key = JSON.stringify(batch);
      const takeAll = attempt(async () => {
        if (confirmed.peek() !== key) { confirmed.value = key; return; }
        confirmed.value = "";
        const { out } = await stay.call(takeHeld, { files: batch });
        told.value = out.stopped ? fill(["已处理 {n} 个文件。“{path}”已变化，后续文件未处理。", "Changed {n} files. Stopped at “{path}” because it changed."], { n: out.done, path: out.stopped })
          : fill(["已处理 {n} 个文件，原版保留在本机。", "Changed {n} files. The originals are kept on this device."], { n: out.done });
        again();
      });
      return [files.length > 0 && list({
        label: ["没有同步的文件", "Files that aren't in step"], place: "sync.held", rows: files, id: ({ path }) => path, name: ({ path }) => path,
        group: ({ why }) => turns[why], groups, more: ({ says }) => pair(says), empty: null,
        facts: files.some(({ actions }) => actions.length) ? [{ id: "choose", name: ["选择", "Choose"], width: 330, draw: row => row.actions.length ? h(ActionRow, { label: asWritten(row.path) },
          row.why === "rights" && canAsk && h(Button, { label: ["申请修改", "Ask to edit"], onPress: ask([row]) }),
          row.actions.map(action => h(Button, { key: action, label: pair(heldActions[action]), onPress: choose(row, action) }))) : null }] : [],
      }),
      restricted.length > 1 && h(ActionRow, { label: ["本页暂留的修改", "Permission holds on this page"] },
        canAsk && h(Button, { label: fill(["申请修改 {n} 个文件", "Request access to {n} files"], { n: Math.min(50, restricted.length) }), onPress: ask(restricted.slice(0, 50)) }),
        h(Button, { label: confirmed.value === key ? ["确认保留本机副本并采用另一版本", "Keep local copies and confirm"] : fill(["{n} 个文件采用另一版本", "Take the other versions of {n} files"], { n: restricted.length }), onPress: takeAll }),
        confirmed.value === key && h(Button, { label: ["取消", "Cancel"], onPress: () => { confirmed.value = ""; } })),
      (more || offset.value > 0) && h(ActionRow, { label: ["翻页", "Pages"] },
        offset.value > 0 && h(Button, { label: ["上一页", "Previous page"], onPress: () => turn(Math.max(0, offset.peek() - heldPage)) }),
        more && h(Button, { label: ["下一页", "Next page"], onPress: () => turn(offset.peek() + heldPage) })),
      ];
    };

    const none = (computer: boolean) => h(EmptyState, {
      kind: "off", icon: "refresh-cw", reason: ["这台设备上的修改只留在这里。", "Changes stay on this device."],
      detail: computer
        ? ["想在多台设备上使用，可以用 Git 同步，也可以在 Obsidian 设置的“核心插件”里开启“同步”。", "To use several devices, sync through Git, or switch on Sync under Core plugins in Obsidian's settings."]
        : ["手机和平板上没有 Git。想与其他设备同步，请在 Obsidian 设置的“核心插件”里开启“同步”。", "Phones and tablets have no Git. To sync with other devices, switch on Sync under Core plugins in Obsidian's settings."],
      ...computer && { primary: button("on") }, exits: [{ label: settings, onPress: openSetting }],
    });
    const stands = (status: Status) => {
      const out = troubled(status);
      if (!out) return [
        h(StateMark, { key: "state", state: said(status).mark, label: said(status).long }),
        status.says && h(AlertBar, { key: "says", text: pair(status.says) }),
      ];
      return [h(FailedState, {
        key: "stop", density: "inline", tone: out.by === "nobody" ? "warn" : "crit", live: out.by === "nobody" ? "region" : "alert",
        cause: fill(["{says}。{does}", "{says}. {does}"], { says: pair(status.says ?? { zh: said(status).short[0], en: said(status).short[1] }), does: out.does }),
        ...out.step && { retry: button(out.step) }, exits: out.by === "helper" ? [button("off")] : [],
        details: { raw: status.says?.en ?? "", code: status.cause!, module: "sync", ...status.since && { at: status.since } },
      }), status.waiting > 0 && h(StateMark, { key: "waiting", state: "waiting", label: stillHere(status.waiting) })];
    };

    return () => {
      const status = now.value, computer = surface.may(syncNow as never, {}).yes, through = status?.by.includes("git");
      if (!status) return h(Page, { title }, failure.value ? h(AlertBar, { tone: "crit", text: failure.value }) : h(LoadingState, {}));
      return h(Page, {
        title,
        ...through && !troubled(status)?.step && { act: { label: ["立即同步", "Sync now"], icon: "refresh-cw", tone: "quiet", onPress: button("again").onPress } },
        ...status.by.length && { more: [{ id: "settings", icon: "settings", label: settings, onPress: openSetting }] },
      },
      failure.value && h(AlertBar, { tone: "crit", text: failure.value }), told.value && h(AlertBar, { tone: "warn", text: told.value }),
      !status.by.length && none(computer),
      through && stands(status),
      status.by.length > 0 && sentence(carriers[status.by.length > 1 ? "both" : status.by[0]!], {}, "side"),
      through && waiting.value.map(one => [deletions(one), answers(one)]),
      through && held.value && held.value.total > 0 && files(held.value),
      through && checks.value.length > 0 && h(Disclosure, { label: pair(listCrossings.name), place: "access.crossings", folds: [{
        id: "crossings", says: fill(["有 {n} 处修改需要核对权限", "Review permissions for {n} changes"], { n: checks.value.length }),
        draw: () => {
          const rows = checks.value;
          return [list({ label: pair(listCrossings.name), place: "access.crossings.rows", rows,
            id: row => row.crossing, name: row => row.path, more: row => asWritten([row.person, row.rule, row.commit.slice(0, 10)].join(" · ")), facts: [], empty: null }),
            h(Button, { label: pair(clearCrossings.name), onPress: attempt(async ({ event }) => {
              const press = screen.pressed(event);
              await stay.call(clearCrossings, { seen: rows.map(row => row.crossing) }, press ? { press } : {});
              review();
            }) })];
        },
      }] }));
    };
  });
};
