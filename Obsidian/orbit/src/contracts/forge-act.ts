import { collection, either, flag, json, key, list, maybe, moment, one, operation, orNull, setting, shape, signal, text, whole, writes } from "../kernel/index.ts";
import type { Json, Key, Language, Name, Of } from "../kernel/index.ts";
import { net, processes, secrets } from "./services.ts";

const LARGE = Number.MAX_SAFE_INTEGER;
const number = whole(1, LARGE), many = whole(0, LARGE);
const login = text(100), sha = text(64), at = text(40), ref = text(255);
const repository = text(200, { zh: "GitHub 仓库，格式为 owner/name", en: "The GitHub repository, as owner/name" });

/**
 * What holds for every act here. A person confirms it with a press that names what goes out, where, and as whom.
 * The act carries the account, the commit and the target branch that were on the screen; when one of them is another one now,
 * nothing is sent and the refusal says what changed. It runs through `once` (src/modules/forge/once.ts): under the same key it
 * first looks on GitHub whether it has happened, and it never sends again while that can't be told.
 */
export const account = shape({
  host: text(200, { zh: "GitHub 的地址，例如 github.com", en: "Where this GitHub is, such as github.com" }),
  login: text(100, { zh: "屏幕上显示的 GitHub 用户名", en: "The GitHub username that was on the screen" }),
  connection: whole(1, LARGE, { zh: "这台设备的第几次连接", en: "Which connection of this device" }),
});
export type Account = Of<typeof account>;
export const seen = shape({
  head: text(64, { zh: "屏幕上显示的最新提交", en: "The newest commit that was on the screen" }),
  base: text(255, { zh: "屏幕上显示的目标分支", en: "The target branch that was on the screen" }),
});
export type Seen = Of<typeof seen>;
const target = { account, repository, number: whole(1, LARGE, { zh: "议题或拉取请求的编号", en: "Number of the issue or pull request" }) };

/** `unsure` alone means that it may have happened. After every other one nothing was changed on GitHub. */
export const refusals = {
  "stays-here": { zh: "只有确认笔记、附件和链接目标均已共享且未变动，Orbit 才会发送到 GitHub。", en: "Orbit can send to GitHub only when the note, attachments and linked files are confirmed shared and unchanged." },
  account: { zh: "GitHub 账号已更换或断开。没有发出任何内容。", en: "The GitHub account changed or is no longer connected. Nothing was sent." },
  changed: { zh: "你查看之后，GitHub 上的内容有变化。没有发出任何内容。", en: "This changed on GitHub after you looked at it. Nothing was sent." },
  offline: { zh: "当前离线。没有发出任何内容。", en: "You’re offline. Nothing was sent." },
  limited: { zh: "GitHub 暂时限制了请求。没有发出任何内容。", en: "GitHub is limiting requests. Nothing was sent." },
  denied: { zh: "GitHub 不允许这个账号在此执行这项操作。", en: "GitHub doesn’t let this account do this here." },
  missing: { zh: "GitHub 上找不到它，或这个账号没有权限查看。", en: "GitHub doesn’t find it, or this account may not see it." },
  gone: { zh: "它已在 GitHub 上删除。", en: "It was deleted on GitHub." },
  refused: { zh: "GitHub 拒绝了这项操作。", en: "GitHub refused this." },
  unsure: { zh: "GitHub 没有答复，无法确定是否已经完成。再试时会先核对。", en: "GitHub didn’t answer, so this may have been done. Trying again looks there first." },
} as const satisfies Record<string, Name>;
export type ActRefusal = keyof typeof refusals;

const act = { does: "reach", resumes: true, uses: [net, secrets] } as const;
const person = { ...act, agent: "never" } as const, asked = { ...act, agent: "asks" } as const;
interface Where { readonly account: Account; readonly repository: string; readonly number?: number; readonly title?: string }
type Sentence<I> = (at: string, input: I) => string;
/** What a question to the person and the log say. Everything named in it is part of the input, and the act checks it before it sends. */
const says = <I extends Where>(zh: Sentence<I>, en: Sentence<I>) => (input: I, language: Language): string => {
  const at = input.repository + (input.number ? "#" + input.number : "") + (input.title === undefined ? "" : language === "zh" ? `“${input.title}”` : ` "${input.title}"`);
  return language === "zh" ? `${zh(at, input)}，账号 @${input.account.login}` : `${en(at, input)} as @${input.account.login}`;
};
/** An agent's question names the item by its title, so that the person knows what he agrees to. Another title there now is `changed`. */
const named = { ...target, title: text(1_024, { zh: "条目现在的标题；与 GitHub 上不同就不执行", en: "Its title as it is now; nothing is done when GitHub has another" }) };
const words = text(65_536, { zh: "原样发出的文字（Markdown）", en: "The words exactly as they go out, in Markdown" });

