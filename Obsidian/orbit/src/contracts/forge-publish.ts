import { collection, files, flag, json, key, list, maybe, one, operation, orNull, shape, text, whole, writes } from "../kernel/index.ts";
import type { Key, Name, Of } from "../kernel/index.ts";
import { fileKey } from "./document.ts";
import { account, refusals } from "./forge-act.ts";
import { net, secrets } from "./services.ts";

const number = whole(1, Number.MAX_SAFE_INTEGER), sha = text(64), path = text(1_000, { zh: "笔记路径", en: "Path of the note" }), repository = text(200), ref = text(255);

/**
 * Publishing in three steps, each on what the one before has shown.
 * `checkNote` makes the plan: the exact words, every file, where they go, what stands there now, and its `sum`.
 * The person reads it and presses. `publishNote` makes the same plan again and goes on only when the sum is the same, so nothing
 * goes out that he hasn't seen: a changed note, another account, another target or a push all give another sum.
 * `recordPublication` then notes in the vault which note stands where on GitHub.
 */
export const publishAs = { pull: { zh: "拉取请求", en: "Pull request" }, issue: { zh: "议题", en: "Issue" } } as const satisfies Record<string, Name>;
const as = one(publishAs, { zh: "作为拉取请求还是议题", en: "As a pull request or as an issue" });

/** What stays here unless the person ticks it. The record keeps the ticks for the next time. */
export const ticked = shape({
  keep: list(text(200), 100, { zh: "一起公开的笔记属性", en: "Properties that go out as well" }),
  along: list(path, 100, { zh: "一起公开的图片和附件；议题不能带文件", en: "Pictures and files that go along; an issue can’t carry any" }),
  notes: list(path, 100, { zh: "一起公开其内容的嵌入笔记", en: "Embedded notes whose words go out as well" }),
});
export type Ticked = Of<typeof ticked>;
const wishes = {
  as: maybe(as), repository: maybe(repository), ticked: maybe(ticked),
  to: maybe(text(255, { zh: "在 GitHub 仓库里的路径，以 .md 结尾", en: "The path in the repository, ending in .md" })),
  into: maybe(whole(1, Number.MAX_SAFE_INTEGER, { zh: "更新哪个议题，或放进自己的哪个拉取请求；不写就是新建", en: "The issue that is updated, or the own open pull request it goes into; a new one without it" })),
  title: maybe(text(256, { zh: "议题或拉取请求的标题", en: "Title of the issue or pull request" })),
  message: maybe(text(5_000, { zh: "拉取请求的说明", en: "The words of the pull request" })),
};

/** Why a note can't go out now. All that hold are given, the one that a person can do something about first. */
export const stops = {
  "signed-out": { zh: "请先连接 GitHub。", en: "Connect to GitHub first." },
  "no-note": { zh: "只能发布 Markdown 笔记。", en: "Only Markdown notes can be published." },
  "stays-here": { zh: "它在私有、归档或 Orbit 自己的文件夹里，不会离开这个仓库。", en: "It is in a private, archived or Orbit folder and stays in this vault." },
  "no-destination": { zh: "它所属的项目还没有 GitHub 仓库。", en: "Its project has no GitHub repository yet." },
  unconfirmed: { zh: "发布位置由非维护者改过，先由维护者确认。", en: "Somebody who is no maintainer changed where it goes. A maintainer has to confirm that first." },
  "not-yours": { zh: "你不能修改这篇笔记，所以也不能发布。", en: "You can’t edit this note, so you can’t publish it." },
  "in-review": { zh: "它还在等待审阅，通过后才能发布。", en: "It is waiting for review. Publish it once it is approved." },
  "read-only": { zh: "这个 GitHub 账号不能写入该 GitHub 仓库。", en: "This GitHub account may not write to the repository." },
  "too-long": { zh: "议题最多容纳 65536 个字符，请改为拉取请求。", en: "An issue holds 65,536 characters. Publish it as a pull request." },
} as const satisfies Record<string, Name>;
export type Stop = keyof typeof stops;
const stop = one(Object.keys(stops) as [Stop, ...Stop[]]);

