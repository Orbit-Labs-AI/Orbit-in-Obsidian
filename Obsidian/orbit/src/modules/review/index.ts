import { watchPoint } from "../../shared/points.ts";
import { reviewModule } from "../../contracts/review.ts";
import { fileRegister, type FileRegister } from "../../contracts/document.ts";
import { implement } from "../../kernel/index.ts";
import { screens } from "../../ui/index.ts";
import { reviewBoardCode } from "./board-kind.ts";
import { countedReviews } from "./counted.ts";
import { attachReviewLine } from "./line.ts";
import { asking } from "./ask.ts";
import { deciding } from "./decide.ts";
import { listing } from "./list.ts";
import { handingIn } from "./hand-in.ts";
import { reviewTies } from "./ties.ts";
import { listingSteps } from "./timeline.ts";
import { Names } from "./names.ts";
import { page } from "./page.ts";
import { reviewReferences } from "./reference.ts";
import { Reviews } from "./read.ts";
import { waitingReviews } from "./waiting.ts";

export default implement(reviewModule, context => {
  const register = watchPoint(context, fileRegister);
  const getRegister = async (): Promise<FileRegister | undefined> => {
    await register.ready;
    return register.now;
  };
  const reads = new Reviews(context, getRegister), names = new Names(context);

  if (context.has(screens)) {
    const ui = context.use(screens);
    const stopLine = attachReviewLine(context, ui, ui.stay(context.signal), reads, names);
    context.defer(stopLine);
  }

  return {
    operations: { ...asking(context, reads), ...deciding(context, reads), ...listing(context, reads), ...handingIn(context, reads), ...listingSteps(context, reads) },
    gives: {
      "review.board": reviewBoardCode(context, reads, () => register.now),
      "review.counted": countedReviews(reads),
      "review.item": page(context, reads, names),
      "review.reference": reviewReferences(reads),
      "review.ties": reviewTies(context, reads),
      "review.waiting": waitingReviews(context, reads, names),
    },
  };
});
