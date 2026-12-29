import type { BlockPart, ChartPart, Here, ListPart, Shown, VotePart } from "../../contracts/component.ts";
import { paper, say, sentence } from "./say.ts";

/** Text of others stays text: nothing in it becomes a mark, a link, a tag or a template. */
const plain = (text: string): string => text
  .replace(/\s*[\r\n\u2028\u2029]+\s*/g, " ")
  .replace(/[\\`*[\]<#|$^]|={2,}|~{2,}|%{2,}|\{{2,}|(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, marks => marks.replace(/./g, "\\$&"))
  .replace(/&(?=#?\w+;)/g, "\\&")
  .replace(/^(\s*)(?:([-+>])|(\d+)([.)]))(?=\s|$)/, "$1$3\\$2$4")
  .replace(/\b(https?|ftp|file|mailto|obsidian|javascript|data):/giu, "$1\\:")
  .replace(/\b(www)\./giu, "$1\\.");
const strong = (text: string): string => `**${plain(text)}**`;

type Row = readonly string[];
function tableOf(head: Row, rows: readonly Row[], numbersFrom = Infinity): string {
  const line = (cells: Row): string => `| ${cells.join(" | ")} |`;
  return [line(head.map(plain)), line(head.map((_, at) => at < numbersFrom ? "---" : "---:")), ...rows.map(line)].join("\n");
}

function listOf({ head, facts, statusSaid, groups, more }: ListPart, here: Here): readonly string[] {
  const heads = [head, ...(statusSaid ? [] : [say(here, "Status", "状态")]), ...facts];
  const tables = groups.flatMap(({ name, count, rows }) => [
    ...(name === null ? [] : [plain(say(here, `${name} (${count})`, `${name}（${count}）`))]),
    tableOf(heads, rows.map(row => [
      "↳ ".repeat(row.level) + plain(row.text),
      ...(statusSaid ? [] : [row.context ? "" : plain(row.status)]),
      ...row.facts.map(fact => row.context ? "" : plain(paper(fact.text))),
    ])),
  ]);
  return more ? [...tables, say(here, `And ${more.count} more`, `还有 ${more.count} 项`)] : tables;
}

const MOST_READ = 60;
/** A chart is its sentence and its values. What nobody would read to the end is named by its number. */
function chartOf({ across, series, unit }: ChartPart, says: string, here: Here): readonly string[] {
  const rows = across.map((name, at) => [plain(name), ...series.map(({ values }) => String(values[at] ?? "–"))]), left = rows.length - MOST_READ;
  const head = ["", ...series.map(({ name }) => unit ? say(here, `${name} (${unit})`, `${name}（${unit}）`) : name)];
  return [plain(says), tableOf(head, rows.slice(0, MOST_READ), 1), ...(left > 0 ? [say(here, left === 1 ? "and 1 more row" : `and ${left} more rows`, `另有 ${left} 行`)] : [])];
}

function voteOf({ question, votes, tallyShown, archivedNote, options, state, facts }: VotePart, here: Here): readonly string[] {
  const colon = say(here, ": ", "：");
  const stateLine = `${say(here, "State", "状态")}${colon}${strong(paper(state.text))}`;
  if (archivedNote || !options.length) {
    return [strong(question), stateLine, ...(facts.length ? [`*${plain(sentence(facts.map(paper), here))}*`] : [])];
  }
  const showVotes = votes && tallyShown !== false;
  const head = [say(here, "Option", "选项"), ...(showVotes ? [say(here, "Votes", "票数")] : [])];
  const rows = options.map(one => [plain(one.won ? say(here, `${one.text} (chosen)`, `${one.text}（选中）`) : one.text), ...(showVotes ? [String(one.votes)] : [])]);
  return [strong(question), tableOf(head, rows, 1), stateLine, ...(facts.length ? [`*${plain(sentence(facts.map(paper), here))}*`] : [])];
}

function stillPart(part: BlockPart, says: string, here: Here): readonly string[] {
  switch (part.part) {
    case "list": return listOf(part, here);
    case "chart": return chartOf(part, says, here);
    case "vote": return voteOf(part, here);
    case "outline": return [part.items.map(({ level, text }) => `${"  ".repeat(level)}- ${plain(text)}`).join("\n")];
    case "numbers": return [part.items.map(({ label, value, goal, change }) => {
      const aside = [goal?.says, change].filter(Boolean).join(say(here, ", ", "，"));
      return `- ${plain(paper(label))}${say(here, ": ", "：")}${strong(paper(value))}${aside && say(here, ` (${plain(aside)})`, `（${plain(aside)}）`)}`;
    }).join("\n")];
    case "button": case "form": return [];
  }
}

/** What a block shows, as plain Markdown that somebody understands in ten years: with the state of each item, the values behind a picture and the day on which all this was so. Controls have no still form. */
export function still({ title, says, parts, notes = [], empty, alive }: Shown, here: Here): string {
  const body = empty ? [plain(empty)] : parts.flatMap(part => stillPart(part, says, here));
  if (!body.length) return "";
  const last = [...notes.map(paper), ...(alive ? [say(here, `As of ${here.today}`, `${here.today} 的状态`)] : [])];
  return [...(title ? [strong(title)] : []), ...body, ...(last.length ? [`*${plain(sentence(last, here))}*`] : [])].join("\n\n");
}
