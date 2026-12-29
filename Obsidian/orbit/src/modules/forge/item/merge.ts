import { changed, type Item } from "../../../contracts/forge.ts";
import { mergePull, methods, refusals, type Account } from "../../../contracts/forge-act.ts";
import { Refusal, type Context, type Stay } from "../../../kernel/index.ts";
import {
  AlertBar, Button, Segmented, asWritten, fill, h, openDialog, screens, sentence, state, toast, type From, type Words,
} from "../../../ui/index.ts";
import { keyOf } from "../once.ts";
import type { Session } from "../session.ts";

type Method = keyof typeof methods;

const words = {
  title: ["合并拉取请求", "Merge pull request"],
  method: ["合并方式", "Merge method"],
  confirm: ["确认合并 {repo}#{n}", "Merge {repo}#{n}"],
  summary: ["将 {repo}#{n} 的提交 {head} 合并到 {base}，账号 @{login}。", "Merge commit {head} of {repo}#{n} into {base} as @{login}."],
  merged: ["已合并 {repo}#{n}", "Merged {repo}#{n}"],
  conflicts: ["这个拉取请求存在冲突，请先在 GitHub 或本地解决。", "This pull request has conflicts; resolve them before merging."],
  behind: ["这个分支落后于目标分支，合并前请确认是否需要先更新。", "This branch is behind the base branch. Check whether to update it before merging."],
  blocked: ["仓库规则当前阻止合并。", "Repository rules currently block merging."],
  changed: [refusals.changed.zh, refusals.changed.en],
  account: [refusals.account.zh, refusals.account.en],
} as const satisfies Record<string, Words>;

export function openMergeDialog(
  ctx: Context,
  stay: Stay,
  session: Session,
  repo: string,
  item: Item,
  account: Account,
) {
  const pull = item.facts?.pull;
  if (!pull || item.kind !== "pull" || item.state !== "open") return false;
  const ui = ctx.use(screens);
  const pinnedHead = pull.head;
  const pinnedBase = pull.base;
  const method = state<Method>("squash");
  const error = state<Words | null>(null);
  const drifted = state<Words | null>(null);
  const token = `${ctx.now()}:${Math.random().toString(36).slice(2, 10)}`;

  const checkDrift = () => {
    const nowAccount = session.account;
    if (!nowAccount || nowAccount.login !== account.login || nowAccount.connection !== account.connection || nowAccount.host !== account.host) {
      drifted.value = words.account;
      return true;
    }
    const latest = session.find(repo, item.number);
    if (!latest) return false;
    const latestPull = latest.facts?.pull;
    if (latest.state !== "open" || (latestPull && (latestPull.head !== pinnedHead || latestPull.base !== pinnedBase))) {
      drifted.value = words.changed;
      return true;
    }
    return false;
  };

  const end = new AbortController();
  const dialogStay = ui.stay(end.signal);
  let watching = false;
  let closed = false;

  openDialog(ui.here, ui.host.life, {
    key: `forge:merge:${repo.toLowerCase()}#${item.number}`,
    title: words.title,
    width: "small",
    start: {},
    onClose: () => {
      closed = true;
      end.abort();
    },
    draw: form => {
      if (!watching) {
        watching = true;
        dialogStay.on(changed, ({ repository, number }) => {
          if (closed) return;
          if (repository && repository.toLowerCase() !== repo.toLowerCase()) return;
          if (number && number !== item.number) return;
          checkDrift();
        });
      }
      const blocked = drifted.value;
      const mergeWarning = pull.merges === "conflicts"
        ? words.conflicts
        : pull.merges === "blocked"
          ? words.blocked
          : pull.merges === "behind"
            ? words.behind
            : null;
      const runMerge = async ({ event }: From) => {
        if (checkDrift()) return;
        error.value = null;
        const input = {
          account,
          repository: repo,
          number: item.number,
          seen: { head: pinnedHead, base: pinnedBase },
          method: method.peek(),
        };
        try {
          await stay.call(mergePull, input, {
            key: keyOf(mergePull, input, token),
            press: ui.pressed(event),
          });
          toast(ui.here, {
            key: "forge.merged",
            text: fill(words.merged, { repo, n: item.number }),
          });
          form.layer.close("done");
        } catch (err) {
          if (err instanceof Refusal) {
            if (err.code === "changed" || err.code === "account") drifted.value = [err.says.zh, err.says.en];
            else error.value = [err.says.zh, err.says.en];
          } else {
            error.value = [refusals.unsure.zh, refusals.unsure.en];
          }
        }
      };

      return [
        sentence(words.summary, {
          repo: asWritten(repo),
          n: asWritten(String(item.number)),
          head: asWritten(pinnedHead.slice(0, 7)),
          base: asWritten(pinnedBase),
          login: asWritten(account.login),
        }, "side"),
        mergeWarning && h(AlertBar, { text: mergeWarning, tone: "warn" }),
        blocked && h(AlertBar, { text: blocked, tone: "warn" }),
        error.value && h(AlertBar, { text: error.value, tone: "warn" }),
        h(Segmented, {
          label: words.method,
          value: method,
          options: [
            { id: "squash", label: [methods.squash.zh, methods.squash.en] },
            { id: "merge", label: [methods.merge.zh, methods.merge.en] },
            { id: "rebase", label: [methods.rebase.zh, methods.rebase.en] },
          ],
        }),
        h(Button, {
          label: fill(words.confirm, { repo, n: item.number }),
          tone: "main",
          icon: "git-merge",
          ...(blocked ? { blocked } : {}),
          onPress: runMerge,
        }),
      ];
    },
  });
  return true;
}
