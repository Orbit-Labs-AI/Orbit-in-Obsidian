import { componentModule } from "../../contracts/component.ts";
import { implement, type Signal, type Stop } from "../../kernel/index.ts";
import { screens } from "../../ui/host.ts";
import { createAgentOperations, createNotesDoor } from "./agents.ts";
import { Questions, type Ask, type Tell } from "./ask.ts";
import { mountBlock } from "./block.ts";
import { BlockRegistry, nextMidnightIso } from "./world.ts";

export default implement(componentModule, context => {
  const registry = new BlockRegistry(context);
  const notes = createNotesDoor(context);

  const scheduleFrame = (run: () => void) => {
    if (context.has(screens)) {
      context.use(screens).host.life.frame(run);
    } else {
      void Promise.resolve().then(() => { if (!context.signal.aborted) run(); });
    }
  };

  const signalSubs = new Map<Signal<any>, Set<() => void>>();
  const onSignal = (sig: Signal<any>, hear: () => void): Stop => {
    let set = signalSubs.get(sig);
    if (!set) {
      set = new Set();
      signalSubs.set(sig, set);
      context.hear(sig, () => {
        for (const fn of [...(signalSubs.get(sig) ?? [])]) fn();
      });
    }
    set.add(hear);
    return () => { set!.delete(hear); };
  };

  const questions = new Questions(
    (ask: Ask, tell: Tell) => context.answer(
      ask.read,
      ask.with,
      answer => tell({ ok: true, answer }),
      error => tell({ ok: false, error }),
    ),
    scheduleFrame,
    onSignal,
  );

  const armMidnight = () => {
    context.work.at(nextMidnightIso(context.now()), "midnight", () => {
      registry.refreshDay();
      armMidnight();
    }, "every-device");
  };

  const operations = createAgentOperations(context, registry, notes.door);

  return {
    alarms() {
      registry.refreshDay();
      armMidnight();
    },
    operations,
    gives: {
      "component.notes": given => { notes.set(given); },
      "component.orbit": (text, screen, stay) => {
        mountBlock({ text, screen, stay, context, registry, questions });
      },
    },
  };
});
