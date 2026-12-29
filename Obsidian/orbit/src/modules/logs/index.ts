import { incidentDays, logsModule, logsPage, runs, stateChanged } from "../../contracts/logs.ts";
import { implement } from "../../kernel/index.ts";
import { screens, toast } from "../../ui/index.ts";
import { logsView } from "./page/index.ts";
import { createStateHandlers } from "./state.ts";
import { createStoreHandlers } from "./store.ts";

export default implement(logsModule, context => ({
  operations: {
    ...createStateHandlers(context), ...createStoreHandlers(context),
    async openLogs(input, { by }) {
      const ui = context.use(screens), open = async () => { await ui.open(logsPage, input); context.emit(stateChanged, null); };
      if (!by.agent) { await open(); return { shown: "here" }; }
      toast(ui.here, {
        key: "logs.open", text: ["Agent 想给你看看日志与状态", "Your agent wants to show you Logs and state"], action: { label: ["打开", "Open"], onPress: open }, lasting: true,
      });
      return { shown: "offered" };
    },
  },
  gives: { "logs.page": logsView(context, of => [...context.own.all(of === "incidents" ? incidentDays : runs)].map(({ $ }) => $.revision)) },
}));
