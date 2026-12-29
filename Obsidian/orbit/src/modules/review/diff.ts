import { Diff, h, type Child, type Words } from "../../ui/index.ts";

export interface ReviewDiffProps {
  readonly before: string;
  readonly after: string;
  readonly names?: { readonly before: Words; readonly after: Words };
}

const defaultNames = {
  before: ["上次审阅的版本", "Version you reviewed"] as Words,
  after: ["当前版本", "Current version"] as Words,
};

export function reviewDiff({ before, after, names = defaultNames }: ReviewDiffProps): Child {
  return h(Diff, { before, after, names });
}
