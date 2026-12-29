import { clipboard } from "../../contracts/services.ts";
import { diagnostic, flush, logDialog, problems, recordHealth, systemModule } from "../../contracts/system.ts";
import { implement, leaving } from "../../kernel/index.ts";
import { buildHandlers } from "./build/index.ts";
import { careHandlers } from "./care/index.ts";
import { guideHandlers } from "./guide/index.ts";
import { DeviceLog } from "./log.ts";
import { readerHandlers } from "./reader/index.ts";

export default implement(systemModule, (context, caller) => {
  const care = careHandlers(context, caller);
  const guide = guideHandlers(context, caller);
  const reader = readerHandlers(context, caller);
  const log = new DeviceLog(context);
  context.hear(diagnostic, (entry, from) => {
    if (log.record(entry, Math.floor(context.now()))) context.work.once("save-log", "idle", async caller => { await caller.call(flush, {}); }, from);
  });
  context.hear(leaving, async (_, caller) => {
    if (log.stats(context).pending) await caller.call(flush, {});
  });
  const health = context.has(recordHealth) ? context.use(recordHealth) : undefined;
  if (health) context.defer(health.watch((count, newer) =>
    context.emit(diagnostic, { step: newer ? "store.newer" : "store.aside", count, level: count ? "warning" : "resolved" })));

  const build = buildHandlers(context);
  return {
    operations: {
      ...build.operations, ...care.operations,
      ...guide.operations,
      ...reader.operations,
      recent: filter => log.recent(filter),
      stats: (_, eye) => log.stats(eye),
      flush: tx => log.save(tx),
      copyReport: { async run(_, turn) {
        const entries = log.recent().map(row => ({ ...row, at: new Date(row.at).toISOString() }));
        await context.use(clipboard, turn).write({ text: JSON.stringify({ version: health?.version, entries }) });
      } },
    },
    gives: {
      ...build.gives, ...care.gives,
      ...guide.gives,
      ...reader.gives,
      "system.status": (stay, show) => {
        const stop = log.watch(() => show({ words: log.aside ? stay.say(log.newer ? log.warning : { zh: "Orbit 有记录暂时读不了", en: "Orbit: unreadable records" }) : "", tone: "quiet" }));
        stay.leaving(stop);
      },
      "system.state": (_, show) => log.watch(() => show(log.aside ? [{
        kind: "state", id: "system.unread", tone: "warn", name: log.warning, act: { opens: problems, name: { zh: "查看原因", en: "Review problem" } },
      }] : [])),
      "system.log": (_, show) => show([{
        kind: "row", id: "system.show-log", name: logDialog.name,
        what: { zh: "只保存在这台设备上的运行记录，不含笔记内容，用于查找问题原因。", en: "What ran on this device, kept here only and without the text of notes; it helps to find the cause of a problem." },
        control: { words: { zh: "查看", en: "Show" }, act: { opens: logDialog, name: { zh: "打开日志", en: "Open log" } } },
      }]),
      "system.problems": async (screen, stay) => { (await import("./screen.ts")).showProblems(screen, stay, log); },
      "system.device-report": async (screen, stay) => { (await import("./screen.ts")).showLog(screen, stay, log); },
    },
  };
});
