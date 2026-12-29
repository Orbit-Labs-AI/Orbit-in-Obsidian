import { amongOf, openItem } from "../../contracts/detail.ts";
import { changed, connectGitHub, openGitHub, retryConnection, type Item, type Problem, type Reading } from "../../contracts/forge.ts";
import { createIssue, getRepository, refusals } from "../../contracts/forge-act.ts";
import { identityChanged, openIdentity } from "../../contracts/identity.ts";
import { projects, repository, updateProject, type Project } from "../../contracts/project.ts";
import { Refusal, type Context, type Draw, type Of, type Stay } from "../../kernel/index.ts";
import {
  ActionRow, AlertBar, Button, EmptyState, FilterChip, FootLine, LoadingState, Page, PlainField, StateMark, TextField, Time,
  asWritten, derived, fill, find, h, list, mount, openDialog, screens, sentence, state, toast,
  type Child, type From, type Line, type Tool, type Words,
} from "../../ui/index.ts";
import { itemKey, newPullUrl, projectForFolder, select, urlOf } from "./display.ts";
import {
  actions, ageOf, detail, lastProject, mark, observe, reasons, showBody, status, visible, words,
} from "./item/page.ts";
import { keyOf } from "./once.ts";
import { createPublishedTab } from "./publish/published.ts";
import type { Session } from "./session.ts";

export { ageOf, detail, observe, showBody };

type Tab = "pull" | "issue" | "published";
type RepoOut = Of<typeof getRepository.output>;

interface StoredPrefs {
  readonly project?: string;
  readonly repos?: Readonly<Record<string, string>>;
  readonly tab?: Tab;
  readonly scope?: string;
  readonly mine?: boolean;
}

const extra = {
  openIdentity: ["打开身份状态", "Open identity status"],
  waitingIdentity: ["正在等待仓库身份核验就绪，完成前不会连接 GitHub。", "Waiting for verified vault identity before connecting to GitHub."],
  newIssue: ["新建议题", "New issue"],
  newPull: ["新建拉取请求", "New pull request"],
  issueTitle: ["标题", "Title"],
  issueBody: ["正文", "Description"],
  issueConfirm: ["在 {repo} 新建议题，账号 @{login}", "Open issue in {repo} as @{login}"],
  issueCreated: ["已创建议题 {repo}#{n}", "Created issue {repo}#{n}"],
  createBtn: ["创建议题", "Create issue"],
  titleRequired: ["请输入议题标题。", "Enter an issue title."],
  tabs: ["视图", "Views"],
  health: ["仓库状态", "Repository health"],
  revealFolder: ["定位文件夹", "Reveal folder"],
} as const satisfies Record<string, Words>;

export function rowStatus(item: Item, team: boolean): Words {
  const pull = item.facts?.pull, decision = pull?.decision, n = "#" + item.number;
  const signal = item.kind === "issue" ? item.state !== "open" ? words[item.state] : item.labels[0] && asWritten(item.labels[0])
    : pull?.merges === "conflicts" ? words.conflicts
    : decision === "changes" ? words.changes
    : item.checks === "failure" ? words.failure
    : decision === "approved" ? words.approved
    : item.checks === "pending" ? words.pending
    : pull?.draft ? words.draft
    : team && decision === "waiting" ? words.waiting
    : item.checks === "success" ? words.success
    : item.state !== "open" && words[item.state];
  return signal ? [n + " · " + signal[0], n + " · " + signal[1]] : asWritten(n);
}

const repoCheckMark = {
  success: "done",
  failure: "failed",
  pending: "running",
  none: "todo",
  unknown: "waiting",
} as const satisfies Record<RepoOut["checks"], "done" | "failed" | "running" | "todo" | "waiting">;

function readPrefs(raw: unknown): StoredPrefs {
  if (typeof raw === "string") return { project: raw };
  if (typeof raw === "object" && raw !== null && !Array.isArray(raw)) return raw as StoredPrefs;
  return {};
}

function typingInView(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return !!target.closest("input, textarea, select, [contenteditable='true'], [contenteditable=''], .orbit-composer");
}