export const createComment = operation({
  ...person, id: "forge.create-comment", feature: "forge.comment", refuses: refusals,
  name: { zh: "在 GitHub 上评论", en: "Comment on GitHub" },
  what: { zh: "以本人的 GitHub 账号发表评论。只能由本人按下。", en: "Post a comment with one’s own GitHub account. Only the person can press it." },
  input: shape({ ...target, text: words }), output: shape({ comment: number }), says: says(at => `评论 ${at}`, at => `Comment on ${at}`),
});
export const verdicts = {
  approve: { zh: "通过", en: "Approve" }, changes: { zh: "要求修改", en: "Request changes" }, comment: { zh: "只评论", en: "Comment only" },
} as const satisfies Record<string, Name>;
export const reviewPull = operation({
  ...person, id: "forge.review-pull", feature: "forge.review",
  name: { zh: "审阅拉取请求", en: "Review a pull request" },
  what: { zh: "对屏幕上的那次提交给出结论。之后有新提交、换了目标分支或已关闭，就不发出。自己的拉取请求只能评论，不能给出结论。", en: "Give a verdict on the commit that is on the screen. Nothing is sent after a push, another target branch or closing. One’s own pull request can only be commented on." },
  input: shape({ ...target, seen, verdict: one(verdicts), text: words }), output: shape({ review: number }),
  says: says((at, { verdict, seen }) => `审阅 ${at} 的提交 ${seen.head.slice(0, 7)}：${verdicts[verdict].zh}`, (at, { verdict, seen }) => `Review commit ${seen.head.slice(0, 7)} of ${at}: ${verdicts[verdict].en}`),
  refuses: { ...refusals, own: { zh: "这是你自己的拉取请求。", en: "This is your own pull request." }, "no-words": { zh: "请写明要修改什么。", en: "Say what should change." } },
});
export const methods = {
  squash: { zh: "压缩成一个提交后合并", en: "Squash and merge" }, merge: { zh: "创建合并提交", en: "Create a merge commit" }, rebase: { zh: "变基后合并", en: "Rebase and merge" },
} as const satisfies Record<string, Name>;
export const mergePull = operation({
  ...person, id: "forge.merge-pull", feature: "forge.merge", refuses: refusals,
  name: { zh: "合并拉取请求", en: "Merge a pull request" },
  what: { zh: "把屏幕上的那次提交合并到屏幕上的目标分支。两者之一有变化就停下。", en: "Merge the commit on the screen into the target branch on the screen. Stops when either has changed." },
  input: shape({ ...target, seen, method: one(methods) }), output: shape({ commit: sha }),
  says: says((at, { seen, method }) => `把 ${at} 合并到 ${seen.base}（${methods[method].zh}）`, (at, { seen, method }) => `Merge ${at} into ${seen.base} (${methods[method].en})`),
});
export const createIssue = operation({
  ...person, id: "forge.create-issue", feature: "forge.new-item", refuses: refusals,
  name: { zh: "新建 GitHub 议题", en: "New GitHub issue" },
  what: { zh: "在 GitHub 仓库里新建一个议题。只能由本人按下。", en: "Open a new issue in a GitHub repository. Only the person can press it." },
  input: shape({ account, repository, title: text(256, { zh: "议题标题", en: "Title of the issue" }), text: words }), output: shape({ number }),
  says: ({ account, repository, title }, language) => language === "zh" ? `在 ${repository} 新建议题“${title}”，账号 @${account.login}` : `Open the issue "${title}" in ${repository} as @${account.login}`,
});

