import { setDevice, transferHost, transferModule } from "../../contracts/transfer.ts";
import { implement } from "../../kernel/index.ts";
import { deviceReports } from "./devices.ts";
import { migration } from "./run.ts";

export default implement(transferModule, context => {
  const host = () => context.use(transferHost);
  return {
    async alarms(caller) {
      if (context.has(transferHost) && host().versions) {
        await caller.call(setDevice, {});
      }
    },
    operations: {
      ...deviceReports(context),
      ...migration(context),
      inspect: () => host().inspect(),
      open() { host().open(); return { shown: true }; },
      handback: { async run() { await host().handback(); return {}; } },
    },
  };
});
