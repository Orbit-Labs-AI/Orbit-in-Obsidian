import type { Item, Problem } from "../../../contracts/forge.ts";
import {
  getPull, refusals, resolveThread, type Check, type Commit, type PullFile, type PullThread,
} from "../../../contracts/forge-act.ts";
import { surroundings } from "../../../contracts/services.ts";
import { Refusal, type Context, type Of, type Stay } from "../../../kernel/index.ts";
import {
  ActionRow, AlertBar, Button, Diff, Disclosure, EmptyState, LoadingState, Segmented, StateMark, Thread, Time, UnfoldingAction,
  asWritten, fill, h, screens, sentence, state, type Child, type Fold, type From, type Life, type State, type Words,
} from "../../../ui/index.ts";
import { parseUnifiedPatch, urlOf } from "../display.ts";
import { keyOf } from "../once.ts";
import type { Session } from "../session.ts";

type PullOut = Of<typeof getPull.output>;
type Tab = "checks" | "files" | "commits";

const POLL_MS = 30_000;

const words = {
  section: ["文件与检查", "Files and checks"],
  checks: ["检查", "Checks"],
  files: ["文件", "Files"],
  commits: ["提交", "Commits"],
  retry: ["重试", "Retry"],
  openGitHub: ["在 GitHub 中打开", "Open on GitHub"],
  open: ["{file} · {n} 条未解决", "{file} · {n} open"],
  noChecks: ["暂无检查记录。", "No checks recorded."],
  noFiles: ["没有文件修改。", "No file changes."],
  noCommits: ["没有提交记录。", "No commits found."],
  partial: ["结果未全部加载。", "Only part of the result is shown."],
  largeFile: ["差异过大，请到 GitHub 查看。", "Too large to display here — view on GitHub."],
  binaryFile: ["二进制文件，请到 GitHub 查看。", "Binary file — view on GitHub."],
  emptyDiff: ["没有文本差异。", "No diff lines."],
  renamed: ["重命名自 {before}", "Renamed from {before}"],
  outdated: ["已过时", "Outdated"],
  resolved: ["已解决的讨论（{n}）", "Resolved threads ({n})"],
  resolve: ["解决", "Resolve"],
  reopen: ["重新打开", "Reopen"],
  line: ["第 {n} 行", "Line {n}"],
  commitChanged: ["拉取请求有新提交，正在重新读取文件。", "New commits arrived; reloading files."],
  failed: ["未能读取完整结果。", "Could not load the complete result."],
  pending: ["检查中", "Running"],
  success: ["通过", "Passed"],
  failure: ["失败", "Failed"],
  none: ["无", "None"],
  unknown: ["未知", "Unknown"],
} as const satisfies Record<string, Words>;

const checkMark = {
  success: "done",
  failure: "failed",
  pending: "running",
  none: "todo",
  unknown: "waiting",
} as const satisfies Record<Check["state"], "done" | "failed" | "running" | "todo" | "waiting">;

