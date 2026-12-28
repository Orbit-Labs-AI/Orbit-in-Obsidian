import type { BlameLine, Comment, JourneyId, Look, Plan, Report, Side, SideWords, Step, WordingPlace } from "./types.ts";

export const TARGET_NOTE = "产品与研发/协作测试/并发编辑.md";
export const ANCHOR_P1 = "春天的早晨，团队在讨论第一段的内容。";
export const ANCHOR_P2 = "第二段描述了项目的进度和下一步计划。";
export const ANCHOR_H1 = "## 第一段";
export const ANCHOR_H2 = "## 第二段";

export const APART_JOURNEYS: readonly JourneyId[] = ["paragraphs", "same-sentence", "offline", "quit-unsent"];
export const ALL_JOURNEYS: readonly JourneyId[] = ["comment-reply", ...APART_JOURNEYS];

export interface JourneyCheck {
  difference: string | null;
  places?: Record<Side, Record<Side, string[]>>;
}

export interface JourneyDefinition {
  id: JourneyId;
  title: string;
  note: string;
  openQuote: string;
  moments: Record<Side, readonly string[]>;
  requiredWords: Record<Side, readonly (keyof SideWords)[]>;
  makeWords: (token: () => string) => Record<Side, SideWords>;
  steps: Record<Side, readonly Step[]>;
  checkPreconditions?: (reports: Record<Side, Report>) => string | null;
  check: (plan: Plan, reports: Record<Side, Report>) => JourneyCheck;
}

const sides: readonly Side[] = ["here", "mini"];
const CONFLICT_MARKERS = /^(<{7}|={7}|>{7})( |$)/m;

const nonEmpty = (value: string | undefined): value is string => typeof value === "string" && value.trim().length > 0;
const hasMarkers = (text: string): boolean => CONFLICT_MARKERS.test(text);

function blameAuthorOf(blame: readonly BlameLine[], words: string): string | null {
  const hit = blame.find(entry => entry.line.includes(words));
  return hit ? hit.author : null;
}

function checkNoteLine(look: Look, words: string, author: string, label: string): string | null {
  if (!look.note.includes(words)) return `missing ${label} in the note`;
  const blamed = blameAuthorOf(look.blame, words);
  if (blamed !== author) return `${label} attributed to ${blamed ?? "nobody"} instead of ${author}`;
  return null;
}

function checkSettled(look: Look, when: string, person: string, side: Side): string | null {
  if (look.sync.onlyLocal) {
    return `${when}, the app of ${person} (${side}) still had unsent local changes (dirty=${look.sync.dirty}, ahead=${look.sync.ahead})`;
  }
  if (!look.sync.saysSynced) {
    return `${when}, the app of ${person} (${side}) did not settle as synced (state=${look.sync.state})`;
  }
  return null;
}

function checkCommentPair(
  look: Look,
  expected: readonly { name: string; author: string; words: string }[]
): string | null {
  const threads = Math.min(expected.length, 1);
  if (look.threads !== threads) return `${look.threads} threads instead of ${threads}`;
  if (look.comments.length !== expected.length) return `${look.comments.length} comments instead of ${expected.length}`;
  for (const [index, { name, author, words }] of expected.entries()) {
    const comment = look.comments[index];
    if (!comment) return `missing ${name}`;
    if (!nonEmpty(comment.id)) return `${name} with an empty comment id`;
    const parent = index ? look.comments[0]?.id ?? null : null;
    if (index && comment.id === look.comments[0]?.id) return `${name} reused the question's comment id`;
    if (comment.words !== words) return `${name} with other words: ${comment.words}`;
    if (comment.author !== author) return `${name} from ${comment.author} instead of ${author}`;
    if (comment.parent !== parent) return `${name} at another place in the thread`;
  }
  const words = expected.map(comment => comment.words);
  if (JSON.stringify(look.shown) !== JSON.stringify(words)) return `other words in the comments pane: ${JSON.stringify(look.shown)}`;
  return null;
}

