import { oldCounts } from "./old.ts";
import { metricsModule, oldCountWriter, statisticsMain } from "../../contracts/metrics.ts";
import { release, workers } from "../../contracts/services.ts";
import { files, implement } from "../../kernel/index.ts";
import { screens, toast } from "../../ui/index.ts";
import { answer } from "./answer.ts";
import { catalogSaying } from "./catalog.ts";
import { listPageRows, readPage, savePage } from "./dashboards.ts";
import { explain, forecast, measure, queryAnswer } from "./query.ts";
import { Counting } from "./counting.ts";
import type { Here } from "./here.ts";
import { page } from "./page.ts";
import { countHistory } from "./past.ts";
import { writeDays } from "./update.ts";
import { writingPolicy } from "./scope.ts";
import { Sources } from "./sources.ts";

export const createMetricsModule = (here?: Here) => implement(metricsModule, context => {
  const policy = writingPolicy(context);
  const local = !here && context.has(workers) && context.has(files) ? new Counting(context, policy) : undefined;
  const sources = new Sources(context), version = context.has(release) ? context.use(release).version : null;
  return {
    operations: {
      importTeam: oldCountWriter.take, importSolo: oldCountWriter.take,
      updateDays: (tx, input) => writeDays(tx, policy.sharing ? input : { ...input, private: true }, context.device),
      runCount: { run: (input, turn) => countHistory(context, local, input, turn) },
      listMetrics: (input, look) => answer(context, sources, input, look, here ?? local),
      listDefinitions: async () => ({ metrics: await sources.definitions(), catalog: (await sources.catalog()).map(catalogSaying) }),
      queryMetric: async (input, look) => queryAnswer(await measure(context, sources, input, look, here ?? local)),
      explainMetric: (input, look) => explain(context, sources, input, look, here ?? local),
      forecastMetric: (input, look) => forecast(context, sources, input, look, here ?? local),
      listPages: (input, look) => listPageRows(context, input, look),
      getPage: (input, look) => readPage(context, input, look),
      setPage: savePage(context),
      async openStatistics(input, { by }) {
        const ui = context.use(screens), open = () => ui.open(statisticsMain, { ...input });
        if (!by.agent) { await open(); return { shown: "here" }; }
        toast(ui.here, { key: "metrics.open", text: ["Agent 想给你看看统计", "Your agent wants to show you the statistics"], action: { label: ["打开统计", "Open statistics"], onPress: open }, lasting: true, arrives: true });
        return { shown: "offered" };
      },
    },
    gives: { "metrics.old": oldCounts, "metrics.main": page({
      version,
      async openFolder(path) {
        const ui = context.use(screens);
        if (!await ui.openFolder?.(path)) toast(ui.here, { key: "metrics.folder", text: ["无法在文件列表中打开这个文件夹。", "This folder can’t be shown in the file list."] });
      },
    }) },
  };
});

export default createMetricsModule();
