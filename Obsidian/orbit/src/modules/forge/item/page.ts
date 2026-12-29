import { act, openItem, type ItemCode, type ItemTool, type Line, type Mark, type Step } from "../../../contracts/detail.ts";
import { canRegisterPath, fileRegister, pagePrivacy, type FileRegister } from "../../../contracts/document.ts";
import { fields } from "../../../contracts/editor.ts";
import { changed, copyLink, linkItem, readGitHub, type Item, type Mode, type Problem, type Reading } from "../../../contracts/forge.ts";
import { updateItem } from "../../../contracts/forge-act.ts";
import { net, secrets } from "../../../contracts/services.ts";
import { tasks, type Task, type TaskKey } from "../../../contracts/task.ts";
import { files, type Context, type Files, type Key, type Revision, type Screen, type Stay } from "../../../kernel/index.ts";
import {
  AlertBar, Button, ItemLink, LoadingState, Picker, Time,
  asWritten, fill, h, mount, screens, sentence, state, toast, type Child, type Life, type Surface, type ToolbarAction, type Words,
} from "../../../ui/index.ts";
import { empty, lifetime, withoutItem } from "../client.ts";
import { address, bound, foreign, linked, noteReferencesItem, urlOf } from "../display.ts";
import type { Session } from "../session.ts";
import { createChangesPart } from "./changes.ts";
import { openMergeDialog } from "./merge.ts";
import { createTalkPart } from "./talk.ts";

export const words = {
  github: ["GitHub", "GitHub"], project: ["项目", "Project"], repository: ["GitHub 仓库", "GitHub repository"],
  add: ["添加仓库", "Add repository"], format: ["请输入 owner/name。", "Enter owner/name."],
  projectFirst: ["先新建项目，再为它添加 GitHub 仓库。", "Create a project first, then add its GitHub repository."],
  token: ["GitHub 个人访问令牌", "GitHub personal access token"], connect: ["连接 GitHub", "Connect to GitHub"],
  keychain: ["只保存在本机的 Obsidian 钥匙串中。同一库的其他插件也能读取。", "Stored only in this device’s Obsidian keychain. Other plugins in this vault can read it."],
  disconnect: ["断开连接", "Disconnect"], retry: ["重试", "Retry"], refresh: ["刷新", "Refresh"], loading: ["正在读取…", "Loading…"],
  search: ["搜索标题、编号、作者或标签", "Search title, number, author or label"], hint: ["搜索条目", "Search items"],
  all: ["全部", "All"], issue: ["议题", "Issues"], pull: ["拉取请求", "Pull requests"], published: ["已发布", "Published"],
  mine: ["与我相关", "Mine"], everyone: ["全部成员", "All"],
  kind: ["类型", "Type"], status: ["状态", "State"], open: ["未关闭", "Open"], closed: ["已关闭", "Closed"], merged: ["已合并", "Merged"],
  draft: ["草稿", "Draft"], author: ["作者", "Author"], updates: ["更新", "Updated"], checks: ["检查", "Checks"], review: ["审阅", "Review"], size: ["改动", "Changes"], labels: ["标签", "Labels"],
  unknown: ["未知", "Unknown"], pending: ["检查中", "Pending"], success: ["检查通过", "Checks passed"], failure: ["检查失败", "Checks failed"],
  none: ["无检查", "No checks"], noItems: ["这个仓库还没有议题或拉取请求。", "No issues or pull requests in this repository."],
  noMatch: ["没有符合条件的条目。", "No matching items."], count: ["显示 {n} 条", "{n} shown"],
  unknownAge: ["本机副本，无法确定核对时间", "Device copy, age unknown"],
  fresh: ["刚刚核对过", "Just checked"], recent: ["本机副本，一分钟内核对过", "Device copy, checked less than a minute ago"], copy: ["本机副本，{n} 分钟前核对", "Device copy, checked {n} min ago"],
  partial: ["只显示已读到的部分。", "Only part of the result is shown."], waitUntil: ["请等到 {at}。", "Wait until {at}."],
  openWeb: ["在浏览器中打开", "Open in browser"], copyLink: ["复制链接", "Copy link"], copyBranch: ["复制分支链接", "Copy branch link"], copied: ["已复制链接", "Link copied"], copiedBranch: ["已复制分支链接", "Branch link copied"],
  related: ["关联任务与笔记", "Related tasks and notes"], relatedNotes: ["关联笔记", "Related notes"], make: ["新建任务", "Create task"], attach: ["关联已有任务", "Connect an existing task"],
  wait: ["让任务等待此条目", "Make task wait for this item"], choose: ["选择任务", "Choose task"],
  description: ["正文与讨论", "Description and thread"], noBody: ["没有正文", "No description"],
  merge: ["合并拉取请求", "Merge pull request"], assignMe: ["分配给我", "Assign to me"], unassignMe: ["取消分配给我", "Unassign me"],
  markReady: ["标为可审阅", "Mark ready for review"], close: ["关闭", "Close"], reopen: ["重新打开", "Reopen"],
  assignedDone: ["已分配给你", "Assigned to you"], unassignedDone: ["已取消分配", "Unassigned"],
  readyDone: ["已标为可审阅", "Marked ready for review"], closedDone: ["已关闭条目", "Closed item"], reopenedDone: ["已重新打开条目", "Reopened item"],
  conflicts: ["有冲突", "Conflicts"], behind: ["落后于 {base}", "Behind {base}"],
  approved: ["已通过", "Approved"], changes: ["要求修改", "Changes requested"], waiting: ["等待审阅", "Review required"],
} as const satisfies Record<string, Words>;

