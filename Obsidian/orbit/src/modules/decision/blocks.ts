import type { Filter } from "../../contracts/board.ts";
import type { Act, Here, KindCode, ListPart, ListRow, Said, Shown, ValueType, Values, VoteOption, VotePart } from "../../contracts/component.ts";
import {
  conclude, decisionFields, decisionStates, getDecision, listDecisions, turned, vote, withdraw,
  type DecisionKey, type DecisionState,
} from "../../contracts/decision.ts";
import { openItem } from "../../contracts/detail.ts";
import type { Of } from "../../kernel/index.ts";
import { both, dayOnPaper, dayWords, say } from "../../shared/block/say.ts";
import { bare, choices, text as textValue, unquote, whole, yes } from "../../shared/block/values.ts";
import { words } from "../../shared/block/words.ts";

type DecisionRead = Of<typeof getDecision.output>;
type DecisionList = Of<typeof listDecisions.output>;

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const DECISION_KEY = /^decision:[A-Za-z0-9][A-Za-z0-9._-]{0,180}$/;
const PLAIN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

const decisionIdValue: ValueType<DecisionKey> = {
  name: "decision-id",
  says: words("the ID of a decision", "决策的编号"),
  schema: { type: "string", pattern: DECISION_KEY.source },
  read(raw) {
    const value = unquote(bare(raw));
    if (UUID.test(value)) return { value: `decision:${value.toLowerCase()}` };
    if (DECISION_KEY.test(value)) return { value: value as DecisionKey };
    if (PLAIN_ID.test(value)) return { value: `decision:${value}` };
    return { wrong: words("This is no decision ID. Copy it from the decision.", "这不是决策编号，可以从决策里复制。") };
  },
  write: value => value,
};

function dateFact(iso: string, enPrefix: string, zhSuffix: string, here: Here): Said {
  const day = iso.slice(0, 10);
  return both(
    say(here, `${enPrefix} ${dayWords(day, here, false)}`, `${dayWords(day, here, false)}${zhSuffix}`),
    say(here, `${enPrefix} ${dayOnPaper(day, here)}`, `${dayOnPaper(day, here)}${zhSuffix}`),
  );
}

function stateOfVote(data: DecisionRead, votes: boolean, here: Here): VotePart["state"] {
  if (data.archived) return { id: "archived", text: say(here, "Archived", "已归档") };
  switch (data.state) {
    case "draft": return { id: "draft", text: say(here, "Draft, not open for votes yet", "草稿，还没开始投票") };
    case "open": return { id: "open", text: votes ? say(here, "Voting", "投票中") : say(here, "Open", "还没决定") };
    case "counting": return { id: "ended", text: say(here, "Counting votes, result in about two minutes", "计票中，约两分钟后有结果") };
    case "tie": return { id: "ended", text: say(here, "Tie, waiting for tie-breaker", "平票，等待平票拍板人决定") };
    case "unanswered": return { id: "ended", text: say(here, "Vote ended without enough votes, waiting for owner", "票数不足，等待发起人决定") };
    case "incomplete": return { id: "ended", text: say(here, "Syncing votes, waiting for all records", "部分投票尚未同步完成") };
    case "decided": return { id: "decided", text: say(here, "Decided", "已决定") };
    case "applied": return { id: "decided", text: say(here, "Decided and carried out", "已决定并落实") };
    case "replaced": return { id: "archived", text: say(here, "Replaced", "已被取代") };
  }
}

const PRIORITY_WORDS: Record<string, readonly [en: string, zh: string]> = {
  urgent: ["Urgent priority", "紧急优先级"],
  high: ["High priority", "高优先级"],
  medium: ["Medium priority", "中优先级"],
  low: ["Low priority", "低优先级"],
};

