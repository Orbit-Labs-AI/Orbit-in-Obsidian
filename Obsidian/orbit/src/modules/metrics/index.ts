import { metricsModule, statisticsMain } from "../../contracts/metrics.ts";
import { release } from "../../contracts/services.ts";
import { implement, type Json } from "../../kernel/index.ts";
import { screens, toast } from "../../ui/index.ts";
import { alone } from "./alone.ts";
import { page } from "./page.ts";
import { writeDays } from "./update.ts";
import { Sources } from "./sources.ts";

export default implement(metricsModule, context => {
  const sources = new Sources(context), version = context.has(release) ? context.use(release).version : null;
  return {
    operations: {
      updateDays: (tx, input) => writeDays(tx, input, context.device),
      listDefinitions: async () => ({ metrics: await sources.definitions() }),
      async openStatistics(input, { by }) {
        const ui = context.use(screens), open = () => ui.open(statisticsMain, input as unknown as Json);
        if (!by.agent) { await open(); return { shown: "here" }; }
        toast(ui.here, { key: "metrics.open", text: ["Agent 想给你看看统计", "Your agent wants to show you the statistics"], action: { label: ["打开统计", "Open statistics"], onPress: open }, lasting: true });
        return { shown: "offered" };
      },
    },
    gives: { "metrics.main": page({ place: "metrics", widgets: alone(version), own: true, ...context.workspace.kind === "team" && { who: "me" } }) },
  };
});