/**
 * `sum` covers what goes out and where: account, as, repository, base, title, message, text, ticked, each of `files` with its bytes
 * and what stands there, and `into` with its head. The rest helps to choose; the branch may get another number at its end.
 */
export const plan = shape({
  file: fileKey, path, account: orNull(account), project: orNull(key("project")), repositories: list(repository, 50),
  as, repository: orNull(repository), base: orNull(ref), branch: orNull(ref), title: text(256), message: text(5_000), ticked,
  text: orNull(text(2_000_000), { zh: "将要公开的全文；Agent 得到 null", en: "The whole text that becomes public; an agent gets null" }),
  taken: list(shape({ kind: text(20), what: list(text(300), 500) }), 20, { zh: "留在仓库里、不会随笔记公开的内容", en: "What stays in the vault and is not published with the note" }),
  /** Every file that goes out, the note first. `there`: what stands at that path now. */
  files: list(shape({ to: text(1_000), from: path, bytes: whole(0, 100_000_000), there: one(["nothing", "the same", "something else"]), blob: orNull(sha) }), 101),
  addresses: list(text(2_000), 1_000), notes: list(path, 100, { zh: "其内容也会公开的其他笔记", en: "Other notes whose words become public too" }),
  into: orNull(shape({ number, head: orNull(sha), state: one(["open", "closed", "merged", "gone"]), changedThere: flag({ zh: "上次发布后有人在 GitHub 上改过", en: "Somebody changed it on GitHub since it was published" }) })),
  pulls: list(shape({ number, title: text(1_024), branch: ref }), 100, { zh: "可以放进去的、自己未关闭的拉取请求", en: "One’s own open pull requests that it can go into" }),
  /** A note at this path was published, then deleted here: is this the same one? */
  sameAs: orNull(shape({ publication: key("publication"), as, number })),
  /** An earlier press that stopped on its way, and what of it stands on GitHub. */
  left: orNull(shape({ attempt: key("attempt"), branch: orNull(ref), number: orNull(number), sameWords: flag() })),
  stops: list(stop, 9), sum: text(64, { zh: "以上全部内容的摘要，确认时原样传回", en: "Digest of all of this; hand it back unchanged when confirming" }),
});
export type PublishPlan = Of<typeof plan>;
export const checkNote = operation({
  id: "forge.check-note", feature: "forge.publish-guard", does: "read", agent: "may", uses: [net, secrets, files],
  name: { zh: "查看笔记会怎样发布", en: "See how a note would be published" },
  what: { zh: "给出将要公开的全文、留在这里的内容、每个文件的去处，以及现在能否发布。什么也不会发出。", en: "The whole text that would be public, what stays here, where each file goes and whether it may go now. Nothing is sent." },
  input: shape({ path, ...wishes }), output: plan,
});

export const publishSteps = {
  checking: { zh: "正在核对…", en: "Checking…" }, files: { zh: "正在上传…", en: "Uploading…" }, branch: { zh: "正在写入分支…", en: "Writing the branch…" },
  item: { zh: "正在建立拉取请求或议题…", en: "Opening the pull request or issue…" }, record: { zh: "正在记录…", en: "Recording…" },
} as const satisfies Record<string, Name>;
export const publishNote = operation({
  id: "forge.publish-note", feature: "forge.publish-pr", does: "reach", resumes: true, agent: "never", uses: [net, secrets, files],
  name: { zh: "发布到 GitHub", en: "Publish to GitHub" },
  what: { zh: "发出刚才看过的方案，不多也不少。方案有任何变化就停下。只能由本人按下。", en: "Sends the plan that was just read, no more and no less, and stops when anything of it has changed. Only the person can press it." },
  input: shape({ account, file: fileKey, path, ...wishes, sum: plan.fields.sum }), output: shape({ publication: key("publication"), as, number }),
  progress: one(publishSteps),
  refuses: { ...refusals, ...stops },
  says: ({ path, repository = "GitHub", account }, language) => language === "zh" ? `把“${path}”发布到 ${repository}，账号 @${account.login}` : `Publish "${path}" to ${repository} as @${account.login}`,
});

