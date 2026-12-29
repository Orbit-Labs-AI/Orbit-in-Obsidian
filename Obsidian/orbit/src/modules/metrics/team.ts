import type { Words } from "../../ui/index.ts";
import type { Widget } from "./widget.ts";
import { daily } from "./widgets/daily.ts";
import { figures } from "./widgets/figures.ts";
import { folders } from "./widgets/folders.ts";
import { keywords } from "./widgets/keywords.ts";
import { members } from "./widgets/members.ts";
import { overview } from "./widgets/overview.ts";
import { score } from "./widgets/score.ts";
import { sources } from "./widgets/sources.ts";
import { collaboration } from "./widgets/together.ts";
import { trend } from "./widgets/trend.ts";
import { year } from "./widgets/year.ts";

export function team(version: string | null, everyone: boolean, label: (person: string) => Words, show: ((person: string) => void) | null, explain: (says: Words) => void): readonly Widget[] {
  return [
    figures.words, figures.notes, figures.tasks, figures.comments, figures.decisions, figures.votes, figures.reviews, figures.agents,
    { ...figures.outside, advanced: true }, figures.bulk, figures.attachments, figures.commits, figures.requests,
    year, overview(version), trend, sources(false), folders(false), ...everyone ? [keywords(false)] : [],
    score(true), ...everyone && show ? [members(label, show)] : [], ...everyone ? [collaboration(label, show, explain)] : [], daily,
  ];
}