export function createChangesPart(
  ctx: Context,
  stay: Stay,
  session: Session,
  life: Life,
  repo: string,
  number: number,
  getItem: () => Item | undefined,
  visible: State<boolean>,
  renderText: (el: HTMLElement, text: string, life: Life) => void,
) {
  const initialItem = getItem();
  const desktop = !ctx.has(surroundings) || ctx.use(surroundings).form === "computer";
  const autoChecks = initialItem?.checks === "failure" || initialItem?.checks === "pending";
  const tab = state<Tab>(autoChecks ? "checks" : "files");
  const checks = state<readonly Check[]>([]);
  const files = state<readonly PullFile[]>([]);
  const threads = state<readonly PullThread[]>([]);
  const commits = state<readonly Commit[]>([]);
  const filesHead = state<string | null>(null);
  const loading = state<Partial<Record<Tab, boolean>>>({});
  const errors = state<Partial<Record<Tab, { readonly problem?: Problem; readonly partial: boolean }>>>({});
  const threadError = state<Words | null>(null);
  const loaded = new Set<Tab>();
  const timerKey = `forge-checks:${repo.toLowerCase()}#${number}:${ctx.now()}`;
  let pollActive = false;

  const stopPoll = () => {
    if (!pollActive) return;
    pollActive = false;
    ctx.work.forget(timerKey);
  };
  life.own(stopPoll);

  const schedulePoll = () => {
    stopPoll();
    if (life.signal.aborted || !visible.peek() || tab.peek() !== "checks") return;
    const item = getItem();
    const running = checks.peek().some(c => c.state === "pending") || item?.checks === "pending";
    if (!running) return;
    pollActive = true;
    ctx.work.after(POLL_MS, timerKey, async () => {
      pollActive = false;
      if (life.signal.aborted || !visible.peek() || tab.peek() !== "checks") return;
      await loadPart("checks", "refresh");
      schedulePoll();
    });
  };

  const applyAnswer = (part: Tab | "threads", out: PullOut) => {
    if (life.signal.aborted) return;
    const isErr = out.source === "none" || !!out.problem || out.partial;
    if (part !== "threads") {
      errors.value = {
        ...errors.peek(),
        [part]: isErr ? { ...(out.problem ? { problem: out.problem } : {}), partial: out.partial } : undefined,
      };
    }
    if (out.source === "none") return;
    if (part === "checks") checks.value = out.checks;
    else if (part === "commits") commits.value = out.commits;
    else if (part === "files") {
      filesHead.value = out.head;
      files.value = out.files;
    } else if (part === "threads") {
      threads.value = out.threads;
    }
  };

  const loadPart = async (part: Tab, mode: "open" | "refresh" = "open") => {
    if (life.signal.aborted) return;
    loading.value = { ...loading.peek(), [part]: true };
    try {
      const { out } = await stay.call(getPull, { repository: repo, number, part, mode }, { signal: life.signal });
      applyAnswer(part, out);
      if (part === "files") {
        try {
          const t = await stay.call(getPull, { repository: repo, number, part: "threads", mode }, { signal: life.signal });
          applyAnswer("threads", t.out);
        } catch {}
      }
      loaded.add(part);
    } catch {
      if (!life.signal.aborted) {
        errors.value = { ...errors.peek(), [part]: { problem: "failed", partial: false } };
      }
    } finally {
      if (!life.signal.aborted) {
        loading.value = { ...loading.peek(), [part]: false };
        if (part === "checks") schedulePoll();
      }
    }
  };

  life.effect(() => {
    const item = getItem();
    if (!item || item.kind !== "pull") { stopPoll(); return; }
    const active = tab.value;
    const isVisible = visible.value;
    const currentHead = item.facts?.pull?.head ?? null;
    if (active === "files" && currentHead && filesHead.peek() && filesHead.peek() !== currentHead) {
      files.value = [];
      filesHead.value = null;
      loaded.delete("files");
    }
    if (!loaded.has(active) && !loading.peek()[active]) void loadPart(active, "open");
    if (active === "checks" && isVisible) schedulePoll();
    else stopPoll();
  });

  const toggleThread = (thread: PullThread) => async ({ event }: From) => {
    const account = session.account, item = getItem();
    if (!account || !item) { threadError.value = [refusals.account.zh, refusals.account.en]; return; }
    threadError.value = null;
    const input = {
      account,
      repository: repo,
      number,
      title: item.title,
      thread: thread.id,
      path: thread.path,
      line: thread.line,
      resolved: !thread.resolved,
    };
    try {
      const ui = ctx.use(screens);
      await stay.call(resolveThread, input, {
        key: keyOf(resolveThread, input, `${thread.id}:${!thread.resolved}:${ctx.now()}`),
        press: ui.pressed(event),
      });
      threads.value = threads.peek().map(t => t.id === thread.id ? { ...t, resolved: !thread.resolved } : t);
    } catch (err) {
      threadError.value = err instanceof Refusal
        ? [err.says.zh, err.says.en]
        : [refusals.unsure.zh, refusals.unsure.en];
    }
  };

  const openWeb = (href: string) => () => {
    ctx.use(screens).here.win.peek().open(href, "_blank", "noopener,noreferrer");
  };

  const renderThread = (thread: PullThread): Child => {
    const label = thread.line === null ? asWritten(thread.path) : fill(words.line, { n: thread.line });
    return [
      h(ActionRow, { label, end: session.account && h(Button, {
        label: thread.resolved ? words.reopen : words.resolve, icon: thread.resolved ? "rotate-ccw" : "check", onPress: toggleThread(thread),
      }) }, sentence(label, {}), thread.outdated && sentence(words.outdated, {}, "side")),
      h(Thread, { label, entries: thread.comments.map(({ id, author, at, body }) => ({
        id: String(id), at, author: { name: author || "—", kind: "person" as const },
        body: { key: String(id), draw: (el: HTMLElement, l: Life) => renderText(el, body, l) },
      })) }),
    ];
  };

  return (): Child => {
    const item = getItem();
    if (!item || item.kind !== "pull") return null;
    const active = tab.value;
    const isBusy = !!loading.value[active];
    const err = errors.value[active];
    const prUrl = urlOf(repo, item, undefined, session.host);
    const currentHead = item.facts?.pull?.head ?? null;
    const staleFiles = !!currentHead && !!filesHead.value && filesHead.value !== currentHead;

    const gapBar = err && h(AlertBar, {
      text: err.partial ? words.partial : words.failed,
      tone: "warn",
      exits: [
        { label: words.retry, onPress: () => loadPart(active, "refresh") },
        { label: words.openGitHub, onPress: openWeb(prUrl) },
      ],
    });

    const shown = { files: files.value, checks: checks.value, commits: commits.value };
    const place = `forge.files.${repo.toLowerCase()}#${number}`;
    const byPath = active === "files" ? Map.groupBy(threads.value, thread => thread.path) : null;
    const fileFold = (file: PullFile): Fold => {
      const { path, added, removed, before, without, patch } = file;
      const here = byPath?.get(path) ?? [];
      const open = here.filter(t => !t.resolved), resolved = here.filter(t => t.resolved);
      const name = `${path}  +${added} -${removed}`;
      return {
        id: path, waits: open.length > 0, says: open.length ? fill(words.open, { file: name, n: open.length }) : asWritten(name),
        draw: () => [
          file.is === "renamed" && before && sentence(fill(words.renamed, { before }), {}, "side"),
          without === "large" || without === "binary"
            ? h(AlertBar, { text: without === "large" ? words.largeFile : words.binaryFile, tone: "ink", exits: [{ label: words.openGitHub, onPress: openWeb(prUrl + "/files") }] })
            : patch ? h(Diff, parseUnifiedPatch(patch)) : sentence(words.emptyDiff, {}, "side"),
          ...open.map(renderThread),
          !!resolved.length && h(Disclosure, { label: words.files, place: place + ":" + path, folds: [
            { id: "resolved", says: fill(words.resolved, { n: resolved.length }), draw: () => resolved.map(renderThread) },
          ] }),
        ],
      };
    };
    const body = active === "files" && staleFiles ? [h(AlertBar, { text: words.commitChanged, tone: "ink" }), h(LoadingState, {})]
      : !shown[active].length ? isBusy ? h(LoadingState, {}) : !err && h(EmptyState, {
        reason: active === "files" ? words.noFiles : active === "checks" ? words.noChecks : words.noCommits,
      })
      : active === "files" ? h(Disclosure, { label: words.files, place, folds: files.value.map(fileFold) })
      : active === "checks" ? checks.value.map(({ app, name, url, state }) => h(ActionRow, {
        key: app + ":" + name, label: asWritten(name),
        end: url && h(UnfoldingAction, { icon: "external-link", words: "icon", label: words.openGitHub, onPress: openWeb(url) }),
      }, h(StateMark, { state: checkMark[state], label: words[state], words: "shown" }), name, app && sentence(asWritten(app), {}, "side")))
      : commits.value.map(({ sha, words, at, author }) => h(ActionRow, {
        key: sha, label: asWritten(words), end: h(Time, { at }),
      }, sentence(asWritten(sha.slice(0, 7)), {}, "side"), words.split("\n", 1)[0],
      desktop && !!author && sentence(asWritten("@" + author), {}, "side")));

    return [
      h(Segmented, {
        label: words.section,
        value: tab,
        options: (["checks", "files", "commits"] as const).map(id => ({
          id, label: words[id], count: id === "files" ? item.facts?.pull?.files : loaded.has(id) ? shown[id].length : undefined,
        })),
      }),
      gapBar,
      threadError.value && h(AlertBar, { text: threadError.value, tone: "warn" }),
      body,
    ];
  };
}