function openNewIssueDialog(ctx: Context, stay: Stay, session: Session, repo: string) {
  const account = session.account;
  if (!account) return false;
  const ui = ctx.use(screens);
  const title = state("");
  const body = state("");
  const err = state<Words | null>(null);
  const token = `${ctx.now()}:${Math.random().toString(36).slice(2, 10)}`;
  openDialog(ui.here, ui.host.life, {
    key: `forge:new-issue:${repo.toLowerCase()}`,
    title: extra.newIssue,
    width: "medium",
    start: {},
    draw: form => {
      const submit = async ({ event }: From) => {
        const nowAcc = session.account;
        if (!nowAcc) { err.value = [refusals.account.zh, refusals.account.en]; return; }
        const cleanTitle = title.peek().trim();
        if (!cleanTitle) { err.value = extra.titleRequired; return; }
        err.value = null;
        const input = { account: nowAcc, repository: repo, title: cleanTitle, text: body.peek() };
        try {
          const { out } = await stay.call(createIssue, input, {
            key: keyOf(createIssue, input, token),
            press: ui.pressed(event),
          });
          toast(ui.here, { key: "forge.issue-created", text: fill(extra.issueCreated, { repo, n: out.number }) });
          form.layer.close("done");
        } catch (error) {
          err.value = error instanceof Refusal
            ? [error.says.zh, error.says.en]
            : [refusals.unsure.zh, refusals.unsure.en];
        }
      };
      return [
        sentence(extra.issueConfirm, { repo: asWritten(repo), login: asWritten(account.login) }, "side"),
        err.value && h(AlertBar, { text: err.value, tone: "warn" }),
        h(TextField, { label: extra.issueTitle, value: title, first: true }),
        h(PlainField, { label: extra.issueBody, value: body, kind: "words" }),
        h(Button, {
          label: extra.createBtn,
          tone: "main",
          icon: "plus",
          ...(!title.value.trim() ? { blocked: extra.titleRequired } : {}),
          onPress: submit,
        }),
      ];
    },
  });
  return true;
}

