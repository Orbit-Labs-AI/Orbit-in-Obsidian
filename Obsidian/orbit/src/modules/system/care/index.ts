import { careContract, carePart, cleanDevice, deviceIndexes, inspectShared, sharedFiles } from "../../../contracts/system-care.ts";
import { diagnostic } from "../../../contracts/system.ts";
import { listDevices, transferStatus } from "../../../contracts/transfer.ts";
import { syncHold, syncRelease, syncStatus } from "../../../contracts/sync.ts";
import { Refusal, type Context, type Implementation, type Speaker } from "../../../kernel/index.ts";
import { screens, toast } from "../../../ui/index.ts";
import { sharedHandlers } from "./shared.ts";

export function careHandlers(context: Context, _caller: Speaker): Implementation<{ id: "system" } & typeof careContract> {
  return {
    operations: {
      ...sharedHandlers(context),
      cleanDevice: {
        async run(_, turn) {
          const start = context.now();
          let read: number;
          try {
            read = await context.use(deviceIndexes, turn).rebuild(turn.signal);
          } catch (error) {
            const code = error instanceof Refusal && error.code === "stale" ? "stale" : "failed";
            if (!turn.signal.aborted) context.emit(diagnostic, { step: "system.clean", level: code === "stale" ? "refused" : "error" }, turn);
            throw new Refusal(code, cleanDevice.refuses![code]!);
          }
          const ms = Math.max(0, Math.round(context.now() - start));
          context.emit(diagnostic, { step: "system.clean", level: "info", ms }, turn);
          if (context.has(screens) && !turn.by.agent) toast(context.use(screens).here, {
            key: cleanDevice.id, text: [`已读取 ${read} 条记录，用时 ${ms} 毫秒。`, `Read ${read} log ${read === 1 ? "entry" : "entries"} in ${ms} ms.`],
          });
          return { read, ms };
        },
      },
    },
    gives: {
      "system.care": (stay, show) => {
        const host = context.workspace.kind === "team" && context.has(sharedFiles) ? context.use(sharedFiles) : null;
        const draw = () => show([
          ...context.has(deviceIndexes) ? [{
            kind: "row" as const, id: "system.rebuild", name: carePart.name, what: cleanDevice.what,
            control: { words: { zh: "重建", en: "Rebuild" }, act: { by: cleanDevice, input: {}, name: { zh: "重建缓存", en: "Rebuild caches" } } },
          }] : [],
          ...host?.ready() && stay.role() === "maintainer" && stay.may(inspectShared, {}).yes &&
            stay.may(transferStatus).yes && stay.may(listDevices).yes && stay.may(syncStatus).yes &&
            stay.may(syncHold).yes && stay.may(syncRelease).yes ? [{
            kind: "row" as const, id: "system.obsolete", name: inspectShared.name, what: inspectShared.what,
            control: { words: { zh: "预览文件", en: "Review files" }, act: { by: inspectShared, input: {}, name: { zh: "预览文件", en: "Review files" } } },
          }] : [],
        ]);
        draw();
        if (!host) return;
        const stop = host.watch(draw), rights = stay.rights(draw);
        return () => { stop(); rights(); };
      },
    },
  };
}
