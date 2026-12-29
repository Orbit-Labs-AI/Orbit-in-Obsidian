import { talk } from "./talk.ts";
import { watchPoint } from "../../shared/points.ts";
import { members as teamMembers } from "../../contracts/identity.ts";
import { oldReviews, takeReview } from "./old.ts";
import { reviewModule } from "../../contracts/review.ts";
import { fileRegister, type FileRegister } from "../../contracts/document.ts";
import { implement } from "../../kernel/index.ts";
import { screens } from "../../ui/index.ts";
import { askDialogDraw, openAskOperation, type MemberRoster } from "./ask-dialog.ts";
import { reviewBoardCode } from "./board-kind.ts";
import { countedReviews } from "./counted.ts";
import { createReviewDraftOpener, reviewDraftPlace } from "./draft-place.ts";
import { attachReviewLine } from "./line.ts";
import type { Roster } from "./team.ts";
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
import { waitingReviews } from "./waiting.ts";

const makeReview = (members?: Roster, roster?: MemberRoster) => implement(reviewModule, context => {
  const live = members ? undefined : watchPoint(context, teamMembers);
  const people: Roster = members ?? (() => live?.now?.list().filter(one => one.stands !== "disputed") ?? []);
  const register = watchPoint(context, fileRegister);
  const getRegister = async (): Promise<FileRegister | undefined> => {
    await register.ready;
    return register.now;
  };
  const reads = new Reviews(context, getRegister, people), names = new Names(context), opener = createReviewDraftOpener(), panes = createPaneController();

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
      "review.ask": askDialogDraw(context, reads, names, roster ?? people),
      "review.board": reviewBoardCode(context, reads, () => register.now),
      "review.counted": countedReviews(reads),
      "review.draft-place": reviewDraftPlace(context, names, () => register.now, opener),
      "review.item": page(context, reads, names),
      "review.old": oldReviews,
      "review.reference": reviewReferences(reads),
      "review.ties": reviewTies(context, reads),
      "review.waiting": waitingReviews(context, reads, names),
    },
  };
});

export const reviewFor = (members: Roster) => makeReview(members, members);

export const reviewWithRoster = (roster: MemberRoster = () => []) => makeReview(
  () => roster().map(member => ({ key: member.key, name: member.name, ids: member.ids ?? [], also: [], left: member.left ?? false })),
  roster,
);

export default makeReview();
