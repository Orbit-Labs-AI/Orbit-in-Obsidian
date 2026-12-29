import { commentModule, comments, projectThread, threads, type ThreadKey } from "../../contracts/comment.ts";
import { decisionFields, decisionModule, decisions, standing, type Decision, type DecisionKey } from "../../contracts/decision.ts";
import { decisionHistory, decisionHistoryKinds } from "../../contracts/decision-history.ts";
import type { PartCode } from "../../contracts/detail.ts";
import { identityReads, type IdentityReads } from "../../contracts/identity.ts";
import { Refusal, type Context, type Eye, type FieldOf, type Implementation, type Of, type Stamp } from "../../kernel/index.ts";
import { authorLabel, authorOf, nameAuthor, writtenAt } from "../../shared/author.ts";
import { watchPoint } from "../../shared/points.ts";
import { asWritten, FailedState, h, LoadingState, mount, pair, sentence, state, type Words } from "../../ui/index.ts";
import { atClock } from "../../ui/parts/time/said.ts";
import type { People } from "./people.ts";
import { personOf, poll, type Who } from "./poll.ts";
import { answer, links, stateOf } from "./read.ts";

type HistoryOut = Of<typeof decisionHistory.output>;
type Entry = HistoryOut["entries"][number];
type Kind = Entry["kind"];

const EXTENSION_STEP_MS = 3 * 86_400_000;
const TRACKED_FIELDS: readonly (FieldOf<typeof decisions> & keyof typeof decisionFields)[] = [
  "question", "options", "points", "background", "closes", "again", "priority", "related", "follows", "replaces",
];

const KIND_ORDER: Record<Kind, number> = {
  created: 0,
  started: 1,
  changed: 2,
  reworded: 3,
  vote: 4,
  withdrawn: 5,
  comment: 6,
  extended: 7,
  ended: 8,
  tie: 9,
  unanswered: 10,
  outcome: 11,
  objection: 12,
  applied: 13,
  archived: 14,
  deleted: 15,
};

const cut = (text: string, most: number) => text.length <= most ? text : text.slice(0, most - 1) + "…";

function personName(
  context: Context,
  eye: Eye,
  identity: IdentityReads | undefined,
  person: string | null,
  agent: string | null,
  stamp?: Stamp | null,
): string {
  if (!stamp && !person) return "";
  const [zh, en] = authorLabel(nameAuthor(stamp ?? (person ? { person, agent } : null), {
    me: eye.by.person,
    workspace: context.workspace.kind,
    device: context.device,
    identity,
    nameOf: id => eye.nameOf(id),
  }));
  return context.say({ zh, en });
}

function byOf(
  context: Context,
  eye: Eye,
  identity: IdentityReads | undefined,
  stamp: Stamp | null | undefined,
  fallbackPerson?: string | null,
  resolve?: Who,
): Entry["by"] {
  const author = authorOf(stamp);
  const resolved = context.workspace.kind === "team" && author ? (personOf(stamp, resolve) || null) : (author?.person ?? null);
  const person = resolved ?? fallbackPerson ?? null;
  const agent = author?.agent?.id ?? null;
  return { person, agent, name: personName(context, eye, identity, person, agent, author ? stamp : undefined) };
}

function optionText(row: Decision, ids: readonly string[], labels?: readonly string[], words?: string | null): string {
  const parts = ids.map((id, i) => row.options.find(one => one.id === id)?.words ?? labels?.[i] ?? id);
  if (words) parts.push(words);
  return parts.filter(Boolean).join(", ");
}

