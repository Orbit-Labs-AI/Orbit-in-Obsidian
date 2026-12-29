import type {
  BlameLine, Capability, Comment, JourneyId, Look, NamedCheck, Plan, Report, Side, SideWords, Step, UnprovenGap, WordingPlace
} from "./types.ts";

export const TARGET_NOTE = "产品与研发/协作测试/并发编辑.md";
export const ANCHOR_P1 = "春天的早晨，团队在讨论第一段的内容。";
export const ANCHOR_P2 = "第二段描述了项目的进度和下一步计划。";
export const ANCHOR_H1 = "## 第一段";
export const ANCHOR_H2 = "## 第二段";

export const APART_JOURNEYS: readonly JourneyId[] = ["paragraphs", "same-sentence", "offline", "quit-unsent"];
export const ALL_JOURNEYS: readonly JourneyId[] = ["comment-reply", ...APART_JOURNEYS];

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
  makeWords: (token: () => string) => Record<Side, SideWords>;
  steps: Record<Side, readonly Step[]>;
  checkPreconditions?: (reports: Record<Side, Report>) => string | null;
  check: (plan: Plan, reports: Record<Side, Report>) => JourneyEvaluation;
}

const sides: readonly Side[] = ["here", "mini"];
const CONFLICT_MARKERS = /^(<{7}|={7}|>{7})( |$)/m;

const nonEmpty = (value: string | undefined): value is string => typeof value === "string" && value.trim().length > 0;
const hasMarkers = (text: string): boolean => CONFLICT_MARKERS.test(text);
const pass = (name: string, reason: string): NamedCheck => ({ name, word: "passed", reason });
const fail = (name: string, reason: string): NamedCheck => ({ name, word: "failed", reason });
const unproven = (name: string, reason: string): NamedCheck => ({ name, word: "unproven", reason });

