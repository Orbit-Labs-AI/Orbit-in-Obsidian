import { AlertBar, asWritten, Disclosure, h, sentence, type Child, type Words } from "../../ui/index.ts";

export interface ReviewDiffProps {
  readonly before: string;
  readonly after: string;
  readonly names?: { readonly before: Words; readonly after: Words };
}

const follows: Words = [
  "差异对比视图即将接入，可先展开查看通过时的快照或当前全文。",
  "Side-by-side comparison follows. Expand below to inspect the signed-off version or the current text.",
];
const defaultNames = {
  before: ["通过时的版本", "Signed-off version"] as Words,
  after: ["当前版本", "Current version"] as Words,
};

/**
 * Door to ui's Diff component: h(Diff, { before, after, names }) once ui-diff-simple lands on core/noon.
 * Draws no diff of its own; presents one calm sentence and both whole texts to inspect.
 */
export function reviewDiff({ before, after, names = defaultNames }: ReviewDiffProps): Child {
  return [
    h(AlertBar, { key: "diff-door", tone: "ink", text: follows }),
    h(Disclosure, { key: "diff-before", title: names.before, place: "review.diff.before" },
      sentence(["{text}", "{text}"], { text: asWritten(before) }, "side")),
    h(Disclosure, { key: "diff-after", title: names.after, place: "review.diff.after" },
      sentence(["{text}", "{text}"], { text: asWritten(after) }, "side")),
  ];
}