/** One change at a time, as something that is so afterwards, never as a switch: doing it twice changes nothing more. */
export const change = either(
  shape({ state: one({ open: { zh: "重新打开", en: "Reopen" }, closed: { zh: "关闭", en: "Close" } }) }),
  shape({ ready: flag({ zh: "草稿改为可以审阅；只能是 true", en: "A draft becomes ready for review; only true" }) }),
  shape({ label: text(50, { zh: "GitHub 仓库里已有的标签", en: "A label that the repository has" }), on: flag({ zh: "加上还是去掉", en: "Whether it stands there afterwards" }) }),
  shape({ mine: flag({ zh: "是否分配给连接的账号", en: "Whether it is assigned to the connected account" }) }),
  shape({ reviewers: list(login, 15, { zh: "请哪些 GitHub 用户审阅", en: "The GitHub usernames that are asked for a review" }) }),
);
export type ItemChange = Of<typeof change>;
export const updateItem = operation({
  ...asked, id: "forge.update-item", feature: "forge.actions",
  name: { zh: "修改 GitHub 条目", en: "Change a GitHub item" },
  what: { zh: "关闭或重新打开、标为可以审阅、加减标签、分配给自己或请人审阅。Agent 每次都要本人确认。", en: "Close or reopen, mark as ready for review, add or remove a label, assign it to oneself or ask for a review. An agent needs the person’s yes each time." },
  input: shape({ ...named, change }), output: shape({ already: flag({ zh: "本来就是这样", en: "It was so before" }) }),
  refuses: { ...refusals, "no-label": { zh: "这个 GitHub 仓库里没有这个标签。", en: "The repository has no such label." }, "no-user": { zh: "GitHub 上没有这个用户。没有发出任何请求。", en: "GitHub knows no such user. Nobody was asked." }, "only-pull": { zh: "只有拉取请求可以这样做。", en: "Only a pull request can do this." } },
  says: says((at, { change, account }) => willBe(at, change, account.login).zh, (at, { change, account }) => willBe(at, change, account.login).en),
});
function willBe(at: string, change: ItemChange, me: string): Name {
  if ("state" in change) return change.state === "open" ? { zh: `重新打开 ${at}`, en: `Reopen ${at}` } : { zh: `关闭 ${at}`, en: `Close ${at}` };
  if ("ready" in change) return { zh: `把 ${at} 标为可以审阅`, en: `Mark ${at} as ready for review` };
  if ("label" in change) return change.on ? { zh: `给 ${at} 加上标签“${change.label}”`, en: `Add the label "${change.label}" to ${at}` } : { zh: `去掉 ${at} 的标签“${change.label}”`, en: `Remove the label "${change.label}" from ${at}` };
  if ("mine" in change) return change.mine ? { zh: `把 ${at} 分配给 @${me}`, en: `Assign ${at} to @${me}` } : { zh: `不再把 ${at} 分配给 @${me}`, en: `No longer assign ${at} to @${me}` };
  const names = change.reviewers.map(name => "@" + name);
  return { zh: `请 ${names.join("、")} 审阅 ${at}`, en: `Ask ${names.join(", ")} to review ${at}` };
}

export const reactions = {
  "+1": "👍", "-1": "👎", laugh: "😄", hooray: "🎉", confused: "😕", heart: "❤️", rocket: "🚀", eyes: "👀",
} as const;
export type Reaction = keyof typeof reactions;
const reaction = one(["+1", "-1", "laugh", "hooray", "confused", "heart", "rocket", "eyes"]);
export const react = operation({
  ...person, id: "forge.react", feature: "forge.reactions", refuses: refusals,
  name: { zh: "用表情回应 GitHub 条目", en: "React to a GitHub item" },
  what: { zh: "加上或收回本人的一个表情。", en: "Add or take back one’s own reaction." },
  input: shape({ ...target, reaction, on: flag({ zh: "加上还是收回", en: "Whether it stands there afterwards" }) }),
  says: says((at, { reaction, on }) => on ? `用 ${reactions[reaction]} 回应 ${at}` : `收回对 ${at} 的 ${reactions[reaction]}`, (at, { reaction, on }) => on ? `React with ${reactions[reaction]} to ${at}` : `Take back ${reactions[reaction]} from ${at}`),
});
export const resolveThread = operation({
  ...asked, id: "forge.resolve-thread", feature: "forge.threads", refuses: refusals,
  name: { zh: "解决或重开代码讨论", en: "Resolve or reopen a review thread" },
  what: { zh: "把拉取请求里某一行上的讨论标为已解决，或重新打开。Agent 每次都要本人确认。", en: "Mark the thread on a line of a pull request as resolved, or open it again. An agent needs the person’s yes each time." },
  input: shape({
    ...named, thread: text(256, { zh: "讨论编号，来自 forge.get-pull", en: "The thread, from forge.get-pull" }),
    path: text(1_000, { zh: "它所在的文件；与 GitHub 上不同就不执行", en: "The file it stands in; nothing is done when it stands elsewhere" }), line: orNull(many, { zh: "它所在的行；该行已不在则为 null", en: "Its line; null when that is gone" }),
    resolved: flag({ zh: "是否已解决", en: "Whether it is resolved afterwards" }),
  }),
  says: says(
    (at, { path, line, resolved }) => `${resolved ? "解决" : "重新打开"} ${at} 中 ${path}${line === null ? "" : ":" + line} 的讨论`,
    (at, { path, line, resolved }) => `${resolved ? "Resolve" : "Reopen"} the thread at ${path}${line === null ? "" : ":" + line} in ${at}`,
  ),
});

