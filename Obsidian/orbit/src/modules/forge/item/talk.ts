import { fields } from "../../../contracts/editor.ts";
import { copyLink, type Item, type Message, type Reading } from "../../../contracts/forge.ts";
import {
  createComment, react, reactions, refusals, reviewPull, updateItem, type Account, type Reaction,
} from "../../../contracts/forge-act.ts";
import { Refusal, type Context, type Of, type Stay } from "../../../kernel/index.ts";
import {
  ActionRow, AlertBar, Button, FilterChip, Native, PlainField, StateMark, Thread,
  UnfoldingAction, asWritten, h, menu, pair, popover, screens, sentence, state, toast,
  type Child, type From, type Life, type State, type ThreadEntry, type ThreadEntryAction, type Words,
} from "../../../ui/index.ts";
import { commentAct, createComposerSender, reviewAct } from "../acts/words.ts";
import { urlOf, type CopyTarget } from "../display.ts";
import { keyOf } from "../once.ts";
import type { Session } from "../session.ts";
import { openMergeDialog } from "./merge.ts";

const REACTION_KEYS = Object.keys(reactions) as readonly Reaction[];

const words = {
  description: ["正文与讨论", "Description and thread"],
  noBody: ["没有正文", "No description"],
  reactions: ["表情回应", "Reactions"],
  locked: ["这个条目已锁定，无法继续评论。", "This item is locked and cannot receive new comments."],
  signedOut: ["连接 GitHub 账号后即可评论和审阅。", "Connect a GitHub account to comment or review."],
  commentHint: ["以 @{login} 在 {repo}#{n} 评论", "Comment on {repo}#{n} as @{login}"],
  reviewHint: ["审阅提交 {head}（目标分支 {base}），账号 @{login}", "Review commit {head} (base {base}) as @{login}"],
  comment: ["评论", "Comment"],
  approve: ["通过", "Approve"],
  requestChanges: ["要求修改", "Request changes"],
  placeholder: ["写下评论…", "Write a comment…"],
  copyLink: ["复制链接", "Copy link"],
  copied: ["已复制链接", "Link copied"],
  openWeb: ["在浏览器中打开", "Open on GitHub"],
  approved: ["已通过", "Approved"],
  changesRequested: ["要求修改", "Changes requested"],
  commented: ["已评论", "Commented"],
  labels: ["标签", "Labels"],
  merge: ["合并拉取请求", "Merge pull request"],
  addLabelBtn: ["添加标签", "Add label"],
  requestReviewer: ["请人审阅", "Request reviewer"],
  reviewerHint: ["GitHub 用户名", "GitHub username"],
  askBtn: ["发送请求", "Request"],
  commitChanged: [refusals.changed.zh, refusals.changed.en],
} as const satisfies Record<string, Words>;

function reviewLabel(review?: string): Words | null {
  if (!review) return null;
  const upper = review.toUpperCase();
  if (upper === "APPROVED") return words.approved;
  if (upper === "CHANGES_REQUESTED") return words.changesRequested;
  if (upper === "COMMENTED") return words.commented;
  return asWritten(review);
}

