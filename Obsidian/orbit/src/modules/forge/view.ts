import { amongOf, openItem, type ItemCode, type ItemTool, type Mark } from "../../contracts/detail.ts";
import { changed, connectGitHub, copyLink, linkItem, openGitHub, readGitHub, retryConnection, type Item, type Mode, type Problem, type Reading } from "../../contracts/forge.ts";
import { copiesCleared } from "../../contracts/forge-act.ts";
import { identityChanged, openIdentity } from "../../contracts/identity.ts";
import { net, secrets } from "../../contracts/services.ts";
import { projects, repository, updateProject, type Project } from "../../contracts/project.ts";
import { tasks, type Task, type TaskKey } from "../../contracts/task.ts";
import type { Context, Draw, Key, Revision, Screen, Stay } from "../../kernel/index.ts";
import {
  AlertBar, Button, EmptyState, FilterChip, FootLine, ItemLink, LoadingState, Native, Page, Picker, PlainField, StateMark, Thread, Time,
  asWritten, derived, fill, h, list, mount, screens, sentence, state, toast, type Child, type From, type Life, type Line, type Surface, type Words,
} from "../../ui/index.ts";
import { empty, lifetime, withoutItem } from "./client.ts";
import { address, bound, foreign, itemKey, linked, select, urlOf } from "./display.ts";
import type { Session } from "./session.ts";

const words = {
  github: ["GitHub", "GitHub"], project: ["项目", "Project"], repository: ["GitHub 仓库", "GitHub repository"],
  add: ["添加仓库", "Add repository"], format: ["请输入 owner/name。", "Enter owner/name."],
  projectFirst: ["先新建项目，再为它添加 GitHub 仓库。", "Create a project first, then add its GitHub repository."],
  connect: ["连接 GitHub", "Connect to GitHub"],
  openIdentity: ["打开身份状态", "Open identity status"],
  waitingIdentity: ["正在等待仓库身份核验就绪，完成前不会连接 GitHub。", "Waiting for verified vault identity before connecting to GitHub."],
  disconnect: ["断开连接", "Disconnect"], retry: ["重试", "Retry"], refresh: ["刷新", "Refresh"], loading: ["正在读取…", "Loading…"],
  search: ["搜索标题、编号、作者或标签", "Search title, number, author or label"], clear: ["清除筛选", "Clear filters"],
  all: ["全部", "All"], issue: ["议题", "Issues"], pull: ["拉取请求", "Pull requests"],
  kind: ["类型", "Type"], status: ["状态", "State"], open: ["未关闭", "Open"], closed: ["已关闭", "Closed"], merged: ["已合并", "Merged"],
  author: ["作者", "Author"], updates: ["更新", "Updated"], checks: ["检查", "Checks"],
  unknown: ["未知", "Unknown"], pending: ["检查中", "Pending"], success: ["检查通过", "Checks passed"], failure: ["检查失败", "Checks failed"],
  none: ["无检查", "No checks"], noItems: ["这个仓库还没有议题或拉取请求。", "No issues or pull requests in this repository."],
  noMatch: ["没有符合条件的条目。", "No matching items."], count: ["显示 {n} 条", "{n} shown"],
  unknownAge: ["这台设备的副本，无法确定核对时间", "Device copy, age unknown"],
  fresh: ["刚刚核对过", "Just checked"], recent: ["这台设备的副本，一分钟内核对过", "Device copy, checked less than a minute ago"], copy: ["这台设备的副本，{n} 分钟前核对", "Device copy, checked {n} min ago"],
  partial: ["只显示已读到的部分。", "Only part of the result is shown."], waitUntil: ["请等到 {at}。", "Wait until {at}."],
  openWeb: ["在浏览器中打开", "Open in browser"], copyLink: ["复制链接", "Copy link"], copied: ["已复制链接", "Link copied"],
  related: ["关联任务", "Related tasks"], make: ["新建任务", "Create task"], attach: ["关联已有任务", "Connect an existing task"],
  wait: ["让任务等待此条目", "Make task wait for this item"], choose: ["选择任务", "Choose task"],
  description: ["正文与讨论", "Description and thread"], noBody: ["没有正文", "No description"],
} as const satisfies Record<string, Words>;
const reasons = {
  "signed-out": ["还没有连接 GitHub。", "Not connected to GitHub."],
  rejected: ["GitHub 拒绝了令牌，请换一个。", "GitHub rejected this token. Enter a different one."],
  storage: ["无法访问这台设备的钥匙串。", "Cannot access the keychain on this device."],
  offline: ["当前离线。", "You’re offline."], limited: ["GitHub 暂时限制了请求。", "GitHub is limiting requests."],
  denied: ["没有权限读取。", "Access denied."], missing: ["找不到，或没有权限查看。", "Not found or not accessible."],
  gone: ["条目已移除。", "This item is gone."], moved: ["地址已改变，请在 GitHub 上核对。", "The address changed. Check it on GitHub."],
  failed: ["没有读到完整答复。", "Could not read a complete answer."],
} as const satisfies Record<Problem, Words>;
const pair = ([zh, en]: Words) => ({ zh, en });
const mark = { open: "in-progress", closed: "done", merged: "done" } as const satisfies Record<Item["state"], Mark>;
type Point = { repository: string; number?: number };
type SurfaceHere = Surface<Screen, Stay>;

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
  stay.on(copiesCleared, () => { serial++; tell(empty()); });
  ctx.work.minute(() => {
    if (visible && point && ctx.now() - at >= lifetime) void show("open");
  }, signal);
  return {
    start(input?: Point) { point = input; serial++; tell(undefined); if (input) void show("open"); },
    refresh: () => show("refresh"),
    seen(value: boolean) { visible = value; },
  };
}
type Observer = ReturnType<typeof observe>;