/** What stood on GitHub before the first attempt, so that a later one can tell its own act from an older one. It goes when the act is settled. */
export const attempts = collection({
  id: "forge.attempts", feature: "forge.outbox", name: { zh: "尚未确认的 GitHub 操作", en: "Acts on GitHub that aren’t settled" },
  place: "device", key: { attempt: key("attempt") }, fields: { begun: maybe(moment()), mark: json(20_000) },
});
export type AttemptKey = Key<"attempt">;
export const keepAttempt = operation({
  id: "forge.keep-attempt", feature: "forge.outbox", does: "write", silent: true, agent: "may",
  name: { zh: "记下正在发往 GitHub 的操作", en: "Remember an act on its way to GitHub" },
  what: { zh: "发出之前在这台设备上记下当时的情况。", en: "Notes on this device what was there before sending." },
  input: shape({ attempt: key("attempt"), mark: json(20_000) }), writes: [writes(attempts, { create: true, fields: ["mark"] })],
});
export const settleAttempt = operation({
  id: "forge.settle-attempt", feature: "forge.outbox", does: "write", silent: true, agent: "may",
  name: { zh: "确认 GitHub 操作的结果", en: "Settle an act on GitHub" },
  what: { zh: "结果已经清楚，去掉这台设备上的记录。", en: "It is known what became of it, so the note on this device goes." },
  input: shape({ attempt: key("attempt") }), writes: [writes(attempts, { delete: true })],
});

const short = shape({ login, verdict: one(["approved", "changes", "commented"]) });
/** What a list row and the page of an item show beside title and state. `head` and `base` are what a review and a merge hold on to. */
export const facts = shape({
  created: at, locked: flag(), mine: flag({ zh: "与连接的账号有关", en: "Whether it concerns the connected account" }),
  assignees: list(login, 100), labels: list(shape({ name: text(100), color: text(6) }), 100),
  reactions: list(shape({ reaction, count: many, mine: maybe(flag()) }), 8),
  pull: maybe(shape({
    draft: flag(), head: sha, branch: ref, fork: flag(), base: ref,
    merges: one(["clean", "behind", "conflicts", "blocked", "unknown"]), decision: one(["none", "waiting", "approved", "changes", "unknown"]),
    added: many, removed: many, files: many, asked: list(login, 100), reviews: list(short, 100),
  })),
});
export type Facts = Of<typeof facts>;

export const problem = one(["offline", "denied", "missing", "gone", "moved", "signed-out", "rejected", "failed", "limited", "storage"]);
/** Every answer says where it comes from, how old it is, whether something is missing, and why. */
const told = { source: one(["live", "copy", "none"]), checked: many, partial: flag(), problem: maybe(problem), until: maybe(many) };
const mode = maybe(one(["open", "copy", "refresh"]));
const read = { does: "read", agent: "may", uses: [net, secrets] } as const;
const state = one(["none", "unknown", "pending", "success", "failure"]);
export const item = shape({
  number, kind: one(["issue", "pull"]), state: one(["open", "closed", "merged"]),
  title: text(1024), author: text(100), updated: text(40), labels: list(text(100), 100),
  checks: state, body: maybe(text(65536)), facts: maybe(facts),
});
export const message = shape({
  author: text(100), body: text(65536), at: text(40), review: maybe(text(32)), id: maybe(number), edited: maybe(text(40)),
});
export const reading = shape({ ...told, items: list(item, 500), conversation: list(message, 200) });
export const copyLimit = { lists: 16, details: 20, items: 2_000, bytes: 4_000_000 };
const snapshots = list(shape({ key: text(220), answer: reading }), copyLimit.lists + copyLimit.details);
export type Snapshots = Of<typeof snapshots>;
export const active = shape({
  base: text(200), login, id: number, since: moment(), method: one(["token", "gh", "git"]),
  source: one(["auto", "token", "gh", "git"]), temporary: flag(),
});
export const connection = collection({
  id: "forge.connection", feature: "forge.account-pinned", name: { zh: "这台设备上的 GitHub 连接", en: "GitHub connection on this device" },
  place: "device", most: 100, key: { key: key("connection") },
  fields: { revision: number, copies: maybe(snapshots), host: maybe(text(200)), active: maybe(active),
    blocked: flag(), old: flag(), cleared: many },
});

