import {
  approveReview, checkReview, reopenReview, reviewStates, reviews, reviseReview,
  type ReviewCheckOutput,
} from "../../contracts/review.ts";
import { openItem, sends } from "../../contracts/detail.ts";
import { registerChanged, registeredFiles } from "../../contracts/document.ts";
import { filesChanged, type Stay } from "../../kernel/index.ts";
import {
  ActionRow, asWritten, Button, h, sentence, state, StateMark, toast, type Child, type From, type Ground, type Life, type Live, type Screens, type Words,
} from "../../ui/index.ts";
import { pair, stateMarkOf, why } from "./page.ts";

/** Mounts the one-row hairline review bar at the top of every open reviewed note. */
export function attachReviewLine(ui: Screens, stay: Stay): () => void {
  if (!ui.noteTop) return () => {};
  const send = sends(stay, ui.pressed);

  return ui.noteTop((notePath: Live<string>, ground: Ground, life: Life) => {
    const info = state<ReviewCheckOutput | null>(null);
    let gen = 0;

    const refresh = () => {
      const path = notePath.peek();
      if (!path) { info.value = null; return; }
      const at = ++gen;
      void stay.call(checkReview, { path }).then(
        ({ out }) => { if (at === gen && !life.ended && !stay.signal.aborted) info.value = out.exists ? out : null; },
        () => { if (at === gen && !life.ended && !stay.signal.aborted) info.value = null; },
      );
    };

    let queued = false;
    const defer = () => {
      if (queued || life.ended || stay.signal.aborted) return;
      queued = true;
      void Promise.resolve().then(() => { queued = false; if (!life.ended && !stay.signal.aborted) refresh(); });
    };
    life.effect(() => { notePath.value; defer(); });
    const stopReviews = stay.live(reviews, {}, defer);
    const stopFiles = stay.live(registeredFiles, {}, defer);
    stay.on(filesChanged, defer);
    stay.on(registerChanged, defer);
    life.own(() => { stopReviews(); stopFiles(); });

    const run = async (work: () => PromiseLike<unknown>, ok?: Words) => {
      try {
        await work();
        if (ok) toast(ground, { key: `review-line:${notePath.peek()}`, text: ok });
        refresh();
      } catch (err) {
        toast(ground, { key: "review-line:err", text: why(err), tone: "crit" });
      }
    };

    return (): Child => {
      const row = info.value;
      if (!row || !row.exists || !row.review || !row.state || row.state === "withdrawn") return null;
      const reviewKey = row.review;
      const openDetail = ({ event }: From) => run(() => send({ by: openItem, input: { item: reviewKey } }, event));
      const approve = ({ event }: From) => run(
        () => send({
          by: approveReview,
          input: { review: reviewKey, ...(row.currentVersion ? { version: row.currentVersion } : {}) },
        }, event),
        ["已通过当前版本", "Approved this version"],
      );
      const markRevised = ({ event }: From) => run(
        () => send({ by: reviseReview, input: { review: reviewKey } }, event),
        ["已标为修改完成", "Marked as revised"],
      );
      const reopen = ({ event }: From) => run(
        () => send({ by: reopenReview, input: { review: reviewKey } }, event),
        ["已重新打开审阅", "Review reopened"],
      );

      const noteLine = row.others.length > 0
        ? (["另一台设备也有结论", "Another device also decided"] as Words)
        : row.state === "sent-back" && row.reason
          ? asWritten(row.reason)
          : null;

      return h(ActionRow, {
        label: ["审阅状态", "Review status"],
        end: [
          (row.state === "waiting" || row.state === "revised") && [
            h(Button, { key: "ok", tone: "main", icon: "check", label: ["通过", "Approve"], onPress: approve }),
            h(Button, { key: "back", icon: "undo-2", label: ["退回修改", "Send back"], onPress: openDetail }),
          ],
          row.state === "changed" && [
            h(Button, { key: "cmp", icon: "git-compare-arrows", label: ["查看修改", "View changes"], onPress: openDetail }),
            h(Button, { key: "ok2", tone: "main", icon: "check", label: ["再次通过", "Approve again"], onPress: approve }),
          ],
          row.state === "sent-back" && [
            h(Button, { key: "rev", icon: "refresh-cw", label: ["标为已修改", "Mark revised"], onPress: markRevised }),
            h(Button, { key: "ok", icon: "check", label: ["通过", "Approve"], onPress: approve }),
          ],
          row.state === "approved" && h(Button, { key: "reopen", icon: "rotate-ccw", label: ["重新打开", "Reopen"], onPress: reopen }),
          h(Button, { key: "detail", label: ["详情", "Details"], onPress: openDetail }),
        ],
      },
        h(StateMark, { state: stateMarkOf(row.state), label: pair(reviewStates[row.state]) }),
        noteLine && sentence(["{note}", "{note}"], { note: noteLine }, "side"));
    };
  });
}
