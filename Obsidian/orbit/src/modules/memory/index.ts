import { identityReads } from "../../contracts/identity.ts";
import { memoryModule } from "../../contracts/memory.ts";
import { implement, type Stay } from "../../kernel/index.ts";
import { watchPoint } from "../../shared/points.ts";
import { creditedBy } from "../../shared/record-credit.ts";
import { screens } from "../../ui/index.ts";
import { memoryActions } from "./page/actions.ts";
import { memoryView } from "./page/index.ts";
import { afterAnswer, belowComment, inDetails } from "./ways/beside.ts";
import { entryItem } from "./ways/item.ts";
import { memoryWays } from "./ways/remember.ts";
import { besideQuestion } from "./along.ts";
import { forgetting } from "./forget.ts";
import { checkedWriter } from "./automatic.ts";
import { entryWrites } from "./entries.ts";
import { sourceLooks } from "./looks.ts";
import { teamEntries } from "./team.ts";
import { entryReads } from "./read.ts";

export default implement(memoryModule, context => {
  const identity = watchPoint(context, identityReads);
  context.defer(identity.dispose);
  const who = () => identity.now;
  const { check, setLook, placeNow } = sourceLooks(context);
  const { operations, publicSources } = teamEntries(context);
  const actions = (stay: Stay) => memoryActions(stay, context.use(screens), publicSources, () => context.now());
  const writes = entryWrites(context, check, publicSources), checked = checkedWriter(context, placeNow);
  return {
    operations: {
      ...writes, ...entryReads(context, check, publicSources, who),
      ...forgetting(creditedBy(context, who)), ...operations, setLook,
      ...memoryWays(context, placeNow, actions),
      createEntry: checked(writes.createEntry), replaceEntry: checked(writes.replaceEntry),
    },
    gives: {
      "memory.along": besideQuestion(context),
      "memory.below": { draw: afterAnswer(actions) },
      "memory.comment": belowComment,
      "memory.item": entryItem(context, actions),
      "memory.on-item": inDetails,
      "memory.page": memoryView(context, actions),
    },
  };
});