export const file = shape({
  path: text(1_000), before: maybe(text(1_000)), is: one(["added", "changed", "removed", "renamed"]), added: many, removed: many,
  patch: maybe(text(200_000)), without: maybe(one(["large", "binary"])),
});
export const check = shape({ name: text(300), app: text(200), state, url: maybe(text(2_000)) });
export const commit = shape({ sha, words: text(300), author: login, at });
export const thread = shape({
  id: text(256), path: text(1_000), line: orNull(many), outdated: flag(), resolved: flag(),
  comments: list(shape({ id: number, author: login, body: text(65_536), at }), 100),
});
export type PullFile = Of<typeof file>;
export type Check = Of<typeof check>;
export type Commit = Of<typeof commit>;
export type PullThread = Of<typeof thread>;
export const getPull = operation({
  ...read, id: "forge.get-pull", feature: "forge.item",
  name: { zh: "查看拉取请求的文件和提交", en: "Read files and commits of a pull request" },
  what: { zh: "一次给出一部分：文件差异、提交、检查或行上的讨论，连同它属于哪次提交。最多 1000 个文件，过大和二进制文件只列名称。", en: "One part at a time: files as a diff, commits, checks or threads on lines, and the commit it belongs to. At most 1,000 files; large and binary ones are only named." },
  input: shape({ repository, number, part: one(["files", "commits", "checks", "threads"]), mode }),
  output: shape({ ...told, head: orNull(sha), files: list(file, 1_000), commits: list(commit, 1_000), checks: list(check, 2_000), threads: list(thread, 500) }),
});
export const getRepository = operation({
  ...read, id: "forge.get-repository", feature: "forge.health",
  name: { zh: "查看 GitHub 仓库的情况", en: "Read how a GitHub repository is doing" },
  what: { zh: "给出默认分支、它的最新提交和检查，是否私有，以及连接的账号能否写入。", en: "The default branch, its newest commit and checks, whether it is private and whether the connected account may write." },
  input: shape({ repository, mode }), output: shape({ ...told, branch: orNull(ref), head: orNull(sha), checks: state, private: flag(), writes: flag() }),
});
export const getHead = operation({
  ...read, id: "forge.get-head", feature: "forge.remote-head",
  name: { zh: "查看远程分支的最新提交", en: "Read the newest commit of a remote branch" },
  what: { zh: "拉取前先问一次，比拉取省流量。没有连接、离线或接近限额时返回 null，拉取照常进行。", en: "Asked before a pull, for less traffic. Null without a connection, offline or near the limit; the pull goes on as usual." },
  input: shape({ repository, branch: ref }), output: shape({ head: orNull(sha) }),
});

