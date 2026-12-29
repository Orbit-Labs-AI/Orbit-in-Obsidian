import { decisions, type DecisionKey } from "../../contracts/decision.ts";
import { personOfLogin } from "../../contracts/identity.ts";
import type { By, Look } from "../../kernel/index.ts";
import { authorOf } from "../../shared/author.ts";
import { folderKey } from "../../shared/home.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { minimalChange, type MarkdownTree } from "../../shared/markdown/tree.ts";
import { readYaml } from "../../shared/markdown/yaml.ts";
import { banner } from "../../shared/merge/old/review.ts";
import { decisionKey, oldDecisionKey } from "../../shared/decision-key.ts";
import type { People } from "./judge.ts";

export const uncertain: People = { owner: null, authors: [], unclear: true };
const login = (value: unknown) => typeof value === "string" ? value.trim().replace(/^@/, "") : "";
const names = (value: unknown) => (Array.isArray(value) ? value : [value]).map(login).filter(Boolean);
const isActor = (name: string, actor: string) => !!name && (actor.startsWith("gh-") ? personOfLogin(name) === actor : name === actor);

function fields(tree: MarkdownTree) {
  const span = tree.properties?.body;
  return span ? readYaml(tree.text.slice(span.from, span.to)).values : {};
}

export function peopleBefore(text: string): People {
  const fm = fields(parse(text));
  if (!fm || "Owner" in fm && "orbit_owner" in fm) return uncertain;
  const value = "Owner" in fm ? fm.Owner : fm.orbit_owner, owner = login(value);
  return { owner: owner ? personOfLogin(owner) : null, unclear: value !== undefined && !owner, authors: names(fm.Author ?? fm.orbit_author).map(personOfLogin) };
}

export function ownsVote(look: Pick<Look, "get" | "deleted">, by: By) {
  return (key: DecisionKey, adding: boolean) => {
    const row = look.get(decisions, key) ?? (!adding && look.deleted(decisions, key));
    if (!row || row.$.private || row.$.open.length || adding && row.archived) return false;
    const writer = authorOf(row.$.made);
    return !!writer && writer.person === by.person && (!by.agent || by.agent.id === writer.agent?.id);
  };
}

type Owns = ReturnType<typeof ownsVote>;

export function voteOnly(text: string, owns: Owns, adding = true) {
  const modern = /^[\r\n]*```orbit\r?\ndecision:[ \t]*\r?\nid:[ \t]*(decision:[\w.-]+)\r?\n```[ \t]*[\r\n]*$/.exec(text);
  const old = /^[\r\n]*```orbit-(?:decision|choice)[ \t]*\r?\n([^\r\n]+)\r?\n```[ \t]*[\r\n]*$/.exec(text);
  const id = modern ? decisionKey(modern[1]) : old && oldDecisionKey(old[1]!, true);
  return !!id && owns(id, adding);
}

export function voteChange(before: string, after: string, owns: Owns) {
  if (before.length === after.length) return false;
  const adding = before.length < after.length, larger = adding ? after : before, less = adding ? before : after;
  const { from, to, insert } = minimalChange(less, larger);
  if (from !== to || !voteOnly(insert, owns, adding)) return false;
  const offset = from + insert.indexOf("```");
  const tree = parse(larger), block = tree.blockAt(offset);
  if (block?.kind !== "code" || !block.closed) return false;
  const at = tree.locate(block);
  return !at.parent && at.from === offset && at.to <= from + insert.length;
}

function resend(before: string, after: string, tree: MarkdownTree, actor: string) {
  const prior = fields(tree);
  if (!prior || !tree.properties || !actor) return false;
  const senders = names(prior.orbit_notify_senders);
  if (!senders.includes("all") && ![...names(prior.Author ?? prior.orbit_author), login(prior.Owner ?? prior.orbit_owner), ...senders].some(name => isActor(name, actor))) return false;
  const last = prior.orbit_notify_round ?? 0;
  if (typeof last !== "number" || !Number.isSafeInteger(last) || last < 0 || !Number.isSafeInteger(last + 1)) return false;
  const match = /^orbit_notify_round: (0|[1-9]\d*)\r?$/m.exec(before);
  if (match && match.index < tree.properties.to && Number(match[1]) === last) {
    const start = match.index + "orbit_notify_round: ".length;
    return after === before.slice(0, start) + (last + 1) + before.slice(start + match[1]!.length);
  }
  if ("orbit_notify_round" in prior) return false;
  const { from, to, insert } = minimalChange(before, after);
  return from === to && from >= tree.properties.body.from && from <= tree.properties.body.to &&
    /^orbit_notify_round: 1\r?\n$/.test(insert) && fields(parse(after))?.orbit_notify_round === 1;
}

function review(before: string, after: string, tree: MarkdownTree, actor: string) {
  const prior = fields(tree);
  if (!prior || !tree.properties) return false;
  const reviewers = names(prior.Reviewer ?? prior.orbit_reviewers);
  const old = banner(before, tree, reviewers), next = parse(after);
  if (!old || !next.properties) return false;
  const step = banner(after, next, reviewers);
  if (!step || step.key !== old.key || step.at !== old.at) return false;
  if (step.verdict) {
    if (old.verdict || !reviewers.some(name => isActor(name, actor) && step.line.endsWith("· " + name + (step.no ? " 要求修改" : " 已审阅通过")))) return false;
  } else if (!old.no || !step.line.startsWith("> [!info|") || !names(prior.Author ?? prior.orbit_author).some(name => isActor(name, actor))) return false;
  const start = tree.properties.to + 1 + old.at;
  return before.slice(0, start) + step.line + before.slice(start + old.line.length) === after;
}

function linked(before: string, after: string, tree: MarkdownTree, moves: ReadonlyMap<string, string>) {
  if (!moves.size) return false;
  let start = 0, result = "";
  for (const block of tree.blocks()) for (const link of tree.inline(block)) {
    if (link.from < start || link.kind !== "wikilink" && link.kind !== "link") continue;
    const raw = link.kind === "wikilink" ? link.target : link.address.split("#")[0]!;
    const target = moves.get(folderKey(raw)) ?? (!/\.md$/i.test(raw) ? moves.get(folderKey(raw + ".md"))?.replace(/\.md$/i, "") : undefined);
    if (!target || /[()[\]\n\r#|]/.test(target)) continue;
    const text = before.slice(link.from, link.to);
    const at = link.kind === "wikilink" ? text.indexOf("[[") + 2 : text.lastIndexOf("](") + 2;
    if (at < 2 || !text.startsWith(raw, at)) continue;
    result += before.slice(start, link.from + at) + target;
    start = link.from + at + raw.length;
  }
  return start > 0 && result + before.slice(start) === after;
}

export function excepted(before: string, after: string, actor: string, owns: Owns, moves: ReadonlyMap<string, string>) {
  if (before === after || before.includes("\0") || after.includes("\0")) return false;
  if (voteChange(before, after, owns)) return true;
  const tree = parse(before);
  return resend(before, after, tree, actor) || review(before, after, tree, actor) || linked(before, after, tree, moves);
}