export const view = (ctx: Context, session: Session): Draw => (screen, stay) => {
  mount(screen, stay, surface => {
    const { life, ground } = surface;
    surface.title(words.github);
    const all = surface.live<Project>(projects, { where: (row: Project) => !row.archived });
    const parsed = openGitHub.input.check(screen.input ?? {});
    const place = lastProject(ctx);
    const stored = readPrefs(ground.host.keep.read(place));
    const fromPath = parsed.ok && parsed.value.path ? projectForFolder(all.peek(), parsed.value.path)?.key : undefined;
    const initialProject = (parsed.ok ? parsed.value.project ?? parsed.value.id : undefined) ?? fromPath ?? stored.project ?? "";
    const selected = state<string>(initialProject);
    const repo = state<string>(initialProject && stored.repos?.[initialProject] ? stored.repos[initialProject]! : "");
    const tab = state<string>(stored.tab === "issue" || stored.tab === "published" ? stored.tab : "pull");
    const scope = state<string>(stored.scope ?? "open");
    const mine = state<boolean>(!!stored.mine);
    const search = state("");
    const read = state<Reading | undefined>(undefined);
    const health = state<RepoOut | null>(null);
    const typed = state("");
    const adding = state(false);
    const error = state<Words | null>(null);
    const project = derived(() => all.value.find(row => row.key === selected.value) ?? all.value[0]);
    const reader = observe(ctx, stay, life.signal, value => { read.value = value; });
    const publishedTab = createPublishedTab(ctx, stay, life.signal, session);
    visible(life, screen.el, reader);

    const savePrefs = () => {
      const prev = readPrefs(ground.host.keep.read(place));
      const curProj = project.peek()?.key;
      const curRepo = repo.peek();
      const curTab = tab.peek();
      const repos = { ...(prev.repos ?? {}), ...(curProj && curRepo ? { [curProj]: curRepo } : {}) };
      ground.host.keep.write(place, {
        ...(curProj ? { project: curProj } : {}),
        repos,
        tab: curTab === "issue" || curTab === "published" ? curTab : "pull",
        scope: scope.peek(),
        mine: mine.peek(),
      });
    };

    const loadHealth = async (name: string, mode: "open" | "refresh" = "open") => {
      if (!name || life.signal.aborted) { health.value = null; return; }
      try {
        const { out } = await stay.call(getRepository, { repository: name, mode }, { signal: life.signal });
        if (!life.signal.aborted && repo.peek() === name) health.value = out.source !== "none" ? out : null;
      } catch {
        if (!life.signal.aborted && repo.peek() === name) health.value = null;
      }
    };

    life.effect(() => {
      const current = project.value;
      if (!current) { reader.start(); health.value = null; return; }
      selected.value = current.key;
      const savedRepo = readPrefs(ground.host.keep.read(place)).repos?.[current.key];
      if (!current.repositories.includes(repo.peek())) {
        repo.value = (savedRepo && current.repositories.includes(savedRepo) ? savedRepo : current.repositories[0]) ?? "";
      }
      savePrefs();
    });

    life.effect(() => {
      const name = repo.value;
      reader.start(name ? { repository: name } : undefined);
      void loadHealth(name, "open");
      search.value = "";
      error.value = null;
      savePrefs();
    });

    life.effect(() => {
      const activeTab = tab.value;
      const current = project.value;
      publishedTab.setVisible(activeTab === "published", current?.key);
      savePrefs();
    });

    life.effect(() => {
      void scope.value;
      void mine.value;
      savePrefs();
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
    stay.on(changed, ({ reset, repository: changedRepo, problem }) => {
      if (reset && !changedRepo) { search.value = ""; health.value = null; }
      else if (changedRepo && changedRepo.toLowerCase() === repo.peek().toLowerCase()) void loadHealth(repo.peek(), "open");
      if (problem && problem !== "signed-out") problemKind.value = problem;
      else if (session.login) { problemKind.value = null; error.value = null; }
    });
    tryAutoConnect();

    const refreshAll = async () => {
      if (tab.peek() === "published") {
        await publishedTab.refresh(project.peek()?.key);
        return;
      }
      await Promise.all([reader.refresh(), loadHealth(repo.peek(), "refresh")]);
    };

    const disconnect = async ({ event }: From) => {
      error.value = null;
      await session.disconnect(stay, screen.pressed(event));
    };

    const retryNow = async () => {
      const { out } = await stay.call(retryConnection, { now: true });
      if (out.status === "connected") { error.value = null; problemKind.value = null; }
      else error.value = [out.guidance.zh, out.guidance.en];
    };

    const add = async () => {
      const row = project.peek(), name = typed.peek().trim();
      if (!row || !repository(name)) { error.value = words.format; return; }
      error.value = null;
      try {
        await stay.call(updateProject, { project: row.key, set: { repositories: { add: [name] } } });
        adding.value = false;
        typed.value = "";
        repo.value = name;
      } catch (err) {
        error.value = err instanceof Refusal ? [err.says.zh, err.says.en] : [refusals.refused.zh, refusals.refused.en];
      }
    };

    life.on(screen.el, "keydown", event => {
      if (event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
      if (typingInView(event.target)) return;
      if (event.key === "Escape" && search.peek()) { event.preventDefault(); search.value = ""; return; }
      if (event.shiftKey) return;
      if (event.key === "/") { event.preventDefault(); find(screen.el); return; }
      if (event.key === "r") { event.preventDefault(); void refreshAll(); return; }
      if (event.key === "1") { event.preventDefault(); tab.value = "pull"; return; }
      if (event.key === "2") { event.preventDefault(); tab.value = "issue"; return; }
      if (event.key === "3") { event.preventDefault(); tab.value = "published"; return; }
      if (event.key === "m" && tab.peek() !== "published") { event.preventDefault(); mine.value = !mine.peek(); return; }
      if (event.key === "j" || event.key === "k" || event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Home" || event.key === "End") {
        const rows = [...screen.el.querySelectorAll<HTMLElement>("[role='row'], [role='listitem'], [data-row]")];
        if (!rows.length) return;
        const doc = screen.el.ownerDocument;
        const cur = rows.findIndex(r => r === doc.activeElement || r.contains(doc.activeElement));
        let next = cur;
        if (event.key === "Home") next = 0;
        else if (event.key === "End") next = rows.length - 1;
        else if (event.key === "j" || event.key === "ArrowDown") next = cur < 0 ? 0 : Math.min(rows.length - 1, cur + 1);
        else next = cur <= 0 ? 0 : cur - 1;
        const target = rows[next];
        if (target) { event.preventDefault(); target.focus(); }
      }
    });

    const tabs = [
      { id: "pull", label: words.pull, icon: "git-pull-request" },
      { id: "issue", label: words.issue, icon: "circle-dot" },
      { id: "published", label: words.published, icon: "upload" },
    ];
    const scopes = (["open", "closed", "merged"] as const).map(id => {
      const on = state(false);
      life.effect(() => { on.value = scope.value === id; });
      life.effect(() => { if (on.value !== (scope.peek() === id)) scope.value = on.value ? id : "all"; });
      return { id, on };
    });
    const places = (): Line[] => all.value.flatMap(row => (row.repositories.length ? row.repositories : [""]).map((id, order): Line => ({
      id: `forge.${row.key}.${id}`, label: asWritten(id || row.name), ...id && { note: asWritten(row.name) },
      icon: row.key === project.value?.key && id === repo.value ? "check" : id ? "book-marked" : "folder", section: "open", order,
      onPress: () => { selected.value = row.key; repo.value = id; },
    })));

    const team = ctx.workspace.kind === "team";

    return () => {
      const current = project.value, reading = read.value, name = repo.value, login = session.login;
      const activeTab = tab.value;
      const listed = !!reading && reading.source !== "none";
      const rows = activeTab === "published" ? [] : select(reading?.items ?? [], search.value, activeTab, scope.value, mine.value);
      const own = (item: Item) => !team && item.author.toLowerCase() === login?.toLowerCase();
      const repoInfo = health.value;
      const folder = current ? Object.values(current.folders).find(f => f.trim().length > 0) : undefined;
      const branchName = repoInfo?.branch || null;

      const tools: Tool[] = [
        ...(name && login ? [{ id: "forge.refresh", icon: "refresh-cw", label: words.refresh, onPress: refreshAll }] : []),
      ];
      const act = name && login && activeTab === "issue"
        ? { label: extra.newIssue, icon: "plus", tone: "main" as const, onPress: () => { openNewIssueDialog(ctx, stay, session, name); } }
        : name && login && activeTab === "pull"
          ? { label: extra.newPull, icon: "git-pull-request", onPress: () => { ctx.use(screens).here.win.peek().open(newPullUrl(name, session.host), "_blank", "noopener,noreferrer"); } }
          : undefined;
      const more: Line[] = [
        ...(current ? [{ id: "forge.add", label: words.add, icon: "folder-plus", section: "change" as const, onPress: () => { adding.value = !adding.peek(); } }] : []),
        ...(folder ? [{ id: "forge.reveal", label: extra.revealFolder, note: asWritten(folder), icon: "folder", section: "open" as const, onPress: () => { ctx.use(screens).notes.show(folder); } }] : []),
        ...(login ? [{ id: "forge.disconnect", label: words.disconnect, icon: "log-out", section: "danger" as const, onPress: disconnect }] : []),
      ];

      const healthStrip: Child = (branchName || folder) ? h(ActionRow, { label: extra.health },
        branchName ? h(StateMark, { state: repoCheckMark[repoInfo!.checks], label: words[repoInfo!.checks], words: "none" }) : null,
        branchName ? h(Button, {
          label: asWritten(branchName),
          icon: "git-branch",
          onPress: () => {
            ctx.use(screens).here.win.peek().open(urlOf(name, { kind: "pull", number: 1 }, { branch: branchName }, session.host), "_blank", "noopener,noreferrer");
          },
        }) : null,
        folder ? h(Button, {
          label: asWritten(folder),
          icon: "folder",
          onPress: () => { ctx.use(screens).notes.show(folder); },
        }) : null) : null;

      const told = activeTab !== "published" && reading ? status(reading, ctx.now(), refreshAll) : null;
      const calm = !!reading && !reading.problem && !reading.partial && !(reading.until && reading.until > ctx.now());

      return h(Page, {
        title: name ? asWritten(name) : words.github,
        turns: places,
        ...(login && { beside: asWritten("@" + login) }),
        ...(tools.length ? { tools } : {}),
        ...(act ? { act } : {}),
        more,
        ...(current ? { views: { label: extra.tabs, value: tab, options: tabs } } : {}),
        ...(listed && activeTab !== "published" ? {
          find: { label: words.search, value: search },
          counts: [
            h(FilterChip, { key: "mine", label: words.mine, count: select(reading.items, search.value, activeTab, scope.value, true).length, on: mine }),
            ...scopes.map(({ id, on }) => h(FilterChip, { key: id, label: words[id], count: select(reading.items, search.value, activeTab, id, mine.value).length, on })),
          ],
        } : {}),
        news: !calm ? told : null,
        foot: (healthStrip || (calm && told)) ? h(FootLine, {}, healthStrip, calm ? told : null) : null,
      },
      waitingIdentity.value && h(AlertBar, {
        text: extra.waitingIdentity,
        tone: "warn",
        exits: [{ label: extra.openIdentity, onPress: () => stay.call(openIdentity, {}) }],
      }),
      !waitingIdentity.value && error.value && h(AlertBar, { text: error.value, tone: "warn" }),
      !current ? h(EmptyState, { reason: words.projectFirst }) : activeTab === "published" ? publishedTab.draw() : [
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
          sign: item => {
            const pull = item.facts?.pull;
            const state = pull?.merges === "conflicts" || item.checks === "failure" || pull?.decision === "changes" ? "failed"
              : pull?.draft ? "backlog" : item.checks === "pending" ? "running" : mark[item.state];
            return h(StateMark, { state, label: rowStatus(item, team), words: "hidden" });
          },
          facts: [
            ...(!team && rows.every(own) ? [] : [{ id: "author", name: words.author, width: 104, draw: (item: Item) => own(item) ? null : item.author ? "@" + item.author : words.unknown }]),
            { id: "status", name: words.status, width: 152, draw: item => rowStatus(item, team) },
            { id: "when", name: words.updates, width: 88, end: true, draw: item => h(Time, { at: item.updated }) },
          ],
          actions: item => actions(ctx, stay, name, item, session.host).map(({ id, icon, name: actionName, run }) => ({
            id, icon, label: [actionName.zh, actionName.en], onPress: ({ event }) => run(event),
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