function findWordingPlaces(look: Look, words: string): WordingPlace[] {
  const found = look.places.filter(entry => entry.words.includes(words));
  if (found.length) return found;
  if (look.note.includes(words)) {
    return [{ place: `note:${TARGET_NOTE}`, words: look.note, author: blameAuthorOf(look.blame, words) ?? "", uiShown: true }];
  }
  return [];
}

function findSingleComment(look: Look, words: string): Comment | undefined {
  return look.comments.find(comment => comment.words === words);
}

export const journeys: Readonly<Record<JourneyId, JourneyDefinition>> = {
  "comment-reply": {
    id: "comment-reply",
    title: "Post a comment and receive a reply across two Macs",
    note: TARGET_NOTE,
    openQuote: ANCHOR_P1,
    moments: {
      here: ["before", "question", "answer"],
      mini: ["before", "question", "answer"],
    },
    requiredWords: {
      here: ["comment"],
      mini: ["comment"],
    },
    makeWords: token => ({
      here: { comment: `周五能完成第 ${token()} 步吗？` },
      mini: { comment: `能，第 ${token()} 步周四就好了。` },
    }),
    steps: {
      here: [
        { do: "look", moment: "before" },
        { do: "hear", cue: "ready" },
        { do: "comment", anchor: ANCHOR_P1 },
        { do: "pull", goal: { comments: 1 } },
        { do: "pause" },
        { do: "say", cue: "posted" },
        { do: "hear", cue: "answered" },
        { do: "look", moment: "question" },
        { do: "pull", goal: { comments: 2 } },
        { do: "look", moment: "answer" },
      ],
      mini: [
        { do: "pause" },
        { do: "say", cue: "ready" },
        { do: "hear", cue: "posted" },
        { do: "look", moment: "before" },
        { do: "pull", goal: { comments: 1 } },
        { do: "look", moment: "question" },
        { do: "reply" },
        { do: "pull", goal: { comments: 2 } },
        { do: "look", moment: "answer" },
        { do: "say", cue: "answered" },
      ],
    },
    check(plan, reports) {
      const question = { name: "the question", author: plan.people.here, words: plan.words.here.comment! };
      const answer = { name: "the answer", author: plan.people.mini, words: plan.words.mini.comment! };
      const expectedByMoment = { before: [], question: [question], answer: [question, answer] } as const;
      const labels = { before: "before the question", question: "after the question", answer: "after the answer" } as const;

      for (const moment of ["before", "question", "answer"] as const) {
        for (const side of sides) {
          const report = reports[side];
          const look = report.looks[moment]!;
          const diff = checkCommentPair(look, expectedByMoment[moment]);
          if (diff) return { difference: `${labels[moment]}, the app of ${report.person} (${side}) showed ${diff}` };
        }
      }
      for (const side of sides) {
        const report = reports[side];
        const qIdBefore = report.looks.question!.comments[0]!.id;
        const qIdAfter = report.looks.answer!.comments[0]!.id;
        if (qIdBefore !== qIdAfter) {
          return { difference: `after the answer, the app of ${report.person} (${side}) changed the question's comment id from ${qIdBefore} to ${qIdAfter}` };
        }
        const settled = checkSettled(report.looks.answer!, "after the answer", report.person, side);
        if (settled) return { difference: settled };
      }
      const hereQ = reports.here.looks.answer!.comments[0]!.id;
      const miniQ = reports.mini.looks.answer!.comments[0]!.id;
      if (hereQ !== miniQ) {
        return { difference: `after the answer, the question's comment id differed between Macs (${hereQ} vs ${miniQ})` };
      }
      const hereA = reports.here.looks.answer!.comments[1]!.id;
      const miniA = reports.mini.looks.answer!.comments[1]!.id;
      if (hereA !== miniA) {
        return { difference: `after the answer, the answer's comment id differed between Macs (${hereA} vs ${miniA})` };
      }
      return { difference: null };
    },
  },

  paragraphs: {
    id: "paragraphs",
    title: "Both change the same note at the same time in different paragraphs",
    note: TARGET_NOTE,
    openQuote: ANCHOR_P1,
    moments: {
      here: ["before", "after"],
      mini: ["before", "after"],
    },
    requiredWords: {
      here: ["note"],
      mini: ["note"],
    },
    makeWords: token => ({
      here: { note: `甲组将第 ${token()} 项计划定在周三完成。` },
      mini: { note: `乙组补充了第 ${token()} 项工作的收尾安排。` },
    }),
    steps: {
      here: [
        { do: "look", moment: "before" },
        { do: "pause" },
        { do: "say", cue: "paused" },
        { do: "hear", cue: "paused" },
        { do: "edit", anchor: ANCHOR_P1 },
        { do: "say", cue: "edited" },
        { do: "hear", cue: "edited" },
        { do: "resume" },
        { do: "pull", goal: {} },
        { do: "rememberHead" },
        { do: "say", cue: "pushed" },
        { do: "hear", cue: "merged" },
        { do: "pull", goal: { headChangesFromMine: true } },
        { do: "look", moment: "after" },
      ],
      mini: [
        { do: "look", moment: "before" },
        { do: "pause" },
        { do: "hear", cue: "paused" },
        { do: "say", cue: "paused" },
        { do: "edit", anchor: ANCHOR_P2 },
        { do: "hear", cue: "edited" },
        { do: "say", cue: "edited" },
        { do: "hear", cue: "pushed" },
        { do: "resume" },
        { do: "pull", goal: {} },
        { do: "look", moment: "after" },
        { do: "say", cue: "merged" },
      ],
    },
    check(plan, reports) {
      const hereWords = plan.words.here.note!;
      const miniWords = plan.words.mini.note!;
      for (const side of sides) {
        const report = reports[side];
        const before = report.looks.before!;
        if (before.note.includes(hereWords) || before.note.includes(miniWords)) {
          return { difference: `before editing, the app of ${report.person} (${side}) already contained planned edits` };
        }
      }
      for (const side of sides) {
        const report = reports[side];
        const after = report.looks.after!;
        if (hasMarkers(after.note)) return { difference: `at the end, the app of ${report.person} (${side}) showed raw conflict markers in the note` };
        const hereDiff = checkNoteLine(after, hereWords, plan.people.here, `${plan.people.here}'s paragraph`);
        if (hereDiff) return { difference: `at the end, the app of ${report.person} (${side}) had ${hereDiff}` };
        const miniDiff = checkNoteLine(after, miniWords, plan.people.mini, `${plan.people.mini}'s paragraph`);
        if (miniDiff) return { difference: `at the end, the app of ${report.person} (${side}) had ${miniDiff}` };
        const settled = checkSettled(after, "at the end", report.person, side);
        if (settled) return { difference: settled };
      }
      if (reports.here.looks.after!.note !== reports.mini.looks.after!.note) {
        return { difference: "at the end, the two Macs showed different note text" };
      }
      return { difference: null };
    },
  },

  "same-sentence": {
    id: "same-sentence",
    title: "Both change the same sentence and both wordings stay findable",
    note: TARGET_NOTE,
    openQuote: ANCHOR_P1,
    moments: {
      here: ["before", "after"],
      mini: ["before", "after"],
    },
    requiredWords: {
      here: ["note"],
      mini: ["note"],
    },
    makeWords: token => ({
      here: { note: `甲组把第 ${token()} 项里程碑改到周三。` },
      mini: { note: `乙组把第 ${token()} 项里程碑改到周五。` },
    }),
    steps: {
      here: [
        { do: "look", moment: "before" },
        { do: "pause" },
        { do: "say", cue: "paused" },
        { do: "hear", cue: "paused" },
        { do: "edit", anchor: ANCHOR_P1 },
        { do: "say", cue: "edited" },
        { do: "hear", cue: "edited" },
        { do: "resume" },
        { do: "pull", goal: {} },
        { do: "rememberHead" },
        { do: "say", cue: "pushed" },
        { do: "hear", cue: "merged" },
        { do: "pull", goal: { headChangesFromMine: true } },
        { do: "look", moment: "after" },
      ],
      mini: [
        { do: "look", moment: "before" },
        { do: "pause" },
        { do: "hear", cue: "paused" },
        { do: "say", cue: "paused" },
        { do: "edit", anchor: ANCHOR_P1 },
        { do: "hear", cue: "edited" },
        { do: "say", cue: "edited" },
        { do: "hear", cue: "pushed" },
        { do: "resume" },
        { do: "pull", goal: {} },
        { do: "look", moment: "after" },
        { do: "say", cue: "merged" },
      ],
    },
    check(plan, reports) {
      const hereWords = plan.words.here.note!;
      const miniWords = plan.words.mini.note!;
      for (const side of sides) {
        const report = reports[side];
        const before = report.looks.before!;
        if (findWordingPlaces(before, hereWords).length || findWordingPlaces(before, miniWords).length) {
          return { difference: `before editing, the app of ${report.person} (${side}) already contained planned wordings` };
        }
      }
      const foundPlaces: Record<Side, Record<Side, string[]>> = {
        here: { here: [], mini: [] },
        mini: { here: [], mini: [] },
      };
      for (const side of sides) {
        const report = reports[side];
        const after = report.looks.after!;
        if (hasMarkers(after.note)) return { difference: `at the end, the app of ${report.person} (${side}) showed raw conflict markers in the note` };
        for (const authorSide of sides) {
          const words = plan.words[authorSide].note!;
          const author = plan.people[authorSide];
          const matches = findWordingPlaces(after, words);
          if (!matches.length) {
            return { difference: `at the end, the app of ${report.person} (${side}) lost ${author}'s wording` };
          }
          const visible = matches.filter(entry => entry.uiShown);
          if (!visible.length) {
            return { difference: `at the end, the app of ${report.person} (${side}) did not surface ${author}'s wording in the interface (only in ${matches.map(m => m.place).join(", ")})` };
          }
          const attributed = visible.filter(entry => entry.author === author);
          if (!attributed.length) {
            const seen = [...new Set(visible.map(entry => entry.author || "nobody"))].join(", ");
            return { difference: `at the end, the app of ${report.person} (${side}) attributed ${author}'s wording to ${seen} instead of ${author}` };
          }
          foundPlaces[side][authorSide] = [...new Set(attributed.map(entry => entry.place))];
        }
        const settled = checkSettled(after, "at the end", report.person, side);
        if (settled) return { difference: settled };
      }
      if (reports.here.looks.after!.note !== reports.mini.looks.after!.note) {
        return { difference: "at the end, the two Macs showed different note text" };
      }
      return { difference: null, places: foundPlaces };
    },
  },

  offline: {
    id: "offline",
    title: "One writes a comment and a note change while cut off, then meets the other",
    note: TARGET_NOTE,
    openQuote: ANCHOR_P1,
    moments: {
      here: ["before", "whileCutOff", "after"],
      mini: ["before", "whileOtherCutOff", "after"],
    },
    requiredWords: {
      here: ["note", "comment"],
      mini: ["note", "comment"],
    },
    makeWords: token => ({
      here: {
        note: `离线时在第一段记下第 ${token()} 项决定。`,
        comment: `离线批注：请核对第 ${token()} 步细节。`,
      },
      mini: {
        note: `在线时在第二段补充第 ${token()} 项进展。`,
        comment: `在线批注：已完成第 ${token()} 步整理。`,
      },
    }),
    steps: {
      here: [
        { do: "look", moment: "before" },
        { do: "cutoff" },
        { do: "say", cue: "cutoff" },
        { do: "edit", anchor: ANCHOR_P1 },
        { do: "comment", anchor: ANCHOR_H1 },
        { do: "sync" },
        { do: "look", moment: "whileCutOff" },
        { do: "rememberHead" },
        { do: "say", cue: "wroteOffline" },
        { do: "hear", cue: "miniPushed" },
        { do: "reconnect" },
        { do: "pull", goal: { comments: 2, headChangesFromMine: true } },
        { do: "look", moment: "after" },
        { do: "say", cue: "reconnected" },
      ],
      mini: [
        { do: "look", moment: "before" },
        { do: "hear", cue: "cutoff" },
        { do: "hear", cue: "wroteOffline" },
        { do: "edit", anchor: ANCHOR_P2 },
        { do: "comment", anchor: ANCHOR_H2 },
        { do: "pull", goal: { comments: 1 } },
        { do: "rememberHead" },
        { do: "look", moment: "whileOtherCutOff" },
        { do: "say", cue: "miniPushed" },
        { do: "hear", cue: "reconnected" },
        { do: "pull", goal: { comments: 2, headChangesFromMine: true } },
        { do: "look", moment: "after" },
      ],
    },
    checkPreconditions(reports) {
      if (reports.here.checks?.cutOffReachedRemote !== false) {
        return "here was not proven cut off from the repository";
      }
      return null;
    },
    check(plan, reports) {
      const hereNote = plan.words.here.note!;
      const miniNote = plan.words.mini.note!;
      const hereComment = plan.words.here.comment!;
      const miniComment = plan.words.mini.comment!;

      for (const side of sides) {
        const report = reports[side];
        const before = report.looks.before!;
        if (before.note.includes(hereNote) || before.note.includes(miniNote) || before.comments.length !== 0) {
          return { difference: `before disconnecting, the app of ${report.person} (${side}) was not clean` };
        }
      }

      const cutOff = reports.here.looks.whileCutOff!;
      if (!cutOff.note.includes(hereNote)) return { difference: `while cut off, the app of ${reports.here.person} (here) lost its own note edit` };
      if (cutOff.note.includes(miniNote)) return { difference: `while cut off, the app of ${reports.here.person} (here) already showed ${plan.people.mini}'s edit` };
      const cutOffComment = findSingleComment(cutOff, hereComment);
      if (cutOff.comments.length !== 1 || !cutOffComment) {
        return { difference: `while cut off, the app of ${reports.here.person} (here) showed ${cutOff.comments.length} comments instead of its own comment` };
      }
      if (!nonEmpty(cutOffComment.id)) return { difference: `while cut off, the app of ${reports.here.person} (here) recorded an empty comment id` };
      if (cutOffComment.author !== plan.people.here) return { difference: `while cut off, the app of ${reports.here.person} (here) attributed its comment to ${cutOffComment.author} instead of ${plan.people.here}` };
      if (!cutOff.shown.includes(hereComment)) return { difference: `while cut off, the app of ${reports.here.person} (here) did not show its comment in the comments pane` };
      if (!cutOff.sync.onlyLocal) return { difference: `while cut off, the app of ${reports.here.person} (here) had no local-only changes to send` };
      if (cutOff.sync.saysSynced) return { difference: `while cut off, the app of ${reports.here.person} (here) said synced while changes were only local` };

      const otherCutOff = reports.mini.looks.whileOtherCutOff!;
      if (!otherCutOff.note.includes(miniNote)) return { difference: `while here was cut off, the app of ${reports.mini.person} (mini) lost its own note edit` };
      if (otherCutOff.note.includes(hereNote)) return { difference: `while here was cut off, the app of ${reports.mini.person} (mini) already showed ${plan.people.here}'s edit` };
      const onlineComment = findSingleComment(otherCutOff, miniComment);
      if (otherCutOff.comments.length !== 1 || !onlineComment) {
        return { difference: `while here was cut off, the app of ${reports.mini.person} (mini) showed ${otherCutOff.comments.length} comments instead of its own comment` };
      }
      if (!nonEmpty(onlineComment.id)) return { difference: `while here was cut off, the app of ${reports.mini.person} (mini) recorded an empty comment id` };
      if (onlineComment.author !== plan.people.mini) return { difference: `while here was cut off, the app of ${reports.mini.person} (mini) attributed its comment to ${onlineComment.author} instead of ${plan.people.mini}` };
      if (!otherCutOff.shown.includes(miniComment)) return { difference: `while here was cut off, the app of ${reports.mini.person} (mini) did not show its comment in the comments pane` };
      const miniOnlineSettled = checkSettled(otherCutOff, "while here was cut off", reports.mini.person, "mini");
      if (miniOnlineSettled) return { difference: miniOnlineSettled };

      for (const side of sides) {
        const report = reports[side];
        const after = report.looks.after!;
        if (hasMarkers(after.note)) return { difference: `after reconnecting, the app of ${report.person} (${side}) showed raw conflict markers in the note` };
        const hereDiff = checkNoteLine(after, hereNote, plan.people.here, `${plan.people.here}'s note change`);
        if (hereDiff) return { difference: `after reconnecting, the app of ${report.person} (${side}) had ${hereDiff}` };
        const miniDiff = checkNoteLine(after, miniNote, plan.people.mini, `${plan.people.mini}'s note change`);
        if (miniDiff) return { difference: `after reconnecting, the app of ${report.person} (${side}) had ${miniDiff}` };
        const cHere = findSingleComment(after, hereComment);
        const cMini = findSingleComment(after, miniComment);
        if (!cHere) return { difference: `after reconnecting, the app of ${report.person} (${side}) lost ${plan.people.here}'s comment` };
        if (!cMini) return { difference: `after reconnecting, the app of ${report.person} (${side}) lost ${plan.people.mini}'s comment` };
        if (after.comments.length !== 2) return { difference: `after reconnecting, the app of ${report.person} (${side}) showed ${after.comments.length} comments instead of 2` };
        if (!nonEmpty(cHere.id) || !nonEmpty(cMini.id) || cHere.id === cMini.id) {
          return { difference: `after reconnecting, the app of ${report.person} (${side}) had empty or duplicate comment ids` };
        }
        if (cHere.author !== plan.people.here) return { difference: `after reconnecting, the app of ${report.person} (${side}) attributed ${plan.people.here}'s comment to ${cHere.author}` };
        if (cMini.author !== plan.people.mini) return { difference: `after reconnecting, the app of ${report.person} (${side}) attributed ${plan.people.mini}'s comment to ${cMini.author}` };
        if (cHere.parent !== null || cMini.parent !== null) return { difference: `after reconnecting, the app of ${report.person} (${side}) nested an independent comment` };
        if (after.shown.length !== 2 || !after.shown.includes(hereComment) || !after.shown.includes(miniComment)) {
          return { difference: `after reconnecting, the app of ${report.person} (${side}) showed other words in the comments pane: ${JSON.stringify(after.shown)}` };
        }
        const settled = checkSettled(after, "after reconnecting", report.person, side);
        if (settled) return { difference: settled };
      }

      if (reports.here.looks.after!.note !== reports.mini.looks.after!.note) {
        return { difference: "after reconnecting, the two Macs showed different note text" };
      }
      const hereAfterH = findSingleComment(reports.here.looks.after!, hereComment)!;
      const miniAfterH = findSingleComment(reports.mini.looks.after!, hereComment)!;
      const hereAfterM = findSingleComment(reports.here.looks.after!, miniComment)!;
      const miniAfterM = findSingleComment(reports.mini.looks.after!, miniComment)!;
      if (hereAfterH.id !== cutOffComment.id || miniAfterH.id !== cutOffComment.id) {
        return { difference: `after reconnecting, ${plan.people.here}'s comment id drifted (${cutOffComment.id} vs ${hereAfterH.id} / ${miniAfterH.id})` };
      }
      if (hereAfterM.id !== onlineComment.id || miniAfterM.id !== onlineComment.id) {
        return { difference: `after reconnecting, ${plan.people.mini}'s comment id drifted (${onlineComment.id} vs ${hereAfterM.id} / ${miniAfterM.id})` };
      }
      return { difference: null };
    },
  },

  "quit-unsent": {
    id: "quit-unsent",
    title: "One quits Obsidian right after writing before sending, then opens it again",
    note: TARGET_NOTE,
    openQuote: ANCHOR_P1,
    moments: {
      here: ["before", "beforeQuit", "after"],
      mini: ["before", "whileOtherClosed", "after"],
    },
    requiredWords: {
      here: ["note"],
      mini: [],
    },
    makeWords: token => ({
      here: { note: `关闭前刚写下第 ${token()} 项记录，尚未发出。` },
      mini: {},
    }),
    steps: {
      here: [
        { do: "look", moment: "before" },
        { do: "say", cue: "ready" },
        { do: "hear", cue: "ready" },
        { do: "rememberRemote" },
        { do: "edit", anchor: ANCHOR_P1 },
        { do: "look", moment: "beforeQuit" },
        { do: "quit" },
        { do: "checkRemoteUnchanged" },
        { do: "say", cue: "quitBeforeSend" },
        { do: "hear", cue: "checkedAbsent" },
        { do: "reopen" },
        { do: "waitAutoSync" },
        { do: "look", moment: "after" },
        { do: "say", cue: "reopenedSynced" },
      ],
      mini: [
        { do: "look", moment: "before" },
        { do: "hear", cue: "ready" },
        { do: "say", cue: "ready" },
        { do: "rememberHead" },
        { do: "hear", cue: "quitBeforeSend" },
        { do: "sync" },
        { do: "look", moment: "whileOtherClosed" },
        { do: "say", cue: "checkedAbsent" },
        { do: "hear", cue: "reopenedSynced" },
        { do: "pull", goal: { headChangesFromMine: true } },
        { do: "look", moment: "after" },
      ],
    },
    checkPreconditions(reports) {
      if (reports.here.checks?.remoteUnchangedBeforeReopen !== true) {
        return "changes reached the repository before Obsidian quit";
      }
      return null;
    },
    check(plan, reports) {
      const hereWords = plan.words.here.note!;
      for (const side of sides) {
        const report = reports[side];
        if (report.looks.before!.note.includes(hereWords)) {
          return { difference: `before writing, the app of ${report.person} (${side}) already contained the planned text` };
        }
      }
      const beforeQuit = reports.here.looks.beforeQuit!;
      if (!beforeQuit.note.includes(hereWords)) {
        return { difference: `before quitting, the app of ${reports.here.person} (here) did not contain the written text` };
      }
      if (!beforeQuit.sync.onlyLocal) {
        return { difference: `before quitting, the app of ${reports.here.person} (here) had already sent the written text` };
      }
      const closed = reports.mini.looks.whileOtherClosed!;
      if (closed.note.includes(hereWords)) {
        return { difference: `while here was closed, the app of ${reports.mini.person} (mini) already showed ${plan.people.here}'s text` };
      }
      for (const side of sides) {
        const report = reports[side];
        const after = report.looks.after!;
        if (hasMarkers(after.note)) return { difference: `after reopening, the app of ${report.person} (${side}) showed raw conflict markers in the note` };
        const diff = checkNoteLine(after, hereWords, plan.people.here, `${plan.people.here}'s note change`);
        if (diff) return { difference: `after reopening, the app of ${report.person} (${side}) had ${diff}` };
        const settled = checkSettled(after, "after reopening", report.person, side);
        if (settled) return { difference: settled };
      }
      if (reports.here.looks.after!.note !== reports.mini.looks.after!.note) {
        return { difference: "after reopening, the two Macs showed different note text" };
      }
      return { difference: null };
    },
  },
};