export function createTalkPart(
  ctx: Context,
  stay: Stay,
  session: Session,
  life: Life,
  element: HTMLElement,
  repo: string,
  number: number,
  renderText: (el: HTMLElement, text: string, life: Life) => void,
) {
  const draftText = state("");
  const actError = state<Words | null>(null);
  const labelInput = state("");
  const reviewerInput = state("");
  const reviewDrift = state<Words | null>(null);
  let focusComposerFn: (() => void) | null = null;
  let lastHead = "";
  let lastBase = "";
  let lastState = "";
  let sendToken = `${ctx.now()}:${Math.random().toString(36).slice(2, 10)}`;

  const commentSenders = new Map<string, ReturnType<typeof createComposerSender>>();
  const reviewSenders = new Map<string, ReturnType<typeof createComposerSender>>();
  const commentSender = (account: Account) => {
    const id = `${account.host}:${account.login}:${account.connection}`;
    let fn = commentSenders.get(id);
    if (!fn) {
      fn = createComposerSender({
        operation: createComment,
        act: commentAct,
        lineOf: session.lineOf,
        speaker: stay,
        build: text => ({ account, repository: repo, number, text }),
      });
      commentSenders.set(id, fn);
    }
    return fn;
  };

  const reviewSender = (account: Account, head: string, base: string, verdict: "approve" | "changes") => {
    const id = `${account.host}:${account.login}:${account.connection}:${head}:${base}:${verdict}`;
    let fn = reviewSenders.get(id);
    if (!fn) {
      fn = createComposerSender({
        operation: reviewPull,
        act: reviewAct,
        lineOf: session.lineOf,
        speaker: stay,
        build: text => ({ account, repository: repo, number, seen: { head, base }, verdict, text }),
      });
      reviewSenders.set(id, fn);
    }
    return fn;
  };

  const failure = (err: unknown) => { actError.value = pair(err instanceof Refusal ? err.says : refusals.unsure); };
  const toggleReaction = async (reaction: Reaction, on: boolean, event: Event) => {
    const account = session.account;
    if (!account) { actError.value = pair(refusals.account); return; }
    actError.value = null;
    const input = { account, repository: repo, number, reaction, on };
    try {
      await stay.call(react, input, { key: keyOf(react, input, ctx.now()), press: ctx.use(screens).pressed(event) });
    } catch (err) { failure(err); }
  };

  let chips: { reaction: Reaction; count: number; mine: boolean; on: State<boolean> }[] = [];
  life.on(element, "click", event => {
    for (const { reaction, mine, on } of chips) if (on.peek() !== mine) {
      on.value = mine;
      void toggleReaction(reaction, !mine, event);
      break;
    }
  });

  const entryActions = (item: Item, msg: Message): ThreadEntryAction[] => {
    const of: CopyTarget | undefined = msg.id ? (msg.review ? { review: msg.id } : { comment: msg.id }) : undefined;
    if (!of) return [];
    return [
      {
        id: "copy",
        icon: "copy",
        label: words.copyLink,
        onPress: async ({ event }) => {
          const ui = ctx.use(screens);
          await stay.call(copyLink, { repository: repo, number, of }, { press: ui.pressed(event) });
          toast(ui.here, { key: "forge.copy", text: words.copied });
        },
      },
      {
        id: "open",
        icon: "external-link",
        label: words.openWeb,
        onPress: () => {
          ctx.use(screens).here.win.peek().open(urlOf(repo, item, of, session.host), "_blank", "noopener,noreferrer");
        },
      },
    ];
  };

  return {
    focusComposer() { focusComposerFn?.(); },
    draw(reading: Reading, statusBar: Child, metaLine: Child): Child {
      const item = reading.items[0];
      if (!item) return statusBar;
      const account = session.account;
      const pull = item.facts?.pull;
      const curHead = pull?.head ?? "";
      const curBase = pull?.base ?? "";
      if (lastHead && (curHead !== lastHead || curBase !== lastBase || (lastState === "open" && item.state !== "open"))) {
        reviewDrift.value = words.commitChanged;
      }
      lastHead = curHead;
      lastBase = curBase;
      lastState = item.state;

      const openPull = item.kind === "pull" && item.state === "open" && pull;
      const canReview = !!account && openPull && item.author.toLowerCase() !== account.login.toLowerCase();
      const counts = item.facts?.reactions ?? [];
      chips = counts.filter(r => r.count > 0).map(r => ({ ...r, mine: !!r.mine, on: state(!!r.mine) }));
      const merge = account && openPull && !openPull.draft;
      const entries: ThreadEntry[] = reading.conversation.map((message, i) => {
        const badge = reviewLabel(message.review);
        return {
          id: message.id ? String(message.id) : String(i),
          at: message.at,
          author: { name: message.author || "—", kind: "person" as const },
          body: {
            key: `${reading.checked}:${i}`,
            draw: (el: HTMLElement, entryLife: Life) => renderText(el, message.body, entryLife),
          },
          block: badge ? h(StateMark, {
            state: message.review?.toUpperCase() === "APPROVED" ? "done" : message.review?.toUpperCase() === "CHANGES_REQUESTED" ? "failed" : "in-review",
            label: badge,
            words: "shown",
          }) : undefined,
          actions: entryActions(item, message),
        };
      });

      const sendWith = (kind: "comment" | "approve" | "changes") => async ({ event }: From) => {
        const nowAcc = session.account;
        if (!nowAcc) { actError.value = [refusals.account.zh, refusals.account.en]; return; }
        if (kind !== "comment" && (!pull || reviewDrift.peek())) {
          actError.value = reviewDrift.peek() ?? words.commitChanged;
          return;
        }
        actError.value = null;
        const ui = ctx.use(screens);
        const text = draftText.peek();
        const press = ui.pressed(event);
        const sending = press ? { key: sendToken, press } : { key: sendToken };
        const outcome = kind === "comment"
          ? await commentSender(nowAcc)(text, sending)
          : await reviewSender(nowAcc, pull!.head, pull!.base, kind)(text, sending);
        if (outcome.ok) {
          draftText.value = "";
          reviewDrift.value = null;
          sendToken = `${ctx.now()}:${Math.random().toString(36).slice(2, 10)}`;
        } else {
          actError.value = [outcome.failed.zh, outcome.failed.en];
          if (outcome.code === "already") {
            draftText.value = "";
            sendToken = `${ctx.now()}:${Math.random().toString(36).slice(2, 10)}`;
          }
        }
      };

      const draftKey = account
        ? (["forge", account.login.toLowerCase(), `${repo.toLowerCase()}#${number}`] as const)
        : null;

      const composerBlock: Child = item.facts?.locked
        ? h(AlertBar, { text: words.locked, tone: "ink" })
        : !account
          ? h(AlertBar, { text: words.signedOut, tone: "ink" })
          : [
            canReview && pull
              ? sentence(words.reviewHint, { head: asWritten(pull.head.slice(0, 7)), base: asWritten(pull.base), login: asWritten(account.login) }, "side")
              : sentence(words.commentHint, { login: asWritten(account.login), repo: asWritten(repo), n: asWritten(String(number)) }, "side"),
            reviewDrift.value && h(AlertBar, { text: reviewDrift.value, tone: "warn" }),
            actError.value && h(AlertBar, { text: actError.value, tone: "warn" }),
            ctx.has(fields) && draftKey
              ? h(Native, {
                key: `composer:${account.login}:${repo}#${number}`,
                mount: (el: HTMLElement, boxLife: Life) => {
                  const sender = commentSender(account);
                  let latestEvent: Event | undefined;
                  boxLife.on(el, "click", e => { latestEvent = e; });
                  boxLife.on(el, "keydown", e => { latestEvent = e; });
                  const ui = ctx.use(screens);
                  const lang = ui.host.language.peek();
                  const say = (w: Words) => lang === "zh" ? w[0] : w[1];
                  const box = ctx.use(fields)(boxLife).composer(el, {
                    draft: draftKey,
                    shape: "short",
                    label: say(words.placeholder),
                    hint: say(words.placeholder),
                    sendLabel: say(words.comment),
                    more: canReview ? [
                      { id: "approve", label: say(words.approve), icon: "check" },
                      { id: "changes", label: say(words.requestChanges), icon: "message-square-warning" },
                    ] : [],
                    send: async (text, sending) => {
                      const press = ui.pressed(latestEvent);
                      const payload = press ? { key: sending.key, press } : { key: sending.key };
                      if (sending.action === "approve" || sending.action === "changes") {
                        if (!pull || reviewDrift.peek()) return { failed: say(reviewDrift.peek() ?? words.commitChanged) };
                        const out = await reviewSender(account, pull.head, pull.base, sending.action)(text, payload);
                        if (out.ok) { reviewDrift.value = null; return { done: true }; }
                        return { failed: lang === "zh" ? out.failed.zh : out.failed.en };
                      }
                      const out = await sender(text, payload);
                      if (out.ok) return { done: true };
                      return { failed: lang === "zh" ? out.failed.zh : out.failed.en };
                    },
                  });
                  focusComposerFn = () => box.field.focus("end");
                  boxLife.own(() => { focusComposerFn = null; });
                },
              })
              : [
                h(PlainField, { label: words.comment, placeholder: words.placeholder, value: draftText, kind: "words" }),
                h(ActionRow, { label: words.comment },
                  h(Button, { label: words.comment, tone: draftText.value.trim() ? "main" : "quiet", icon: "send", onPress: sendWith("comment"), ...(!draftText.value.trim() ? { blocked: words.placeholder } : {}) }),
                  canReview && h(Button, { label: words.approve, icon: "check", onPress: sendWith("approve"), ...(reviewDrift.value ? { blocked: reviewDrift.value } : {}) }),
                  canReview && h(Button, { label: words.requestChanges, icon: "message-square-warning", onPress: sendWith("changes"), ...(reviewDrift.value ? { blocked: reviewDrift.value } : !draftText.value.trim() ? { blocked: words.placeholder } : {}) })),
              ],
          ];

      const edit = (review: boolean) => {
        const label = review ? words.requestReviewer : words.labels, icon = review ? "user-plus" : "tag";
        const value = review ? reviewerInput : labelInput, hint = review ? words.reviewerHint : words.addLabelBtn;
        return h(Button, { label, icon, onPress: popover({ title: label, draw: close => {
          const update = (change: Of<typeof updateItem.input>["change"]) => async ({ event }: From) => {
            if (!account) return;
            const input = { account, repository: repo, number, title: item.title, change };
            actError.value = null;
            try {
              await stay.call(updateItem, input, { key: keyOf(updateItem, input, ctx.now()), press: ctx.use(screens).pressed(event) });
              value.value = "";
              close();
            } catch (err) { failure(err); }
          };
          const typed = value.value.trim(), reviewers = typed.split(/[,\s]+/).map(s => s.replace(/^@/, "")).filter(Boolean);
          return [
            !review && item.labels.map(name => h(Button, { key: name, label: asWritten(name), icon: "x", onPress: update({ label: name, on: false }) })),
            h(PlainField, { label, value, placeholder: hint }),
            h(Button, { label: review ? words.askBtn : words.addLabelBtn, icon,
              ...(!(review ? reviewers.length : typed) && { blocked: hint }),
              onPress: update(review ? { reviewers } : { label: typed, on: true }) }),
          ];
        } }) });
      };

      return [
        statusBar,
        metaLine,
        item.body
          ? h(Native, { key: `body:${reading.checked}`, mount: (el: HTMLElement, bLife: Life) => renderText(el, item.body!, bLife) })
          : sentence(words.noBody, {}, "side"),
        h(ActionRow, { label: words.reactions },
          merge && h(Button, { label: words.merge, icon: "git-merge",
            tone: pull.merges === "clean" && (ctx.workspace.kind === "solo" || pull.decision !== "changes") && !draftText.value ? "main" : "quiet",
            onPress: () => openMergeDialog(ctx, stay, session, repo, item, account) }),
          account && item.state !== "merged" && edit(false),
          account && ctx.workspace.kind === "team" && openPull && edit(true),
          ...chips.map(({ reaction, count, on }) => h(FilterChip, { key: reaction, label: asWritten(reactions[reaction]), count, on })),
          h(UnfoldingAction, { label: words.reactions, icon: "smile-plus", words: "icon",
            onPress: menu(REACTION_KEYS.map(id => ({ id, label: asWritten(reactions[id]),
              onPress: ({ event }) => toggleReaction(id, !counts.find(r => r.reaction === id)?.mine, event) }))) })),
        !!entries.length && h(Thread, { label: words.description, entries }),
        composerBlock,
      ];
    },
  };
}
