import {
  approveReview, checkReview, reopenReview, reviewStates, reviews, reviseReview, sendBackReview,
  type ReviewCheckOutput, type ReviewDecision, type ReviewKey,
} from "../../contracts/review.ts";
import { sends, type ItemCode, type ItemNow, type Line, type Mark, type Row, type Seen } from "../../contracts/detail.ts";
import { registerChanged, registeredFiles, type FileRegister } from "../../contracts/document.ts";
import { filesChanged, Refusal, type Context, type Draw, type Name, type Operation, type Stay } from "../../kernel/index.ts";
import { ActionRow, AlertBar, Button, h, mount, PlainField, sentence, state, toast, type From, type Words } from "../../ui/index.ts";
import { reviewDiff } from "./diff.ts";
import { findReviewsForFile, mergeReviews, noteTitle } from "./state.ts";

export const pair = ({ zh, en }: Name): Words => [zh, en];
export const why = (error: unknown): Words =>
  error instanceof Refusal ? pair(error.says) : ["无法保存审阅状态，请重试。", "Could not save the review state. Try again."];

export const stateMarkOf = (s: keyof typeof reviewStates): Mark =>
  s === "approved" ? "done" : s === "changed" ? "overdue" : s === "sent-back" ? "waiting" : "in-review";

function otherLine(one: Pick<ReviewDecision, "kind" | "reason">): Line {
  if (one.kind === "approve") {
    return {
      tone: "warn",
      words: one.reason
        ? { zh: "另一台设备同时确认通过了另一版（{reason}），当前以较新版本为准。", en: "Another device also signed off concurrently ({reason}); the newer version holds." }
        : { zh: "另一台设备同时确认通过了另一版，当前以较新版本为准。", en: "Another device also signed off concurrently; the newer version holds." },
      ...(one.reason ? { with: { reason: one.reason } } : {}),
    };
  }
  return {
    tone: "warn",
    words: one.reason
      ? { zh: "另一台设备同时退回了另一版（{reason}），当前以较新版本为准。", en: "Another device also sent it back concurrently ({reason}); the newer version holds." }
      : { zh: "另一台设备同时退回了另一版，当前以较新版本为准。", en: "Another device also sent it back concurrently; the newer version holds." },
    ...(one.reason ? { with: { reason: one.reason } } : {}),
  };
}

function follow(stay: Stay, tell: () => void) {
  let queued = false, ended = false;
  const defer = () => {
    if (queued || ended || stay.signal.aborted) return;
    queued = true;
    void Promise.resolve().then(() => { queued = false; if (!ended && !stay.signal.aborted) tell(); });
  };
  const stop = [stay.live(reviews, {}, defer), stay.live(registeredFiles, {}, defer), stay.rights(defer)];
  stay.on(filesChanged, defer);
  stay.on(registerChanged, defer);
  return () => { ended = true; for (const end of stop) end(); };
}

function actionsDraw(_context: Context): Draw {
  return (screen, stay) => {
    mount(screen, stay, surface => {
      const { item } = screen.input as { item: ReviewKey }, send = sends(stay, screen.pressed);
      const sendingBack = state(false), reason = state(""), error = state<Words | null>(null), current = state<ReviewCheckOutput | null>(null);
      let gen = 0;

      const refresh = () => {
        const at = ++gen;
        void stay.call(checkReview, { review: item, withText: true }).then(
          ({ out }) => { if (at === gen && !stay.signal.aborted) current.value = out; },
          err => { if (at === gen && !stay.signal.aborted) error.value = why(err); },
        );
      };
      surface.life.own(follow(stay, refresh));
      refresh();

      const run = async <I>(by: Operation<I, any, any>, input: I, ok: Words, event?: Event) => {
        try {
          await send({ by, input }, event);
          error.value = null; sendingBack.value = false; reason.value = "";
          toast(surface.ground, { key: `${item}:${by.id}`, text: ok });
          refresh();
        } catch (err) { error.value = why(err); }
      };

      const submitSendBack = async (event?: Event) => {
        const info = current.peek(), text = reason.peek().trim();
        if (!info?.review) return;
        if (!text) { error.value = ["退回修改时请写明理由。", "Write a reason before sending back."]; return; }
        await run(sendBackReview, { review: info.review, reason: text, ...(info.currentVersion ? { version: info.currentVersion } : {}) }, ["已退回修改", "Sent back for revision"], event);
      };

      surface.life.on(screen.el, "keydown", event => {
        if (sendingBack.peek() && (event.ctrlKey || event.metaKey) && event.key === "Enter" && !event.isComposing) {
          event.preventDefault(); void submitSendBack(event);
        }
      });

      return () => {
        const info = current.value;
        if (!info || !info.exists || !info.review || !info.state) return null;
        const key = info.review, here = info.fileState === "here";
        const version = info.currentVersion ? { version: info.currentVersion } : {};
        return [
          error.value && h(AlertBar, { key: "err", tone: "crit", text: error.value, onDismiss: () => { error.value = null; } }),
          info.state === "changed" && info.approvedText != null && info.currentText != null && reviewDiff({ before: info.approvedText, after: info.currentText }),
          info.note && sentence(["说明：{note}", "Note: {note}"], { note: [info.note, info.note] }, "side"),
          h(ActionRow, { key: "acts", label: ["审阅操作", "Review actions"] },
            here && info.state !== "approved" && h(Button, {
              tone: "main", icon: "check", label: info.state === "changed" ? ["再次确认通过", "Sign off again"] : ["确认通过", "Sign off"],
              onPress: ({ event }: From) => run(approveReview, { review: key, ...version }, ["已确认通过当前版本", "Signed off on this version"], event),
            }),
            here && h(Button, { icon: "undo-2", label: ["退回修改", "Send back"], onPress: () => { sendingBack.value = !sendingBack.peek(); error.value = null; } }),
            here && info.state === "sent-back" && h(Button, {
              icon: "refresh-cw", label: ["标为已修改", "Mark revised"],
              onPress: ({ event }: From) => run(reviseReview, { review: key }, ["已标为修改完成", "Marked as revised"], event),
            }),
            here && (info.state === "approved" || info.state === "changed") && h(Button, {
              icon: "rotate-ccw", label: ["重新打开", "Reopen"],
              onPress: ({ event }: From) => run(reopenReview, { review: key }, ["已重新打开审阅", "Review reopened"], event),
            })),
          sendingBack.value && [
            h(PlainField, { key: "reason-field", kind: "words", first: true, label: ["退回理由", "Reason for sending back"], value: reason, onCommit: () => {} }),
            h(ActionRow, { key: "reason-submit", label: ["确认退回", "Confirm send back"] },
              h(Button, { tone: "main", icon: "undo-2", label: ["确认退回修改", "Confirm send back"], onPress: ({ event }: From) => submitSendBack(event) }),
              h(Button, { label: ["取消", "Cancel"], onPress: () => { sendingBack.value = false; error.value = null; } })),
          ],
        ];
      };
    });
  };
}

