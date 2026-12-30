import { askToEdit, clearCrossings, listCrossings } from "../../contracts/access.ts";
import { showConflicts } from "../../contracts/conflict.ts";
import { openSettings } from "../../contracts/config.ts";
import { decideDeletions, guardStatus } from "../../contracts/guard.ts";
import { checkDevices, checkFounder, maintainersChanged } from "../../contracts/guard-team.ts";
import { identityChanged, openIdentity } from "../../contracts/identity.ts";
import { chooseDevice, followAgain, gitCarries, heldActions, heldPage, keepBranch, syncChoose, syncCompareHeld, syncHeld, syncNow, syncPause, syncRelease, syncResume, syncStatus, syncChanged, takeHeld, type HeldAction, type HeldBack } from "../../contracts/sync.ts";
import { Refusal, updateSettings, type Draw, type Of } from "../../kernel/index.ts";
import {
  ActionRow, AlertBar, asWritten, Button, counted, Diff, Disclosure, EmptyState, FailedState, fill, h, list, LoadingState, menu, mount, Page, pair, sentence, state, StateMark, Time, toast, type Child, type From, type Words,
} from "../../ui/index.ts";
import { backupSection } from "./backup.ts";
import { follow } from "./follow.ts";
import { calm, said, stillHere, together, troubled, turns, type Said, type Status } from "./said.ts";
import { steps, type Step } from "./ways-out.ts";

type Held = Of<typeof syncHeld.output>;
type Compared = Of<typeof syncCompareHeld.output>;
type Waiting = Of<typeof guardStatus.output>["waiting"][number];
type Rows = readonly HeldBack[];
const incomingActionLabels: Readonly<Record<HeldAction, Words>> = {
  send: ["退回修改", "Take it back"],
  take: ["采用到达版本", "Keep it"],
};
const incomingKinds: Readonly<Record<"edit" | "create" | "delete" | "move", Words>> = {
  edit: ["修改了文件", "changed the file"],
  create: ["新建了文件", "created the file"],
  delete: ["删除了文件", "deleted the file"],
  move: ["从“{from}”移入", "moved from “{from}”"],
};
const why = (error: unknown): Words => error instanceof Refusal ? pair(error.says) : ["操作没有完成，请重试。", "Could not complete that action. Try again."];
const title: Words = ["同步", "Sync"];
const settings: Words = ["同步设置", "Sync settings"];
const carriers = {
  git: ["这台设备通过 Git 同步。", "This device syncs through Git."],
  "obsidian-sync": ["这台设备通过 Obsidian Sync 同步，进度见 Obsidian 的同步图标。", "This device uses Obsidian Sync. Obsidian's own sync icon shows how far it is."],
  both: ["这台设备同时启用了 Obsidian Sync 和 Git。", "Obsidian Sync and Git are both on here."],
} as const satisfies Record<string, Words>;
const files = (n: number) => counted(n, "个文件", "file", "files");
const folded = {
  orbit: ["{files}正在等待", "{files} waiting"], rule: ["{files}只留在这台设备上", "{files} only on this device"],
} as const satisfies Record<string, Words>;

