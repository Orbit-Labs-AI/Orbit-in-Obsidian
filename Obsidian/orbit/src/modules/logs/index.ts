import { logsModule } from "../../contracts/logs.ts";
import { implement } from "../../kernel/index.ts";
import { createStateHandlers } from "./state.ts";
import { createStoreHandlers } from "./store.ts";

export default implement(logsModule, context => ({ operations: { ...createStateHandlers(context), ...createStoreHandlers(context) } }));
