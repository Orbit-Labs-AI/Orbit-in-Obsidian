import { buildDayOfWorkSteps, DAY_OPEN_NOTE, DAY_OPEN_QUOTE, evaluateDayOfWork } from "./day-of-work.ts";
import { buildMovesLaterSteps, evaluateMovesLater, MOVES_TARGET_NOTE } from "./moves-later.ts";
import { describeAuthor, peerOf, peersOf, samePeerAuthor, type PeerIdentity } from "./identity.ts";
import type {
  AdapterName, BlameLine, Capability, Comment, JourneyId, JourneyOrder, Look, NamedCheck, Plan, Report, Side, SideWords, Step, UnprovenGap, WordingPlace
} from "./types.ts";

export const TARGET_NOTE = "产品与研发/协作测试/并发编辑.md";
export const ANCHOR_P1 = "春天的早晨，团队在讨论第一段的内容。";
export const ANCHOR_P2 = "第二段描述了项目的进度和下一步计划。";
export const ANCHOR_H1 = "## 第一段";
export const ANCHOR_H2 = "## 第二段";

export const APART_JOURNEYS: readonly JourneyId[] = ["paragraphs", "same-sentence", "offline", "quit-unsent"];
export const ALL_JOURNEYS: readonly JourneyId[] = ["comment-reply", ...APART_JOURNEYS, "while-asleep"];

export interface JourneyEvaluation {
  checks: NamedCheck[];
  places?: Record<Side, Record<Side, string[]>>;
}

export interface JourneyDefinition {
  id: JourneyId;
  title: string;
  note: string;
  openQuote: string;
  moments: Record<Side, readonly string[]>;
  requiredWords: Record<Side, readonly (keyof SideWords)[]>;
  capabilities?: readonly Capability[];
  makeWords: (token: () => string) => Record<Side, SideWords>;
  steps: Record<Side, readonly Step[]>;
  buildSteps?: (order: JourneyOrder, adapter?: AdapterName) => Record<Side, readonly Step[]>;
  checkPreconditions?: (reports: Record<Side, Report>) => string | null;
  check: (plan: Plan, reports: Record<Side, Report>) => JourneyEvaluation;
}

const sides: readonly Side[] = ["here", "mini"];
const CONFLICT_MARKERS = /^(<{7}|={7}|>{7})( |$)/m;

const nonEmpty = (value: string | undefined): value is string => typeof value === "string" && value.trim().length > 0;
export const hasMarkers = (text: string): boolean => CONFLICT_MARKERS.test(text);
const pass = (name: string, reason: string): NamedCheck => ({ name, word: "passed", reason });
const fail = (name: string, reason: string): NamedCheck => ({ name, word: "failed", reason });
const unproven = (name: string, reason: string): NamedCheck => ({ name, word: "unproven", reason });