export const page: Draw = (screen, stay) => {
  mount(screen, stay, surface => {
    surface.title(title);
    const now = state<Status | null>(null), held = state<Held | null>(null), waiting = state<readonly Waiting[]>([]), offset = state(0);
    const failure = state<Words | null>(null), told = state<Words | null>(null), busy = (error: unknown) => { failure.value = why(error); };
    const backup = backupSection(stay, busy);
    const nothing = () => { held.value = null; };
    follow(stay, syncStatus, () => ({}), next => { now.value = calm(now.peek(), next); }, busy);
    const again = follow(stay, syncHeld, () => ({ offset: offset.peek() }), next => { held.value = next; }, nothing);
    const founder = state<Of<typeof guardStatus.output>["founderDevice"]>(undefined);
    const protection = follow(stay, guardStatus, () => ({}), next => {
      waiting.value = next.waiting;
      founder.value = next.founderDevice;
    }, () => { waiting.value = []; founder.value = undefined; });
    if (stay.workspace.kind === "team") {
      stay.on(maintainersChanged, protection);
      stay.on(identityChanged, protection);
    }
    const checks = state<Of<typeof listCrossings.output>["rows"]>([]);
    let scheduled = false, asked = 0;
    const maintains = () => stay.workspace.kind === "team" && stay.role() === "maintainer";
    const review = () => {
      if (!maintains()) { checks.value = []; return; }
      if (scheduled || surface.life.ended) return;
      scheduled = true;
      surface.life.frame(() => {
        scheduled = false;
        const at = ++asked;
        if (surface.life.ended || !maintains()) return;
        void stay.call(listCrossings, {}).then(({ out }) => { if (at === asked && !surface.life.ended && maintains()) checks.value = out.rows; }, error => { if (at === asked && !surface.life.ended && maintains()) busy(error); });
      });
    };
    surface.life.own(stay.rights(review));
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
    const recover = (enabled: boolean) => attempt(() => stay.call(chooseDevice, { enabled }));
    const button = (step: Step) => ({ label: steps[step], onPress: attempt(take[step]) });
    const choose = ({ path, version }: HeldBack, action: HeldAction) => attempt(async () => {
      const { out: { accepted } } = await stay.call(syncChoose, { path, version, action });
      if (!accepted) told.value = ["文件刚刚有变化，请重新查看后再选择。", "The file has just changed. Look at it again, then choose."];
      else {
        if (compared.peek()?.path === path) compared.value = null;
        if (action === "take") toast(surface.ground, { key: "sync.taken", text: fill(["“{path}”已采用另一个版本。这里原来的内容会在这台设备上保留 30 天。", "“{path}” now has the other version. What was here is kept on this device for 30 days."], { path }) });
      }
      again();
    });
    const decide = ({ batch }: Waiting, action: "confirm" | "restore") => attempt(({ event }) => {
      const press = screen.pressed(event);
      return stay.call(decideDeletions, { batch, action }, press ? { press } : {});
    });
    const answer = (operation: typeof followAgain | typeof keepBranch, head: string) => attempt(async () => {
      const { out: { accepted } } = await stay.call(operation, { head });
      if (!accepted) told.value = ["分支刚刚有变化，请重新查看后再选择。", "The branch has just changed. Look at it again, then choose."];
    });
    const openSetting = attempt(() => stay.call(openSettings, { page: "sync" }));

    const ask = (rows: readonly HeldBack[]) => attempt(async () => {
      const { out } = await stay.call(askToEdit, { paths: rows.map(row => row.path) });
      told.value = fill(["已提出或仍在等待的申请：{n}", "Requests sent or already open: {n}"], { n: out.tasks.length + out.open.length });
    });
    const confirmed = state("");
    const compared = state<Compared | null>(null);
    const compare = (path: string) => attempt(async () => {
      if (compared.peek()?.path === path) { compared.value = null; return; }
      const { out } = await stay.call(syncCompareHeld, { path });
      compared.value = out;
    });
    const canAsk = stay.workspace.kind === "team";
    /** One batch is one question: what has happened and why it waits, two answers, and the files behind a word. */
    const question = (one: Waiting) => {
      const { count, earlier, direction, batch } = one, n = files(count);
      const asks: Words = fill(earlier ? ["这台设备上有 {n}被删除或恢复成旧版本。{why}", "{n} deleted or set back here. {why}"] : direction === "going" ? ["这台设备上删除了 {n}。{why}", "{n} deleted here. {why}"] : ["其他设备上删除了 {n}。{why}", "{n} deleted elsewhere. {why}"], { n, why: pair(one.says) });
      return [
        h(AlertBar, { key: batch, tone: "warn", text: asks }),
        one.decided
          ? h(StateMark, { key: "decided", state: "waiting", label: ["已选择，正在处理", "Chosen, under way"] })
          : h(ActionRow, { key: "answers", label: ["怎样处理这些文件", "What to do about these files"] },
            h(Button, { label: earlier ? ["采用服务器上的版本", "Use the server's version"] : ["恢复文件", "Restore the files"], tone: "main", onPress: decide(one, "restore") }),
            h(Button, { label: earlier ? ["同步这些修改", "Send these changes"] : ["确认删除", "Confirm the deletion"], onPress: decide(one, "confirm") })),
        h(Disclosure, {
          key: "files", place: "sync.deletions", label: ["涉及的文件", "The files concerned"],
          folds: [{ id: batch, says: fill(["查看这 {n}", "Show the {n}"], { n }), draw: () => list({
            label: ["涉及的文件", "The files concerned"], place: "sync.deletions." + direction, rows: one.files, id: ({ path }) => path, name: ({ path }) => path, facts: [],
            more: ({ record, earlier }) => earlier ? ["已恢复成以前的版本", "Set back to an earlier version"] : record ? ["Orbit 的记录，例如评论或任务", "A record of Orbit, such as a comment or a task"] : null, empty: null,
          }) }],
        }),
      ];
    };

    /** Commits of one's own that can't be shared: following again keeps them on a branch and touches no file, staying asks no more. */
    const branch = ({ ownCommits, says }: Status) => {
      if (!ownCommits) return null;
      const { head, kept } = ownCommits, label: Words = ["怎样处理你自己的提交", "What to do about your own commits"];
      const again = h(Button, { key: "follow", label: pair(followAgain.name), tone: kept || waiting.value.length ? "quiet" : "main", onPress: answer(followAgain, head) });
      return [
        kept ? sentence(["这个分支保留着你自己的提交，暂不跟随共享版本。", "This branch keeps your own commits and doesn't follow the shared version."], {}) : says && h(AlertBar, { key: "branch", tone: "warn", text: fill(["{says}{what}", "{says} {what}"], { says: pair(says), what: pair(followAgain.what) }) }),
        (kept || !says) && sentence(pair(followAgain.what), {}, "side"),
        h(ActionRow, { key: "branch-answers", label }, again, !kept && h(Button, { key: "keep", label: pair(keepBranch.name), onPress: answer(keepBranch, head) })),
      ];
    };

    const incomingFacts = (row: HeldBack): Child => {
      const info = row.incoming;
      if (!info) return sentence(["{reason}", "{reason}"], { reason: pair(row.says) }, "side");
      const author = pair(info.authorName);
      const rule = info.rule ? asWritten(info.rule) : ["编辑规则", "edit rule"] as Words;
      const what = info.kind === "move" ? info.from ? fill(incomingKinds.move, { from: asWritten(info.from) }) : ["移入了文件", "moved the file"] as Words : incomingKinds[info.kind];
      return sentence(["{author} · {what} · 规则：{rule} · {when}", "{author} · {what} · rule: {rule} · {when}"], { author, what, rule, when: h(Time, { at: info.at }) }, "side");
    };
    /** What a person decides here, before anything goes on. */
    const yours = ({ files: all }: Held) => all.filter(row => turns[row.why] === "you" && !together(row.why));
    const arrived = (rows: Rows) => rows.filter(row => row.why === "incoming-rights" && row.actions.length > 0);
    /** One filled act: that of the only change that waits, or of the one that is being compared. */
    const leads = ({ path }: HeldBack) => !waiting.value.length && (compared.value ? compared.value.path === path : held.value !== null && arrived(yours(held.value)).length === 1);
    const incomingRow = (row: HeldBack): Child => {
      const info = row.incoming, showing = compared.value?.path === row.path ? compared.value : null;
      const body: Child[] = [
        h(ActionRow, { label: asWritten(row.path) }, incomingFacts(row)),
        h(ActionRow, { label: asWritten(row.path) }, sentence(["{reason}", "{reason}"], { reason: pair(row.says) }, "side")),
        h(ActionRow, { label: asWritten(row.path) },
          h(Button, { key: "compare", label: showing ? ["收起对比", "Hide comparison"] : ["对比", "Compare"], onPress: compare(row.path) }),
          row.actions.map(action => h(Button, { key: action, label: incomingActionLabels[action], tone: action === "send" && leads(row) ? "main" : "quiet", onPress: choose(row, action) }))),
        showing && (showing.binary
          ? sentence(["二进制文件无法逐行对比。", "Binary files cannot be compared line by line."], {}, "side")
          : h(Diff, {
            before: showing.local ?? "",
            after: showing.incoming ?? "",
            names: { before: ["本地保留版本", "Kept here"], after: ["到达版本", "Arriving"] },
          })),
        info && h(Disclosure, {
          label: ["详情", "Details"], place: "sync.held.details",
          folds: [{ id: row.path, says: ["详情", "Details"], draw: () => sentence(fill(["{commit}", "{commit}"], { commit: asWritten(info.commit) }), {}, "side") }],
        }),
      ];
      return h(AlertBar, { key: row.path, tone: "warn", text: asWritten(row.path), body });
    };
    const rowsOf = (label: Words, place: string, rows: Rows): Child => {
      const special = rows.filter(row => row.why === "incoming-rights"), rest = rows.filter(row => row.why !== "incoming-rights");
      return [
        ...special.map(incomingRow),
        rest.length > 0 && list({
          label, place: "sync.held." + place, rows: rest, id: ({ path }) => path, name: ({ path }) => path, empty: null, facts: [],
          more: row => !row.actions.length ? pair(row.says) : [
            sentence(["{reason}", "{reason}"], { reason: pair(row.says) }, "side"),
            h(ActionRow, { label: asWritten(row.path) },
              row.why === "rights" && canAsk && h(Button, { label: ["申请修改", "Ask to edit"], onPress: ask([row]) }),
              row.actions.map(action => h(Button, { key: action, label: pair(heldActions[action]), onPress: choose(row, action) }))),
          ],
        }),
      ];
    };
    const pages = (total: number, shown: number) => (offset.value > 0 || offset.value + shown < total) && h(ActionRow, { label: ["翻页", "Pages"] },
      offset.value > 0 && h(Button, { label: ["上一页", "Previous page"], onPress: () => turn(Math.max(0, offset.peek() - heldPage)) }),
      offset.value + shown < total && h(Button, { label: ["下一页", "Next page"], onPress: () => turn(offset.peek() + heldPage) }));
    /** What a person decides stands open; what waits by itself or stays here on purpose is a word each. */
    const apart = ({ total, files: all }: Held) => {
      const restricted = all.filter(row => row.why === "rights" && row.actions.includes("take"));
      const batch = restricted.map(({ path, version }) => ({ path, version })), key = JSON.stringify(batch);
      const takeAll = attempt(async () => {
        if (confirmed.peek() !== key) { confirmed.value = key; return; }
        confirmed.value = "";
        const { out } = await stay.call(takeHeld, { files: batch });
        told.value = out.stopped ? fill(["已处理 {n} 个文件。“{path}”已变化，后续文件未处理。", "Changed {n} files. Stopped at “{path}” because it changed."], { n: out.done, path: out.stopped })
          : fill(["已处理 {n} 个文件，原版保留在本机。", "Changed {n} files. The originals are kept on this device."], { n: out.done });
        again();
      });
      const of = (whose: "orbit" | "rule") => all.filter(row => turns[row.why] === whose && !together(row.why)), you = yours({ total, files: all });
      const folds = (["orbit", "rule"] as const).flatMap(whose => {
        const rows = of(whose), says: Words = fill(folded[whose], { files: total > all.length ? fill(["{n} 多个文件", "More than {n} files"], { n: rows.length }) : files(rows.length) });
        return rows.length ? [{ id: whose, says, draw: () => [rowsOf(says, whose, rows), pages(total, all.length)] }] : [];
      });
      return [you.length > 0 && rowsOf(["等你决定的文件", "Files for you to decide"], "you", you),
        restricted.length > 1 && h(ActionRow, { label: ["本页暂留的修改", "Permission holds on this page"] },
        canAsk && h(Button, { label: fill(["申请修改 {n} 个文件", "Request access to {n} files"], { n: Math.min(50, restricted.length) }), onPress: ask(restricted.slice(0, 50)) }),
        h(Button, { label: confirmed.value === key ? ["确认保留本机副本并采用另一版本", "Keep local copies and confirm"] : fill(["{n} 个文件采用另一版本", "Take the other versions of {n} files"], { n: restricted.length }), onPress: takeAll }),
        confirmed.value === key && h(Button, { label: ["取消", "Cancel"], onPress: () => { confirmed.value = ""; } })),
        !folds.length && pages(total, all.length),
        folds.length > 0 && h(Disclosure, { label: ["没有同步的文件", "Files that aren't in step"], place: "sync.held", folds })];
    };

    const none = (computer: boolean) => h(EmptyState, {
      kind: "off", icon: "refresh-cw", reason: ["这台设备上的修改不会同步到其他设备。", "Changes stay on this device."],
      detail: computer
        ? ["如需在多台设备上使用，可以通过 Git 同步，或在 Obsidian 设置的“核心插件”中启用“同步”。", "To use several devices, sync through Git, or enable Sync under Core plugins in Obsidian's settings."]
        : ["手机和平板不支持 Git。如需与其他设备同步，请在 Obsidian 设置的“核心插件”中启用“同步”。", "Phones and tablets have no Git. To sync with other devices, enable Sync under Core plugins in Obsidian's settings."],
      ...computer && { primary: button("on") }, exits: [{ label: settings, onPress: openSetting }],
    });
    const stands = ({ mark, long, asks }: Said) => asks ? h(AlertBar, { key: "state", tone: "warn", text: long }) : mark ? h(StateMark, { key: "state", state: mark, label: long }) : sentence(long, {});
    /** What goes on by itself is one quiet sentence. What somebody has to do is a stop, with the way out and what he can pass on. */
    const stopped = (status: Status, { by, does, step }: NonNullable<ReturnType<typeof troubled>>) => {
      const short = said(status).short, cause = fill(["{says}。{does}", "{says}. {does}"], { says: pair(status.says ?? { zh: short[0], en: short[1] }), does }), waits = status.waiting > 0 && stillHere(status.waiting);
      if (by === "nobody" && status.cause !== "unknown") return h(AlertBar, { key: "stop", text: waits ? fill(["{cause}{waits}", "{cause} {waits}"], { cause, waits }) : cause, exits: step ? [button(step)] : [] });
      return [h(FailedState, {
        key: "stop", density: "inline", tone: by === "nobody" ? "warn" : "crit", live: by === "nobody" ? "region" : "alert", cause,
        ...step && { retry: button(step) }, exits: by === "helper" ? [button("off")] : [],
        details: { raw: status.says?.en ?? "", code: status.cause!, module: "sync", ...status.since && { at: status.since } },
      }), waits && sentence(waits, {})];
    };

    return () => {
      const status = now.value, computer = surface.may(syncNow as never, {}).yes, through = status?.by.includes("git");
      if (!status) return h(Page, { title }, failure.value ? h(AlertBar, { tone: "crit", text: failure.value }) : h(LoadingState, {}));
      const summary = backup();
      const out = through ? troubled(status) : null, own = through && !out ? status.ownCommits : null, settled = through && !out && !status.apart && !waiting.value.length && own?.kept !== false;
      const deciding = through && held.value ? yours(held.value).filter(row => row.actions.length > 0) : [];
      const device = founder.value;
      const tone = device || waiting.value.length || own?.kept === false || arrived(deciding).length ? "quiet" : "main";
      const sync = through && !out?.step, configure = { label: settings, onPress: openSetting, icon: "settings" };
      const syncing = { label: ["立即同步", "Sync now"] as Words, icon: "refresh-cw", onPress: button("again").onPress };
      return h(Page, {
        title,
        ...status.by.length && !out && { news: sentence(carriers[status.by.length > 1 ? "both" : status.by[0]!], {}) },
        ...status.conflicts ? {
          act: {
            tone, icon: "git-compare",
            label: fill(["核对 {n} 处冲突", status.conflicts === 1 ? "Review {n} conflict" : "Review {n} conflicts"], { n: status.conflicts }),
            onPress: attempt(() => stay.call(showConflicts, {})),
          },
          tools: [
            ...sync && !status.holds && !status.paused ? [{ id: "sync.now", ...syncing }] : [],
            ...status.paused ? [{ id: "sync.resume", label: ["继续同步", "Resume sync"] as Words, icon: "play", onPress: attempt(() => stay.call(syncResume, {})) }] : [],
            ...status.by.length ? [{ id: "sync.settings", ...configure }] : [],
          ],
        } : status.paused ? {
          act: { tone, label: ["继续同步", "Resume sync"], icon: "play", onPress: attempt(() => stay.call(syncResume, {})) },
          tools: [{ id: "sync.settings", ...configure }],
        } : sync && !status.holds ? {
          ...!deciding.length && { act: { tone, ...syncing } },
          tools: [
            ...deciding.length ? [{ id: "sync.now", ...syncing }] : [],
            { id: "sync.pause-menu", label: ["暂停同步", "Pause sync"], icon: "pause", onPress: menu([
              { id: "sync.pause-hour", label: ["暂停一小时", "Pause for an hour"], icon: "clock", onPress: attempt(() => stay.call(syncPause, { minutes: 60 })) },
              { id: "sync.pause", label: ["暂停到我继续", "Pause until I resume"], icon: "pause", onPress: attempt(() => stay.call(syncPause, {})) },
            ], { label: ["暂停同步", "Pause sync"] }) },
            { id: "sync.settings", ...configure },
          ],
        } : status.by.length ? { act: configure } : {},
      },
      failure.value && h(AlertBar, { tone: "crit", text: failure.value }), told.value && h(AlertBar, { tone: "warn", text: told.value }),
      status.damaged && h(AlertBar, { tone: "warn", text: ["无法读取本机同步设置，Git 同步已关闭。原文件不会被替换。", "Git sync is off because this device’s settings could not be read. The original file will not be replaced."] }),
      status.damaged && h(ActionRow, { label: ["本机同步方式", "Sync on this device"] },
        h(Button, { label: ["保持关闭", "Keep sync off"], onPress: recover(false) }),
        h(Button, { label: ["用 Git 同步此仓库", "Sync this vault with Git"], onPress: recover(true) })),
      status.paused?.long && h(AlertBar, { tone: "warn", text: ["同步已暂停超过一天。继续同步后，其他设备才能收到这里的修改。", "Sync has been paused for more than a day. Resume to share your changes with other devices."] }),
      status.holds?.map(row => h(ActionRow, { key: row.operation, label: pair(row.for) },
        h(StateMark, { state: "waiting", label: fill(row.interrupted ? ["{name}未完成", "{name} was interrupted"] : ["正在{name}", "{name} in progress"], { name: pair(row.for) }) }),
        row.interrupted && h(Button, { label: ["继续同步现有修改", "Resume with the changes so far"], onPress: attempt(() => stay.call(syncRelease, { token: row.token })) }))),
      status.teamGit && !status.damaged && h(EmptyState, {
        kind: "off", icon: "git-branch", reason: ["需要 Git 同步", "Git sync required"], detail: pair(status.teamGit),
        ...(computer && { primary: { label: ["设置 Git 同步", "Set up Git sync"], onPress: openSetting } }),
      }),
      !summary && !status.by.length && !status.damaged && !status.teamGit && none(computer),
      out && stopped(status, out),
      device && h(AlertBar, { key: "check-founder", tone: "warn", text: pair(checkFounder(device)),
        exits: [{ label: pair(checkDevices), onPress: attempt(() => stay.call(openIdentity, device)) }] }),
      !device && !!status.rightsPending && h(StateMark, { key: "rules", state: "waiting", label: fill([
        "{n} 处到达的修改正在等待：Orbit 还不能确认团队的维护者名单。本地内容未被替换。",
        status.rightsPending === 1 ? "One arriving change is waiting: Orbit can't confirm the team maintainer list yet. Nothing here was replaced." : "{n} arriving changes are waiting: Orbit can't confirm the team maintainer list yet. Nothing here was replaced.",
      ], { n: status.rightsPending }) }),
      through && !out && status.apart && status.says && h(AlertBar, { key: "apart", tone: "warn", text: pair(status.says) }),
      settled && [
        !(status.phase === "settled" && status.held === status.rightsPending && !status.asks) && stands(said(status)),
        status.says && held.value?.total === 0 && !own && h(AlertBar, { key: "says", text: pair(status.says) }),
      ],
      through && waiting.value.map(question),
      own && branch(status),
      through && held.value && held.value.total > 0 && apart(held.value),
      through && checks.value.length > 0 && h(Disclosure, { label: pair(listCrossings.name), place: "access.crossings", folds: [{
        id: "crossings", says: fill(["有 {n} 处修改需要核对权限", "Review permissions for {n} changes"], { n: checks.value.length }),
        draw: () => {
          const rows = checks.value;
          return [list({ label: pair(listCrossings.name), place: "access.crossings.rows", rows,
            id: row => row.crossing, name: row => row.path, more: row => fill(["{who} · {rest}", "{who} · {rest}"], { who: row.person ? asWritten(row.person) : ["未知作者", "Unknown author"], rest: asWritten([row.rule, row.commit.slice(0, 10)].join(" · ")) }), facts: [], empty: null }),
            h(Button, { label: pair(clearCrossings.name), onPress: attempt(async ({ event }) => {
              const press = screen.pressed(event);
              await stay.call(clearCrossings, { seen: rows.map(row => row.crossing) }, { expect: rows.map(row => row.revision), ...press && { press } });
              review();
            }) })];
        },
      }] }),
      summary);
    };
  });
};
