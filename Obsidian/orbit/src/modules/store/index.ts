import {
  storeDiagnostics,
  storeHealthChanged,
  storeInspection,
  storeModule,
  type StoreInspection,
} from "../../contracts/store.ts";
import { diagnostic } from "../../contracts/system.ts";
import { implement, type Line, type Lines } from "../../kernel/index.ts";
import { createStoreErase } from "./erase/index.ts";
import { storeState } from "./logs-source.ts";
import { ensureReadmeFile } from "./readme.ts";
import {
  buildStoreCatalog,
  buildStoreLayout,
  buildStoreStatus,
} from "./status.ts";

function drawStoreState(
  inspection: StoreInspection,
  solo: boolean,
): Lines {
  return (_stay, show) => {
    let active = true;
    const render = async () => {
      const [health, stats, collections] = [
        await inspection.health(),
        inspection.logStats(),
        inspection.collections(),
      ];
      if (!active) return;
      const report = buildStoreStatus(health, stats, collections, solo);
      const { zh, en } = report.summary;
      show([{
        kind: "state",
        id: report.healthy ? "store.overview" : "store.attention",
        tone: report.healthy ? "good" : "warn",
        name: { zh: zh.replace(/。$/, ""), en: en.replace(/\.$/, "") },
        ...report.healthy && { says: { zh: "Orbit 的任务、评论和其他记录都能正常读取和保存。", en: "Orbit can read and save your tasks, comments and other records." } },
        act: { opens: storeDiagnostics, name: report.healthy ? { zh: "查看存储状态", en: "Inspect store" } : { zh: "查看原因", en: "See why" } },
      }]);
    };
    void render();
    return () => { active = false; };
  };
}

export default implement(storeModule, context => {
  const getInspection = (): StoreInspection => context.use(storeInspection);
  const solo = context.workspace.kind === "solo";
  context.hear(diagnostic, ({ step }) => { if (step === "store.aside" || step === "store.newer") context.emit(storeHealthChanged, null); });
  const erase = createStoreErase(context);

  return {
    alarms: erase.alarms,
    operations: {
      catalog: () => buildStoreCatalog(getInspection().collections()),
      ensureReadme: {
        async run() {
          return ensureReadmeFile(getInspection(), context.workspace.kind);
        },
      },
      layout: async () => {
        const inspection = getInspection();
        return buildStoreLayout(
          inspection.collections(),
          await inspection.legacyFolders(),
          context.workspace.kind,
        );
      },
      status: async () => {
        const inspection = getInspection();
        return buildStoreStatus(
          await inspection.health(),
          inspection.logStats(),
          inspection.collections(),
          solo,
        );
      },
      ...erase.operations,
    },
    gives: {
      "store.state": (stay, show) => context.has(storeInspection) ? drawStoreState(getInspection(), solo)(stay, show) : () => {},
      "store.state-source": { read: signal => context.has(storeInspection) ? storeState(getInspection(), solo).read(signal) : Promise.resolve([]) },
      "store.diagnostics": async (screen, stay) => {
        (await import("./screen.ts")).showStoreDiagnostics(screen, stay);
      },
    },
  };
});
