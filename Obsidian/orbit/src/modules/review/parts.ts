import { comments, openThread, threads } from "../../contracts/comment.ts";
import { sends, type PartCode } from "../../contracts/detail.ts";
import { fields } from "../../contracts/editor.ts";
import { personStates, reviewTexts, reviews, type PersonState, type ReviewCheckOutput, type ReviewKey } from "../../contracts/review.ts";
import type { Context, Draw, Stay, Stop } from "../../kernel/index.ts";
import { asWritten, h, list, mount, Native, PersonMark, state, StateMark, Time, type Life, type Words } from "../../ui/index.ts";
import { changesOf, comparedWith } from "./diff.ts";
import { asked, checked, follow } from "./follow.ts";
import type { Reviews } from "./read.ts";
import { canonicalFileKey, reviewsOf } from "./state.ts";
import { remarksOn, type Remark } from "./threads.ts";

type Answer = ReviewCheckOutput["people"][number];
const marks = { waiting: "todo", approved: "done", changed: "in-review", "sent-back": "waiting", left: "canceled" } as const satisfies Record<PersonState, string>;
const words = {
  people: ["审阅人", "Reviewers"], nobody: ["没有请人审阅", "Nobody is asked"], when: ["时间", "When"], who: ["谁", "Who"],
  comments: ["评论", "Comments"], quiet: ["还没有评论", "No comments yet"], open: ["未解决", "Open"], settled: ["已解决", "Resolved"],
} as const satisfies Record<string, Words>;
const when = <T extends { readonly at: string | null }>() => ({ id: "when", name: words.when, width: 104, end: true, draw: ({ at }: T) => at && h(Time, { at }) });
const firstLine = (text: string): string => text.split("\n").find(line => line.trim())?.trim() ?? "";

/** What the dialog of a review shows besides its sentence: what has changed, who has answered what, and the comments written meanwhile. */
export function partsOf(context: Context, reads: Reviews): Readonly<Record<"changes" | "people" | "comments", PartCode>> {
  const remarks = (item: ReviewKey, stay: Stay, show: (all: readonly Remark[]) => void): Stop => follow(stay, async () => {
    const register = await reads.register(), named = stay.get(reviews, item)?.file, file = named && canonicalFileKey(register, named);
    const began = file && reviewsOf(stay, register, file).flatMap(one => [...one.requests, ...one.decisions].map(step => step.at)).toSorted()[0];
    if (!stay.signal.aborted) show(file && began ? remarksOn(stay, register, file, began) : []);
  }, [threads, comments]);

  const changes: Draw = (screen, stay) => {
    mount(screen, stay, ({ life }) => {
      const { item } = screen.input as { item: ReviewKey }, now = checked(stay, life, () => ({ review: item, withText: true }));
      return () => {
        const out = now.value, from = out && comparedWith(out);
        return from ? changesOf(out, [...stay.all(reviewTexts)].some(one => one.version === from)) : null;
      };
    });
  };
  const people: Draw = (screen, stay) => {
    mount(screen, stay, ({ life }) => {
      const { item } = screen.input as { item: ReviewKey }, now = checked(stay, life, () => ({ review: item }));
      const props = {
        label: words.people, place: "review.people", id: (one: Answer) => one.person, name: (one: Answer) => stay.nameOf(one.person), empty: words.nobody, facts: [when<Answer>()],
        title: (one: Answer) => h(PersonMark, { name: stay.nameOf(one.person), kind: one.person === stay.me ? "me" : "person", seal: true, left: one.is === "left" }),
        after: (one: Answer) => { const { zh, en } = personStates[one.is]; return h(StateMark, { state: marks[one.is], label: [zh, en] }); },
        more: (one: Answer) => one.reason && h(Native, { key: one.at ?? "", mount: (element: HTMLElement, own: Life) => { context.use(fields)(own).show(element, { text: one.reason, shape: "short" }); } }),
      };
      return () => list({ ...props, rows: now.value?.people ?? [] });
    });
  };
  const talk: Draw = (screen, stay) => {
    mount(screen, stay, ({ life }) => {
      const { item } = screen.input as { item: ReviewKey }, rows = state<readonly Remark[]>([]), send = sends(stay, screen.pressed);
      life.own(remarks(item, stay, all => { rows.value = all; }));
      const props = {
        label: words.comments, place: "review.comments", id: (one: Remark) => one.thread, name: (one: Remark) => firstLine(one.text), empty: words.quiet, done: (one: Remark) => one.resolved,
        sign: (one: Remark) => h(StateMark, { state: one.resolved ? "done" : "todo", label: one.resolved ? words.settled : words.open, words: "hidden" }),
        facts: [{ id: "who", name: words.who, width: 120, draw: (one: Remark) => asWritten(one.agent ? "Agent" : stay.nameOf(one.person)) }, when<Remark>()],
        onOpen: async (one: Remark) => { await send({ by: openThread, input: { thread: one.thread } }, null); screen.close(); },
      };
      return () => list({ ...props, rows: rows.value });
    });
  };
  return {
    changes: { draw: changes, holds: (item, stay, show) => asked(stay, () => ({ review: item as ReviewKey }), out => { show(out !== null && out.fileState === "here" && comparedWith(out) !== null); }).end },
    people: { draw: people },
    comments: { draw: talk, holds: (item, stay, show) => remarks(item as ReviewKey, stay, all => { show(all.length > 0); }) },
  };
}
