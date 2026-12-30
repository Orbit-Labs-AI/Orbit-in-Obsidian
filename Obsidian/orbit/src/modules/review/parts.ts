import { comments, openThread, threads } from "../../contracts/comment.ts";
import { sends, type PartCode } from "../../contracts/detail.ts";
import { fields } from "../../contracts/editor.ts";
import { personStates, reviews, type PersonState, type ReviewCheckOutput, type ReviewKey } from "../../contracts/review.ts";
import type { Context, Draw, Name, Stay, Stop } from "../../kernel/index.ts";
import { asWritten, h, list, mount, Native, PersonMark, state, StateMark, Time, type Life, type Words } from "../../ui/index.ts";
import { changesOf, comparedWith } from "./diff.ts";
import { asked, checked, follow } from "./follow.ts";
import type { Names } from "./names.ts";
import type { Reviews } from "./read.ts";
import { canonicalFileKey, reviewsOf } from "./state.ts";
import { remarksOn, type Remark } from "./threads.ts";

type Answer = ReviewCheckOutput["people"][number];
const marks = { waiting: "todo", approved: "done", changed: "in-review", "sent-back": "waiting", left: "canceled" } as const satisfies Record<PersonState, string>;
const words = {
  people: ["审阅人", "Reviewers"], nobody: ["尚未指定审阅人", "No reviewers assigned"], when: ["时间", "When"], who: ["谁", "Who"],
  comments: ["评论", "Comments"], quiet: ["还没有评论", "No comments yet"], open: ["未解决", "Open"], settled: ["已解决", "Resolved"],
} as const satisfies Record<string, Words>;
const when = <T extends { readonly at: string | null }>() => ({ id: "when", name: words.when, width: 104, end: true, draw: ({ at }: T) => at && h(Time, { at }) });
const firstLine = (text: string): string => text.split("\n").find(line => line.trim())?.trim() ?? "";

const counts = {
  approved: { zh: "人已通过", en: "approved" }, "sent-back": { zh: "人要求修改", en: "requested changes" }, changed: { zh: "人通过的是之前的版本", en: "approved an earlier version" },
  waiting: { zh: "人还没有答复", en: "still to answer" }, left: { zh: "人已离开团队", en: "left the team" },
} as const satisfies Record<PersonState, Name>;
/** How the answers stand, on the one line that opens them. */
export function answersOf({ people, enough }: Pick<ReviewCheckOutput, "people" | "enough">): Name {
  const each = (Object.keys(counts) as PersonState[]).map(is => ({ n: people.filter(one => one.is === is).length, says: counts[is] })).filter(({ n }) => n > 0), every = enough === "every" && people.length > 1;
  return { zh: [...each.map(({ n, says }) => `${n} ${says.zh}`), ...every ? ["每个人都要通过"] : []].join("，"), en: [...each.map(({ n, says }) => `${n} ${says.en}`), ...every ? ["everybody has to approve"] : []].join(", ") };
}
export function talkOf(all: readonly Pick<Remark, "resolved">[]): Name {
  const settled = all.filter(one => one.resolved).length, open = all.length - settled;
  const threads = (open || settled) === 1 ? "thread" : "threads";
  return open ? { zh: `${open} 段讨论未解决${settled ? `，${settled} 段已解决` : ""}`, en: `${open} open ${threads}${settled ? `, ${settled} resolved` : ""}` } : { zh: `${settled} 段讨论已解决`, en: `${settled} resolved ${threads}` };
}

/** What the dialog of a review shows besides its sentence: what has changed, who has answered what, and the comments written meanwhile. */
export function partsOf(context: Context, reads: Reviews, names: Names): Readonly<Record<"changes" | "people" | "comments", PartCode>> {
  const remarks = (item: ReviewKey, stay: Stay, show: (all: readonly Remark[]) => void): Stop => follow(stay, async () => {
    const register = await reads.register(), named = stay.get(reviews, item)?.file, file = named && canonicalFileKey(register, named, stay);
    const began = file && reviewsOf(stay, register, file).flatMap(one => [...one.requests, ...one.decisions].map(step => step.at)).toSorted()[0];
    if (!stay.signal.aborted) show(file && began ? remarksOn(stay, register, file, began, { workspace: context.workspace.kind, identity: reads.identity }) : []);
  }, [threads, comments]);

  const changes: Draw = (screen, stay) => {
    mount(screen, stay, ({ life }) => {
      const { item } = screen.input as { item: ReviewKey }, now = checked(reads.versions, stay, life, () => ({ review: item, withText: true }));
      return () => {
        const out = now.value, from = out && comparedWith(out);
        return from ? changesOf(out, out?.tooLong === true) : null;
      };
    });
  };
  const people: Draw = (screen, stay) => {
    mount(screen, stay, ({ life }) => {
      const { item } = screen.input as { item: ReviewKey }, now = checked(reads.versions, stay, life, () => ({ review: item }));
      const props = {
        label: words.people, place: "review.people", id: (one: Answer) => one.person, name: (one: Answer) => stay.say(names.of(one.person)), empty: words.nobody, facts: [when<Answer>()],
        title: (one: Answer) => h(PersonMark, { name: stay.say(names.of(one.person)), kind: one.person === stay.me ? "me" : "person", seal: true, left: one.is === "left" }),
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
        facts: [{ id: "who", name: words.who, width: 120, draw: (one: Remark) => asWritten(stay.say(names.of(one.person, one.agent))) }, when<Remark>()],
        onOpen: async (one: Remark) => { await send({ by: openThread, input: { thread: one.thread } }, null); screen.close(); },
      };
      return () => list({ ...props, rows: rows.value });
    });
  };
  return {
    changes: { draw: changes, says: (item, stay, show) => asked(reads.versions, stay, () => ({ review: item as ReviewKey }), out => { show(!out || out.fileState !== "here" || !comparedWith(out) ? null : out.answered ? { zh: "自你上次审阅", en: "since you reviewed it" } : { zh: "自通过之后", en: "since it was approved" }); }).end },
    people: { draw: people, says: (item, stay, show) => asked(reads.versions, stay, () => ({ review: item as ReviewKey }), out => {
      if (!out?.people.length) { show(null, null); return; }
      const approved = out.people.filter(one => one.is === "approved").length;
      show(answersOf(out), `${approved}/${out.people.length}`);
    }).end },
    comments: { draw: talk, says: (item, stay, show) => remarks(item as ReviewKey, stay, all => { show(all.length ? talkOf(all) : null, all.length || null); }) },
  };
}