export function page(context: Context, getRegister: () => Promise<FileRegister | undefined>): ItemCode {
  return {
    watch(item, stay, show) {
      const key = item as ReviewKey;
      let gen = 0;
      const tell = async () => {
        const at = ++gen, { out } = await stay.call(checkReview, { review: key });
        if (at !== gen || stay.signal.aborted) return;
        if (!out.exists || !out.state || !out.revision) {
          show({ fate: stay.fate(reviews, key) === "on-its-way" ? "on-its-way" : "unknown" });
          return;
        }
        const title = noteTitle(out.path, out.review ?? key), seen: Seen = { key, title, revision: out.revision }, lines: Line[] = [];
        if (out.fileState === "deleted") lines.push({ tone: "warn", words: { zh: "这篇笔记已删除，原审阅结论不再有效。", en: "This note was deleted; its earlier sign-off no longer applies." } });
        else if (out.fileState === "on-its-way") lines.push({ tone: "warn", words: { zh: "这篇笔记正在同步中。", en: "This note is still syncing." } });
        for (const other of out.others) lines.push(otherLine(other));
        show({
          fate: "here", item: seen, values: { title, path: out.path ?? "", round: out.round ?? 1, reason: out.reason },
          texts: {}, path: [], state: { words: reviewStates[out.state], mark: stateMarkOf(out.state) },
          lines, steps: [], mayNot: ["title", "path", "round", "reason"], open: stay.get(reviews, key)?.$.open ?? [],
        });
      };
      const stop = follow(stay, () => { void tell().catch(() => { if (!stay.signal.aborted) show({ fate: "unknown" }); }); });
      return () => { gen++; stop(); };
    },
    parts: {
      actions: { draw: actionsDraw(context) },
      history: {
        rows: (item, stay, show) => {
          const run = async () => {
            const register = await getRegister(), direct = stay.get(reviews, item as ReviewKey);
            const merged = mergeReviews(direct?.file ? findReviewsForFile(stay, register, direct.file) : direct ? [direct] : []);
            if (!merged) { show([]); return; }
            const entries: { at: string; row: Row }[] = [
              ...merged.requests.map(req => {
                const label = req.kind === "revise" ? stay.say({ zh: `第 ${req.round} 轮 · 已修改`, en: `Round ${req.round} · Revised` })
                  : req.kind === "reopen" ? stay.say({ zh: `第 ${req.round} 轮 · 重新打开`, en: `Round ${req.round} · Reopened` })
                    : stay.say({ zh: `第 ${req.round} 轮 · 提交审阅`, en: `Round ${req.round} · Submitted` });
                return { at: req.at, row: { key: `req:${req.id}`, title: req.note ? `${label} — ${req.note}` : label, mark: "in-review" as const } };
              }),
              ...merged.decisions.map(dec => {
                const label = dec.kind === "approve" ? stay.say({ zh: `第 ${dec.round} 轮 · 确认通过`, en: `Round ${dec.round} · Signed off` })
                  : stay.say({ zh: `第 ${dec.round} 轮 · 退回修改`, en: `Round ${dec.round} · Sent back` });
                return { at: dec.at, row: { key: `dec:${dec.id}`, title: dec.reason ? `${label} — ${dec.reason}` : label, mark: dec.kind === "approve" ? "done" as const : "waiting" as const } };
              }),
            ].sort((a, b) => b.at.localeCompare(a.at));
            show(entries.map(one => one.row));
          };
          const stop = follow(stay, () => { void run(); });
          void run();
          return stop;
        },
      },
    },
    choices: () => [],
    nameOf: (_, value, stay) => stay.nameOf(String(value)),
  };
}