export const reasons = {
  "signed-out": ["还没有连接 GitHub。", "Not connected to GitHub."],
  rejected: ["GitHub 拒绝了令牌，请换一个。", "GitHub rejected this token. Enter a different one."],
  storage: ["无法访问这台设备的钥匙串。", "Cannot access the keychain on this device."],
  offline: ["当前离线。", "You’re offline."], limited: ["GitHub 暂时限制了请求。", "GitHub is limiting requests."],
  denied: ["没有权限读取。", "Access denied."], missing: ["找不到，或没有权限查看。", "Not found or not accessible."],
  gone: ["条目已移除。", "This item is gone."], moved: ["地址已改变，请在 GitHub 上核对。", "The address changed. Check it on GitHub."],
  failed: ["没有读到完整答复。", "Could not read a complete answer."],
} as const satisfies Record<Problem, Words>;

export const pair = ([zh, en]: Words) => ({ zh, en });
export const mark = { open: "in-progress", closed: "done", merged: "done" } as const satisfies Record<Item["state"], Mark>;
export type Point = { repository: string; number?: number };
export type SurfaceHere = Surface<Screen, Stay>;

export const lastProject = (ctx: Context) => "forge:" + ctx.device + ":" + ctx.me;

export function observe(ctx: Pick<Context, "now" | "has"> & { work: Pick<Context["work"], "minute"> }, stay: Stay, signal: AbortSignal, render: (reading: Reading | undefined) => void) {
  let shown: Reading | undefined;
  const tell = (reading: Reading | undefined) => { shown = reading; render(reading); };
  let point: Point | undefined, serial = 0, visible = false, at = 0;
  const show = async (mode: Mode) => {
    const ticket = ++serial, input = point;
    if (!input || signal.aborted) return;
    at = ctx.now();
    const active = () => !signal.aborted && ticket === serial;
    try {
      const ask = async (mode: Mode) => (await stay.call(readGitHub, { ...input, mode }, { signal })).out;
      if (mode === "open") {
        const first = Promise.withResolvers<Reading>();
        const stop = stay.answer(readGitHub, { ...input, mode: "copy" }, first.resolve, first.reject);
        const copy = await first.promise.finally(stop);
        if (!active()) return;
        if (copy.source === "copy") {
          tell(copy);
          if (at >= copy.checked && at - copy.checked < lifetime) { at = copy.checked; return; }
        }
      }
      const answer = await ask(mode);
      if (active()) tell(answer);
    } catch {
      if (active()) tell(empty(ctx.has(net) ? ctx.has(secrets) ? "failed" : "storage" : "offline"));
    }
  };
  stay.on(changed, ({ reset, problem, repository, number }) => {
    if (signal.aborted || (repository && repository.toLowerCase() !== point?.repository.toLowerCase())) return;
    if (!reset) {
      if (!point || !shown) return;
      if (number && point.number && number !== point.number) return;
      const target = point;
      void stay.call(readGitHub, { ...target, mode: "copy" }, { signal }).then(({ out }) => {
        if (!signal.aborted && target === point && out.source === "copy" && out.checked > (shown?.checked ?? 0)) tell(out);
      }, () => {});
      return;
    }
    if (number && number !== point?.number) {
      if (!point?.number && shown?.items.some(item => item.number === number)) tell(withoutItem(shown, number));
      return;
    }
    serial++;
    tell(problem ? empty(problem) : undefined);
    if (!problem) void show("open");
  });
  ctx.work.minute(() => {
    if (visible && point && ctx.now() - at >= lifetime) void show("open");
  }, signal);
  return {
    start(input?: Point) { point = input; serial++; tell(undefined); if (input) void show("open"); },
    refresh: () => show("refresh"),
    seen(value: boolean) { visible = value; },
  };
}
export type Observer = ReturnType<typeof observe>;

