import { copyLink, type Item, type Problem } from "../../../contracts/forge.ts";
import {
  getPull, refusals, resolveThread, type Check, type Commit, type PullFile, type PullThread,
} from "../../../contracts/forge-act.ts";
import { Refusal, type Context, type Of, type Stay } from "../../../kernel/index.ts";
import {
  ActionRow, AlertBar, Button, Chip, Diff, Disclosure, EmptyState, LoadingState, Native, Segmented, StateMark, Time,
  asWritten, fill, h, screens, sentence, state, toast, type Child, type Fold, type From, type Life, type State, type Words,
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
  copyLink: ["复制链接", "Copy link"],
  copied: ["已复制链接", "Link copied"],
  noChecks: ["暂无检查记录。", "No checks recorded."],
  noFiles: ["没有文件更改。", "No file changes."],
  noCommits: ["没有提交记录。", "No commits found."],
  partial: ["结果未全部加载。", "Only part of the result is shown."],
  largeFile: ["差异过大，请到 GitHub 查看。", "Too large to display here — view on GitHub."],
  binaryFile: ["二进制文件，请到 GitHub 查看。", "Binary file — view on GitHub."],
  emptyDiff: ["没有文本差异。", "No diff lines."],
  renamed: ["重命名自 {before}", "Renamed from {before}"],
  outdated: ["已过时", "Outdated"],
  resolved: ["已解决", "Resolved"],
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

  const renderThreads = (path: string): Child[] => {
    const list = threads.value.filter(t => t.path === path);
    if (!list.length) return [];
    const signedIn = !!session.account;
    return list.map(thread => [
      h(ActionRow, {
        label: asWritten(path),
        end: signedIn ? h(Button, {
          label: thread.resolved ? words.reopen : words.resolve,
          icon: thread.resolved ? "rotate-ccw" : "check",
          onPress: toggleThread(thread),
        }) : undefined,
      },
      h(StateMark, {
        state: thread.resolved ? "done" : "in-progress",
        label: thread.resolved ? words.resolved : words.line,
        words: "none",
      }),
      thread.line !== null && h(Chip, { label: fill(words.line, { n: thread.line }) }),
      thread.outdated && h(Chip, { label: words.outdated }),
      thread.resolved && h(Chip, { label: words.resolved })),
      ...thread.comments.map(comment => [
        sentence(asWritten(`@${comment.author || "—"}`), {}, "side"),
        h(Native, {
          key: `thread:${thread.id}:${comment.id}`,
          mount: (el: HTMLElement, l: Life) => renderText(el, comment.body, l),
        }),
      ]),
    ]);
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

    let body: Child = null;
    if (active === "checks") {
      const list = checks.value;
      body = isBusy && !list.length
        ? h(LoadingState, {})
        : !list.length && !err
          ? h(EmptyState, { reason: words.noChecks })
          : list.map(check => h(ActionRow, {
            key: `${check.app}:${check.name}`,
            label: asWritten(check.name),
            end: check.url ? [
              h(Button, { label: words.openGitHub, icon: "external-link", onPress: openWeb(check.url) }),
              h(Button, {
                label: words.copyLink,
                icon: "copy",
                onPress: async ({ event }) => {
                  const ui = ctx.use(screens);
                  await stay.call(copyLink, { repository: repo, number }, { press: ui.pressed(event) });
                  toast(ui.here, { key: "forge.copy", text: words.copied });
                },
              }),
            ] : undefined,
          },
          h(StateMark, { state: checkMark[check.state], label: words[check.state], words: "shown" }),
          h(Chip, { label: asWritten(check.app ? `${check.name} · ${check.app}` : check.name) })));
    } else if (active === "files") {
      const list = staleFiles ? [] : files.value;
      const folds: Fold[] = list.map(file => ({
        id: file.path,
        says: asWritten(`${file.path}  +${file.added} -${file.removed}${file.is === "renamed" && file.before ? ` ← ${file.before}` : ""}`),
        draw: () => [
          file.is === "renamed" && file.before && sentence(fill(words.renamed, { before: asWritten(file.before) }), {}, "side"),
          file.without === "large"
            ? h(AlertBar, { text: words.largeFile, tone: "ink", exits: [{ label: words.openGitHub, onPress: openWeb(prUrl + "/files") }] })
            : file.without === "binary"
              ? h(AlertBar, { text: words.binaryFile, tone: "ink", exits: [{ label: words.openGitHub, onPress: openWeb(prUrl + "/files") }] })
              : file.patch
                ? h(Diff, parseUnifiedPatch(file.patch))
                : sentence(words.emptyDiff, {}, "side"),
          ...renderThreads(file.path),
        ],
      }));
      body = staleFiles
        ? [h(AlertBar, { text: words.commitChanged, tone: "ink" }), h(LoadingState, {})]
        : isBusy && !list.length
          ? h(LoadingState, {})
          : !list.length && !err
            ? h(EmptyState, { reason: words.noFiles })
            : h(Disclosure, { label: words.files, folds, place: `forge.files.${repo.toLowerCase()}#${number}` });
    } else {
      const list = commits.value;
      body = isBusy && !list.length
        ? h(LoadingState, {})
        : !list.length && !err
          ? h(EmptyState, { reason: words.noCommits })
          : list.map(c => h(ActionRow, {
            key: c.sha,
            label: asWritten(c.words),
            end: h(Time, { at: c.at }),
          },
          h(Chip, { label: asWritten(c.sha.slice(0, 7)) }),
          sentence(asWritten(`${c.words}${c.author ? ` · @${c.author}` : ""}`), {}, "side")));
    }

    return [
      h(Segmented, {
        label: words.section,
        value: tab,
        options: [
          { id: "checks", label: words.checks },
          { id: "files", label: words.files },
          { id: "commits", label: words.commits },
        ],
      }),
      gapBar,
      threadError.value && h(AlertBar, { text: threadError.value, tone: "warn" }),
      body,
    ];
  };
}
