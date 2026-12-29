import { reviewModule } from "../../contracts/review.ts";
import { fileRegister, type FileRegister } from "../../contracts/document.ts";
import { implement, type Item } from "../../kernel/index.ts";
import { screens } from "../../ui/index.ts";
import { countedReviews } from "./counted.ts";
import { attachReviewLine } from "./line.ts";
import type { Roster } from "./team.ts";
import { recordShown } from "./seen.ts";
import { asking } from "./ask.ts";
import { deciding } from "./decide.ts";
import { listing } from "./list.ts";
import { Names } from "./names.ts";
import { page } from "./page.ts";
import { Reviews } from "./read.ts";
import { waitingReviews } from "./waiting.ts";

export const reviewFor = (members: Roster) => implement(reviewModule, context => {
  let registers: readonly Item<Record<string, never>, FileRegister>[] = [];
  const { promise, resolve } = Promise.withResolvers<void>();
  context.defer(context.items(fileRegister, items => { registers = items; resolve(); }));

  const getRegister = async (): Promise<FileRegister | undefined> => {
    await promise;
    const first = registers[0];
    if (!first) return undefined;
    return first.code ?? await first.load();
  };
  const reads = new Reviews(context, getRegister, members), names = new Names(context);

  if (context.has(screens)) {
    const ui = context.use(screens);
    const stopLine = attachReviewLine(context, ui, ui.stay(context.signal), reads, names);
    context.defer(stopLine);
  }

  return {
    operations: { keepSeen: recordShown(context), ...asking(context, reads), ...deciding(context, reads), ...listing(context, reads) },
    gives: {
      "review.counted": countedReviews(reads),
      "review.item": page(context, reads, names),
      "review.waiting": waitingReviews(context, reads),
    },
  };
});

export default reviewFor(() => []);