export function ageOf(reading: Reading, now: number): Words {
  if (now < reading.checked) return words.unknownAge;
  if (reading.source === "live") return words.fresh;
  return now - reading.checked < lifetime ? words.recent : fill(words.copy, { n: Math.floor((now - reading.checked) / lifetime) });
}

export function status(reading: Reading, now: number, refresh: () => Promise<void>): Child {
  const { problem, source, partial, until } = reading, parts: Words[] = [];
  if (!problem && !partial && !(until && until > now)) return sentence(ageOf(reading, now), {}, "side");
  if (source === "copy") parts.push(ageOf(reading, now));
  if (partial) parts.push(words.partial, fill(words.count, { n: reading.items[0]?.body !== undefined ? reading.conversation.length : reading.items.length }));
  if (problem) parts.push(reasons[problem]);
  if (until && until > now) parts.push(fill(words.waitUntil, { at: new Date(until).toLocaleString() }));
  if (!parts.length) return null;
  const text: Words = [parts.map(one => one[0]).join("　"), parts.map(one => one[1]).join(" ")];
  return h(AlertBar, { text, tone: problem || partial ? "warn" : "ink",
    ...(problem && problem !== "signed-out" && problem !== "rejected" && { exits: [{ label: words.retry, onPress: refresh }] }) });
}

export function actions(ctx: Context, stay: Stay, repo: string, item: Item): ItemTool[] {
  const pull = item.facts?.pull;
  return [
    { id: "browser", name: pair(words.openWeb), icon: "external-link", run: () => {
      ctx.use(screens).here.win.peek().open(urlOf(repo, item), "_blank", "noopener,noreferrer");
    } },
    { id: "copy", name: pair(words.copyLink), icon: "copy", run: async event => {
      const ui = ctx.use(screens);
      await stay.call(copyLink, { repository: repo, number: item.number }, { press: ui.pressed(event) });
      toast(ui.here, { key: "forge.copy", text: words.copied });
    } },
    ...(pull?.branch ? [{ id: "copy-branch", name: pair(words.copyBranch), icon: "git-branch", run: async (event: unknown) => {
      const ui = ctx.use(screens);
      await stay.call(copyLink, { repository: repo, number: item.number, of: { branch: pull.branch } }, { press: ui.pressed(event) });
      toast(ui.here, { key: "forge.copy-branch", text: words.copiedBranch });
    } }] : []),
  ];
}

export const refresh = (reader: Observer): ToolbarAction => ({ id: "refresh", icon: "refresh-cw", label: words.refresh, onPress: reader.refresh });

export function visible(life: Life, element: HTMLElement, reader: Observer, onVisible?: (value: boolean) => void) {
  const doc = element.ownerDocument;
  let inView = false;
  const see = () => {
    const now = inView && !doc.hidden;
    reader.seen(now);
    onVisible?.(now);
  };
  life.seen(element, value => { inView = value; see(); });
  life.on(doc, "visibilitychange", see);
  life.own(() => { reader.seen(false); onVisible?.(false); });
}

export function showBody(element: HTMLElement, body: string) {
  element.replaceChildren();
  const text = (part: string) => {
    if (!part) return;
    const span = element.ownerDocument.createElement("span");
    span.innerText = part;
    element.append(span);
  };
  let cursor = 0;
  for (const { href, label, from, to } of foreign(body)) {
    if (from < cursor) continue;
    text(body.slice(cursor, from));
    cursor = to;
    const link = element.ownerDocument.createElement("a");
    link.href = href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    const host = new URL(href).host;
    link.textContent = label === host ? host : label + " (" + host + ")";
    element.append(link);
  }
  text(body.slice(cursor));
}