export const decisionKindCode: KindCode<Values, DecisionRead> = {
  lines: {
    id: { words: words("Decision ID", "决策编号"), takes: decisionIdValue, needed: true },
  },
  wants: values => ({
    ask: {
      read: getDecision,
      with: { decision: values["id"] as DecisionKey },
      renews: turned,
    },
  }),
  shows(values, { answer: data }, here, title): Shown {
    const id = data.decision ?? (values["id"] as DecisionKey);
    const question = data.question || title;

    if (here.archived) {
      const archivedText = say(here, "Archived note", "笔记已归档");
      const part: VotePart = {
        part: "vote",
        question,
        votes: false,
        archivedNote: true,
        options: [],
        state: { id: "archived", text: archivedText },
        facts: [],
      };
      return { title: "", says: `${question} ${archivedText}`, parts: [part], alive: true };
    }

    const poll = here.workspace === "team" ? data.poll : undefined;
    const votes = Boolean(poll);
    const state = stateOfVote(data, votes, here);
    const active = !data.archived && data.state !== "replaced" && data.state !== "incomplete";
    const wording = data.wording;
    const revision = data.revision;
    const wonIds = new Set(data.outcome?.options ?? []);
    const wonWords = data.outcome?.words ?? null;
    const ballots = poll?.ballots ?? [];
    const myBallot = poll ? ballots.find(b => b.voter === here.me) : undefined;
    const mine = myBallot?.options ?? [];
    const needsRevote = poll ? poll.revote.includes(here.me) : false;
    const hasOwnWords = Boolean(myBallot?.words);
    const tallyShown = votes && data.state !== "draft" && data.state !== "incomplete";

    const inlineVote = Boolean(poll && active && data.state === "open" && poll.canVote && !needsRevote && !hasOwnWords);
    const inlineTie = Boolean(poll && active && data.state === "tie" && poll.reminder === "tie");
    const inlineSolo = !votes && active && data.state === "open" && !data.outcome;
    const tiedSet = poll && data.state === "tie" ? new Set(poll.tied) : null;

    const voterName = (person: string) => person === here.me ? say(here, "You", "我") : here.nameOf(person);

    const restoreBallot: Act | undefined = votes && inlineVote
      ? (myBallot && (myBallot.options.length || myBallot.words)
        ? { does: vote.id, with: { decision: id, wording, options: myBallot.options, ...(myBallot.words ? { words: myBallot.words } : {}) } }
        : { does: withdraw.id, with: { decision: id, wording } })
      : undefined;

    const votePress = (optionId: string): Act | undefined => {
      if (inlineVote && poll) {
        if (!poll.several) {
          if (mine.includes(optionId)) return { does: withdraw.id, with: { decision: id, wording }, expect: revision };
          return { does: vote.id, with: { decision: id, wording, options: [optionId] }, expect: revision };
        }
        if (mine.includes(optionId)) {
          const rest = mine.filter(one => one !== optionId);
          return rest.length
            ? { does: vote.id, with: { decision: id, wording, options: rest }, expect: revision }
            : { does: withdraw.id, with: { decision: id, wording }, expect: revision };
        }
        return { does: vote.id, with: { decision: id, wording, options: [...mine, optionId] }, expect: revision };
      }
      if (inlineTie && tiedSet?.has(optionId)) {
        return { does: conclude.id, with: { decision: id, wording, review: revision, outcome: [optionId] }, expect: revision };
      }
      if (inlineSolo) {
        return { does: conclude.id, with: { decision: id, wording, outcome: [optionId] }, expect: revision };
      }
      return undefined;
    };

    const options: VoteOption[] = data.options.map(opt => {
      const voters = poll ? ballots.filter(b => b.options.includes(opt.id)).map(b => voterName(b.voter)) : [];
      const out = tiedSet ? !tiedSet.has(opt.id) : false;
      const act = out ? undefined : votePress(opt.id);
      return {
        id: opt.id,
        text: opt.words,
        votes: voters.length,
        voters,
        mine: votes && mine.includes(opt.id),
        won: wonIds.has(opt.id),
        ...(out ? { out: true } : {}),
        ...(act ? { act } : {}),
        ...(act && inlineVote && restoreBallot ? { undo: restoreBallot } : {}),
      };
    });

    const ownTexts = [...new Set([
      ...ballots.flatMap(b => b.words ? [b.words] : []),
      ...(wonWords ? [wonWords] : []),
    ])];
    ownTexts.forEach((ownText, index) => {
      const voters = poll ? ballots.filter(b => b.words === ownText).map(b => voterName(b.voter)) : [];
      const out = tiedSet ? !(tiedSet.has("other") && poll?.other === ownText) : false;
      const act: Act | undefined = inlineTie && !out
        ? { does: conclude.id, with: { decision: id, wording, review: revision, words: ownText }, expect: revision }
        : undefined;
      options.push({
        id: `own:${index}`,
        text: ownText,
        votes: voters.length,
        voters,
        mine: votes && myBallot?.words === ownText,
        won: wonWords === ownText,
        ...(out ? { out: true } : {}),
        ...(act ? { act } : {}),
      });
    });

    const facts: Said[] = [];
    if (data.closes && (data.state === "open" || data.state === "draft")) {
      facts.push(dateFact(data.closes, "until", "截止", here));
    }
    if (votes && poll) {
      if (poll.several && (data.state === "open" || data.state === "draft")) {
        facts.push(say(here, "Multiple choices allowed", "可多选"));
      }
      if (tallyShown) {
        const total = poll.voters.length;
        facts.push(total > 0
          ? say(here, `${ballots.length} of ${total} voted`, `${ballots.length} / ${total} 人已投票`)
          : say(here, `${ballots.length} voted`, `${ballots.length} 人已投票`));
      }
      if (myBallot?.words) {
        facts.push(say(here, `Your answer: “${myBallot.words}”`, `你的回答：“${myBallot.words}”`));
      }
      if (needsRevote && data.state === "open") {
        facts.push(say(here, "Wording changed; check your vote", "措辞已改，请重新确认选票"));
      } else if (data.state === "open" && active && !poll.canVote) {
        facts.push(say(here, "You are not among the voters", "你不在投票人名单中"));
      }
    }
    if (data.again && (data.state === "decided" || data.state === "applied")) {
      facts.push(dateFact(data.again, "look again on", "复盘", here));
    }
    if (data.priority !== "none" && data.state !== "decided" && data.state !== "applied" && data.state !== "replaced") {
      const p = PRIORITY_WORDS[data.priority];
      if (p) facts.push(say(here, p[0], p[1]));
    }

    const openLabel = needsRevote && data.state === "open"
      ? say(here, "Check your vote", "重新确认选票")
      : votes && active && data.state === "open" && poll?.canVote && !inlineVote
        ? myBallot ? say(here, "Change vote", "改投") : say(here, "Vote", "投票")
        : say(here, "Open details", "打开详情");
    const openFirst = Boolean(votes && active && data.state === "open" && poll?.canVote && !inlineVote);

    const part: VotePart = {
      part: "vote",
      question,
      revision,
      votes,
      several: Boolean(poll?.several),
      tallyShown,
      ballotCount: ballots.length,
      options,
      state,
      facts,
      ...(inlineVote && myBallot ? { withdraw: { does: withdraw.id, with: { decision: id, wording }, expect: revision }, ...(restoreBallot ? { withdrawUndo: restoreBallot } : {}) } : {}),
      open: { act: { does: openItem.id, with: { item: id } }, label: openLabel, first: openFirst },
    };
    return { title: "", says: `${question} ${state.text}`, parts: [part], alive: true };
  },
};

