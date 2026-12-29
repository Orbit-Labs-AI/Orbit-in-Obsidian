import { amongOf, openItem } from "../../contracts/detail.ts";
import { changed, openGitHub, type Item, type Reading } from "../../contracts/forge.ts";
import { createIssue, getRepository, refusals } from "../../contracts/forge-act.ts";
import { projects, repository, updateProject, type Project } from "../../contracts/project.ts";
import { Refusal, type Context, type Draw, type Of, type Stay } from "../../kernel/index.ts";
import {
  ActionRow, AlertBar, Button, Chip, EmptyState, FilterChip, LoadingState, Page, Picker, PlainField, Segmented, StateMark, TextField, Time, Toolbar,
  asWritten, derived, fill, find, h, list, mount, openDialog, screens, sentence, state, toast,
  type Child, type From, type ToolbarAction, type Words,
} from "../../ui/index.ts";
import { itemKey, newPullUrl, projectForFolder, select, urlOf } from "./display.ts";
import {
  actions, ageOf, detail, lastProject, mark, observe, reasons, refresh, showBody, status, visible, words,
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
  folderPath: ["绑定文件夹：{folder}", "Bound folder: {folder}"],
} as const satisfies Record<string, Words>;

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
  openDialog(ui.here, {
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
    const tab = state<Tab>(stored.tab === "issue" || stored.tab === "published" ? stored.tab : "pull");
    const scope = state<string>(stored.scope ?? "open");
    const mine = state<boolean>(!!stored.mine);
    const search = state("");
    const read = state<Reading | undefined>(undefined);
    const health = state<RepoOut | null>(null);
    const typed = state("");
    const token = state("");
    const adding = state(false);
    const error = state<Words | null>(null);
    const project = derived(() => all.value.find(row => row.key === selected.value) ?? all.value[0]);
    const reader = observe(ctx, stay, life.signal, value => { read.value = value; });
    const publishedTab = createPublishedTab(ctx, stay, life.signal);
    visible(life, screen.el, reader);

    const savePrefs = () => {
      const prev = readPrefs(ground.host.keep.read(place));
      const curProj = project.peek()?.key;
      const curRepo = repo.peek();
      const repos = { ...(prev.repos ?? {}), ...(curProj && curRepo ? { [curProj]: curRepo } : {}) };
      ground.host.keep.write(place, {
        ...(curProj ? { project: curProj } : {}),
        repos,
        tab: tab.peek(),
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

    stay.on(changed, ({ reset, repository: changedRepo }) => {
      if (reset && !changedRepo) { search.value = ""; token.value = ""; health.value = null; }
      else if (changedRepo && changedRepo.toLowerCase() === repo.peek().toLowerCase()) void loadHealth(repo.peek(), "open");
    });
    life.own(() => { token.value = ""; });

    const refreshAll = async () => {
      if (tab.peek() === "published") {
        await publishedTab.refresh(project.peek()?.key);
        return;
      }
      await Promise.all([reader.refresh(), loadHealth(repo.peek(), "refresh")]);
    };

    const connect = (disconnect: boolean) => async ({ event }: From) => {
      const secret = token.peek();
      token.value = "";
      error.value = null;
      const result = await session.change(disconnect ? null : secret, stay, screen.pressed(event));
      if ("problem" in result && !disconnect) error.value = reasons[result.problem];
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

    const reviewWord = (item: Item): Words | null => {
      const decision = item.facts?.pull?.decision;
      if (decision === "approved") return words.approved;
      if (decision === "changes") return words.changes;
      if (decision === "waiting") return words.waiting;
      return null;
    };

    return () => {
      const current = project.value, reading = read.value, name = repo.value, login = session.login;
      const activeTab = tab.value;
      const listed = !!reading && reading.source !== "none";
      const rows = activeTab === "published" ? [] : select(reading?.items ?? [], search.value, activeTab, scope.value, mine.value);
      const repoInfo = health.value;
      const folder = current ? Object.values(current.folders).find(f => f.trim().length > 0) : undefined;

      const tools: ToolbarAction[] = [
        ...(name && login && activeTab === "issue" ? [{ id: "new-issue", label: extra.newIssue, icon: "plus", main: true as const, onPress: () => { openNewIssueDialog(ctx, stay, session, name); } }] : []),
        ...(name && login && activeTab === "pull" ? [{ id: "new-pull", label: extra.newPull, icon: "git-pull-request", onPress: () => { ctx.use(screens).here.win.peek().open(newPullUrl(name), "_blank", "noopener,noreferrer"); } }] : []),
        ...(name && login ? [{ ...refresh(reader), onPress: refreshAll }] : []),
        ...(current ? [{ id: "add", label: words.add, icon: "folder-plus", onPress: () => { adding.value = !adding.peek(); } }] : []),
        ...(login ? [{ id: "disconnect", label: words.disconnect, icon: "log-out", onPress: connect(true) }] : []),
      ];

      const healthStrip: Child = (repoInfo?.branch || folder) ? h(ActionRow, { label: extra.health },
        repoInfo?.branch && h(StateMark, { state: repoCheckMark[repoInfo.checks], label: words[repoInfo.checks], words: "none" }),
        repoInfo?.branch && h(Button, {
          label: asWritten(repoInfo.branch),
          icon: "git-branch",
          onPress: () => {
            ctx.use(screens).here.win.peek().open(urlOf(name, { kind: "pull", number: 1 }, { branch: repoInfo.branch! }), "_blank", "noopener,noreferrer");
          },
        }),
        folder && h(Button, {
          label: asWritten(folder),
          icon: "folder",
          onPress: () => { ctx.use(screens).notes.show(folder); },
        })) : null;

      const saysSlot: Child = [
        healthStrip,
        activeTab !== "published" && reading && status(reading, ctx.now(), refreshAll),
      ];

      return h(Page, {
        title: words.github,
        ...(login && { beside: asWritten("@" + login) }),
        ...(listed && activeTab !== "published" ? { find: { label: words.search, value: search } } : {}),
        tools: h(Toolbar, { label: words.github, actions: tools }),
        controls: [
          current && h(Picker, { label: words.project, place: "cell", value: selected, searchable: true, options: all.value.map(row => ({ id: row.key, label: asWritten(row.name) })) }),
          name && (current?.repositories.length ?? 0) > 1 && h(Picker, { label: words.repository, place: "cell", value: repo, options: current?.repositories.map(id => ({ id, label: asWritten(id) })) ?? [] }),
          current && h(Segmented, {
            label: extra.tabs,
            value: tab,
            options: [
              { id: "pull", label: words.pull },
              { id: "issue", label: words.issue },
              { id: "published", label: words.published },
            ],
          }),
          listed && activeTab !== "published" && h(FilterChip, {
            label: words.mine,
            on: mine.value,
            onPress: () => { mine.value = !mine.peek(); },
          }),
          listed && activeTab !== "published" && h(Segmented, {
            label: words.status,
            value: scope,
            options: [
              { id: "open", label: words.open },
              { id: "closed", label: words.closed },
              { id: "all", label: words.all },
            ],
          }),
        ],
        says: saysSlot,
      },
      error.value && h(AlertBar, { text: error.value, tone: "warn" }),
      !current ? h(EmptyState, { reason: words.projectFirst }) : activeTab === "published" ? publishedTab.draw() : [
        (!name || adding.value) && [
          h(PlainField, { label: words.repository, value: typed, placeholder: asWritten("owner/name") }),
          h(Button, { label: words.add, icon: "plus", onPress: add }),
        ],
        !!name && !login && reading && [
          h(PlainField, { label: words.token, value: token, kind: "secret", keychain: words.keychain }),
          h(Button, { label: words.connect, tone: "main", onPress: connect(false), ...(!token.value.trim() && { blocked: words.token }) }),
        ],
        !!name && !reading && h(LoadingState, {}),
        listed && list<Item>({
          label: words.github, place: "forge:list", rows, id: item => String(item.number), name: item => item.title,
          empty: reading.items.length ? words.noMatch : words.noItems,
          sign: item => h(StateMark, {
            state: item.facts?.pull?.merges === "conflicts" ? "failed" : item.facts?.pull?.draft ? "backlog" : mark[item.state],
            label: item.facts?.pull?.draft ? words.draft : words[item.state],
            words: "hidden",
          }),
          after: item => item.facts?.pull?.draft ? `#${item.number} · Draft` : `#${item.number}`,
          facts: [
            { id: "status", name: words.status, width: 92, draw: item => reviewWord(item) ?? (item.facts?.pull?.draft ? words.draft : words[item.state]) },
            { id: "checks", name: words.checks, width: 112, draw: item => item.kind === "pull" ? h(StateMark, { state: repoCheckMark[item.checks], label: words[item.checks], words: "shown" }) : null },
            { id: "size", name: words.size, width: 92, draw: item => item.facts?.pull ? h(Chip, { label: asWritten(`+${item.facts.pull.added} -${item.facts.pull.removed}`) }) : null },
            { id: "labels", name: words.labels, width: 140, draw: item => item.labels.length ? h(Chip, { label: asWritten(item.labels.slice(0, 2).join(", ")) }) : null },
            { id: "author", name: words.author, width: 120, draw: item => item.author ? "@" + item.author : words.unknown },
            { id: "when", name: words.updates, width: 100, draw: item => h(Time, { at: item.updated }) },
          ],
          actions: item => actions(ctx, stay, name, item).map(({ id, icon, name: actionName, run }) => ({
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