function renderStranger(ctx: Context, el: HTMLElement, text: string, life: Life) {
  if (ctx.has(fields)) {
    try {
      const handle = ctx.use(fields)(life).show(el, { text, external: true });
      life.own(() => handle.unload());
      return;
    } catch {}
  }
  showBody(el, text);
}

const MAX_SCAN_NOTES = 200;

export async function findBacklinkedNotes(
  ctx: Context,
  stay: Stay,
  repo: string,
  number: number,
  signal: AbortSignal,
): Promise<readonly string[]> {
  if (!ctx.has(files)) return [];
  const store: Files = ctx.use(files);
  const reg: FileRegister | undefined = ctx.has(fileRegister) ? ctx.use(fileRegister) : undefined;
  const project = bound(stay, repo);
  const folders = project ? Object.values(project.folders).map(f => f.replace(/\\/g, "/").trim().replace(/^\/+|\/+$/g, "")) : [];
  const candidates: string[] = [];
  for (const info of store.all()) {
    if (info.folder || !info.path.endsWith(".md")) continue;
    if (!canRegisterPath(info.path)) continue;
    if (folders.length && !folders.some(f => f === "" || info.path === f || info.path.startsWith(f + "/"))) continue;
    candidates.push(info.path);
    if (candidates.length >= MAX_SCAN_NOTES) break;
  }
  const found: string[] = [];
  for (const notePath of candidates) {
    if (signal.aborted) break;
    const before = reg ? reg.privacy(notePath) : pagePrivacy(ctx.workspace, notePath);
    if (before === "private" || before === "unknown") continue;
    let raw: string;
    try { raw = await store.read(notePath); } catch { continue; }
    const after = reg ? reg.privacy(notePath) : pagePrivacy(ctx.workspace, notePath);
    if (after === "private" || after === "unknown") continue;
    if (noteReferencesItem(raw, repo, number)) found.push(notePath);
  }
  return found;
}

function metadataLines(item: Item): Line[] {
  const lines: Line[] = [];
  const pull = item.facts?.pull;
  if (pull) {
    lines.push({
      words: { zh: `分支 ${pull.branch} → ${pull.base}`, en: `${pull.branch} → ${pull.base}` },
      icon: "git-branch",
    });
    lines.push({
      words: {
        zh: `+${pull.added} -${pull.removed}（${pull.files} 个文件）`,
        en: `+${pull.added} -${pull.removed} (${pull.files} files)`,
      },
      icon: "file-diff",
    });
    if (pull.decision === "approved") lines.push({ words: pair(words.approved), icon: "check" });
    else if (pull.decision === "changes") lines.push({ words: pair(words.changes), icon: "alert-circle", tone: "warn" });
    else if (pull.decision === "waiting") lines.push({ words: pair(words.waiting), icon: "clock" });
    if (pull.asked.length) {
      const asked = pull.asked.map(u => "@" + u).join(", ");
      lines.push({ words: { zh: `等待审阅：${asked}`, en: `Reviewers: ${asked}` }, icon: "users" });
    }
  }
  const assignees = item.facts?.assignees ?? [];
  if (assignees.length) {
    const names = assignees.map(u => "@" + u).join(", ");
    lines.push({ words: { zh: `负责人：${names}`, en: `Assignees: ${names}` }, icon: "user" });
  }
  if (item.labels.length) {
    lines.push({ words: { zh: `标签：${item.labels.join("、")}`, en: `Labels: ${item.labels.join(", ")}` }, icon: "tag" });
  }
  return lines;
}

