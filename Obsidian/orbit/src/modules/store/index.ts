import {
  storeDiagnostics,
  storeInspection,
  storeModule,
  type StoreInspection,
} from "../../contracts/store.ts";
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
      const lines: Line[] = report.healthy
        ? [{
            kind: "item",
            id: "store.overview",
            icon: "hard-drive",
            name: report.summary,
            acts: [{
              opens: storeDiagnostics,
              name: { zh: "查看存储状态", en: "Inspect store" },
            }],
          }]
        : [{
            kind: "todo",
            id: "store.attention",
            says: report.summary,
            act: {
              opens: storeDiagnostics,
              name: { zh: "查看原因", en: "Inspect store" },
            },
          }];
      show(lines);
    };
    void render();
    return () => { active = false; };
  };
}

export default implement(storeModule, context => {
  const getInspection = (): StoreInspection => context.use(storeInspection);
  const solo = context.workspace.kind === "solo";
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
