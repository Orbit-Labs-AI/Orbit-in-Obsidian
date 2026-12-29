import { daily } from "./widgets/daily.ts";
import { figures } from "./widgets/figures.ts";
import { overview } from "./widgets/overview.ts";
import { trend } from "./widgets/trend.ts";
import { year } from "./widgets/year.ts";
import type { Widget } from "./widget.ts";

/** What a person sees of his own numbers, in this order. A team's page has a list of its own, so nothing about others can slip in here. */
export const alone = (version: string | null): readonly Widget[] => [
  figures.words, figures.notes, figures.tasks, figures.comments, figures.decisions, figures.reviews, figures.agents, figures.outside, figures.changes, figures.bulk, figures.attachments, figures.commits, figures.requests,
  year, overview(version), trend, daily,
];