export function ageOf(reading: Reading, now: number): Words {
  if (now < reading.checked) return words.unknownAge;
  if (reading.source === "live") return words.fresh;
  return now - reading.checked < lifetime ? words.recent : fill(words.copy, { n: Math.floor((now - reading.checked) / lifetime) });
}

function status(reading: Reading, now: number, refresh: () => Promise<void>): Child {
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

function actions(ctx: Context, stay: Stay, repo: string, item: Item, host: string): ItemTool[] {
  return [
    { id: "browser", name: pair(words.openWeb), icon: "external-link", run: () => {
      ctx.use(screens).here.win.peek().open(urlOf(repo, item, host), "_blank", "noopener,noreferrer");
    } },
    { id: "copy", name: pair(words.copyLink), icon: "copy", run: async event => {
      const ui = ctx.use(screens);
      await stay.call(copyLink, { repository: repo, number: item.number }, { press: ui.pressed(event) });
      toast(ui.here, { key: "forge.copy", text: words.copied });
    } },
  ];
}
function visible(life: Life, element: HTMLElement, reader: Observer) {
  const doc = element.ownerDocument;
  let inView = false;
  const see = () => reader.seen(inView && !doc.hidden);
  life.seen(element, value => { inView = value; see(); });
  life.on(doc, "visibilitychange", see);
  life.own(() => reader.seen(false));
}

const lastProject = (ctx: Context) => "forge:" + ctx.device + ":" + ctx.me;

export const view = (ctx: Context, session: Session): Draw => (screen, stay) => {
  mount(screen, stay, surface => {
    const { life, ground } = surface;
    surface.title(words.github);
    const all = surface.live<Project>(projects, { where: (row: Project) => !row.archived });
    const input = openGitHub.input.check(screen.input ?? {});
    const selected = state<string>(input.ok ? input.value.project ?? input.value.id ?? "" : ""), repo = state("");
    const read = state<Reading | undefined>(undefined), typed = state(""), adding = state(false);
    const kind = state("all"), scope = state("all"), search = state(""), error = state<Words | null>(null);
    const project = derived(() => all.value.find(row => row.key === selected.value) ?? all.value[0]);
    const reader = observe(ctx, stay, life.signal, value => { read.value = value; });
    visible(life, screen.el, reader);
    const place = lastProject(ctx);
    const last = ground.host.keep.read(place);
    if (!selected.peek() && typeof last === "string") selected.value = last;
    life.effect(() => {
      const current = project.value;
      if (!current) { reader.start(); return; }
      selected.value = current.key;
      if (!current.repositories.includes(repo.value)) repo.value = current.repositories[0] ?? "";
      ground.host.keep.write(place, current.key);
    });
    life.effect(() => {
      const name = repo.value;
      reader.start(name ? { repository: name } : undefined);
      search.value = "";
      error.value = null;
    });
    const waitingIdentity = state(session.identityGate().waiting);
    const problemKind = state<Problem | null>(null);
    const tryAutoConnect = () => {
      if (session.identityGate().waiting) return;
      void session.opened().then(result => {
        if (life.signal.aborted) return;
        if ("problem" in result && result.problem !== "signed-out") {
          problemKind.value = result.problem;
          error.value = reasons[result.problem];
        } else {
          problemKind.value = null;
        }
      });
    };
    stay.on(identityChanged, () => {
      const wasWaiting = waitingIdentity.peek();
      const nowWaiting = session.identityGate().waiting;
      waitingIdentity.value = nowWaiting;
      if (wasWaiting && !nowWaiting) tryAutoConnect();
    });
    stay.on(changed, ({ reset, repository, problem }) => {
      if (reset && !repository) search.value = "";
      if (problem && problem !== "signed-out") problemKind.value = problem;
      else if (session.login) { problemKind.value = null; error.value = null; }
    });
    tryAutoConnect();
    const disconnect = async ({ event }: From) => { await session.disconnect(stay, screen.pressed(event)); };
    const retryNow = async () => {
      const { out } = await stay.call(retryConnection, { now: true });
      if (out.status === "connected") { error.value = null; problemKind.value = null; }
      else error.value = [out.guidance.zh, out.guidance.en];
    };
    const add = async () => {
      const row = project.peek(), name = typed.peek().trim();
      if (!row || !repository(name)) { error.value = words.format; return; }
      await stay.call(updateProject, { project: row.key, set: { repositories: { add: [name] } } });
      adding.value = false;
      typed.value = "";
      repo.value = name;
    };
    const kinds = [{ id: "all", label: words.all, icon: "list" }, { id: "issue", label: words.issue, icon: "circle-dot" }, { id: "pull", label: words.pull, icon: "git-pull-request" }];
    const scopes = (["open", "closed", "merged"] as const).map(id => {
      const on = state(false);
      life.effect(() => { on.value = scope.value === id; });
      life.effect(() => { if (on.value !== (scope.peek() === id)) scope.value = on.value ? id : "all"; });
      return { id, on };
    });
    /** Each repository of each project is a place under the title. */
    const places = (): Line[] => all.value.flatMap(row => (row.repositories.length ? row.repositories : [""]).map((id, order): Line => ({
      id: `forge.${row.key}.${id}`, label: asWritten(id || row.name), ...id && { note: asWritten(row.name) }, icon: row.key === project.value?.key && id === repo.value ? "check" : id ? "book-marked" : "folder", section: "open", order,
      onPress: () => { selected.value = row.key; repo.value = id; },
    })));
    return () => {
      const current = project.value, reading = read.value, name = repo.value, login = session.login;
      const rows = select(reading?.items ?? [], search.value, kind.value, scope.value);
      const listed = !!reading && reading.source !== "none";
      const more: Line[] = [
        ...(current ? [{ id: "forge.add", label: words.add, icon: "folder-plus", section: "change" as const, onPress: () => { adding.value = !adding.peek(); } }] : []),
        ...(login ? [{ id: "forge.disconnect", label: words.disconnect, icon: "log-out", section: "danger" as const, onPress: disconnect }] : []),
      ];
      const told = reading && status(reading, ctx.now(), reader.refresh), calm = !!reading && !reading.problem && !reading.partial && !(reading.until && reading.until > ctx.now());
      return h(Page, {
        title: name ? asWritten(name) : words.github, turns: places, ...(login && { beside: asWritten("@" + login) }), more,
        ...name && login && { tools: [{ id: "forge.refresh", icon: "refresh-cw", label: words.refresh, onPress: reader.refresh }] },
        ...listed && {
          find: { label: words.search, value: search }, views: { label: words.kind, value: kind, options: kinds },
          counts: scopes.map(({ id, on }) => h(FilterChip, { key: id, label: words[id], count: select(reading.items, search.value, kind.value, id).length, on })),
        },
        news: !calm && told, foot: calm && h(FootLine, {}, told),
      },
      waitingIdentity.value && h(AlertBar, {
        text: words.waitingIdentity,
        tone: "warn",
        exits: [{ label: words.openIdentity, onPress: () => stay.call(openIdentity, {}) }],
      }),
      !waitingIdentity.value && error.value && h(AlertBar, { text: error.value, tone: "warn" }),
      !current ? h(EmptyState, { reason: words.projectFirst }) : [
        (!name || adding.value) && [
          h(PlainField, { label: words.repository, value: typed, placeholder: asWritten("owner/name") }),
          h(Button, { label: words.add, icon: "plus", onPress: add }),
        ],
        !waitingIdentity.value && !!name && !login && reading && [
          (problemKind.value === "offline" || problemKind.value === "failed" || problemKind.value === "limited") &&
            h(Button, { label: words.retry, icon: "refresh-cw", onPress: retryNow }),
          h(Button, { label: words.connect, tone: "main", onPress: () => ctx.use(screens).open(connectGitHub, {}) }),
        ],
        !!name && !reading && h(LoadingState, {}),
        listed && list<Item>({
          label: words.github, place: "forge:list", rows, id: item => String(item.number), name: item => item.title,
          empty: reading.items.length ? words.noMatch : words.noItems,
          sign: item => h(StateMark, { state: mark[item.state], label: words[item.state], words: "hidden" }),
          after: item => "#" + item.number,
          facts: [
            { id: "kind", name: words.kind, width: 124, draw: item => item.kind === "pull" ? ["拉取请求", "Pull request"] : ["议题", "Issue"] },
            { id: "status", name: words.status, width: 88, draw: item => words[item.state] },
            { id: "author", name: words.author, width: 132, draw: item => item.author ? "@" + item.author : words.unknown },
            { id: "when", name: words.updates, width: 110, draw: item => h(Time, { at: item.updated }) },
            { id: "checks", name: words.checks, width: 130, draw: item => item.kind === "pull" ? words[item.checks] : null },
          ],
          actions: item => actions(ctx, stay, name, item, session.host).map(({ id, icon, name, run }) => ({
            id, icon, label: [name.zh, name.en], onPress: ({ event }) => run(event),
          })),
          onOpen: item => {
            const key = itemKey(name, item.number);
            return stay.call(openItem, { item: key, among: amongOf(rows.map(row => itemKey(name, row.number)), key) });
          },
        }),
      ]);
    };
  });
};

function showBody(element: HTMLElement, body: string) {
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

function conversation(reader: Observer, reading: Reading, now: number): Child {
  const item = reading.items[0], trouble = reading.partial || reading.problem || (reading.until ?? 0) > now;
  const check = item?.kind === "pull" ? words[item.checks] : undefined;
  const age = trouble ? undefined : ageOf(reading, now);
  return [
    trouble && status(reading, now, reader.refresh),
    item && sentence(["{who} 更新于 {when}。{note}", "Last update by {who}: {when}. {note}"], {
      who: item.author ? asWritten("@" + item.author) : words.unknown, when: h(Time, { at: item.updated }),
      note: check && age ? fill(["{check}，{age}。", "{check}. {age}."], { check, age }) : check ?? age ?? null,
    }, "side"),
    item && (item.body ? h(Native, { key: String(reading.checked), mount: (el: HTMLElement) => showBody(el, item.body!) }) : sentence(words.noBody, {}, "side")),
    !!reading.conversation.length && h(Thread, { label: words.description,
      entries: reading.conversation.map((message, i) => ({
        id: String(i), at: message.at, author: { name: message.author || "—", kind: "person" as const },
        body: { key: reading.checked + ":" + i, draw: (el: HTMLElement) => showBody(el, (message.review ? message.review + "\n" : "") + message.body) },
      })),
    }),
  ];
}

function related(ctx: Context, surface: SurfaceHere, key: Key<"github">, point: Point & { number: number }) {
  const { stay } = surface, selected = state("");
  const all = surface.live<Task>(tasks, { where: (row: Task) => !row.archived });
  const connect = (mode: "make" | "attach" | "wait") => async () => {
    const project = bound(stay, point.repository, surface.ground.host.keep.read(lastProject(ctx)));
    if (!project) return;
    const { out } = await stay.call(linkItem, { ...point, project: project.key,
      ...(mode !== "make" && { task: selected.peek() as TaskKey, wait: mode === "wait" }) });
    await stay.call(openItem, { item: out.task });
  };
  return () => {
    const rows = all.value.filter(row => linked(row, key));
    return [
      ...rows.map(row => h(ItemLink, { key: row.key, title: row.title, to: "task", onOpen: () => stay.call(openItem, { item: row.key }) })),
      !rows.length && h(Button, { label: words.make, icon: "plus", onPress: connect("make") }),
      !!all.value.length && h(Picker, { label: words.choose, value: selected, kind: "tasks", searchable: true, placeholder: words.choose,
        options: all.value.map(row => ({ id: row.key, label: asWritten(row.title) })) }),
      !!selected.value && [
        h(Button, { label: words.attach, icon: "link", onPress: connect("attach") }),
        h(Button, { label: words.wait, icon: "clock", onPress: connect("wait") }),
      ],
    ];
  };
}

export function detail(ctx: Context, session: Session): ItemCode {
  const current = new WeakMap<Stay, { reader: Observer; answer: ReturnType<typeof state<Reading | undefined>> }>();
  return {
    watch(key, stay, show) {
      const point = address(key);
      if (!point) { show({ fate: "unknown" }); return () => {}; }
      const answer = state<Reading | undefined>(undefined);
      const reader: Observer = observe(ctx, stay, stay.signal, reading => {
        answer.value = reading;
        const item = reading?.items[0], title = item?.title ?? key.slice(7);
        const stateName = item ? words[item.state] : reading?.problem ? reasons[reading.problem] : words.loading;
        show({
          fate: "here", item: { key, title, revision: String(reading?.checked ?? 0) as Revision },
          tools: [{ id: "refresh", icon: "refresh-cw", name: pair(words.refresh), run: reader.refresh }, ...item ? actions(ctx, stay, point.repository, item, session.host) : []],
          state: { words: pair(stateName), mark: item ? mark[item.state] : "waiting" },
          values: { title }, texts: {}, path: [{ title: point.repository + "#" + point.number }], lines: [], steps: [], mayNot: ["title"], open: [],
        });
      });
      current.set(stay, { reader, answer });
      reader.start(point);
      return () => { current.delete(stay); };
    },
    parts: {
      conversation: { draw(screen, stay) {
        const point = address((screen.input as { item: string }).item), here = current.get(stay);
        if (!point || !here) return;
        mount(screen, stay, surface => {
          visible(surface.life, screen.el, here.reader);
          return () => here.answer.value ? conversation(here.reader, here.answer.value, ctx.now()) : h(LoadingState, {});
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
    choices: () => [], nameOf: (_, value) => String(value),
  };
}