function findGap(reports: Record<Side, Report>, capability: Capability): UnprovenGap | undefined {
  for (const side of sides) {
    const hit = reports[side].unproven?.find(gap => gap.capability === capability);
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

function checkSettled(look: Look, when: string, person: string, side: Side): string | null {
  if (look.sync.onlyLocal) {
    return `${when}, the app of ${person} (${side}) still had unsent local changes (dirty=${look.sync.dirty}, ahead=${look.sync.ahead})`;
  }
  if (!look.sync.saysSynced) {
    return `${when}, the app of ${person} (${side}) did not settle as synced (state=${look.sync.state})`;
  }
  return null;
}

function checkCommentVisibleAuthor(look: Look, words: string, author: string, name: string): string | null {
  if (!look.shownComments) return null;
  const visible = look.shownComments.find(entry => entry.words === words);
  if (!visible) return `${name} is not visibly shown in the comments pane`;
  if (visible.author !== author) return `${name} visibly attributed to ${visible.author || "nobody"} instead of ${author} in the comments pane`;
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
  if (JSON.stringify(look.shown) !== JSON.stringify(words)) return `other words in the comments pane: ${JSON.stringify(look.shown)}`;
  return null;
}

function checkCommentPairAuthors(
  look: Look,
  expected: readonly { name: string; author: string; words: string }[]
): string | null {
  for (const [index, { name, author, words }] of expected.entries()) {
    const comment = look.comments[index];
    if (!comment) continue;
    if (comment.author !== author) return `${name} from ${comment.author} instead of ${author}`;
    const paneErr = checkCommentVisibleAuthor(look, words, author, name);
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
      const checks: NamedCheck[] = [];

      let cleanDiff: string | null = null;
      for (const side of sides) {
        const report = reports[side];
        const diff = checkCommentPairStructure(report.looks.before!, []);
        if (diff) { cleanDiff = `before the question, the app of ${report.person} (${side}) showed ${diff}`; break; }
      }
      checks.push(cleanDiff ? fail("clean-start", cleanDiff) : pass("clean-start", "both apps started with no comments"));

      const pauseGap = findGap(reports, "pause");
      if (pauseGap) {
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

      let authDiff: string | null = null;
      const moments = [
        { moment: "question", label: "after the question", expected: [question] },
        { moment: "answer", label: "after the answer", expected: [question, answer] },
      ] as const;
      for (const { moment, label, expected } of moments) {
        if (authDiff) break;
        for (const side of sides) {
          const report = reports[side];
          const diff = checkCommentPairAuthors(report.looks[moment]!, expected);
          if (diff) { authDiff = `${label}, the app of ${report.person} (${side}) showed ${diff}`; break; }
        }
      }
      checks.push(authDiff ? fail("authorship", authDiff) : pass("authorship", "both comments had the right author in records and visible pane"));

      let settledDiff: string | null = null;
      for (const side of sides) {
        const report = reports[side];
        settledDiff = checkSettled(report.looks.answer!, "after the answer", report.person, side);
        if (settledDiff) break;
      }
      checks.push(settledDiff ? fail("settled", settledDiff) : pass("settled", "both apps settled as synced"));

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
        { do: "say", cue: "merged" },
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
      for (const side of sides) {
        const report = reports[side];
        const after = report.looks.after!;
        if (hasMarkers(after.note)) { keptDiff = `at the end, the app of ${report.person} (${side}) showed raw conflict markers in the note`; break; }
        const hereDiff = checkNoteWordKept(after, hereWords, `${plan.people.here}'s paragraph`);
        if (hereDiff) { keptDiff = `at the end, the app of ${report.person} (${side}) had ${hereDiff}`; break; }
        const miniDiff = checkNoteWordKept(after, miniWords, `${plan.people.mini}'s paragraph`);
        if (miniDiff) { keptDiff = `at the end, the app of ${report.person} (${side}) had ${miniDiff}`; break; }
      }
      checks.push(keptDiff ? fail("words-kept", keptDiff) : pass("words-kept", "both paragraphs stayed visibly present with no conflict markers"));

      const convDiff = reports.here.looks.after!.note !== reports.mini.looks.after!.note
        ? "at the end, the two Macs showed different note text"
        : null;
      checks.push(convDiff ? fail("convergence", convDiff) : pass("convergence", "both Macs showed identical final note text"));

      const noteAuthorGap = findGap(reports, "note-authorship");
      if (noteAuthorGap) {
        checks.push(unproven("authorship", noteAuthorGap.reason));
      } else {
        let authDiff: string | null = null;
        for (const side of sides) {
          const report = reports[side];
          const after = report.looks.after!;
          const hereAuth = checkNoteAuthor(after, hereWords, plan.people.here, `${plan.people.here}'s paragraph`);
          if (hereAuth) { authDiff = `at the end, the app of ${report.person} (${side}) had ${hereAuth}`; break; }
          const miniAuth = checkNoteAuthor(after, miniWords, plan.people.mini, `${plan.people.mini}'s paragraph`);
          if (miniAuth) { authDiff = `at the end, the app of ${report.person} (${side}) had ${miniAuth}`; break; }
        }
        checks.push(authDiff ? fail("authorship", authDiff) : pass("authorship", "both paragraphs were attributed to their authors in the note"));
      }

      let settledDiff: string | null = null;
      for (const side of sides) {
        const report = reports[side];
        settledDiff = checkSettled(report.looks.after!, "at the end", report.person, side);
        if (settledDiff) break;
      }
      checks.push(settledDiff ? fail("settled", settledDiff) : pass("settled", "both apps settled as synced"));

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
    },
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

      const foundPlaces: Record<Side, Record<Side, string[]>> = {
        here: { here: [], mini: [] },
        mini: { here: [], mini: [] },
      };
      let keptDiff: string | null = null;
      for (const side of sides) {
        const report = reports[side];
        const after = report.looks.after!;
        if (hasMarkers(after.note)) {
          keptDiff ||= `at the end, the app of ${report.person} (${side}) showed raw conflict markers in the note`;
        }
        for (const authorSide of sides) {
          const words = plan.words[authorSide].note!;
          const author = plan.people[authorSide];
          const matches = findWordingPlaces(after, words);
          if (!matches.length) {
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
      checks.push(keptDiff ? fail("words-kept", keptDiff) : pass("words-kept", "both wordings stayed visibly findable on both Macs"));

      const convDiff = reports.here.looks.after!.note !== reports.mini.looks.after!.note
        ? "at the end, the two Macs showed different note text"
        : null;
      checks.push(convDiff ? fail("convergence", convDiff) : pass("convergence", "both Macs showed identical final note text"));

      const noteAuthorGap = findGap(reports, "note-authorship");
      let authDiff: string | null = null;
      let authUnproven: string | null = null;
      for (const side of sides) {
        if (authDiff) break;
        const report = reports[side];
        const after = report.looks.after!;
        for (const authorSide of sides) {
          const words = plan.words[authorSide].note!;
          const author = plan.people[authorSide];
          const matches = findWordingPlaces(after, words);
          const visible = matches.filter(entry => entry.uiShown);
          const inNote = after.note.includes(words) || matches.some(entry => entry.place.startsWith("note:"));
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

      let settledDiff: string | null = null;
      for (const side of sides) {
        const report = reports[side];
        settledDiff = checkSettled(report.looks.after!, "at the end", report.person, side);
        if (settledDiff) break;
      }
      checks.push(settledDiff ? fail("settled", settledDiff) : pass("settled", "both apps settled as synced"));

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
      const checks: NamedCheck[] = [];

      let cleanDiff: string | null = null;
      for (const side of sides) {
        const report = reports[side];
        const before = report.looks.before!;
        if (before.note.includes(hereNote) || before.note.includes(miniNote) || before.comments.length !== 0 || before.threads !== 0) {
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
      let isoDiff: string | null = null;
      if (!hereEdited.note.includes(hereNote)) isoDiff = `right after editing while cut off, the app of ${reports.here.person} (here) lost its own note edit`;
      else if (hereEdited.note.includes(miniNote)) isoDiff = `right after editing while cut off, the app of ${reports.here.person} (here) already showed ${plan.people.mini}'s edit`;
      else if (!hereEdited.sync.onlyLocal) isoDiff = `right after editing while cut off, the app of ${reports.here.person} (here) had no local-only changes`;
      else if (!miniEdited.note.includes(miniNote)) isoDiff = `right after editing online, the app of ${reports.mini.person} (mini) lost its own note edit`;
      else if (miniEdited.note.includes(hereNote)) isoDiff = `right after editing online, the app of ${reports.mini.person} (mini) already showed ${plan.people.here}'s edit`;
      else if (!cutOff.note.includes(hereNote)) isoDiff = `while cut off, the app of ${reports.here.person} (here) lost its own note edit`;
      else if (cutOff.note.includes(miniNote)) isoDiff = `while cut off, the app of ${reports.here.person} (here) already showed ${plan.people.mini}'s edit`;
      else if (cutOff.threads !== 1) isoDiff = `while cut off, the app of ${reports.here.person} (here) showed ${cutOff.threads} threads instead of 1`;
      else if (cutOff.comments.length !== 1 || !cutOffComment) isoDiff = `while cut off, the app of ${reports.here.person} (here) showed ${cutOff.comments.length} comments instead of its own comment`;
      else if (!nonEmpty(cutOffComment.id)) isoDiff = `while cut off, the app of ${reports.here.person} (here) recorded an empty comment id`;
      else if (!cutOff.shown.includes(hereComment)) isoDiff = `while cut off, the app of ${reports.here.person} (here) did not show its comment in the comments pane`;
      else if (!cutOff.sync.onlyLocal) isoDiff = `while cut off, the app of ${reports.here.person} (here) had no local-only changes to send`;
      else if (!otherCutOff.note.includes(miniNote)) isoDiff = `while here was cut off, the app of ${reports.mini.person} (mini) lost its own note edit`;
      else if (otherCutOff.note.includes(hereNote)) isoDiff = `while here was cut off, the app of ${reports.mini.person} (mini) already showed ${plan.people.here}'s edit`;
      else if (otherCutOff.threads !== 1) isoDiff = `while here was cut off, the app of ${reports.mini.person} (mini) showed ${otherCutOff.threads} threads instead of 1`;
      else if (otherCutOff.comments.length !== 1 || !onlineComment) isoDiff = `while here was cut off, the app of ${reports.mini.person} (mini) showed ${otherCutOff.comments.length} comments instead of its own comment`;
      else if (!nonEmpty(onlineComment.id)) isoDiff = `while here was cut off, the app of ${reports.mini.person} (mini) recorded an empty comment id`;
      else if (!otherCutOff.shown.includes(miniComment)) isoDiff = `while here was cut off, the app of ${reports.mini.person} (mini) did not show its comment in the comments pane`;
      else isoDiff = checkSettled(otherCutOff, "while here was cut off", reports.mini.person, "mini");
      checks.push(isoDiff ? fail("isolation", isoDiff) : pass("isolation", "each Mac kept only its own edit and single thread while split"));

      let keptDiff: string | null = null;
      for (const side of sides) {
        const report = reports[side];
        const after = report.looks.after!;
        if (hasMarkers(after.note)) { keptDiff = `after reconnecting, the app of ${report.person} (${side}) showed raw conflict markers in the note`; break; }
        const hereNoteDiff = checkNoteWordKept(after, hereNote, `${plan.people.here}'s note change`);
        if (hereNoteDiff) { keptDiff = `after reconnecting, the app of ${report.person} (${side}) had ${hereNoteDiff}`; break; }
        const miniNoteDiff = checkNoteWordKept(after, miniNote, `${plan.people.mini}'s note change`);
        if (miniNoteDiff) { keptDiff = `after reconnecting, the app of ${report.person} (${side}) had ${miniNoteDiff}`; break; }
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
          keptDiff = `after reconnecting, the app of ${report.person} (${side}) showed other words in the comments pane: ${JSON.stringify(after.shown)}`;
          break;
        }
      }
      if (!keptDiff && cutOffComment && onlineComment) {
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
      checks.push(keptDiff ? fail("words-kept", keptDiff) : pass("words-kept", "both note edits and both comments stayed visibly present with stable ids"));

      let convDiff: string | null = null;
      if (reports.here.looks.after!.note !== reports.mini.looks.after!.note) {
        convDiff = "after reconnecting, the two Macs showed different note text";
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
      checks.push(convDiff ? fail("convergence", convDiff) : pass("convergence", "both Macs converged on identical note text and 2 separate threads"));

      const noteAuthorGap = findGap(reports, "note-authorship");
      let authDiff: string | null = null;
      let authUnproven: string | null = null;
      if (cutOffComment && cutOffComment.author !== plan.people.here) {
        authDiff = `while cut off, the app of ${reports.here.person} (here) attributed its comment to ${cutOffComment.author} instead of ${plan.people.here}`;
      }
      if (!authDiff && cutOffComment) {
        const paneErr = checkCommentVisibleAuthor(cutOff, hereComment, plan.people.here, `${plan.people.here}'s comment`);
        if (paneErr) authDiff = `while cut off, the app of ${reports.here.person} (here) had ${paneErr}`;
      }
      if (!authDiff && onlineComment && onlineComment.author !== plan.people.mini) {
        authDiff = `while here was cut off, the app of ${reports.mini.person} (mini) attributed its comment to ${onlineComment.author} instead of ${plan.people.mini}`;
      }
      if (!authDiff && onlineComment) {
        const paneErr = checkCommentVisibleAuthor(otherCutOff, miniComment, plan.people.mini, `${plan.people.mini}'s comment`);
        if (paneErr) authDiff = `while here was cut off, the app of ${reports.mini.person} (mini) had ${paneErr}`;
      }
      for (const side of sides) {
        if (authDiff) break;
        const report = reports[side];
        const after = report.looks.after!;
        const cHere = findSingleComment(after, hereComment);
        const cMini = findSingleComment(after, miniComment);
        if (cHere && cHere.author !== plan.people.here) {
          authDiff = `after reconnecting, the app of ${report.person} (${side}) attributed ${plan.people.here}'s comment to ${cHere.author}`;
          break;
        }
        if (cMini && cMini.author !== plan.people.mini) {
          authDiff = `after reconnecting, the app of ${report.person} (${side}) attributed ${plan.people.mini}'s comment to ${cMini.author}`;
          break;
        }
        if (cHere) {
          const paneErr = checkCommentVisibleAuthor(after, hereComment, plan.people.here, `${plan.people.here}'s comment`);
          if (paneErr) { authDiff = `after reconnecting, the app of ${report.person} (${side}) had ${paneErr}`; break; }
        }
        if (cMini) {
          const paneErr = checkCommentVisibleAuthor(after, miniComment, plan.people.mini, `${plan.people.mini}'s comment`);
          if (paneErr) { authDiff = `after reconnecting, the app of ${report.person} (${side}) had ${paneErr}`; break; }
        }
        if (noteAuthorGap) {
          authUnproven ||= noteAuthorGap.reason;
        } else {
          const hereNoteAuth = checkNoteAuthor(after, hereNote, plan.people.here, `${plan.people.here}'s note change`);
          if (hereNoteAuth) { authDiff = `after reconnecting, the app of ${report.person} (${side}) had ${hereNoteAuth}`; break; }
          const miniNoteAuth = checkNoteAuthor(after, miniNote, plan.people.mini, `${plan.people.mini}'s note change`);
          if (miniNoteAuth) { authDiff = `after reconnecting, the app of ${report.person} (${side}) had ${miniNoteAuth}`; break; }
        }
      }
      checks.push(
        authDiff ? fail("authorship", authDiff)
          : authUnproven ? unproven("authorship", authUnproven)
          : pass("authorship", "both note changes and both comments had the right author in every place")
      );

      let settledDiff: string | null = null;
      for (const side of sides) {
        const report = reports[side];
        settledDiff = checkSettled(report.looks.after!, "after reconnecting", report.person, side);
        if (settledDiff) break;
      }
      checks.push(settledDiff ? fail("settled", settledDiff) : pass("settled", "both apps settled as synced after reconnecting"));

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
      for (const side of sides) {
        const report = reports[side];
        const after = report.looks.after!;
        if (hasMarkers(after.note)) { keptDiff = `after reopening, the app of ${report.person} (${side}) showed raw conflict markers in the note`; break; }
        const diff = checkNoteWordKept(after, hereWords, `${plan.people.here}'s note change`);
        if (diff) { keptDiff = `after reopening, the app of ${report.person} (${side}) had ${diff}`; break; }
      }
      checks.push(keptDiff ? fail("words-kept", keptDiff) : pass("words-kept", "unsent edit survived quit and arrived visibly on both Macs after reopening"));

      const convDiff = reports.here.looks.after!.note !== reports.mini.looks.after!.note
        ? "after reopening, the two Macs showed different note text"
        : null;
      checks.push(convDiff ? fail("convergence", convDiff) : pass("convergence", "both Macs showed identical note text after reopening"));

      const noteAuthorGap = findGap(reports, "note-authorship");
      if (noteAuthorGap) {
        checks.push(unproven("authorship", noteAuthorGap.reason));
      } else {
        let authDiff: string | null = null;
        for (const side of sides) {
          const report = reports[side];
          const after = report.looks.after!;
          const diff = checkNoteAuthor(after, hereWords, plan.people.here, `${plan.people.here}'s note change`);
          if (diff) { authDiff = `after reopening, the app of ${report.person} (${side}) had ${diff}`; break; }
        }
        checks.push(authDiff ? fail("authorship", authDiff) : pass("authorship", "reopened edit was attributed to its author in the note"));
      }

      let settledDiff: string | null = null;
      for (const side of sides) {
        const report = reports[side];
        settledDiff = checkSettled(report.looks.after!, "after reopening", report.person, side);
        if (settledDiff) break;
      }
      checks.push(settledDiff ? fail("settled", settledDiff) : pass("settled", "both apps settled as synced after reopening"));

      return { checks };
    },
  },
};
