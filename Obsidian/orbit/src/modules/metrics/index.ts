import { metricsModule } from "../../contracts/metrics.ts";
import { implement } from "../../kernel/index.ts";
import { Sources } from "./sources.ts";

export default implement(metricsModule, context => {
  const sources = new Sources(context);
  return { operations: { listDefinitions: async () => ({ metrics: await sources.definitions() }) } };
});