const TEAM_STATUS_OPTIONS = [
  { id: "draft", words: words("Draft", "草稿") },
  { id: "open", words: words("Open", "未决定"), also: ["voting", "投票中"] },
  { id: "decided", words: words("Decided", "已决定"), also: ["closed", "已结束"] },
  { id: "replaced", words: words("Replaced", "已被取代") },
] as const;

const ALONE_STATUS_OPTIONS = TEAM_STATUS_OPTIONS.filter(opt => opt.id !== "draft");

function expandedStates(filter: Filter | undefined, team: boolean): readonly DecisionState[] | undefined {
  if (!filter || !("in" in filter) || !Array.isArray(filter.in)) return undefined;
  const out = new Set<DecisionState>();
  for (const id of filter.in) {
    if (id === "draft" && team) out.add("draft");
    else if (id === "open") {
      out.add("open");
      if (team) { out.add("counting"); out.add("tie"); out.add("unanswered"); out.add("incomplete"); }
    } else if (id === "decided") {
      out.add("decided");
      if (team) out.add("applied");
    } else if (id === "replaced") {
      out.add("replaced");
    }
  }
  return out.size ? [...out] : undefined;
}

const decisionsCommonLines = {
  search: { words: words("Search", "搜索"), also: ["text", "about", "关键词"], takes: textValue(200) },
  due: { words: words("Look again", "待复盘"), also: ["again", "review", "复盘"], takes: yes() },
  limit: { words: words("Limit", "数量"), also: ["max", "最多"], takes: whole(1, 50), look: true as const },
};

