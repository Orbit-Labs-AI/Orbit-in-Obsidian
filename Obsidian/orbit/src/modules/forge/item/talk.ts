import { fields } from "../../../contracts/editor.ts";
import { copyLink, type Item, type Message, type Reading } from "../../../contracts/forge.ts";
import {
  createComment, react, reactions, refusals, reviewPull, updateItem, type Account, type Reaction,
} from "../../../contracts/forge-act.ts";
import { Refusal, type Context, type Stay } from "../../../kernel/index.ts";
import {
  ActionRow, AlertBar, Button, Native, PlainField, StateMark, Thread,
  asWritten, h, screens, sentence, state, toast,
  type Child, type From, type Life, type ThreadEntry, type ThreadEntryAction, type Words,
} from "../../../ui/index.ts";
import { commentAct, createComposerSender, reviewAct } from "../acts/words.ts";
import { urlOf, type CopyTarget } from "../display.ts";
import { keyOf } from "../once.ts";
import type { Session } from "../session.ts";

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
  addLabel: ["标签", "Label"],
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
  _life: Life,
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

  const toggleReaction = (reaction: Reaction, currentlyMine: boolean) => async ({ event }: From) => {
    const account = session.account;
    if (!account) { actError.value = [refusals.account.zh, refusals.account.en]; return; }
    actError.value = null;
    const input = { account, repository: repo, number, reaction, on: !currentlyMine };
    try {
      const ui = ctx.use(screens);
      await stay.call(react, input, {
        key: keyOf(react, input, `${reaction}:${!currentlyMine}:${ctx.now()}`),
        press: ui.pressed(event),
      });
    } catch (err) {
      actError.value = err instanceof Refusal ? [err.says.zh, err.says.en] : [refusals.unsure.zh, refusals.unsure.en];
    }
  };

  const applyLabel = (item: Item, label: string, on: boolean) => async ({ event }: From) => {
    const account = session.account;
    const clean = label.trim();
    if (!account || !clean) return;
    actError.value = null;
    const input = { account, repository: repo, number, title: item.title, change: { label: clean, on } };
    try {
      const ui = ctx.use(screens);
      await stay.call(updateItem, input, {
        key: keyOf(updateItem, input, `label:${clean}:${on}:${ctx.now()}`),
        press: ui.pressed(event),
      });
      if (on) labelInput.value = "";
    } catch (err) {
      actError.value = err instanceof Refusal ? [err.says.zh, err.says.en] : [refusals.unsure.zh, refusals.unsure.en];
    }
  };

  const askReviewer = (item: Item) => async ({ event }: From) => {
    const account = session.account;
    const names = reviewerInput.peek().split(/[,\s]+/).map(s => s.replace(/^@/, "").trim()).filter(Boolean);
    if (!account || !names.length) return;
    actError.value = null;
    const input = { account, repository: repo, number, title: item.title, change: { reviewers: names } };
    try {
      const ui = ctx.use(screens);
      await stay.call(updateItem, input, {
        key: keyOf(updateItem, input, `rev:${names.join(",")}:${ctx.now()}`),
        press: ui.pressed(event),
      });
      reviewerInput.value = "";
    } catch (err) {
      actError.value = err instanceof Refusal ? [err.says.zh, err.says.en] : [refusals.unsure.zh, refusals.unsure.en];
    }
  };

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

      const canReview = !!account && item.kind === "pull" && item.state === "open" && !!pull
        && item.author.toLowerCase() !== account.login.toLowerCase();

      const reactionMap = new Map((item.facts?.reactions ?? []).map(r => [r.reaction, r]));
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
            sentence(words.commentHint, { login: asWritten(account.login), repo: asWritten(repo), n: asWritten(String(number)) }, "side"),
            canReview && pull && sentence(words.reviewHint, { head: asWritten(pull.head.slice(0, 7)), base: asWritten(pull.base), login: asWritten(account.login) }, "side"),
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
                  h(Button, { label: words.comment, tone: "main", icon: "send", onPress: sendWith("comment"), ...(!draftText.value.trim() ? { blocked: words.placeholder } : {}) }),
                  canReview && h(Button, { label: words.approve, icon: "check", onPress: sendWith("approve"), ...(reviewDrift.value ? { blocked: reviewDrift.value } : {}) }),
                  canReview && h(Button, { label: words.requestChanges, icon: "message-square-warning", onPress: sendWith("changes"), ...(reviewDrift.value ? { blocked: reviewDrift.value } : !draftText.value.trim() ? { blocked: words.placeholder } : {}) })),
              ],
          ];

      const editTagsBlock: Child = account && item.state !== "merged" ? [
        h(ActionRow, { label: words.addLabel },
          ...item.labels.map(name => h(Button, {
            key: name,
            label: asWritten(name),
            icon: "x",
            onPress: applyLabel(item, name, false),
          })),
          h(PlainField, { label: words.addLabel, placeholder: words.addLabel, value: labelInput, place: "cell", kind: "words" }),
          h(Button, { label: words.addLabelBtn, icon: "tag", onPress: applyLabel(item, labelInput.peek(), true), ...(!labelInput.value.trim() ? { blocked: words.addLabel } : {}) })),
        ctx.workspace.kind === "team" && item.kind === "pull" && item.state === "open" && h(ActionRow, { label: words.requestReviewer },
          h(PlainField, { label: words.requestReviewer, placeholder: words.reviewerHint, value: reviewerInput, place: "cell", kind: "words" }),
          h(Button, { label: words.askBtn, icon: "user-plus", onPress: askReviewer(item), ...(!reviewerInput.value.trim() ? { blocked: words.reviewerHint } : {}) })),
      ] : null;

      return [
        statusBar,
        metaLine,
        item.body
          ? h(Native, { key: `body:${reading.checked}`, mount: (el: HTMLElement, bLife: Life) => renderText(el, item.body!, bLife) })
          : sentence(words.noBody, {}, "side"),
        h(ActionRow, { label: words.reactions },
          ...REACTION_KEYS.map(key => {
            const existing = reactionMap.get(key);
            const mine = !!existing?.mine;
            const count = existing?.count ?? 0;
            return h(Button, {
              key,
              label: asWritten(count ? `${reactions[key]} ${count}` : reactions[key]),
              tone: mine ? "main" : "quiet",
              onPress: toggleReaction(key, mine),
            });
          })),
        editTagsBlock,
        !!entries.length && h(Thread, { label: words.description, entries }),
        composerBlock,
      ];
    },
  };
}