export function readHistory(context: Context, resolve?: Who): Pick<Implementation<typeof decisionModule>["operations"], "decisionHistory"> {
  const team = context.workspace.kind === "team";
  let identity: IdentityReads | undefined;
  context.defer(watchPoint(context, identityReads, code => { identity = code; }).dispose);
  const whoFn: Who = resolve ?? ((id, written) => identity?.who(id, written) ?? null);
  return {
    async decisionHistory({ decision }, eye): Promise<HistoryOut> {
      const alive = eye.get(decisions, decision);
      const gone = alive ? undefined : eye.deleted(decisions, decision);
      const row = alive ?? gone;
      if (!row) throw new Refusal("missing", decisionHistory.refuses!.missing!);

      const scope = row.$.private ? undefined : "shared" as const;
      const replacedBy = links(eye.all(decisions, scope)).get(decision) ?? [];
      const current = team ? poll(row, eye, context.now(), whoFn) : null;
      const stateNow = replacedBy.length ? "replaced" : current?.state ?? stateOf(row, false);
      const entries: Entry[] = [];
      const say = (zh: string, en: string) => cut(context.say({ zh, en }), 1_000);
      const who = (stamp: Stamp | null | undefined, fallbackPerson?: string | null) => byOf(context, eye, identity, stamp, fallbackPerson, whoFn);
      const label = (person: string | null) => personName(context, eye, identity, person, null);

      const made = row.$.made;
      entries.push({
        id: `created:${made.act}`,
        kind: "created",
        at: writtenAt(made),
        by: who(made),
        rule: false,
        summary: say(`提出问题：${row.question}`, `Created: ${row.question}`),
      });

      const askedStamp = row.asked ? eye.wrote(decisions, decision, "asked") ?? made : null;
      if (team && row.asked) {
        entries.push({
          id: `started:${askedStamp?.act ?? row.asked}`,
          kind: "started",
          at: row.asked,
          by: who(askedStamp),
          rule: false,
          summary: row.closes
            ? say(`开始投票，截止时间：${row.closes}`, `Started voting, closes ${row.closes}`)
            : say("开始投票", "Started voting"),
        });
      }

      const byAct = new Map<string, { stamp: Stamp; fields: string[] }>();
      for (const field of TRACKED_FIELDS) {
        const stamp = eye.wrote(decisions, decision, field);
        if (!stamp || stamp.act === made.act || (askedStamp && stamp.act === askedStamp.act)) continue;
        const fieldLabel = context.say(decisionFields[field]);
        const bucket = byAct.get(stamp.act);
        if (bucket) bucket.fields.push(fieldLabel);
        else byAct.set(stamp.act, { stamp, fields: [fieldLabel] });
      }
      for (const [act, { stamp, fields }] of byAct) {
        const joinedZh = fields.join("、");
        const joinedEn = fields.join(", ");
        entries.push({
          id: `changed:${act}`,
          kind: "changed",
          at: writtenAt(stamp),
          by: who(stamp),
          rule: false,
          summary: say(`修改了${joinedZh}`, `Updated ${joinedEn}`),
        });
      }

      for (const [index, corr] of row.same.entries()) {
        const parts: string[] = [];
        if (corr.question) parts.push(`${corr.question.was} -> ${corr.question.now}`);
        for (const opt of corr.options ?? []) parts.push(`${opt.was} -> ${opt.now}`);
        const corrStamp = eye.wrote(decisions, decision, "same", `${corr.from}>${corr.to}`) ?? eye.wrote(decisions, decision, "question");
        entries.push({
          id: `reworded:${index}:${corr.to}`,
          kind: "reworded",
          at: writtenAt(corrStamp),
          by: who(corrStamp),
          rule: false,
          summary: parts.length
            ? say(`更正措辞：${parts.join("；")}`, `Corrected wording: ${parts.join("; ")}`)
            : say("更正了措辞", "Corrected wording"),
        });
      }

      for (const [voter, casts] of Object.entries(row.ballots)) {
        const stamp = eye.wrote(decisions, decision, "ballots", voter);
        const by = who(stamp, voter);
        for (const [index, cast] of casts.entries()) {
          const withdrawn = !cast.options.length && !cast.words;
          const chosen = optionText(row, cast.options, cast.labels, cast.words);
          entries.push({
            id: `ballot:${voter}:${index}`,
            kind: withdrawn ? "withdrawn" : "vote",
            at: cast.at,
            by,
            rule: false,
            summary: withdrawn
              ? say("撤回了选票", "Withdrew vote")
              : index > 0
                ? say(`改投：${chosen}`, `Changed vote to: ${chosen}`)
                : say(`投票：${chosen}`, `Voted: ${chosen}`),
          });
        }
      }

      for (const [voter, objection] of Object.entries(row.objections)) {
        if (!objection.words.trim()) continue;
        const stamp = eye.wrote(decisions, decision, "objections", voter);
        entries.push({
          id: `objection:${voter}`,
          kind: "objection",
          at: writtenAt(stamp),
          by: who(stamp, voter),
          rule: false,
          summary: say(`提出异议：${objection.words}`, `Raised an objection: ${objection.words}`),
        });
      }

      if (context.isOn(commentModule)) {
        const threadRows = [...eye.all(threads, scope)].filter(thread => thread.on === decision);
        if (threadRows.length) {
          const byThread = Map.groupBy([...eye.all(comments, scope)], comment => comment.thread as ThreadKey);
          for (const thread of threadRows) {
            const { visible } = projectThread(eye, thread, byThread.get(thread.thread) ?? []);
            for (const comment of visible) {
              entries.push({
                id: `comment:${comment.comment}`,
                kind: "comment",
                at: writtenAt(comment.$.made),
                by: who(comment.$.made),
                rule: false,
                summary: cut(comment.said.text.replace(/\s+/g, " ").trim(), 200),
              });
            }
          }
        }
      }

      if (team && current) {
        const firstClose = row.closes ? Date.parse(row.closes) : NaN;
        if (Number.isFinite(firstClose) && current.count.extensions > 0) {
          const steps = Math.min(current.count.extensions, 3);
          for (let i = 0; i < steps; i++) {
            const atMs = firstClose + i * EXTENSION_STEP_MS;
            const untilIso = new Date(atMs + EXTENSION_STEP_MS).toISOString();
            entries.push({
              id: `extended:${i + 1}`,
              kind: "extended",
              at: new Date(atMs).toISOString(),
              by: { person: null, agent: null, name: "" },
              rule: true,
              summary: say(
                `投票人数不足，按规则自动延长 3 天至 ${untilIso}`,
                `Too few votes; automatically extended by 3 days until ${untilIso}`,
              ),
            });
          }
        }

        const closesMs = current.closes ? Date.parse(current.closes) : NaN;
        if (Number.isFinite(closesMs) && closesMs <= context.now() && current.state !== "draft" && current.state !== "open") {
          entries.push({
            id: `ended:${current.closes}`,
            kind: "ended",
            at: current.closes,
            by: { person: null, agent: null, name: "" },
            rule: true,
            summary: say("投票到达截止时间", "Voting reached its deadline"),
          });
        }

        if (current.state === "tie") {
          const tiedLabels = (current.count.result.tied ?? []).map(id => row.options.find(one => one.id === id)?.words ?? id);
          const breaker = label(current.tieBreaker) || current.tieBreaker;
          entries.push({
            id: `tie:${current.closes ?? "now"}`,
            kind: "tie",
            at: current.closes,
            by: { person: null, agent: null, name: "" },
            rule: true,
            summary: say(
              `平票（${tiedLabels.join("、")}），等待 ${breaker} 拍板`,
              `Tied (${tiedLabels.join(", ")}); waiting for ${breaker} to break the tie`,
            ),
          });
        } else if (current.state === "unanswered") {
          const owner = label(current.owner) || current.owner;
          entries.push({
            id: `unanswered:${current.closes ?? "now"}`,
            kind: "unanswered",
            at: current.closes,
            by: { person: null, agent: null, name: "" },
            rule: true,
            summary: say(
              `未得出结果，等待 ${owner} 决定`,
              `No winning outcome; waiting for ${owner} to decide`,
            ),
          });
        } else if (current.outcome && current.count.decidedBy === "votes") {
          const winners = answer(row, current.outcome).join(context.say({ zh: "、", en: ", " }));
          entries.push({
            id: `vote-outcome:${current.closes ?? "now"}`,
            kind: "outcome",
            at: current.closes,
            by: { person: null, agent: null, name: "" },
            rule: true,
            summary: say(`投票得出结果：${winners}`, `Decided by votes: ${winners}`),
          });
        }
      }

      if (row.outcome) {
        const stamp = eye.wrote(decisions, decision, "outcome");
        const winners = answer(row, row.outcome).join(context.say({ zh: "、", en: ", " }));
        const prep = row.outcome.preparedBy?.agent;
        const prior = !standing(row);
        const summary = row.outcome.tie
          ? say(`拍板决定：${winners}`, `Broke the tie: ${winners}`)
          : prior
            ? say(`先前决定：${winners}`, `Earlier decision: ${winners}`)
            : prep
              ? say(`作出决定：${winners}（由 ${prep} 拟好建议）`, `Decided: ${winners} (prepared by ${prep})`)
              : say(`作出决定：${winners}`, `Decided: ${winners}`);
        entries.push({
          id: `outcome:${stamp?.act ?? "set"}`,
          kind: "outcome",
          at: writtenAt(stamp),
          by: who(stamp),
          rule: false,
          summary,
        });
      }

      if (row.applied) {
        const stamp = eye.wrote(decisions, decision, "applied");
        entries.push({
          id: `applied:${stamp?.act ?? row.applied}`,
          kind: "applied",
          at: writtenAt(stamp),
          by: who(stamp),
          rule: false,
          summary: say("已落实决策结果", "Carried out the outcome"),
        });
      }

      if (row.archived) {
        const stamp = eye.wrote(decisions, decision, "archived");
        entries.push({
          id: `archived:${stamp?.act ?? "yes"}`,
          kind: "archived",
          at: writtenAt(stamp),
          by: who(stamp),
          rule: false,
          summary: say("已归档决策", "Archived the decision"),
        });
      }

      if (gone) {
        entries.push({
          id: `deleted:${row.$.last.act}`,
          kind: "deleted",
          at: writtenAt(row.$.last),
          by: who(row.$.last),
          rule: false,
          summary: say("已删除决策", "Deleted the decision"),
        });
      }

      entries.sort((a, b) => {
        const atCmp = (a.at ?? "").localeCompare(b.at ?? "");
        if (atCmp !== 0) return atCmp;
        const kindCmp = KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
        if (kindCmp !== 0) return kindCmp;
        return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
      });

      return {
        decision,
        question: row.question,
        state: stateNow,
        archived: row.archived,
        entries: entries.slice(0, 500),
      };
    },
  };
}