export const decisionsKindCode: KindCode<Values, DecisionList> = {
  lines: {
    status: { words: words("Status", "状态"), also: ["state"], takes: choices(TEAM_STATUS_OPTIONS) },
    ...decisionsCommonLines,
  },
  linesAlone: {
    status: { words: words("Status", "状态"), also: ["state"], takes: choices(ALONE_STATUS_OPTIONS) },
    ...decisionsCommonLines,
  },
  wants(values, here) {
    const team = here.workspace === "team";
    const states = expandedStates(values["status"] as Filter | undefined, team);
    const search = typeof values["search"] === "string" ? values["search"] : undefined;
    const due = values["due"] === true ? true : undefined;
    const limit = typeof values["limit"] === "number" ? values["limit"] : 20;
    return {
      ask: {
        read: listDecisions,
        with: {
          ...(states ? { states } : {}),
          ...(search ? { search } : {}),
          ...(due ? { due } : {}),
          limit,
        },
        renews: turned,
      },
    };
  },
  shows(values, { answer }, here, title): Shown {
    const rows: ListRow[] = answer.decisions.map(item => {
      const done = item.state === "decided" || item.state === "applied";
      const statusText = decisionStates[item.state][here.language];
      const facts: ListRow["facts"][number][] = [];
      if (item.closes && !done && item.state !== "replaced") {
        facts.push({ text: dateFact(item.closes, "until", "截止", here) });
      } else if (item.again && done) {
        facts.push({ text: dateFact(item.again, "look again", "复盘", here), ...(item.due ? { tone: "late" as const } : {}) });
      }
      if (item.outcome.length) {
        facts.push({ text: item.outcome.join(say(here, ", ", "、")) });
      }
      return {
        id: item.key,
        text: item.question,
        level: 0,
        state: done ? "done" : item.state === "replaced" ? null : "open",
        status: statusText,
        facts,
        ...(!here.archived ? { open: { does: openItem.id, with: { item: item.key } } } : {}),
      };
    });
    const listPart: ListPart = {
      part: "list",
      head: decisionFields.question[here.language],
      facts: [],
      statusSaid: false,
      groups: [{ name: null, count: rows.length, rows }],
    };
    const countText = say(here, `${rows.length} decisions`, `共 ${rows.length} 条决策`);
    return {
      title,
      says: countText,
      parts: rows.length ? [listPart] : [],
      ...(rows.length ? {} : { empty: say(here, "No decision fits.", "没有符合条件的决策。") }),
      alive: true,
    };
  },
};
