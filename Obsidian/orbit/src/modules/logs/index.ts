import { logsModule } from "../../contracts/logs.ts";
import { implement } from "../../kernel/index.ts";
import { journal } from "./read.ts";
import { reporter } from "./report.ts";
import { createStateHandlers } from "./state.ts";
import { journalSources } from "./wire.ts";
import { createStoreHandlers } from "./store.ts";

export default implement(logsModule, context => {
  const log = journal(context), state = createStateHandlers(context);
  return { gives: journalSources(context), operations: { ...state, ...createStoreHandlers(context), ...log, exportReport: reporter(context, log, state) } };
});