export function historyPart(context: Context, people: People): PartCode {
  return {
    says(item, stay, show) {
      const stop = stay.answer(decisionHistory, { decision: item as DecisionKey }, out => {
        const n = out.entries.length;
        show({ zh: `${n} 条历史记录`, en: n === 1 ? "1 history entry" : `${n} history entries` }, n > 0 ? n : null);
      }, () => show(null));
      return stop;
    },
    draw(screen, stay) {
      const { item } = screen.input as { item: DecisionKey };
      mount(screen, stay, ({ life }) => {
        const data = state<HistoryOut | null>(null);
        const loading = state(true);
        const failed = state(false);
        const retry = state(0);

        life.effect(() => {
          retry.value;
          loading.value = true;
          failed.value = false;
          return stay.answer(decisionHistory, { decision: item }, out => {
            data.value = out;
            loading.value = false;
            failed.value = false;
          }, () => {
            loading.value = false;
            failed.value = true;
          });
        });

        life.own(people.follow(stay, () => { retry.value++; }));

        return () => {
          if (loading.value) return h(LoadingState, { kind: "inline" });
          if (failed.value) {
            return h(FailedState, {
              density: "inline",
              cause: ["未能读取决策历史。", "Could not load decision history."],
              retry: { label: ["重试", "Try again"], onPress: () => { retry.value++; } },
            });
          }
          const rows = data.value?.entries ?? [];
          if (!rows.length) return sentence(["暂无历史记录。", "No history yet."], {}, "side");
          const nowMs = context.now();
          return rows.map(entry => {
            const who: Words = entry.rule
              ? ["规则", "Rule"]
              : entry.by.name
                ? asWritten(entry.by.name)
                : ["未知作者", "Unknown author"];
            const when: Words = (entry.at && atClock(entry.at, nowMs)) || ["时间不详", "unknown time"];
            return sentence(
              ["[{kind}] {who}（{when}）：{summary}", "[{kind}] {who} ({when}): {summary}"],
              { kind: pair(decisionHistoryKinds[entry.kind]), who, when, summary: asWritten(entry.summary) },
            );
          });
        };
      });
    },
  };
}
