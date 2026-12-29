import { openChat } from "../../../contracts/alphaino.ts";
import { openBoard } from "../../../contracts/board.ts";
import { openCalendar } from "../../../contracts/calendar.ts";
import { openDecisions } from "../../../contracts/decision.ts";
import { openExport } from "../../../contracts/export.ts";
import { openInbox } from "../../../contracts/inbox.ts";
import { openMemory } from "../../../contracts/memory.ts";
import { openMessages } from "../../../contracts/message.ts";
import { openSearch } from "../../../contracts/search.ts";
import { openSync } from "../../../contracts/sync.ts";
import { guideContract, guideHost, guideProgress, moduleGuides, moduleSeenKey, noteSeen, seenLimit, type TourStatus } from "../../../contracts/system-guide.ts";
import { openGuide } from "../../../contracts/system-reader.ts";
import { Refusal, updateSettings, type AnyOperation, type Context, type Implementation, type Speaker } from "../../../kernel/index.ts";
import { screens } from "../../../ui/index.ts";
import { ModuleCoach } from "./coach.ts";
import { tourOf } from "./module-tours.ts";
import { stops } from "./stops.ts";
import { Walk } from "./walk.ts";

const openers: Readonly<Record<string, AnyOperation>> = {
  board: openBoard, decision: openDecisions, calendar: openCalendar, export: openExport,
  alphaino: openChat, search: openSearch, memory: openMemory, inbox: openInbox, message: openMessages, settings: openSync,
};

export function guideHandlers(context: Context, _caller: Speaker): Implementation<{ id: "system" } & typeof guideContract> {
  let walk: Walk | null = null, release: (() => void) | undefined, coach: ModuleCoach | null = null;
  const hold = (active: boolean) => {
    if (active) {
      if (!release && !context.signal.aborted) release = context.work.hold("tour");
    } else {
      release?.();
      release = undefined;
    }
  };
  const seen = (): ReadonlySet<string> => new Set(context.own.get(guideProgress, "here")?.seen);
  const begin = () => {
    if (walk) { walk.again(); return; }
    const ui = context.use(screens), stay = ui.stay(context.signal);
    const next = walk = new Walk({
      ui, host: context.use(guideHost), stay, seen,
      note: ({ id }) => { stay.call(noteSeen, { seen: id }).then(undefined, (error: unknown) => { ui.host.report(error); }); },
      over: () => { walk = null; hold(false); },
    });
    hold(true);
    if (!next.begin()) { walk = null; hold(false); }
  };
  const coachOf = (): ModuleCoach | undefined => {
    if (!context.has(screens)) return undefined;
    if (coach) return coach;
    const ui = context.use(screens), stay = () => ui.stay(context.signal);
    const made = new ModuleCoach({
      ground: ui.host.home,
      workspace: () => context.workspace.kind,
      autoOn: () => context.setting(moduleGuides),
      seen,
      markSeen: module => {
        const key = moduleSeenKey(module);
        if (seen().has(key)) return;
        stay().call(noteSeen, { seen: key }).then(undefined, (error: unknown) => { ui.host.report(error); });
      },
      turnOff: () => { stay().call(updateSettings, { set: { [moduleGuides.id]: false }, for: "device" }).then(undefined, (error: unknown) => { ui.host.report(error); }); },
      openGuide: page => { stay().call(openGuide, page ? { page } : {}).then(undefined, (error: unknown) => { ui.host.report(error); }); },
      suppressed: () => walk !== null,
    });
    if (ui.watchSurfaces) context.defer(ui.watchSurfaces(change => { made.surface(change); }));
    return coach = made;
  };
  context.defer(() => { coach?.destroy(); coach = null; walk?.stop(); hold(false); });
  if (context.has(screens)) coachOf();

  return {
    operations: {
      noteSeen: (tx, { seen: id }) => {
        const before = tx.get(guideProgress, "here")?.seen;
        if (!before) tx.create(guideProgress, { seen: [id] }, { key: "here" });
        else if (!before.includes(id)) tx.change(guideProgress, "here", { seen: [...before, id].slice(-seenLimit) });
      },
      startTour: (_, eye): TourStatus => {
        if (!eye.by.agent && context.has(screens) && context.has(guideHost)) begin();
        const known = seen(), here = stops.filter(({ by }) => eye.may(by).yes);
        return { active: walk !== null, seen: here.filter(({ id }) => known.has(id)).length, total: here.length };
      },
      startModuleGuide: async (input, eye) => {
        const def = tourOf(input.module);
        if (!def) throw new Refusal("missing", { zh: "没有这个模块的操作引导。", en: "There is no guide for that module." });
        if (!eye.by.agent && context.has(screens)) {
          const ui = context.use(screens), opener = openers[def.module];
          if (opener) {
            const stay = ui.stay(context.signal);
            await stay.call(opener, {});
          }
          coachOf()?.startSoon(def.module);
        }
        return { active: coach?.active() ?? false, module: def.module, steps: def.steps.length, seen: seen().has(moduleSeenKey(def.module)) };
      },
      resetModuleGuides: (tx) => {
        const current = tx.get(guideProgress, "here")?.seen ?? [];
        const kept = current.filter(one => !one.startsWith("mod:")), cleared = current.length - kept.length;
        if (cleared > 0) tx.change(guideProgress, "here", { seen: kept });
        coach?.stop();
        return { cleared };
      },
    },
    gives: {
      "system.first-steps": async (screen, stay) => {
        const { showFirstSteps } = await import("./view.ts");
        showFirstSteps(screen, stay, context.use(screens), context.use(guideHost));
      },
    },
  };
}
