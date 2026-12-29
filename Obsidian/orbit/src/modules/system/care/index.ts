import { careContract, carePart, cleanDevice, deviceIndexes } from "../../../contracts/system-care.ts";
import { diagnostic } from "../../../contracts/system.ts";
import { Refusal, type Context, type Implementation, type Speaker } from "../../../kernel/index.ts";
import { screens, toast } from "../../../ui/index.ts";

export function careHandlers(context: Context, _caller: Speaker): Implementation<{ id: "system" } & typeof careContract> {
  return {
    operations: {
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
      "system.care": (_, show) => show(context.has(deviceIndexes) ? [{
        kind: "item", id: "system.rebuild", icon: carePart.icon, name: carePart.name,
        acts: [{ by: cleanDevice, input: {}, icon: "refresh-cw", name: { zh: "重建缓存", en: "Rebuild caches" } }],
      }] : []),
    },
  };
}