export function renderedBodyLines(markdown: string): string[] {
  return markdown
    .replace(/^\uFEFF?---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, "")
    .split(/\r?\n/)
    .map(line => line.replace(/^#{1,6}\s+/, "").trim())
    .filter(Boolean);
}

function sameLines(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((line, index) => line === b[index]);
}

function findSideGap(report: Report, capability: Capability): UnprovenGap | undefined {
  return report.unproven?.find(gap => gap.capability === capability);
}

function findGap(reports: Record<Side, Report>, capability: Capability): UnprovenGap | undefined {
  for (const side of sides) {
    const hit = findSideGap(reports[side], capability);
    if (hit) return hit;
  }
  return undefined;
}

function blameAuthorOf(blame: readonly BlameLine[], words: string): string | null {
  const hit = blame.find(entry => entry.line.includes(words));
  return hit ? hit.author : null;
}

function noteWordVisible(look: Look, words: string): boolean {
  if (look.noteShown !== undefined && !look.noteShown.includes(words)) return false;
  const notePlaces = look.places.filter(entry => entry.place.startsWith("note:") && entry.words.includes(words));
  if (notePlaces.length > 0 && !notePlaces.some(entry => entry.uiShown)) return false;
  return true;
}

function checkNoteWordKept(look: Look, words: string, label: string): string | null {
  if (!look.note.includes(words)) return `missing ${label} in the note`;
  if (!noteWordVisible(look, words)) return `${label} is hidden and not visible on screen in the note`;
  return null;
}

function checkNoteMarkers(look: Look, when: string, person: string, side: Side): string | null {
  if (hasMarkers(look.note)) {
    return `${when}, the app of ${person} (${side}) showed raw conflict markers in the note`;
  }
  if (look.noteShown !== undefined && hasMarkers(look.noteShown)) {
    return `${when}, the open editor of ${person} (${side}) showed raw conflict markers`;
  }
  return null;
}

function checkRenderedEditor(look: Look, when: string, person: string, side: Side): { word: "passed" | "failed" | "unproven"; reason: string } {
  const markers = checkNoteMarkers(look, when, person, side);
  if (markers) return { word: "failed", reason: markers };
  if (look.noteShown === undefined) {
    return { word: "unproven", reason: `${when}, the app of ${person} (${side}) did not report the visible note text in the editor` };
  }
  if (!sameLines(renderedBodyLines(look.noteShown), renderedBodyLines(look.note))) {
    return { word: "failed", reason: `${when}, the open editor of ${person} (${side}) showed different note text than the saved file` };
  }
  return { word: "passed", reason: "open editor matches saved file without conflict markers" };
}

function checkNoteConvergence(reports: Record<Side, Report>, when: string): { word: "passed" | "failed" | "unproven"; reason: string } {
  let unprovenReason: string | null = null;
  const incomingGap = findGap(reports, "incoming-notes");
  const hereAfter = reports.here.looks.after!, miniAfter = reports.mini.looks.after!;
  if (hereAfter.note !== miniAfter.note) {
    if (!incomingGap) {
      return { word: "failed", reason: `${when}, the two Macs showed different note text` };
    }
    unprovenReason = incomingGap.reason;
  } else if (hereAfter.noteSha256 !== undefined && miniAfter.noteSha256 !== undefined) {
    if (hereAfter.noteSha256 !== miniAfter.noteSha256 ||
      (hereAfter.noteBytes !== undefined && miniAfter.noteBytes !== undefined && hereAfter.noteBytes !== miniAfter.noteBytes)) {
      return { word: "failed", reason: `${when}, the two Macs held different note bytes (${hereAfter.noteBytes ?? "?"} vs ${miniAfter.noteBytes ?? "?"})` };
    }
  }
  for (const side of sides) {
    const report = reports[side];
    const editor = checkRenderedEditor(report.looks.after!, when, report.person, side);
    if (editor.word === "failed") return editor;
    if (editor.word === "unproven") unprovenReason ||= editor.reason;
  }
  if (unprovenReason) return { word: "unproven", reason: unprovenReason };
  return { word: "passed", reason: "both Macs showed identical final note text matching each open editor" };
}

function checkNoteAuthor(look: Look, words: string, author: string, label: string): string | null {
  const notePlaces = look.places.filter(entry => entry.place.startsWith("note:") && entry.words.includes(words));
  const wrongPlace = notePlaces.find(entry => entry.author !== author);
  if (wrongPlace) return `${label} attributed to ${wrongPlace.author || "nobody"} instead of ${author} in ${wrongPlace.place}`;
  if (look.note.includes(words)) {
    const blamed = blameAuthorOf(look.blame, words);
    if (blamed !== author) return `${label} attributed to ${blamed ?? "nobody"} instead of ${author}`;
  }
  return null;
}

function checkSettledOne(
  look: Look,
  when: string,
  person: string,
  side: Side,
  report: Report
): { word: "passed" | "failed" | "unproven"; reason: string } {
  if (look.sync.onlyLocal) {
    return {
      word: "failed",
      reason: `${when}, the app of ${person} (${side}) still had unsent local changes (dirty=${look.sync.dirty}, ahead=${look.sync.ahead})`,
    };
  }
  if (!look.sync.saysSynced) {
    const gap = findSideGap(report, "sync-status");
    if (gap) return { word: "unproven", reason: gap.reason };
    return {
      word: "failed",
      reason: `${when}, the app of ${person} (${side}) did not settle as synced (state=${look.sync.state})`,
    };
  }
  return { word: "passed", reason: "settled as synced" };
}

function checkSettledSides(reports: Record<Side, Report>, moment: string, when: string, passReason: string): NamedCheck {
  let unprovenReason: string | null = null;
  for (const side of sides) {
    const report = reports[side];
    const res = checkSettledOne(report.looks[moment]!, when, report.person, side, report);
    if (res.word === "failed") return fail("settled", res.reason);
    if (res.word === "unproven") unprovenReason ||= res.reason;
  }
  return unprovenReason ? unproven("settled", unprovenReason) : pass("settled", passReason);
}

function checkCommentVisibleAuthor(
  look: Look,
  words: string,
  author: string,
  name: string,
  allowMissing = false
): string | null {
  if (!look.shownComments) return null;
  const visible = look.shownComments.find(entry => entry.words === words);
  if (!visible) return allowMissing ? null : `${name} is not visibly shown in the comments pane`;
  if (visible.author !== author) {
    return `${name} visibly attributed to ${visible.author || "nobody"} instead of ${author} in the comments pane`;
  }
  return null;
}

function commentThreadEvidenceProblem(look: Look, expectedWords: readonly string[]): string | null {
  const views = look.commentThreads ?? [];
  const refused = views.find(view => !view.opened);
  if (refused) return `thread ${refused.thread} could not be opened${refused.error ? `: ${refused.error}` : ""}`;
  for (const words of expectedWords) {
    const stored = look.comments.find(comment => comment.words === words);
    if (!stored) continue;
    const view = views.find(entry => entry.missing.includes(stored.id));
    if (view) return `thread ${view.thread} did not show ${words} when opened`;
  }
  return null;
}

function checkCommentPairStructure(
  look: Look,
  expected: readonly { name: string; author: string; words: string }[]
): string | null {
  const threads = Math.min(expected.length, 1);
  if (look.threads !== threads) return `${look.threads} threads instead of ${threads}`;
  if (look.comments.length !== expected.length) return `${look.comments.length} comments instead of ${expected.length}`;
  for (const [index, { name, words }] of expected.entries()) {
    const comment = look.comments[index];
    if (!comment) return `missing ${name}`;
    if (!nonEmpty(comment.id)) return `${name} with an empty comment id`;
    const parent = index ? look.comments[0]?.id ?? null : null;
    if (index && comment.id === look.comments[0]?.id) return `${name} reused the question's comment id`;
    if (comment.words !== words) return `${name} with other words: ${comment.words}`;
    if (comment.parent !== parent) return `${name} at another place in the thread`;
  }
  const words = expected.map(comment => comment.words);
  if (JSON.stringify(look.shown) !== JSON.stringify(words)) {
    const evidence = commentThreadEvidenceProblem(look, words);
    return `other words in the comments pane: ${JSON.stringify(look.shown)}${evidence ? ` (${evidence})` : ""}`;
  }
  return null;
}

function checkCommentPairAuthors(
  look: Look,
  expected: readonly { name: string; author: string; personId?: string | undefined; words: string }[],
  allowMissingVisible = false,
  peers: readonly PeerIdentity[] = []
): string | null {
  for (const [index, { name, author, personId, words }] of expected.entries()) {
    const comment = look.comments[index];
    if (comment && !samePeerAuthor(comment.author, { name: author, personId })) {
      const described = peers.length ? describeAuthor(comment.author, peers) : comment.author;
      return `${name} from ${described} instead of ${author}`;
    }
    const paneErr = checkCommentVisibleAuthor(look, words, author, name, allowMissingVisible || !comment);
    if (paneErr) return paneErr;
  }
  return null;
}

function findWordingPlaces(look: Look, words: string): WordingPlace[] {
  const found = look.places.filter(entry => entry.words.includes(words));
  const hasNotePlace = found.some(entry => entry.place.startsWith("note:"));
  if (!hasNotePlace && look.note.includes(words)) {
    const visible = look.noteShown === undefined ? true : look.noteShown.includes(words);
    found.push({ place: `note:${TARGET_NOTE}`, words: look.note, author: blameAuthorOf(look.blame, words) ?? "", uiShown: visible });
  }
  return found;
}

function findSingleComment(look: Look, words: string): Comment | undefined {
  return look.comments.find(comment => comment.words === words);
}

const SAME_SENTENCE_LEGACY_STEPS: Record<Side, readonly Step[]> = {
  here: [
    { do: "look", moment: "before" },
    { do: "pause" },
    { do: "say", cue: "paused" },
    { do: "hear", cue: "paused" },
    { do: "edit", anchor: ANCHOR_P1 },
    { do: "look", moment: "edited" },
    { do: "say", cue: "edited" },
    { do: "hear", cue: "edited" },
    { do: "resume" },
    { do: "pull", goal: {} },
    { do: "rememberRevision" },
    { do: "say", cue: "pushed" },
    { do: "hear", cue: "merged" },
    { do: "pull", goal: { revisionChanged: true } },
    { do: "look", moment: "after" },
  ],
  mini: [
    { do: "look", moment: "before" },
    { do: "pause" },
    { do: "hear", cue: "paused" },
    { do: "say", cue: "paused" },
    { do: "edit", anchor: ANCHOR_P1 },
    { do: "look", moment: "edited" },
    { do: "hear", cue: "edited" },
    { do: "say", cue: "edited" },
    { do: "hear", cue: "pushed" },
    { do: "resume" },
    { do: "pull", goal: {} },
    { do: "look", moment: "after" },
    { do: "say", cue: "merged" },
  ],
};

const SAME_SENTENCE_ORBIT_STEPS: Record<Side, readonly Step[]> = {
  here: [
    { do: "look", moment: "before" },
    { do: "pause" },
    { do: "say", cue: "paused" },
    { do: "hear", cue: "paused" },
    { do: "edit", anchor: ANCHOR_P1 },
    { do: "look", moment: "edited" },
    { do: "say", cue: "edited" },
    { do: "hear", cue: "edited" },
    { do: "resume" },
    { do: "pull", goal: {} },
    { do: "rememberRevision" },
    { do: "say", cue: "pushed" },
    { do: "hear", cue: "merged" },
    { do: "pull", goal: { revisionChanged: true } },
    { do: "reviewConflict", moment: "conflict" },
    { do: "shot", name: "same-sentence-conflict" },
    { do: "say", cue: "hereReady" },
    { do: "hear", cue: "miniReady" },
    { do: "hear", cue: "chosen" },
    { do: "closeConflict" },
    { do: "pull", goal: {} },
    { do: "look", moment: "after" },
    { do: "shot", name: "same-sentence-after" },
  ],
  mini: [
    { do: "look", moment: "before" },
    { do: "pause" },
    { do: "hear", cue: "paused" },
    { do: "say", cue: "paused" },
    { do: "edit", anchor: ANCHOR_P1 },
    { do: "look", moment: "edited" },
    { do: "hear", cue: "edited" },
    { do: "say", cue: "edited" },
    { do: "hear", cue: "pushed" },
    { do: "resume" },
    { do: "pull", goal: {} },
    { do: "say", cue: "merged" },
    { do: "reviewConflict", moment: "conflict" },
    { do: "shot", name: "same-sentence-conflict" },
    { do: "say", cue: "miniReady" },
    { do: "hear", cue: "hereReady" },
    { do: "chooseConflict" },
    { do: "pull", goal: {} },
    { do: "say", cue: "chosen" },
    { do: "look", moment: "after" },
    { do: "shot", name: "same-sentence-after" },
  ],
};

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
      const peers = peersOf(plan, reports);
      const question = { name: "the question", author: plan.people.here, personId: reports.here.personId, words: plan.words.here.comment! };
      const answer = { name: "the answer", author: plan.people.mini, personId: reports.mini.personId, words: plan.words.mini.comment! };
      const commentsGap = findGap(reports, "comments");
      const checks: NamedCheck[] = [];

      if (commentsGap) {
        checks.push(unproven("clean-start", commentsGap.reason));
      } else {
        let cleanDiff: string | null = null;
        for (const side of sides) {
          const report = reports[side];
          const diff = checkCommentPairStructure(report.looks.before!, []);
          if (diff) { cleanDiff = `before the question, the app of ${report.person} (${side}) showed ${diff}`; break; }
        }
        checks.push(cleanDiff ? fail("clean-start", cleanDiff) : pass("clean-start", "both apps started with no comments"));
      }

      const pauseGap = findGap(reports, "pause");
      if (commentsGap) {
        checks.push(unproven("question-delivered", commentsGap.reason));
      } else if (pauseGap) {
        checks.push(unproven("question-delivered", pauseGap.reason));
      } else {
        let qDiff: string | null = null;
        for (const side of sides) {
          const report = reports[side];
          const diff = checkCommentPairStructure(report.looks.question!, [question]);
          if (diff) { qDiff = `after the question, the app of ${report.person} (${side}) showed ${diff}`; break; }
        }
        checks.push(qDiff ? fail("question-delivered", qDiff) : pass("question-delivered", "both apps showed the question alone in one thread"));
      }

      if (commentsGap) {
        checks.push(unproven("words-kept", commentsGap.reason));
        checks.push(unproven("convergence", commentsGap.reason));
      } else {
        let keptDiff: string | null = null;
        for (const side of sides) {
          const report = reports[side];
          const diff = checkCommentPairStructure(report.looks.answer!, [question, answer]);
          if (diff) { keptDiff = `after the answer, the app of ${report.person} (${side}) showed ${diff}`; break; }
          const qBefore = report.looks.question!.comments[0]?.id;
          const qAfter = report.looks.answer!.comments[0]?.id;
          if (qBefore && qAfter && qBefore !== qAfter) {
            keptDiff = `after the answer, the app of ${report.person} (${side}) changed the question's comment id from ${qBefore} to ${qAfter}`;
            break;
          }
        }
        checks.push(keptDiff ? fail("words-kept", keptDiff) : pass("words-kept", "both apps visibly showed the question and reply with stable ids"));

        let convDiff: string | null = null;
        const hereQ = reports.here.looks.answer!.comments[0]?.id;
        const miniQ = reports.mini.looks.answer!.comments[0]?.id;
        if (hereQ && miniQ && hereQ !== miniQ) {
          convDiff = `after the answer, the question's comment id differed between Macs (${hereQ} vs ${miniQ})`;
        }
        const hereA = reports.here.looks.answer!.comments[1]?.id;
        const miniA = reports.mini.looks.answer!.comments[1]?.id;
        if (!convDiff && hereA && miniA && hereA !== miniA) {
          convDiff = `after the answer, the answer's comment id differed between Macs (${hereA} vs ${miniA})`;
        }
        checks.push(convDiff ? fail("convergence", convDiff) : pass("convergence", "both Macs converged on the same thread and comment ids"));
      }

      let authDiff: string | null = null;
      const moments = [
        { moment: "question", label: "after the question", expected: [question] },
        { moment: "answer", label: "after the answer", expected: [question, answer] },
      ] as const;
      for (const { moment, label, expected } of moments) {
        if (authDiff) break;
        for (const side of sides) {
          const report = reports[side];
          const diff = checkCommentPairAuthors(report.looks[moment]!, expected, Boolean(commentsGap), peers);
          if (diff) { authDiff = `${label}, the app of ${report.person} (${side}) showed ${diff}`; break; }
        }
      }
      checks.push(
        authDiff ? fail("authorship", authDiff)
          : commentsGap ? unproven("authorship", commentsGap.reason)
          : pass("authorship", "both comments had the right author in records and visible pane")
      );

      checks.push(checkSettledSides(reports, "answer", "after the answer", "both apps settled as synced"));

      return { checks };
    },
  },

  paragraphs: {
    id: "paragraphs",
    title: "Both change the same note at the same time in different paragraphs",
    note: TARGET_NOTE,
    openQuote: ANCHOR_P1,
    moments: {
      here: ["before", "edited", "after"],
      mini: ["before", "edited", "after"],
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
        { do: "look", moment: "edited" },
        { do: "say", cue: "edited" },
        { do: "hear", cue: "edited" },
        { do: "resume" },
        { do: "pull", goal: {} },
        { do: "rememberRevision" },
        { do: "say", cue: "pushed" },
        { do: "hear", cue: "merged" },
        { do: "pull", goal: { revisionChanged: true } },
        { do: "look", moment: "after" },
        { do: "shot", name: "paragraphs-after" },
        { do: "hear", cue: "self-promoted" },
        { do: "sync" },
        { do: "rights", check: "maintainers" },
        { do: "rights", check: "appoint-maintainer" },
        { do: "pull", goal: {} },
        { do: "say", cue: "appointed" },
        { do: "hear", cue: "appointed-ack" },
        { do: "rights", check: "remove-maintainer" },
        { do: "pull", goal: {} },
        { do: "say", cue: "removed" },
        { do: "hear", cue: "checked" },
        { do: "pull", goal: {} },
        { do: "rights", check: "observe-removed" },
      ],
      mini: [
        { do: "look", moment: "before" },
        { do: "pause" },
        { do: "hear", cue: "paused" },
        { do: "say", cue: "paused" },
        { do: "edit", anchor: ANCHOR_P2 },
        { do: "look", moment: "edited" },
        { do: "hear", cue: "edited" },
        { do: "say", cue: "edited" },
        { do: "hear", cue: "pushed" },
        { do: "resume" },
        { do: "pull", goal: {} },
        { do: "look", moment: "after" },
        { do: "shot", name: "paragraphs-after" },
        { do: "say", cue: "merged" },
        { do: "rights", check: "self-promote" },
        { do: "sync" },
        { do: "say", cue: "self-promoted" },
        { do: "hear", cue: "appointed" },
        { do: "pull", goal: {} },
        { do: "rights", check: "accept-appointment" },
        { do: "sync" },
        { do: "say", cue: "appointed-ack" },
        { do: "hear", cue: "removed" },
        { do: "pull", goal: {} },
        { do: "rights", check: "after-removal" },
        { do: "sync" },
        { do: "say", cue: "checked" },
      ],
    },
    check(plan, reports) {
      const hereWords = plan.words.here.note!;
      const miniWords = plan.words.mini.note!;
      const checks: NamedCheck[] = [];

      let cleanDiff: string | null = null;
      for (const side of sides) {
        const report = reports[side];
        const before = report.looks.before!;
        if (before.note.includes(hereWords) || before.note.includes(miniWords)) {
          cleanDiff = `before editing, the app of ${report.person} (${side}) already contained planned edits`;
          break;
        }
      }
      checks.push(cleanDiff ? fail("clean-start", cleanDiff) : pass("clean-start", "neither planned paragraph existed before editing"));

      const pauseGap = findGap(reports, "pause");
      if (pauseGap) {
        checks.push(unproven("isolation", pauseGap.reason));
      } else {
        let isoDiff: string | null = null;
        for (const side of sides) {
          const other: Side = side === "here" ? "mini" : "here";
          const report = reports[side];
          const edited = report.looks.edited!;
          const ownWords = plan.words[side].note!;
          const otherWords = plan.words[other].note!;
          if (!edited.note.includes(ownWords)) { isoDiff = `after editing while paused, the app of ${report.person} (${side}) did not contain its own paragraph`; break; }
          if (edited.note.includes(otherWords)) { isoDiff = `after editing while paused, the app of ${report.person} (${side}) already showed ${plan.people[other]}'s paragraph`; break; }
          if (!edited.sync.onlyLocal) { isoDiff = `after editing while paused, the app of ${report.person} (${side}) had no local-only changes`; break; }
        }
        checks.push(isoDiff ? fail("isolation", isoDiff) : pass("isolation", "both paused editors kept only their own local-only edit"));
      }

      let keptDiff: string | null = null;
      let keptUnproven: string | null = null;
      for (const side of sides) {
        const other: Side = side === "here" ? "mini" : "here";
        const report = reports[side];
        const after = report.looks.after!;
        const markers = checkNoteMarkers(after, "at the end", report.person, side);
        if (markers) { keptDiff = markers; break; }
        const ownDiff = checkNoteWordKept(after, plan.words[side].note!, `${plan.people[side]}'s paragraph`);
        if (ownDiff) { keptDiff = `at the end, the app of ${report.person} (${side}) had ${ownDiff}`; break; }
        const otherDiff = checkNoteWordKept(after, plan.words[other].note!, `${plan.people[other]}'s paragraph`);
        if (otherDiff) {
          const incomingGap = findSideGap(report, "incoming-notes");
          if (incomingGap && !after.note.includes(plan.words[other].note!)) {
            keptUnproven ||= incomingGap.reason;
          } else {
            keptDiff = `at the end, the app of ${report.person} (${side}) had ${otherDiff}`;
            break;
          }
        }
      }
      checks.push(
        keptDiff ? fail("words-kept", keptDiff)
          : keptUnproven ? unproven("words-kept", keptUnproven)
          : pass("words-kept", "both paragraphs stayed visibly present with no conflict markers")
      );

      const conv = checkNoteConvergence(reports, "at the end");
      checks.push(
        conv.word === "failed" ? fail("convergence", conv.reason)
          : conv.word === "unproven" ? unproven("convergence", conv.reason)
          : pass("convergence", "both Macs showed identical final note text matching each open editor")
      );

      const noteAuthorGap = findGap(reports, "note-authorship");
      if (noteAuthorGap) {
        checks.push(unproven("authorship", noteAuthorGap.reason));
      } else {
        let authDiff: string | null = null;
        let authUnproven: string | null = null;
        for (const side of sides) {
          const other: Side = side === "here" ? "mini" : "here";
          const report = reports[side];
          const after = report.looks.after!;
          const incomingGap = findSideGap(report, "incoming-notes");
          const hereAuth = checkNoteAuthor(after, hereWords, plan.people.here, `${plan.people.here}'s paragraph`);
          if (hereAuth) { authDiff = `at the end, the app of ${report.person} (${side}) had ${hereAuth}`; break; }
          const miniAuth = checkNoteAuthor(after, miniWords, plan.people.mini, `${plan.people.mini}'s paragraph`);
          if (miniAuth) { authDiff = `at the end, the app of ${report.person} (${side}) had ${miniAuth}`; break; }
          if (incomingGap && !after.note.includes(plan.words[other].note!)) {
            authUnproven ||= incomingGap.reason;
          }
        }
        checks.push(
          authDiff ? fail("authorship", authDiff)
            : authUnproven ? unproven("authorship", authUnproven)
            : pass("authorship", "both paragraphs were attributed to their authors in the note")
        );
      }

      checks.push(checkSettledSides(reports, "after", "at the end", "both apps settled as synced"));

      const hereRights = reports.here.checks?.rights, miniRights = reports.mini.checks?.rights;
      if (reports.here.adapter === "orbit" && reports.mini.adapter === "orbit" && hereRights && miniRights) {
        const joiner = miniRights, admin = hereRights;
        const joinFailures: string[] = [];
        if (joiner.selfPromoteRefused !== true) joinFailures.push("guard.hand-over-maintainers was not refused" + (joiner.selfPromoteError ? ": " + joiner.selfPromoteError : ""));
        if (!joiner.joinerPerson) joinFailures.push("the joined member had no person id");
        if (joiner.joinerMaintainsBefore === true || (joiner.joinerMaintainersBefore ?? []).includes(joiner.joinerPerson ?? "")) joinFailures.push("the joined member appears as a maintainer on his own device");
        if (admin.adminMaintains !== true) joinFailures.push("the founder is not a maintainer after the join attempt");
        const listed = admin.adminMaintainers ?? [];
        if (listed.includes(plan.people.mini) || (joiner.joinerPerson && listed.includes(joiner.joinerPerson))) joinFailures.push("the founder sees the joined member in the maintainer list");
        checks.push(
          joinFailures.length ? fail("rights-join", joinFailures.join("; "))
            : pass("rights-join", "the joined member could not make himself a maintainer and the founder's maintainer list stayed unchanged")
        );

        const removedFailures: string[] = [];
        if (admin.appointed !== true) removedFailures.push("the founder could not appoint the member as maintainer" + (admin.appointedError ? ": " + admin.appointedError : ""));
        if (joiner.joinerMaintainsAppointed !== true) removedFailures.push("the appointed maintainer's device did not show the appointment");
        if (admin.removedMaintainer !== true) removedFailures.push("the founder could not remove the maintainer" + (admin.removedMaintainerError ? ": " + admin.removedMaintainerError : ""));
        if (joiner.joinerMaintainsAfter === true || (joiner.joinerMaintainersAfter ?? []).includes(joiner.joinerPerson ?? "")) removedFailures.push("the removed maintainer still appears as a maintainer on his own device");
        if (joiner.removedWriteRefused !== true) removedFailures.push("the removed maintainer's write to team protection was not refused" + (joiner.removedWriteError ? ": " + joiner.removedWriteError : ""));
        const after = admin.adminMaintainersAfter ?? [];
        if (after.includes(plan.people.mini) || (joiner.joinerPerson && after.includes(joiner.joinerPerson))) removedFailures.push("the founder still sees the removed maintainer in the maintainer list");
        checks.push(
          removedFailures.length ? fail("rights-removed", removedFailures.join("; "))
            : pass("rights-removed", "the appointed maintainer lost the right to write team protection when removed, and the founder still held the list")
        );
      }

      return { checks };
    },
  },

  "same-sentence": {
    id: "same-sentence",
    title: "Both change the same sentence and both wordings stay findable",
    note: TARGET_NOTE,
    openQuote: ANCHOR_P1,
    moments: {
      here: ["before", "edited", "after"],
      mini: ["before", "edited", "after"],
    },
    requiredWords: {
      here: ["note"],
      mini: ["note"],
    },
    makeWords: token => ({
      here: { note: `甲组把第 ${token()} 项里程碑改到周三。` },
      mini: { note: `乙组把第 ${token()} 项里程碑改到周五。` },
    }),
    steps: SAME_SENTENCE_LEGACY_STEPS,
    buildSteps: (_order: JourneyOrder, adapter?: AdapterName) => (adapter === "orbit" ? SAME_SENTENCE_ORBIT_STEPS : SAME_SENTENCE_LEGACY_STEPS),
    check(plan, reports) {
      const hereWords = plan.words.here.note!;
      const miniWords = plan.words.mini.note!;
      const checks: NamedCheck[] = [];

      let cleanDiff: string | null = null;
      for (const side of sides) {
        const report = reports[side];
        const before = report.looks.before!;
        if (findWordingPlaces(before, hereWords).length || findWordingPlaces(before, miniWords).length) {
          cleanDiff = `before editing, the app of ${report.person} (${side}) already contained planned wordings`;
          break;
        }
      }
      checks.push(cleanDiff ? fail("clean-start", cleanDiff) : pass("clean-start", "neither planned wording existed before editing"));

      const pauseGap = findGap(reports, "pause");
      if (pauseGap) {
        checks.push(unproven("isolation", pauseGap.reason));
      } else {
        let isoDiff: string | null = null;
        for (const side of sides) {
          const other: Side = side === "here" ? "mini" : "here";
          const report = reports[side];
          const edited = report.looks.edited!;
          const ownWords = plan.words[side].note!;
          const otherWords = plan.words[other].note!;
          if (!edited.note.includes(ownWords)) { isoDiff = `after editing while paused, the app of ${report.person} (${side}) did not contain its own wording`; break; }
          if (edited.note.includes(otherWords)) { isoDiff = `after editing while paused, the app of ${report.person} (${side}) already showed ${plan.people[other]}'s wording`; break; }
          if (!edited.sync.onlyLocal) { isoDiff = `after editing while paused, the app of ${report.person} (${side}) had no local-only changes`; break; }
        }
        checks.push(isoDiff ? fail("isolation", isoDiff) : pass("isolation", "both paused editors kept only their own local-only wording"));
      }

      const resolution = reports.here.looks.conflict !== undefined || reports.mini.looks.conflict !== undefined;
      if (resolution) {
        const conflictGap = findGap(reports, "conflict-ui");
        const squash = (value: string) => value.replace(/\s+/g, "");
        let shownDiff: string | null = null;
        let shownUnproven: string | null = null;
        for (const side of sides) {
          const report = reports[side];
          const evidence = report.looks.conflict?.conflict;
          if (!evidence || !evidence.dialog?.shown) {
            if (conflictGap) shownUnproven ||= conflictGap.reason;
            else if (!evidence) shownDiff ||= `the conflict dialog evidence was missing on ${side}`;
            else if (evidence.error) shownUnproven ||= evidence.error;
            else shownDiff ||= `the conflict dialog did not show both wordings on ${side} (total=${evidence.total})`;
            continue;
          }
          const halves = evidence.dialog.halves;
          if (halves.length < 2) {
            shownDiff ||= `on ${side} the conflict dialog showed ${halves.length} .orbit-pair-half sides instead of two`;
            continue;
          }
          const hereHalves = halves.filter(half => squash(half).includes(squash(hereWords)));
          const miniHalves = halves.filter(half => squash(half).includes(squash(miniWords)));
          if (!hereHalves.length || !miniHalves.length) {
            shownDiff ||= `on ${side} .orbit-pair-half did not show both wordings`;
          } else if (hereHalves.some(half => squash(half).includes(squash(miniWords)))) {
            shownDiff ||= `on ${side} both wordings sat in the same .orbit-pair-half instead of two sides`;
          }
        }
        checks.push(
          shownDiff ? fail("conflict-shown", shownDiff)
            : shownUnproven ? unproven("conflict-shown", shownUnproven)
            : pass("conflict-shown", "both Macs showed the conflict dialog with each wording in its own .orbit-pair-half")
        );

        const afterHere = reports.here.looks.after!;
        const afterMini = reports.mini.looks.after!;
        const hereOnly = afterHere.note.includes(hereWords) && !afterHere.note.includes(miniWords);
        const miniOnly = afterHere.note.includes(miniWords) && !afterHere.note.includes(hereWords);
        const chosenSide: Side | null = hereOnly ? "here" : miniOnly ? "mini" : null;
        const chosenWords = hereOnly ? hereWords : miniOnly ? miniWords : "";
        const chosenAuthor = chosenSide ? plan.people[chosenSide] : "";
        let keptDiff: string | null = null;
        let keptUnproven: string | null = null;
        if (!chosenSide) {
          if (conflictGap) keptUnproven ||= conflictGap.reason;
          else keptDiff = `after resolving, the note of ${reports.here.person} (here) did not keep exactly one wording (here=${afterHere.note.includes(hereWords)}, mini=${afterHere.note.includes(miniWords)})`;
        }
        for (const side of sides) {
          const report = reports[side];
          const after = report.looks.after!;
          const markers = checkNoteMarkers(after, "at the end", report.person, side);
          if (markers && !keptUnproven && !keptDiff) keptDiff = markers;
          if (chosenSide && !after.note.includes(chosenWords)) {
            const incomingGap = findSideGap(report, "incoming-notes");
            if (incomingGap) keptUnproven ||= incomingGap.reason;
            else keptDiff ||= `at the end, the app of ${report.person} (${side}) did not keep the chosen wording`;
          } else if (chosenSide && !noteWordVisible(after, chosenWords)) {
            keptDiff ||= `at the end, the app of ${report.person} (${side}) did not visibly show the chosen wording in the note`;
          }
          if (chosenSide) {
            const other = chosenSide === "here" ? miniWords : hereWords;
            if (after.note.includes(other)) keptDiff ||= `at the end, the app of ${report.person} (${side}) still contained the unchosen wording`;
          }
          const editor = checkRenderedEditor(after, "at the end", report.person, side);
          if (editor.word === "failed") keptDiff ||= editor.reason;
          else if (editor.word === "unproven") keptUnproven ||= editor.reason;
          const afterConflict = after.conflict;
          if (!afterConflict || afterConflict.error) {
            if (conflictGap) keptUnproven ||= conflictGap.reason;
            else if (afterConflict?.error) keptUnproven ||= afterConflict.error;
            else keptDiff ||= `the app of ${report.person} (${side}) did not report sync.list-conflicts after resolving`;
          } else if (afterConflict.total !== 0) {
            keptDiff ||= `at the end, the app of ${report.person} (${side}) still listed ${afterConflict.total} conflict(s)`;
          }
        }
        const chooser = [reports.here, reports.mini].find(report => report.looks.after?.conflict?.choice);
        if (!keptDiff && !keptUnproven) {
          if (!chooser) {
            if (conflictGap) keptUnproven ||= conflictGap.reason;
            else keptDiff = "no Mac recorded clicking a real choice button in the conflict dialog";
          } else {
            const choice = chooser.looks.after!.conflict!.choice!;
            if (!choice.dialogClosed) keptDiff = `the conflict dialog did not close on ${chooser.side} after choosing`;
            else if (choice.afterTotal !== 0) keptDiff = `sync.list-conflicts did not reach total 0 on ${chooser.side} after choosing`;
            else if (chosenWords && squash(choice.wording) !== squash(chosenWords)) {
              keptDiff = `the clicked choice ${choice.wording} did not match the chosen wording in the note`;
            }
          }
        }
        checks.push(
          keptDiff ? fail("words-kept", keptDiff)
            : keptUnproven ? unproven("words-kept", keptUnproven)
            : pass("words-kept", "the chosen wording stayed visibly present with no conflict markers and the conflict list was empty")
        );

        let convDiff: string | null = null;
        let convUnproven: string | null = null;
        const conv = checkNoteConvergence(reports, "at the end");
        if (conv.word === "failed") convDiff = conv.reason;
        else if (conv.word === "unproven") convUnproven ||= conv.reason;
        if (!convDiff && !convUnproven) {
          if (!afterHere.noteSha256 || !afterMini.noteSha256) {
            convUnproven = "the adapter did not report raw note bytes on both Macs";
          } else if (afterHere.noteSha256 !== afterMini.noteSha256 || afterHere.noteBytes !== afterMini.noteBytes) {
            convDiff = `the note bytes differed between here (${afterHere.noteBytes ?? "?"} B, ${afterHere.noteSha256.slice(0, 12)}) and mini (${afterMini.noteBytes ?? "?"} B, ${afterMini.noteSha256.slice(0, 12)})`;
          }
        }
        checks.push(
          convDiff ? fail("convergence", convDiff)
            : convUnproven ? unproven("convergence", convUnproven)
            : pass("convergence", "both Macs held byte-identical notes (noteSha256 and noteBytes equal) matching their open editors")
        );

        const noteAuthorGap = findGap(reports, "note-authorship");
        let authDiff: string | null = null;
        if (noteAuthorGap) {
          checks.push(unproven("authorship", noteAuthorGap.reason));
        } else {
          if (chosenSide) {
            for (const side of sides) {
              const report = reports[side];
              const auth = checkNoteAuthor(report.looks.after!, chosenWords, chosenAuthor, `${chosenAuthor}'s chosen wording`);
              if (auth) { authDiff = `at the end, the app of ${report.person} (${side}) had ${auth}`; break; }
            }
          }
          checks.push(authDiff ? fail("authorship", authDiff) : pass("authorship", "the chosen wording kept the right author on both Macs"));
        }

        checks.push(checkSettledSides(reports, "after", "at the end", "both apps settled as synced"));
        return { checks };
      }

      const held = sides.find(side => reports[side].looks.after!.sync.state.includes("held:clash"));
      const other = held === "here" ? "mini" : "here";
      const separate = held && sides.every(side => {
        const after = reports[side].looks.after!, own = plan.words[side].note!;
        return after.note.includes(own) && after.noteShown?.includes(own);
      });
      const heldReason = held && separate
        ? `${plan.people[held]}'s wording on ${held} is held in a clash; ${plan.people[other]}'s wording remains on ${other}. Both are saved and visible in their own editors`
        : null;
      const foundPlaces: Record<Side, Record<Side, string[]>> = {
        here: { here: [], mini: [] },
        mini: { here: [], mini: [] },
      };
      let keptDiff: string | null = null;
      let keptUnproven: string | null = null;
      for (const side of sides) {
        const report = reports[side];
        const after = report.looks.after!;
        const markers = checkNoteMarkers(after, "at the end", report.person, side);
        if (markers) keptDiff ||= markers;
        const conflictGap = findSideGap(report, "conflict-ui");
        const incomingGap = findSideGap(report, "incoming-notes");
        for (const authorSide of sides) {
          const otherAuthor: Side = authorSide === "here" ? "mini" : "here";
          const words = plan.words[authorSide].note!;
          const otherWords = plan.words[otherAuthor].note!;
          const author = plan.people[authorSide];
          const matches = findWordingPlaces(after, words);
          if (!matches.length) {
            if (heldReason && authorSide !== side) {
              keptUnproven ||= heldReason + "; the two alternatives were not shown together on both Macs";
              continue;
            }
            if (after.note.includes(otherWords) && (conflictGap || (authorSide !== side && incomingGap))) {
              keptUnproven ||= (conflictGap ?? incomingGap)!.reason;
              continue;
            }
            keptDiff ||= `at the end, the app of ${report.person} (${side}) lost ${author}'s wording`;
            continue;
          }
          const visible = matches.filter(entry => entry.uiShown);
          if (!visible.length) {
            keptDiff ||= `at the end, the app of ${report.person} (${side}) did not surface ${author}'s wording in the interface (only in ${matches.map(m => m.place).join(", ")})`;
            continue;
          }
          if (after.note.includes(words) && !noteWordVisible(after, words)) {
            keptDiff ||= `at the end, the app of ${report.person} (${side}) did not visibly show ${author}'s wording in the note`;
          }
          foundPlaces[side][authorSide] = [...new Set(visible.map(entry => entry.place))];
        }
      }
      checks.push(
        keptDiff ? fail("words-kept", keptDiff)
          : keptUnproven ? unproven("words-kept", keptUnproven)
          : pass("words-kept", "both wordings stayed visibly findable on both Macs")
      );

      const conv = checkNoteConvergence(reports, "at the end");
      checks.push(
        conv.word === "failed" ? fail("convergence", heldReason ?? conv.reason)
          : conv.word === "unproven" ? unproven("convergence", conv.reason)
          : pass("convergence", "both Macs showed identical final note text matching each open editor")
      );

      const noteAuthorGap = findGap(reports, "note-authorship");
      let authDiff: string | null = null;
      let authUnproven: string | null = null;
      for (const side of sides) {
        if (authDiff) break;
        const report = reports[side];
        const after = report.looks.after!;
        const conflictGap = findSideGap(report, "conflict-ui");
        const incomingGap = findSideGap(report, "incoming-notes");
        for (const authorSide of sides) {
          const words = plan.words[authorSide].note!;
          const author = plan.people[authorSide];
          const matches = findWordingPlaces(after, words);
          const visible = matches.filter(entry => entry.uiShown);
          const inNote = after.note.includes(words) || matches.some(entry => entry.place.startsWith("note:"));
          if (!matches.length) {
            if (conflictGap) authUnproven ||= conflictGap.reason;
            else if (authorSide !== side && incomingGap) authUnproven ||= incomingGap.reason;
          }
          if (inNote) {
            if (noteAuthorGap) {
              authUnproven ||= noteAuthorGap.reason;
            } else {
              const notePlaces = matches.filter(entry => entry.place.startsWith("note:"));
              const badNotePlace = notePlaces.find(entry => entry.author !== author);
              if (badNotePlace) {
                authDiff = `at the end, the app of ${report.person} (${side}) attributed ${author}'s wording to ${badNotePlace.author || "nobody"} instead of ${author} in ${badNotePlace.place}`;
                break;
              }
              if (after.note.includes(words)) {
                const blamed = blameAuthorOf(after.blame, words);
                if (blamed !== author) {
                  authDiff = `at the end, the app of ${report.person} (${side}) attributed ${author}'s wording to ${blamed ?? "nobody"} instead of ${author} in note:${TARGET_NOTE}`;
                  break;
                }
              }
            }
          }
          const nonNoteVisible = visible.filter(entry => !entry.place.startsWith("note:"));
          const badOther = nonNoteVisible.find(entry => entry.author !== author);
          if (badOther) {
            authDiff = `at the end, the app of ${report.person} (${side}) attributed ${author}'s wording to ${badOther.author || "nobody"} instead of ${author} in ${badOther.place}`;
            break;
          }
          if (visible.length > 0) {
            const attributed = visible.filter(entry => entry.author === author);
            if (!attributed.length && !(noteAuthorGap && visible.every(entry => entry.place.startsWith("note:")))) {
              const seen = [...new Set(visible.map(entry => entry.author || "nobody"))].join(", ");
              authDiff = `at the end, the app of ${report.person} (${side}) attributed ${author}'s wording to ${seen} instead of ${author}`;
              break;
            }
          }
        }
      }
      checks.push(
        authDiff ? fail("authorship", authDiff)
          : authUnproven ? unproven("authorship", authUnproven)
          : pass("authorship", "both wordings had the right author in every visible place (note, card, copy)")
      );

      checks.push(checkSettledSides(reports, "after", "at the end", "both apps settled as synced"));

      return { checks, places: foundPlaces };
    },
  },

  offline: {
    id: "offline",
    title: "One writes a comment and a note change while cut off, then meets the other",
    note: TARGET_NOTE,
    openQuote: ANCHOR_P1,
    moments: {
      here: ["before", "edited", "whileCutOff", "after"],
      mini: ["before", "edited", "whileOtherCutOff", "after"],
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
        { do: "look", moment: "edited" },
        { do: "comment", anchor: ANCHOR_H1 },
        { do: "sync" },
        { do: "look", moment: "whileCutOff" },
        { do: "rememberRevision" },
        { do: "say", cue: "wroteOffline" },
        { do: "hear", cue: "miniPushed" },
        { do: "reconnect" },
        { do: "pull", goal: { comments: 2, revisionChanged: true } },
        { do: "look", moment: "after" },
        { do: "say", cue: "reconnected" },
      ],
      mini: [
        { do: "look", moment: "before" },
        { do: "hear", cue: "cutoff" },
        { do: "hear", cue: "wroteOffline" },
        { do: "edit", anchor: ANCHOR_P2 },
        { do: "look", moment: "edited" },
        { do: "comment", anchor: ANCHOR_H2 },
        { do: "pull", goal: { comments: 1 } },
        { do: "rememberRevision" },
        { do: "look", moment: "whileOtherCutOff" },
        { do: "say", cue: "miniPushed" },
        { do: "hear", cue: "reconnected" },
        { do: "pull", goal: { comments: 2, revisionChanged: true } },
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
      const commentsGap = findGap(reports, "comments");
      const checks: NamedCheck[] = [];

      let cleanDiff: string | null = null;
      for (const side of sides) {
        const report = reports[side];
        const before = report.looks.before!;
        if (before.note.includes(hereNote) || before.note.includes(miniNote)) {
          cleanDiff = `before disconnecting, the app of ${report.person} (${side}) was not clean`;
          break;
        }
        if (!commentsGap && (before.comments.length !== 0 || before.threads !== 0)) {
          cleanDiff = `before disconnecting, the app of ${report.person} (${side}) was not clean`;
          break;
        }
      }
      checks.push(cleanDiff ? fail("clean-start", cleanDiff) : pass("clean-start", "both apps started clean before disconnect"));

      const hereEdited = reports.here.looks.edited!;
      const miniEdited = reports.mini.looks.edited!;
      const cutOff = reports.here.looks.whileCutOff!;
      const otherCutOff = reports.mini.looks.whileOtherCutOff!;
      const cutOffComment = findSingleComment(cutOff, hereComment);
      const onlineComment = findSingleComment(otherCutOff, miniComment);
      const herePeer = peerOf(plan, reports, "here");
      const miniPeer = peerOf(plan, reports, "mini");
      const peers = peersOf(plan, reports);
      let isoDiff: string | null = null;
      let isoUnproven: string | null = null;
      if (!hereEdited.note.includes(hereNote)) isoDiff = `right after editing while cut off, the app of ${reports.here.person} (here) lost its own note edit`;
      else if (hereEdited.note.includes(miniNote)) isoDiff = `right after editing while cut off, the app of ${reports.here.person} (here) already showed ${plan.people.mini}'s edit`;
      else if (!hereEdited.sync.onlyLocal) isoDiff = `right after editing while cut off, the app of ${reports.here.person} (here) had no local-only changes`;
      else if (!miniEdited.note.includes(miniNote)) isoDiff = `right after editing online, the app of ${reports.mini.person} (mini) lost its own note edit`;
      else if (miniEdited.note.includes(hereNote)) isoDiff = `right after editing online, the app of ${reports.mini.person} (mini) already showed ${plan.people.here}'s edit`;
      else if (!cutOff.note.includes(hereNote)) isoDiff = `while cut off, the app of ${reports.here.person} (here) lost its own note edit`;
      else if (cutOff.note.includes(miniNote)) isoDiff = `while cut off, the app of ${reports.here.person} (here) already showed ${plan.people.mini}'s edit`;
      else if (!cutOff.sync.onlyLocal) isoDiff = `while cut off, the app of ${reports.here.person} (here) had no local-only changes to send`;
      else if (!otherCutOff.note.includes(miniNote)) isoDiff = `while here was cut off, the app of ${reports.mini.person} (mini) lost its own note edit`;
      else if (otherCutOff.note.includes(hereNote)) isoDiff = `while here was cut off, the app of ${reports.mini.person} (mini) already showed ${plan.people.here}'s edit`;
      else {
        const miniSettled = checkSettledOne(otherCutOff, "while here was cut off", reports.mini.person, "mini", reports.mini);
        if (miniSettled.word === "failed") isoDiff = miniSettled.reason;
        else if (miniSettled.word === "unproven") isoUnproven ||= miniSettled.reason;
      }
      if (!isoDiff) {
        if (commentsGap) {
          isoUnproven ||= commentsGap.reason;
        } else if (cutOff.threads !== 1) {
          isoDiff = `while cut off, the app of ${reports.here.person} (here) showed ${cutOff.threads} threads instead of 1`;
        } else if (cutOff.comments.length !== 1 || !cutOffComment) {
          isoDiff = `while cut off, the app of ${reports.here.person} (here) showed ${cutOff.comments.length} comments instead of its own comment`;
        } else if (!nonEmpty(cutOffComment.id)) {
          isoDiff = `while cut off, the app of ${reports.here.person} (here) recorded an empty comment id`;
        } else if (!cutOff.shown.includes(hereComment)) {
          const evidence = commentThreadEvidenceProblem(cutOff, [hereComment]);
          isoDiff = `while cut off, the app of ${reports.here.person} (here) did not show its comment in the comments pane${evidence ? ` (${evidence})` : ""}`;
        } else if (otherCutOff.threads !== 1) {
          isoDiff = `while here was cut off, the app of ${reports.mini.person} (mini) showed ${otherCutOff.threads} threads instead of 1`;
        } else if (otherCutOff.comments.length !== 1 || !onlineComment) {
          isoDiff = `while here was cut off, the app of ${reports.mini.person} (mini) showed ${otherCutOff.comments.length} comments instead of its own comment`;
        } else if (!nonEmpty(onlineComment.id)) {
          isoDiff = `while here was cut off, the app of ${reports.mini.person} (mini) recorded an empty comment id`;
        } else if (!otherCutOff.shown.includes(miniComment)) {
          const evidence = commentThreadEvidenceProblem(otherCutOff, [miniComment]);
          isoDiff = `while here was cut off, the app of ${reports.mini.person} (mini) did not show its comment in the comments pane${evidence ? ` (${evidence})` : ""}`;
        }
      }
      checks.push(
        isoDiff ? fail("isolation", isoDiff)
          : isoUnproven ? unproven("isolation", isoUnproven)
          : pass("isolation", "each Mac kept only its own edit and single thread while split")
      );

      let keptDiff: string | null = null;
      let keptUnproven: string | null = null;
      for (const side of sides) {
        const other: Side = side === "here" ? "mini" : "here";
        const report = reports[side];
        const after = report.looks.after!;
        const markers = checkNoteMarkers(after, "after reconnecting", report.person, side);
        if (markers) { keptDiff = markers; break; }
        const ownNote = side === "here" ? hereNote : miniNote;
        const otherNote = side === "here" ? miniNote : hereNote;
        const ownDiff = checkNoteWordKept(after, ownNote, `${plan.people[side]}'s note change`);
        if (ownDiff) { keptDiff = `after reconnecting, the app of ${report.person} (${side}) had ${ownDiff}`; break; }
        const otherDiff = checkNoteWordKept(after, otherNote, `${plan.people[other]}'s note change`);
        if (otherDiff) {
          const incomingGap = findSideGap(report, "incoming-notes");
          if (incomingGap && !after.note.includes(otherNote)) {
            keptUnproven ||= incomingGap.reason;
          } else {
            keptDiff = `after reconnecting, the app of ${report.person} (${side}) had ${otherDiff}`;
            break;
          }
        }
        if (commentsGap) {
          keptUnproven ||= commentsGap.reason;
          continue;
        }
        const cHere = findSingleComment(after, hereComment);
        const cMini = findSingleComment(after, miniComment);
        if (!cHere) { keptDiff = `after reconnecting, the app of ${report.person} (${side}) lost ${plan.people.here}'s comment`; break; }
        if (!cMini) { keptDiff = `after reconnecting, the app of ${report.person} (${side}) lost ${plan.people.mini}'s comment`; break; }
        if (after.comments.length !== 2) { keptDiff = `after reconnecting, the app of ${report.person} (${side}) showed ${after.comments.length} comments instead of 2`; break; }
        if (!nonEmpty(cHere.id) || !nonEmpty(cMini.id) || cHere.id === cMini.id) {
          keptDiff = `after reconnecting, the app of ${report.person} (${side}) had empty or duplicate comment ids`;
          break;
        }
        if (cHere.parent !== null || cMini.parent !== null) {
          keptDiff = `after reconnecting, the app of ${report.person} (${side}) nested an independent comment`;
          break;
        }
        if (after.shown.length !== 2 || !after.shown.includes(hereComment) || !after.shown.includes(miniComment)) {
          const evidence = commentThreadEvidenceProblem(after, [hereComment, miniComment]);
          keptDiff = `after reconnecting, the app of ${report.person} (${side}) showed other words in the comments pane: ${JSON.stringify(after.shown)}${evidence ? ` (${evidence})` : ""}`;
          break;
        }
      }
      if (!keptDiff && !commentsGap && cutOffComment && onlineComment) {
        const hereAfterH = findSingleComment(reports.here.looks.after!, hereComment);
        const miniAfterH = findSingleComment(reports.mini.looks.after!, hereComment);
        const hereAfterM = findSingleComment(reports.here.looks.after!, miniComment);
        const miniAfterM = findSingleComment(reports.mini.looks.after!, miniComment);
        if (hereAfterH && miniAfterH && (hereAfterH.id !== cutOffComment.id || miniAfterH.id !== cutOffComment.id)) {
          keptDiff = `after reconnecting, ${plan.people.here}'s comment id drifted (${cutOffComment.id} vs ${hereAfterH.id} / ${miniAfterH.id})`;
        } else if (hereAfterM && miniAfterM && (hereAfterM.id !== onlineComment.id || miniAfterM.id !== onlineComment.id)) {
          keptDiff = `after reconnecting, ${plan.people.mini}'s comment id drifted (${onlineComment.id} vs ${hereAfterM.id} / ${miniAfterM.id})`;
        }
      }
      checks.push(
        keptDiff ? fail("words-kept", keptDiff)
          : keptUnproven ? unproven("words-kept", keptUnproven)
          : pass("words-kept", "both note edits and both comments stayed visibly present with stable ids")
      );

      let convDiff: string | null = null;
      let convUnproven: string | null = null;
      const noteConv = checkNoteConvergence(reports, "after reconnecting");
      if (noteConv.word === "failed") convDiff = noteConv.reason;
      else if (noteConv.word === "unproven") convUnproven ||= noteConv.reason;
      if (!convDiff) {
        if (commentsGap) {
          convUnproven ||= commentsGap.reason;
        } else {
          for (const side of sides) {
            const report = reports[side];
            const after = report.looks.after!;
            if (after.threads !== 2) {
              convDiff = `after reconnecting, the app of ${report.person} (${side}) showed ${after.threads} threads instead of 2`;
              break;
            }
          }
        }
      }
      checks.push(
        convDiff ? fail("convergence", convDiff)
          : convUnproven ? unproven("convergence", convUnproven)
          : pass("convergence", "both Macs converged on identical note text and 2 separate threads")
      );

      const noteAuthorGap = findGap(reports, "note-authorship");
      let authDiff: string | null = null;
      let authUnproven: string | null = null;
      if (commentsGap) authUnproven ||= commentsGap.reason;
      if (cutOffComment && !samePeerAuthor(cutOffComment.author, herePeer)) {
        authDiff = `while cut off, the app of ${reports.here.person} (here) attributed its comment to ${describeAuthor(cutOffComment.author, peers)} instead of ${plan.people.here}`;
      }
      if (!authDiff) {
        const paneErr = checkCommentVisibleAuthor(cutOff, hereComment, plan.people.here, `${plan.people.here}'s comment`, Boolean(commentsGap) || !cutOffComment);
        if (paneErr) authDiff = `while cut off, the app of ${reports.here.person} (here) had ${paneErr}`;
      }
      if (!authDiff && onlineComment && !samePeerAuthor(onlineComment.author, miniPeer)) {
        authDiff = `while here was cut off, the app of ${reports.mini.person} (mini) attributed its comment to ${describeAuthor(onlineComment.author, peers)} instead of ${plan.people.mini}`;
      }
      if (!authDiff) {
        const paneErr = checkCommentVisibleAuthor(otherCutOff, miniComment, plan.people.mini, `${plan.people.mini}'s comment`, Boolean(commentsGap) || !onlineComment);
        if (paneErr) authDiff = `while here was cut off, the app of ${reports.mini.person} (mini) had ${paneErr}`;
      }
      for (const side of sides) {
        if (authDiff) break;
        const other: Side = side === "here" ? "mini" : "here";
        const report = reports[side];
        const after = report.looks.after!;
        const cHere = findSingleComment(after, hereComment);
        const cMini = findSingleComment(after, miniComment);
        if (cHere && !samePeerAuthor(cHere.author, herePeer)) {
          authDiff = `after reconnecting, the app of ${report.person} (${side}) attributed ${plan.people.here}'s comment to ${describeAuthor(cHere.author, peers)}`;
          break;
        }
        if (cMini && !samePeerAuthor(cMini.author, miniPeer)) {
          authDiff = `after reconnecting, the app of ${report.person} (${side}) attributed ${plan.people.mini}'s comment to ${describeAuthor(cMini.author, peers)}`;
          break;
        }
        const herePaneErr = checkCommentVisibleAuthor(after, hereComment, plan.people.here, `${plan.people.here}'s comment`, Boolean(commentsGap) || !cHere);
        if (herePaneErr) { authDiff = `after reconnecting, the app of ${report.person} (${side}) had ${herePaneErr}`; break; }
        const miniPaneErr = checkCommentVisibleAuthor(after, miniComment, plan.people.mini, `${plan.people.mini}'s comment`, Boolean(commentsGap) || !cMini);
        if (miniPaneErr) { authDiff = `after reconnecting, the app of ${report.person} (${side}) had ${miniPaneErr}`; break; }
        if (noteAuthorGap) {
          authUnproven ||= noteAuthorGap.reason;
        } else {
          const incomingGap = findSideGap(report, "incoming-notes");
          const hereNoteAuth = checkNoteAuthor(after, hereNote, plan.people.here, `${plan.people.here}'s note change`);
          if (hereNoteAuth) { authDiff = `after reconnecting, the app of ${report.person} (${side}) had ${hereNoteAuth}`; break; }
          const miniNoteAuth = checkNoteAuthor(after, miniNote, plan.people.mini, `${plan.people.mini}'s note change`);
          if (miniNoteAuth) { authDiff = `after reconnecting, the app of ${report.person} (${side}) had ${miniNoteAuth}`; break; }
          const otherNote = other === "here" ? hereNote : miniNote;
          if (incomingGap && !after.note.includes(otherNote)) authUnproven ||= incomingGap.reason;
        }
      }
      checks.push(
        authDiff ? fail("authorship", authDiff)
          : authUnproven ? unproven("authorship", authUnproven)
          : pass("authorship", "both note changes and both comments had the right author in every place")
      );

      checks.push(checkSettledSides(reports, "after", "after reconnecting", "both apps settled as synced after reconnecting"));

      return { checks };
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
        { do: "rememberRevision" },
        { do: "hear", cue: "quitBeforeSend" },
        { do: "sync" },
        { do: "look", moment: "whileOtherClosed" },
        { do: "say", cue: "checkedAbsent" },
        { do: "hear", cue: "reopenedSynced" },
        { do: "pull", goal: { revisionChanged: true } },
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
      const checks: NamedCheck[] = [];

      let cleanDiff: string | null = null;
      for (const side of sides) {
        const report = reports[side];
        if (report.looks.before!.note.includes(hereWords)) {
          cleanDiff = `before writing, the app of ${report.person} (${side}) already contained the planned text`;
          break;
        }
      }
      checks.push(cleanDiff ? fail("clean-start", cleanDiff) : pass("clean-start", "planned text did not exist before writing"));

      const beforeQuit = reports.here.looks.beforeQuit!;
      const closed = reports.mini.looks.whileOtherClosed!;
      let isoDiff: string | null = null;
      if (!beforeQuit.note.includes(hereWords)) {
        isoDiff = `before quitting, the app of ${reports.here.person} (here) did not contain the written text`;
      } else if (!beforeQuit.sync.onlyLocal) {
        isoDiff = `before quitting, the app of ${reports.here.person} (here) had already sent the written text`;
      } else if (closed.note.includes(hereWords)) {
        isoDiff = `while here was closed, the app of ${reports.mini.person} (mini) already showed ${plan.people.here}'s text`;
      }
      checks.push(isoDiff ? fail("isolation", isoDiff) : pass("isolation", "written edit stayed local before quit and absent on mini while closed"));

      let keptDiff: string | null = null;
      let keptUnproven: string | null = null;
      for (const side of sides) {
        const report = reports[side];
        const after = report.looks.after!;
        const markers = checkNoteMarkers(after, "after reopening", report.person, side);
        if (markers) { keptDiff = markers; break; }
        const diff = checkNoteWordKept(after, hereWords, `${plan.people.here}'s note change`);
        if (diff) {
          const incomingGap = side === "mini" ? findSideGap(report, "incoming-notes") : undefined;
          if (incomingGap && !after.note.includes(hereWords)) {
            keptUnproven ||= incomingGap.reason;
          } else {
            keptDiff = `after reopening, the app of ${report.person} (${side}) had ${diff}`;
            break;
          }
        }
      }
      checks.push(
        keptDiff ? fail("words-kept", keptDiff)
          : keptUnproven ? unproven("words-kept", keptUnproven)
          : pass("words-kept", "unsent edit survived quit and arrived visibly on both Macs after reopening")
      );

      const conv = checkNoteConvergence(reports, "after reopening");
      checks.push(
        conv.word === "failed" ? fail("convergence", conv.reason)
          : conv.word === "unproven" ? unproven("convergence", conv.reason)
          : pass("convergence", "both Macs showed identical note text after reopening")
      );

      const noteAuthorGap = findGap(reports, "note-authorship");
      if (noteAuthorGap) {
        checks.push(unproven("authorship", noteAuthorGap.reason));
      } else {
        let authDiff: string | null = null;
        let authUnproven: string | null = null;
        for (const side of sides) {
          const report = reports[side];
          const after = report.looks.after!;
          const diff = checkNoteAuthor(after, hereWords, plan.people.here, `${plan.people.here}'s note change`);
          if (diff) { authDiff = `after reopening, the app of ${report.person} (${side}) had ${diff}`; break; }
          if (side === "mini" && !after.note.includes(hereWords)) {
            const incomingGap = findSideGap(report, "incoming-notes");
            if (incomingGap) authUnproven ||= incomingGap.reason;
          }
        }
        checks.push(
          authDiff ? fail("authorship", authDiff)
            : authUnproven ? unproven("authorship", authUnproven)
            : pass("authorship", "reopened edit was attributed to its author in the note")
        );
      }

      checks.push(checkSettledSides(reports, "after", "after reopening", "both apps settled as synced after reopening"));

      return { checks };
    },
  },

  "while-asleep": {
    id: "while-asleep",
    title: "One Mac closes Obsidian while the other writes a note change and a comment, then reopens",
    note: TARGET_NOTE,
    openQuote: ANCHOR_P1,
    moments: {
      here: ["before", "after"],
      mini: ["before", "edited", "whileOtherAsleep", "after"],
    },
    requiredWords: {
      here: [],
      mini: ["note", "comment"],
    },
    makeWords: token => ({
      here: {},
      mini: {
        note: `对方休眠期间在第二段补充了第 ${token()} 项纪要。`,
        comment: `休眠期间批注：请上线后核对第 ${token()} 步。`,
      },
    }),
    steps: {
      here: [
        { do: "look", moment: "before" },
        { do: "rememberRevision" },
        { do: "say", cue: "ready" },
        { do: "hear", cue: "ready" },
        { do: "quit" },
        { do: "say", cue: "asleep" },
        { do: "hear", cue: "miniWrote" },
        { do: "reopen" },
        { do: "pull", goal: { comments: 1, revisionChanged: true } },
        { do: "look", moment: "after" },
        { do: "shot", name: "while-asleep-after" },
        { do: "say", cue: "awake" },
      ],
      mini: [
        { do: "look", moment: "before" },
        { do: "hear", cue: "ready" },
        { do: "say", cue: "ready" },
        { do: "hear", cue: "asleep" },
        { do: "edit", anchor: ANCHOR_P2 },
        { do: "look", moment: "edited" },
        { do: "comment", anchor: ANCHOR_H2 },
        { do: "pull", goal: { comments: 1 } },
        { do: "look", moment: "whileOtherAsleep" },
        { do: "say", cue: "miniWrote" },
        { do: "hear", cue: "awake" },
        { do: "pull", goal: { comments: 1 } },
        { do: "look", moment: "after" },
        { do: "shot", name: "while-asleep-after" },
      ],
    },
    check(plan, reports) {
      const miniNote = plan.words.mini.note!;
      const miniComment = plan.words.mini.comment!;
      const commentsGap = findGap(reports, "comments");
      const checks: NamedCheck[] = [];

      let cleanDiff: string | null = null;
      for (const side of sides) {
        const report = reports[side];
        const before = report.looks.before!;
        if (before.note.includes(miniNote)) {
          cleanDiff = `before sleeping, the app of ${report.person} (${side}) already contained the planned edit`;
          break;
        }
        if (!commentsGap && (before.comments.length !== 0 || before.threads !== 0)) {
          cleanDiff = `before sleeping, the app of ${report.person} (${side}) was not clean`;
          break;
        }
      }
      checks.push(cleanDiff ? fail("clean-start", cleanDiff) : pass("clean-start", "both apps started clean before one closed"));

      const miniEdited = reports.mini.looks.edited!;
      const asleep = reports.mini.looks.whileOtherAsleep!;
      const asleepComment = findSingleComment(asleep, miniComment);
      let isoDiff: string | null = null;
      let isoUnproven: string | null = null;
      if (!miniEdited.note.includes(miniNote)) {
        isoDiff = `right after editing while here was closed, the app of ${reports.mini.person} (mini) lost its own note edit`;
      } else if (!asleep.note.includes(miniNote)) {
        isoDiff = `while here was closed, the app of ${reports.mini.person} (mini) lost its own note edit`;
      } else {
        const miniSettled = checkSettledOne(asleep, "while here was closed", reports.mini.person, "mini", reports.mini);
        if (miniSettled.word === "failed") isoDiff = miniSettled.reason;
        else if (miniSettled.word === "unproven") isoUnproven ||= miniSettled.reason;
      }
      if (!isoDiff) {
        if (commentsGap) {
          isoUnproven ||= commentsGap.reason;
        } else if (asleep.threads !== 1) {
          isoDiff = `while here was closed, the app of ${reports.mini.person} (mini) showed ${asleep.threads} threads instead of 1`;
        } else if (asleep.comments.length !== 1 || !asleepComment) {
          isoDiff = `while here was closed, the app of ${reports.mini.person} (mini) showed ${asleep.comments.length} comments instead of its own comment`;
        } else if (!nonEmpty(asleepComment.id)) {
          isoDiff = `while here was closed, the app of ${reports.mini.person} (mini) recorded an empty comment id`;
        } else if (!asleep.shown.includes(miniComment)) {
          isoDiff = `while here was closed, the app of ${reports.mini.person} (mini) did not show its comment in the comments pane`;
        }
      }
      checks.push(
        isoDiff ? fail("isolation", isoDiff)
          : isoUnproven ? unproven("isolation", isoUnproven)
          : pass("isolation", "online Mac wrote its note change and comment and settled while the other Mac was closed")
      );

      let keptDiff: string | null = null;
      let keptUnproven: string | null = null;
      for (const side of sides) {
        const report = reports[side];
        const after = report.looks.after!;
        const markers = checkNoteMarkers(after, "after waking", report.person, side);
        if (markers) { keptDiff = markers; break; }
        const noteDiff = checkNoteWordKept(after, miniNote, `${plan.people.mini}'s note change`);
        if (noteDiff) {
          const incomingGap = side === "here" ? findSideGap(report, "incoming-notes") : undefined;
          if (incomingGap && !after.note.includes(miniNote)) {
            keptUnproven ||= incomingGap.reason;
          } else {
            keptDiff = `after waking, the app of ${report.person} (${side}) had ${noteDiff}`;
            break;
          }
        }
        if (commentsGap) {
          keptUnproven ||= commentsGap.reason;
          continue;
        }
        const cMini = findSingleComment(after, miniComment);
        if (!cMini) { keptDiff = `after waking, the app of ${report.person} (${side}) lost ${plan.people.mini}'s comment`; break; }
        if (after.comments.length !== 1) { keptDiff = `after waking, the app of ${report.person} (${side}) showed ${after.comments.length} comments instead of 1`; break; }
        if (!nonEmpty(cMini.id)) { keptDiff = `after waking, the app of ${report.person} (${side}) had an empty comment id`; break; }
        if (!after.shown.includes(miniComment)) {
          const evidence = commentThreadEvidenceProblem(after, [miniComment]);
          keptDiff = `after waking, the app of ${report.person} (${side}) showed other words in the comments pane: ${JSON.stringify(after.shown)}${evidence ? ` (${evidence})` : ""}`;
          break;
        }
      }
      if (!keptDiff && !commentsGap && asleepComment) {
        const hereC = findSingleComment(reports.here.looks.after!, miniComment);
        const miniC = findSingleComment(reports.mini.looks.after!, miniComment);
        if (hereC && miniC && (hereC.id !== asleepComment.id || miniC.id !== asleepComment.id)) {
          keptDiff = `after waking, ${plan.people.mini}'s comment id drifted (${asleepComment.id} vs ${hereC.id} / ${miniC.id})`;
        }
      }
      checks.push(
        keptDiff ? fail("words-kept", keptDiff)
          : keptUnproven ? unproven("words-kept", keptUnproven)
          : pass("words-kept", "note change and comment written while asleep arrived visibly on both Macs")
      );

      let convDiff: string | null = null;
      let convUnproven: string | null = null;
      const noteConv = checkNoteConvergence(reports, "after waking");
      if (noteConv.word === "failed") convDiff = noteConv.reason;
      else if (noteConv.word === "unproven") convUnproven ||= noteConv.reason;
      if (!convDiff) {
        if (commentsGap) {
          convUnproven ||= commentsGap.reason;
        } else {
          for (const side of sides) {
            const report = reports[side];
            if (report.looks.after!.threads !== 1) {
              convDiff = `after waking, the app of ${report.person} (${side}) showed ${report.looks.after!.threads} threads instead of 1`;
              break;
            }
          }
        }
      }
      checks.push(
        convDiff ? fail("convergence", convDiff)
          : convUnproven ? unproven("convergence", convUnproven)
          : pass("convergence", "both Macs converged on identical note text and 1 thread after waking")
      );

      const noteAuthorGap = findGap(reports, "note-authorship");
      let authDiff: string | null = null;
      let authUnproven: string | null = null;
      if (commentsGap) authUnproven ||= commentsGap.reason;
      if (asleepComment && !samePeerAuthor(asleepComment.author, peerOf(plan, reports, "mini"))) {
        authDiff = `while here was closed, the app of ${reports.mini.person} (mini) attributed its comment to ${describeAuthor(asleepComment.author, peersOf(plan, reports))} instead of ${plan.people.mini}`;
      }
      if (!authDiff) {
        const paneErr = checkCommentVisibleAuthor(asleep, miniComment, plan.people.mini, `${plan.people.mini}'s comment`, Boolean(commentsGap) || !asleepComment);
        if (paneErr) authDiff = `while here was closed, the app of ${reports.mini.person} (mini) had ${paneErr}`;
      }
      for (const side of sides) {
        if (authDiff) break;
        const report = reports[side];
        const after = report.looks.after!;
        const cMini = findSingleComment(after, miniComment);
        if (cMini && !samePeerAuthor(cMini.author, peerOf(plan, reports, "mini"))) {
          authDiff = `after waking, the app of ${report.person} (${side}) attributed ${plan.people.mini}'s comment to ${describeAuthor(cMini.author, peersOf(plan, reports))}`;
          break;
        }
        const paneErr = checkCommentVisibleAuthor(after, miniComment, plan.people.mini, `${plan.people.mini}'s comment`, Boolean(commentsGap) || !cMini);
        if (paneErr) { authDiff = `after waking, the app of ${report.person} (${side}) had ${paneErr}`; break; }
        if (noteAuthorGap) {
          authUnproven ||= noteAuthorGap.reason;
        } else {
          const noteAuth = checkNoteAuthor(after, miniNote, plan.people.mini, `${plan.people.mini}'s note change`);
          if (noteAuth) { authDiff = `after waking, the app of ${report.person} (${side}) had ${noteAuth}`; break; }
          if (side === "here" && !after.note.includes(miniNote)) {
            const incomingGap = findSideGap(report, "incoming-notes");
            if (incomingGap) authUnproven ||= incomingGap.reason;
          }
        }
      }
      checks.push(
        authDiff ? fail("authorship", authDiff)
          : authUnproven ? unproven("authorship", authUnproven)
          : pass("authorship", "note change and comment written while asleep kept the right author on both Macs")
      );

      checks.push(checkSettledSides(reports, "after", "after waking", "both apps settled as synced after waking"));

      return { checks };
    },
  },

  "day-of-work": {
    id: "day-of-work",
    title: "Two people make ten changes each in turn with the lid closed once on each side",
    note: DAY_OPEN_NOTE,
    openQuote: DAY_OPEN_QUOTE,
    moments: {
      here: ["before", "afterHereWake", "afterMiniWake", "after"],
      mini: ["before", "afterHereWake", "afterMiniWake", "after"],
    },
    requiredWords: {
      here: [],
      mini: [],
    },
    makeWords: () => ({ here: {}, mini: {} }),
    steps: { here: [], mini: [] },
    buildSteps: buildDayOfWorkSteps,
    checkPreconditions(reports) {
      if (reports.here.checks?.hereLidClosed !== true) return "here did not close and reopen Obsidian during the day of work";
      if (reports.mini.checks?.miniLidClosed !== true) return "mini did not close and reopen Obsidian during the day of work";
      return null;
    },
    check: evaluateDayOfWork,
  },

  "moves-later": {
    id: "moves-later",
    title: "Two Macs move from dev.23 to Orbit, one Mac a little later than the other",
    note: MOVES_TARGET_NOTE,
    openQuote: ANCHOR_P1,
    moments: {
      here: ["before", "bothDev23", "upgraded", "afterMini", "after"],
      mini: ["before", "bothDev23", "afterMini", "after"],
    },
    capabilities: ["comments", "tasks", "decisions", "reviews", "sync-status"],
    requiredWords: {
      here: ["note", "comment", "task", "decision"],
      mini: ["note", "comment"],
    },
    makeWords: token => ({
      here: {
        note: `甲组迁移前补充：${token()}。`,
        comment: `甲组迁移前批注：${token()}。`,
        task: `迁移前任务 ${token()}`,
        decision: `迁移前投票 ${token()}？`,
      },
      mini: {
        note: `乙组迁移前补充：${token()}。`,
        comment: `乙组迁移后批注：${token()}。`,
      },
    }),
    steps: { here: [], mini: [] },
    buildSteps: buildMovesLaterSteps,
    check: evaluateMovesLater,
  },
};