function itemSteps(session: Session, repo: string, key: Key<"github">, item: Item, revision: Revision): Step[] {
  const account = session.account;
  if (!account) return [];
  const seenItem = { key, title: item.title, revision };
  const steps: Step[] = [];
  const mineAssigned = (item.facts?.assignees ?? []).some(u => u.toLowerCase() === account.login.toLowerCase());
  if (item.state === "open") {
    steps.push({
      id: mineAssigned ? "unassign-me" : "assign-me",
      name: pair(mineAssigned ? words.unassignMe : words.assignMe),
      after: pair(mineAssigned ? words.unassignedDone : words.assignedDone),
      icon: mineAssigned ? "user-minus" : "user-plus",
      item: seenItem,
      act: () => act(updateItem, { account, repository: repo, number: item.number, title: item.title, change: { mine: !mineAssigned } }, []),
    });
    if (item.kind === "pull" && item.facts?.pull?.draft) {
      steps.push({
        id: "ready",
        name: pair(words.markReady),
        after: pair(words.readyDone),
        icon: "eye",
        item: seenItem,
        act: () => act(updateItem, { account, repository: repo, number: item.number, title: item.title, change: { ready: true } }, []),
      });
    }
    steps.push({
      id: "close",
      name: pair(words.close),
      after: pair(words.closedDone),
      icon: "circle-x",
      item: seenItem,
      rare: true,
      act: () => act(updateItem, { account, repository: repo, number: item.number, title: item.title, change: { state: "closed" } }, []),
    });
  } else if (item.state === "closed") {
    steps.push({
      id: "reopen",
      name: pair(words.reopen),
      after: pair(words.reopenedDone),
      icon: "rotate-ccw",
      item: seenItem,
      act: () => act(updateItem, { account, repository: repo, number: item.number, title: item.title, change: { state: "open" } }, []),
    });
  }
  return steps;
}

function related(ctx: Context, surface: SurfaceHere, key: Key<"github">, point: Point & { number: number }) {
  const { stay, life } = surface, selected = state("");
  const all = surface.live<Task>(tasks, { where: (row: Task) => !row.archived });
  const backNotes = state<readonly string[]>([]);
  void findBacklinkedNotes(ctx, stay, point.repository, point.number, life.signal).then(list => {
    if (!life.signal.aborted) backNotes.value = list;
  }, () => {});
  const connect = (mode: "make" | "attach" | "wait") => async () => {
    const project = bound(stay, point.repository, surface.ground.host.keep.read(lastProject(ctx)));
    if (!project) return;
    const { out } = await stay.call(linkItem, { ...point, project: project.key,
      ...(mode !== "make" && { task: selected.peek() as TaskKey, wait: mode === "wait" }) });
    await stay.call(openItem, { item: out.task });
  };
  return () => {
    const rows = all.value.filter(row => linked(row, key));
    const notes = backNotes.value;
    const ui = ctx.use(screens);
    return [
      ...rows.map(row => h(ItemLink, { key: row.key, title: row.title, to: "task", onOpen: () => stay.call(openItem, { item: row.key }) })),
      !rows.length && h(Button, { label: words.make, icon: "plus", onPress: connect("make") }),
      !!all.value.length && h(Picker, { label: words.choose, value: selected, kind: "tasks", searchable: true, placeholder: words.choose,
        options: all.value.map(row => ({ id: row.key, label: asWritten(row.title) })) }),
      !!selected.value && [
        h(Button, { label: words.attach, icon: "link", onPress: connect("attach") }),
        h(Button, { label: words.wait, icon: "clock", onPress: connect("wait") }),
      ],
      !!notes.length && [
        sentence(words.relatedNotes, {}, "side"),
        ...notes.map(notePath => h(ItemLink, {
          key: notePath,
          title: notePath.replace(/\.md$/i, ""),
          to: "note",
          onOpen: () => ui.notes.show(notePath),
        })),
      ],
    ];
  };
}

function typingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return !!target.closest("input, textarea, select, [contenteditable='true'], [contenteditable=''], .orbit-composer");
}