export const requests = collection({
  id: "forge.requests", feature: "forge.alerts", name: { zh: "请你审阅的拉取请求", en: "Pull requests that ask for your review" },
  place: "device", key: { request: key("request") }, fields: { repository, number, title: text(1_024), author: login, at, connection: number },
});
export const newsKinds = {
  merged: { zh: "你的拉取请求已合并", en: "Your pull request was merged" }, approved: { zh: "你的拉取请求已通过", en: "Your pull request was approved" },
  changes: { zh: "有人要求修改你的拉取请求", en: "Changes were requested on your pull request" }, failed: { zh: "你的拉取请求检查失败", en: "Checks failed on your pull request" },
} as const satisfies Record<string, Name>;
export const news = collection({
  id: "forge.news", feature: "forge.alerts", name: { zh: "你的拉取请求的动态", en: "News of your pull requests" },
  place: "device", key: { news: key("news") }, fields: { repository, number, title: text(1_024), kind: one(newsKinds), at: maybe(moment()), connection: number },
});
/** How my open pull requests stood the last time; news is the difference to it. */
export const pulls = collection({
  id: "forge.pulls", feature: "forge.alerts", name: { zh: "上次看到的拉取请求", en: "Pull requests as last seen" },
  place: "device", key: { pull: key("pull") }, fields: { repository, number, state: text(10), decision: text(10), checks: text(10), head: sha, connection: number, looked: maybe(moment()) },
});
/** Named by the gift to `activity.happened`: the news stand in Activity either way, and this says whether a notice tells them. */
export const tellNews = setting({
  id: "forge.pull-news", agent: "may", feature: "forge.alerts", type: flag(), normal: true, for: "person", level: "main", at: "notify/kinds", order: 60,
  name: { zh: "拉取请求动态通知", en: "Pull request updates" }, what: { zh: "当你的 GitHub 拉取请求被合并、通过审阅、被要求修改或检查失败时发送通知。", en: "Notifies you when your GitHub pull requests are merged, approved, have changes requested, or fail checks." },
  says: { on: { zh: "我的拉取请求有结果时，{通知我}。", en: "When something happens to my pull requests, {tell me}." }, off: { zh: "我的拉取请求有结果时，{不通知我}。", en: "When something happens to my pull requests, {don’t tell me}." } },
  words: [{ zh: "GitHub 拉取请求 合并 通过 检查失败 通知", en: "github pull request merged approved checks failed notice" }],
});
export const checkRequests = operation({
  id: "forge.check-requests", feature: "forge.alerts", does: "reach", agent: "may", uses: [net, secrets],
  name: { zh: "查看 GitHub 上待处理的事", en: "See what waits on GitHub" },
  what: { zh: "查询哪些拉取请求在请你审阅，以及你自己的拉取请求有什么变化，结果保存在这台设备上。五分钟内再次调用不会重新查询。", en: "Asks which pull requests want your review and what changed on your own, and keeps it on this device. Within five minutes it doesn’t ask again." },
  input: shape({}), output: shape({ asked: flag({ zh: "这次是否询问了 GitHub", en: "Whether GitHub was asked this time" }), problem: maybe(problem) }),
  says: (_input, language) => language === "zh" ? "查看 GitHub 上待处理的事" : "See what waits on GitHub",
});
export const rememberCheck = operation({
  id: "forge.remember-check", feature: "forge.alerts", does: "write", silent: true, agent: "never",
  name: { zh: "保存这次查看的结果", en: "Keep the reading of this check" },
  what: { zh: "把一次 GitHub 查看读到的待审阅列表、自己的拉取请求动态和上次状态替换保存到这台设备。", en: "Replaces the stored review requests, pull request news and last seen states on this device with one reading." },
  input: shape({
    connection: number,
    requests: maybe(list(shape({ repository, number, title: text(1_024), author: login, at: text(40) }), 200)),
    news: maybe(list(shape({ repository, number, title: text(1_024), kind: one(newsKinds), at: moment() }), 50)),
    pulls: maybe(list(shape({ repository, number, state: text(10), decision: text(10), checks: text(10), head: sha, looked: moment() }), 500)),
  }),
  output: shape({ changed: flag() }),
  writes: [writes(requests, { create: true, delete: true, fields: ["title", "author", "at"] }), writes(news, { create: true, delete: true }), writes(pulls, { create: true, delete: true, fields: ["state", "decision", "checks", "head", "looked"] })],
});
export const watchByItself = setting({
  id: "forge.watch-by-itself", agent: "may", feature: "forge.alerts", type: flag(), normal: true, for: "device", level: "advanced",
  name: { zh: "自动检查 GitHub 待处理项", en: "Check GitHub automatically" },
  what: { zh: "使用 Orbit 期间，这台设备最多每 5 分钟检查一次 GitHub 上的审阅请求与拉取请求动态。停用后仅在手动打开 GitHub 页面或收件箱时查询。", en: "Checks GitHub on this device at most every 5 minutes while Orbit is open for review requests and pull request updates. When disabled, checks run only when you open GitHub or the Inbox." },
  says: { on: { zh: "使用 Orbit 时，{自动查看} GitHub 上待处理的事。", en: "While I use Orbit, it {looks by itself} for what waits on GitHub." }, off: { zh: "GitHub 上待处理的事，{打开时才查看}。", en: "Orbit looks for what waits on GitHub {only when I open it}." } },
  at: "github/connection", order: 30,
  words: [{ zh: "审阅请求 拉取请求 提醒 后台 流量 轮询", en: "review requests pull request background polling traffic" }],
});

