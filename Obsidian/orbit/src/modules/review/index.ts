import { reviewModule } from "../../contracts/review.ts";
import { fileRegister, type FileRegister } from "../../contracts/document.ts";
import { implement, type Item } from "../../kernel/index.ts";
import { screens } from "../../ui/index.ts";
import { countedReviews } from "./counted.ts";
import { attachReviewLine } from "./line.ts";
import { operations } from "./ops.ts";
import { page } from "./page.ts";
import { reviewReferences } from "./reference.ts";
import { waitingReviews } from "./waiting.ts";

export default implement(reviewModule, context => {
  let registers: readonly Item<Record<string, never>, FileRegister>[] = [];
  const { promise, resolve } = Promise.withResolvers<void>();
  context.defer(context.items(fileRegister, items => { registers = items; resolve(); }));

  const getRegister = async (): Promise<FileRegister | undefined> => {
    await promise;
    const first = registers[0];
    if (!first) return undefined;
    return first.code ?? await first.load();
  };

  if (context.has(screens)) {
    const ui = context.use(screens);
    const stopLine = attachReviewLine(ui, ui.stay(context.signal));
    context.defer(stopLine);
  }

  return {
    operations: operations(context, getRegister),
    gives: {
      "review.counted": countedReviews,
      "review.item": page(context, getRegister),
      "review.reference": reviewReferences(),
      "review.waiting": waitingReviews(context, getRegister),
    },
  };
});