export function detail(ctx: Context, session: Session): ItemCode {
  const current = new WeakMap<Stay, { reader: Observer; answer: ReturnType<typeof state<Reading | undefined>> }>();
  return {
    watch(key, stay, show) {
      const point = address(key);
      if (!point) { show({ fate: "unknown" }); return () => {}; }
      const answer = state<Reading | undefined>(undefined);
      const ac = new AbortController();
      const onStayAbort = () => ac.abort();
      if (stay.signal.aborted) ac.abort();
      else stay.signal.addEventListener("abort", onStayAbort, { once: true });
      const reader: Observer = observe(ctx, stay, ac.signal, reading => {
        answer.value = reading;
        const item = reading?.items[0], title = item?.title ?? key.slice(7);
        const pull = item?.facts?.pull;
        let stateName: Words = item ? words[item.state] : reading?.problem ? reasons[reading.problem] : words.loading;
        if (item?.state === "open" && pull?.draft) stateName = words.draft;
        else if (item?.state === "open" && pull?.merges === "conflicts") stateName = words.conflicts;
        else if (item?.state === "open" && pull?.merges === "behind") stateName = fill(words.behind, { base: pull.base });
        const revision = String(reading?.checked ?? 0) as Revision;
        const account = session.account;
        const itemTools: ItemTool[] = [
          { id: "refresh", icon: "refresh-cw", name: pair(words.refresh), run: reader.refresh },
          ...(item && item.kind === "pull" && item.state === "open" && pull && !pull.draft && account ? [{
            id: "merge",
            icon: "git-merge",
            name: pair(words.merge),
            run: () => { openMergeDialog(ctx, stay, session, point.repository, item, account); },
          }] : []),
          ...(item ? actions(ctx, stay, point.repository, item) : []),
        ];
        show({
          fate: "here",
          item: { key, title, revision },
          tools: itemTools,
          state: { words: pair(stateName), mark: item ? (pull?.merges === "conflicts" ? "failed" : pull?.draft ? "backlog" : mark[item.state]) : "waiting" },
          values: { title },
          texts: {},
          path: [{ title: point.repository + "#" + point.number }],
          lines: item ? metadataLines(item) : [],
          steps: item ? itemSteps(session, point.repository, key as Key<"github">, item, revision) : [],
          mayNot: ["title"],
          open: [],
        });
      });
      current.set(stay, { reader, answer });
      reader.start(point);
      return () => { stay.signal.removeEventListener("abort", onStayAbort); ac.abort(); current.delete(stay); };
    },
    parts: {
      conversation: { draw(screen, stay) {
        const point = address((screen.input as { item: string }).item), here = current.get(stay);
        if (!point || !here) return;
        mount(screen, stay, surface => {
          visible(surface.life, screen.el, here.reader);
          const talk = createTalkPart(ctx, stay, session, surface.life, point.repository, point.number, (el, text, l) => renderStranger(ctx, el, text, l));
          surface.life.on(screen.el, "keydown", event => {
            if (event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
            if (typingTarget(event.target)) return;
            const item = here.answer.peek()?.items[0];
            if (event.key === "c") { event.preventDefault(); talk.focusComposer(); }
            else if (event.key === "r") { event.preventDefault(); void here.reader.refresh(); }
            else if (event.key === "x" && item) {
              event.preventDefault();
              ctx.use(screens).here.win.peek().open(urlOf(point.repository, item), "_blank", "noopener,noreferrer");
            }
          });
          return () => {
            const reading = here.answer.value;
            if (!reading) return h(LoadingState, {});
            const now = ctx.now();
            const item = reading.items[0];
            const trouble = reading.partial || reading.problem || (reading.until ?? 0) > now;
            const check = item?.kind === "pull" ? words[item.checks] : undefined;
            const age = trouble ? undefined : ageOf(reading, now);
            const statusBar = trouble ? status(reading, now, here.reader.refresh) : null;
            const metaLine = item ? sentence(["{who} 更新于 {when}。{note}", "Last update by {who}: {when}. {note}"], {
              who: item.author ? asWritten("@" + item.author) : words.unknown,
              when: h(Time, { at: item.updated }),
              note: check && age ? fill(["{check}，{age}。", "{check}. {age}."], { check, age }) : check ?? age ?? null,
            }, "side") : null;
            return talk.draw(reading, statusBar, metaLine);
          };
        });
      } },
      changes: { draw(screen, stay) {
        const point = address((screen.input as { item: string }).item), here = current.get(stay);
        if (!point || !here) return;
        mount(screen, stay, surface => {
          const isVis = state(false);
          visible(surface.life, screen.el, here.reader, v => { isVis.value = v; });
          const drawChanges = createChangesPart(
            ctx,
            stay,
            session,
            surface.life,
            point.repository,
            point.number,
            () => here.answer.value?.items[0],
            isVis,
            (el, text, l) => renderStranger(ctx, el, text, l),
          );
          return () => drawChanges();
        });
      } },
      tasks: { draw(screen, stay) {
        const key = (screen.input as { item: Key<"github"> }).item, point = address(key), here = current.get(stay);
        if (!point || !here) return;
        mount(screen, stay, surface => {
          const draw = related(ctx, surface, key, point);
          return () => here.answer.value?.items.length && session.login ? draw() : null;
        });
      } },
    },
    choices: () => [],
    nameOf: (_, value) => String(value),
  };
}