export const publications = collection({
  oldRights: { ticked: [] },
  id: "forge.publications", feature: "forge.publish-record", name: { zh: "发布记录", en: "Publications" },
  key: { publication: key("publication") },
  fields: {
    file: maybe(fileKey), path, host: text(200), repository, as, number, to: maybe(text(1_000, { zh: "在 GitHub 仓库里的路径；议题没有", en: "The path in the repository; an issue has none" })), ticked: maybe(ticked), login: text(100),
    sum: maybe(sha), oldSum: maybe(text(12, { zh: "旧版记录的摘要，与现在的算法不同", en: "The digest of an old record, made by other rules" })),
  },
  quiet: ["path", "sum", "oldSum", "login", "ticked"],
  replaces: ["team/orbit-projects/record/Collaboration/records/publications/<uuid>.json", "personal/orbit-projects/record/Orbit/data/publications/<uuid>.json"],
});
export type PublicationKey = Key<"publication">;
const { sum: _, oldSum: _old, file: _file, ...recorded } = publications.fields;
export const recordPublication = operation({
  id: "forge.record-publication", feature: "forge.publish-record", does: "write", agent: "asks",
  name: { zh: "记录发布结果", en: "Record a publication" },
  what: { zh: "记下哪篇笔记发布成了哪个议题或拉取请求。发布时自动调用；同一处再次发布只更新原记录。", en: "Notes which note was published as which issue or pull request. Publishing calls it by itself; the same place again updates its record." },
  input: shape({ file: fileKey, ...recorded, sum: sha }), output: shape({ publication: key("publication") }),
  writes: [writes(publications, { create: true, fields: ["file", "path", "ticked", "login", "sum", "oldSum"] })],
  says: ({ path, repository, number }, language) => language === "zh" ? `记录“${path}”已发布为 ${repository}#${number}` : `Record that "${path}" was published as ${repository}#${number}`,
});
export const listPublished = operation({
  id: "forge.list-published", feature: "forge.published-list", does: "read", agent: "may", uses: [files],
  name: { zh: "查看已发布的笔记", en: "List published notes" },
  what: { zh: "列出已发布的笔记、对应的议题或拉取请求，以及之后有没有修改。旧版留下的记录无法比较，显示为无法比较。", en: "Published notes with their issue or pull request, and whether they changed since. Records from an earlier Orbit can’t be compared and are marked as unknown." },
  input: shape({ project: maybe(key("project")) }),
  output: shape({ published: list(shape({
    publication: key("publication"), path: orNull(path, { zh: "现在的路径；已删除则为 null", en: "Where it is now; null when it was deleted" }), title: text(300),
    host: text(200), repository, as, number, to: maybe(text(1_000)), changed: one(["no", "yes", "unknown"]), at: text(40),
  }), 2_000) }),
});
export const openPublish = operation({
  id: "forge.open-publish", feature: "forge.publish-pr", does: "read", agent: "may",
  name: { zh: "打开发布窗口", en: "Open the publish window" },
  what: { zh: "打开一篇笔记的发布窗口，可以预先填好选项。Agent 只能准备，由本人阅读后按下。", en: "Opens the window that publishes a note, with choices filled in if given. An agent can only prepare it; the person reads and presses." },
  input: shape({ path: maybe(text(1_000, { zh: "笔记路径；不写就是正在看的笔记", en: "Path of the note; without it the one that is open" })), ...wishes }),
  output: shape({ shown: one(["here", "offered"]) }),
});
