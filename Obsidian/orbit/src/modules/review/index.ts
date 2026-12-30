import { talk } from "./talk.ts";
import { watchPoint } from "../../shared/points.ts";
import { oldReviews, takeReview } from "./old.ts";
import { reviewModule, reviews } from "../../contracts/review.ts";
import type { MayChange } from "../../contracts/access.ts";
import { fileRegister, type FileRegister } from "../../contracts/document.ts";
import { members as membersPoint } from "../../contracts/identity.ts";
import { implement } from "../../kernel/index.ts";
import { screens } from "../../ui/index.ts";
import { askDialogDraw, openAskOperation } from "./ask-dialog.ts";
import { reviewBoardCode } from "./board-kind.ts";
import { countedReviews } from "./counted.ts";
import { createReviewDraftOpener, reviewDraftPlace } from "./draft-place.ts";
import { attachReviewLine } from "./line.ts";
import type { ReviewExtras, Roster } from "./team.ts";
import { maintainers as maintainersPoint } from "../../contracts/maintainers.ts";
import { recordShown } from "./seen.ts";
import { asking } from "./ask.ts";
import { deciding } from "./decide.ts";
import { listing } from "./list.ts";
import { handingIn } from "./hand-in.ts";
import { createPaneController, openWaitingOperation } from "./panes.ts";
import { reviewTies } from "./ties.ts";
import { listingSteps } from "./timeline.ts";
import { Names } from "./names.ts";
import { page } from "./page.ts";
import { reviewReferences } from "./reference.ts";
import { Reviews } from "./read.ts";
import { mayChangeReview } from "./rule.ts";
import { waitingReviews } from "./waiting.ts";

const makeReview = (given?: Roster, extras: ReviewExtras = {}) => implement(reviewModule, context => {
  const register = watchPoint(context, fileRegister);
  const watched = given ? undefined : watchPoint(context, membersPoint);
  const keepers = given ? undefined : watchPoint(context, maintainersPoint);
  const roster: Roster = given ?? (() => {
    if (context.workspace.kind === "solo") return [];
    const now = watched?.now;
    if (!now) return undefined;
    const groups = now.groups();
    return now.list().map(one => ({ ...one, groups: groups.filter(group => group.members.includes(one.key)).map(group => group.key), maintains: keepers?.now?.maintains(one.key) === true }));
  });
  const rosterExtras: ReviewExtras = given ? extras : {
    groups: () => watched?.now?.groups(),
    maintains: person => keepers?.now?.maintains(person),
    ...extras,
  };
  const getRegister = async (): Promise<FileRegister | undefined> => {
    await register.ready;
    return register.now;
  };
  const reads = new Reviews(context, getRegister, roster, rosterExtras), names = new Names(context), opener = createReviewDraftOpener(), panes = createPaneController();
  const reviewRule: MayChange<typeof reviews> = (change, by) => mayChangeReview(change, by, {
    team: held => reads.reviewers.team(held),
    qualified: seat => reads.reviewers.qualified(seat),
  });

  if (context.has(screens)) {
    const ui = context.use(screens);
    const stopLine = attachReviewLine(context, ui, reads, names, opener);
    context.defer(stopLine);
  }

  return {
    operations: {
      importTeam: takeReview, importSolo: takeReview,
      keepSeen: recordShown(context),
      ...asking(context, reads),
      ...deciding(context, reads),
      ...listing(context, reads),
      ...handingIn(context, reads),
      ...listingSteps(context, reads),
      ...openAskOperation(context, reads),
      ...openWaitingOperation(context, reads, names, panes),
    },
    gives: {
      "review.talk": talk,
      "review.ask": askDialogDraw(context, reads, names, roster),
      "review.board": reviewBoardCode(context, reads, () => register.now),
      "review.counted": countedReviews(reads),
      "review.draft-place": reviewDraftPlace(context, names, () => register.now, opener),
      "review.item": page(context, reads, names),
      "review.old": oldReviews,
      "review.reference": reviewReferences(reads),
      "review.ties": reviewTies(context, reads),
      "review.waiting": waitingReviews(context, reads, names),
      ...{ [reviews.id]: reviewRule } as Record<string, MayChange<typeof reviews>>,
    },
  };
});

export const reviewFor = (members: Roster, extras: ReviewExtras = {}) => makeReview(members, extras);

export default makeReview();
