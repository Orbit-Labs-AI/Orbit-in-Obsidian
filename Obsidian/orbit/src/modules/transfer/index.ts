import { transferHost, transferModule } from "../../contracts/transfer.ts";
import { implement } from "../../kernel/index.ts";

export default implement(transferModule, context => {
  const host = context.use(transferHost);
  return {
    operations: {
      inspect: () => host.inspect(),
      open() { host.open(); return { shown: true }; },
      handback: { async run() { await host.handback(); return {}; } },
    },
  };
});