export const authMethod = one(["token", "gh", "git"]);
export const authSource = one(["auto", "token", "gh", "git"]);
export const connectedAccount = shape({
  host: text(200), login, id: number, since: moment(), method: authMethod, source: authSource, temporary: flag(),
});
export type ConnectedAccount = Of<typeof connectedAccount>;
/** For identity and consumers: active host, login, numeric id, confirmation time and credential source, never secrets. */
export const getAccount = operation({
  id: "forge.get-account", feature: "auth.github-consumers", does: "read", agent: "may",
  name: { zh: "查看连接的 GitHub 账号", en: "See the connected GitHub account" },
  what: { zh: "给出这台设备上连接的 GitHub 用户名、永久编号、确认时间和凭证来源，不含令牌；没有连接时返回 null。", en: "The GitHub username connected on this device, its permanent number, confirmation time and credential source, never a token; null without a connection." },
  input: shape({}), output: shape({ account: orNull(connectedAccount) }),
});
export const openConnect = operation({
  id: "forge.open-connect", feature: "auth.github-connect", does: "read", agent: "may",
  name: { zh: "打开 GitHub 连接窗口", en: "Open GitHub connection" },
  what: { zh: "打开选择 GitHub 连接方式的窗口；Agent 调用时只提示本人打开。", en: "Open the dialog to choose how to connect GitHub; when called by an agent, offers to open it for the person." },
  input: shape({}), output: shape({ shown: one(["here", "offered"]) }),
});
export const autoConnect = operation({
  id: "forge.auto-connect", feature: "auth.github-auto", does: "read", agent: "may", uses: [net, secrets, processes],
  name: { zh: "自动连接 GitHub", en: "Auto-connect to GitHub" },
  what: { zh: "使用已保存的令牌；使用本机登录工具须本人点按确认。主动断开或等待身份核验时不自动连接。", en: "Try the saved token. Desktop sign-in tools require a personal confirmation. Skip after disconnect or while waiting for vault identity." },
  input: shape({}),
  output: shape({ connected: flag(), login: maybe(login), problem: maybe(problem), waitingIdentity: flag() }),
});
export const disconnectGitHub = operation({
  id: "forge.disconnect", feature: "auth.github-disconnect", does: "write", silent: true, agent: "never", uses: [secrets],
  name: { zh: "断开 GitHub 连接", en: "Disconnect GitHub" },
  what: { zh: "立即结束当前 GitHub 会话，删除本机保存的访问令牌并停止自动连接，直到重新连接。", en: "End the active GitHub session, delete any saved access token on this device and stop auto-connecting until reconnected." },
  input: shape({}), output: shape({ revision: number }),
  writes: [writes(connection, { create: true, fields: ["revision", "copies", "active", "blocked", "old"] })],
});
export const accountMatch = operation({
  id: "forge.account-match", feature: "auth.github-match", does: "read", agent: "may",
  name: { zh: "核对 GitHub 用户名", en: "Verify GitHub username" },
  what: { zh: "核对已连接的 GitHub 账号与预期用户名是否一致，并报告是否已确认使用其他账号或仍有待确认账号。", en: "Check the connected GitHub account against the expected login and report any confirmed alternate or pending account." },
  input: shape({}),
  output: shape({ expected: orNull(login), connected: orNull(login), pending: orNull(login), matched: flag(), alternate: flag() }),
});
export const retryConnection = operation({
  id: "forge.retry-connection", feature: "auth.github-retry", does: "read", agent: "may", uses: [net, secrets],
  name: { zh: "重试 GitHub 连接", en: "Retry GitHub connection" },
  what: { zh: "查看 GitHub 连接失败原因、限流或下次重试时间；传入 now 时立即重试暂时性失败。", en: "Inspect why GitHub failed, rate limits and the next retry time; pass now to retry a transient failure immediately." },
  input: shape({ now: maybe(flag()) }),
  output: shape({
    status: one(["connected", "retrying", "rejected", "mismatch", "limited", "offline", "storage", "waiting-identity", "signed-out"]),
    retryAt: orNull(many),
    attempts: many,
    guidance: shape({ zh: text(500), en: text(500) }),
  }),
});
export const memberScope = operation({
  id: "forge.member-scope", feature: "auth.per-member", does: "read", agent: "may",
  name: { zh: "查看 GitHub 成员隔离状态", en: "Inspect per-member GitHub isolation" },
  what: { zh: "查看这台设备上当前成员独立的 GitHub 连接键、状态和本机副本数量，不含任何密钥。", en: "Inspect the current member's isolated GitHub connection scope and local copy count on this device, never secrets." },
  input: shape({}),
  output: shape({ isolated: flag(), storageKey: text(120), connected: flag(), copyCount: many }),
});
export const identityGate = operation({
  id: "forge.identity-gate", feature: "auth.wait-identity", does: "read", agent: "may",
  name: { zh: "查看 GitHub 身份就绪状态", en: "Check identity readiness for GitHub" },
  what: { zh: "说明当前仓库是否正在等待已核验的身份就绪后再启用 GitHub 连接与发布。", en: "Report whether GitHub connection and publication are waiting for verified vault identity." },
  input: shape({}),
  output: shape({ waiting: flag(), reason: one(["ready", "unidentified", "stopped", "conflict"]), workspace: one(["solo", "team"]) }),
});
/** `auto` takes the saved token, then gh, then Git. The two programs exist on a computer only; a phone connects with a token. */
export const signInWith = setting({
  id: "forge.auth-source", agent: "asks", feature: "forge.settings",
  type: one({ auto: { zh: "自动识别", en: "Auto-detect" }, token: { zh: "保存的访问令牌", en: "Saved access token" }, gh: { zh: "GitHub 命令行 (gh)", en: "GitHub CLI (gh)" }, git: { zh: "Git 钥匙串", en: "Git keychain" } }),
  normal: "auto", for: "device", level: "advanced", when: { device: "computer" },
  name: { zh: "GitHub 连接方式", en: "GitHub connection source" }, short: { zh: "连接方式", en: "Connects by" },
  what: { zh: "选择这台设备连接 GitHub 时使用的登录来源：自动识别、保存在系统钥匙串中的访问令牌、GitHub 命令行工具（gh）或 Git 钥匙串。仅支持电脑端配置。", en: "Choose how this device signs in to GitHub: automatic detection, a saved access token in the system keychain, the GitHub CLI (gh), or the Git keychain. Available on computers only." },
  words: [{ zh: "GitHub 登录 令牌 token gh 授权 连接失败", en: "github login auth token gh cli credential connection" }, { zh: "连不上 GitHub 看不到议题和拉取请求", en: "cannot connect to github issues not loading" }],
  says: {
    auto: { zh: "这台设备{自动选择}连接 GitHub 的方式。", en: "This device {chooses by itself} how to connect to GitHub." },
    token: { zh: "这台设备用{保存的访问令牌}连接 GitHub。", en: "This device connects to GitHub with {a saved access token}." },
    gh: { zh: "这台设备用 {GitHub 命令行工具}连接 GitHub。", en: "This device connects to GitHub with {the GitHub command line}." },
    git: { zh: "这台设备用 {Git 保存的登录信息}连接 GitHub。", en: "This device connects to GitHub with {the sign-in that Git keeps}." },
  },
  at: "github/connection", order: 10,
  replaces: [{ key: "team/orbit-projects/setting/source", read: (old: Json) => old === "token" || old === "gh" || old === "git" ? old : "auto" }],
});
/** A token belongs to the host it was typed for and is never sent to another one, whoever changes this setting. */
export const hostAddress = setting({
  id: "forge.api-address", agent: "asks", feature: "forge.settings",
  type: { ...text(200), placeholder: { zh: "https://api.github.com", en: "https://api.github.com" } }, normal: "https://api.github.com", for: "device", level: "advanced",
  name: { zh: "GitHub API 地址", en: "GitHub API endpoint" }, short: { zh: "地址", en: "Address" },
  what: { zh: "设置这台设备连接 GitHub API 的基础地址（默认为 https://api.github.com）。仅在使用自建实例或 GitHub Enterprise 时需要修改。", en: "Base URL for the GitHub API on this device (defaults to https://api.github.com). Change this only when connecting to GitHub Enterprise or a self-hosted instance." },
  words: [{ zh: "企业版 自建 API 地址 服务器 GitHub Enterprise", en: "github enterprise api base url server custom host" }, { zh: "如何连接公司自己的 GitHub", en: "connect to company github enterprise server" }],
  says: { some: { zh: "这台设备连接的 GitHub 在 {<text>}。", en: "On this device, GitHub is reached at {<text>}." } },
  at: "github/connection", order: 20,
  replaces: [{ key: "team/orbit-projects/setting/apiBase", read: (old: Json) => typeof old === "string" && /^https:\/\/[^\s@?#]+$/.test(old) ? old.replace(/\/+$/, "").slice(0, 200) : undefined }],
});
/** Tells open views to forget what they show; the copies themselves are the reader's. */
export const copiesCleared = signal<{ readonly at: number }>({ id: "forge.copies-cleared", feature: "forge.clear-cache", name: { zh: "GitHub 副本已清除", en: "GitHub copies cleared" } });
export const clearCopies = operation({
  id: "forge.clear-copies", feature: "forge.clear-cache", does: "write", silent: true, agent: "may",
  name: { zh: "清除这台设备的 GitHub 副本", en: "Clear the GitHub copies of this device" },
  what: { zh: "删除从 GitHub 读到的列表、条目和动态；连接、草稿和未确认的操作保留。", en: "Deletes lists, items and news read from GitHub. The connection, drafts and unsettled acts stay." },
  input: shape({}), writes: [writes(connection, { fields: ["copies", "cleared"] })],
});
