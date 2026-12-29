import { componentModule } from "../../contracts/component.ts";
import { implement, type Signal, type Stop } from "../../kernel/index.ts";
import { screens } from "../../ui/host.ts";
import { createAgentOperations, createNotesDoor } from "./agents.ts";
import { Questions, type Ask, type Tell } from "./ask.ts";
import { mountBlock } from "./block.ts";
import { Presses } from "./press.ts";
import { BlockRegistry, nextMidnightIso } from "./world.ts";

export default implement(componentModule, context => {
  const registry = new BlockRegistry(context);
  const notes = createNotesDoor(context);
  const presses = new Presses(context, id => registry.operation(id) ?? undefined);

  const scheduleFrame = (run: () => void) => {
    if (context.has(screens)) {
      context.use(screens).host.life.frame(run);
    } else {
      void Promise.resolve().then(() => { if (!context.signal.aborted) run(); });
    }
  };

  const signalSubs = new Map<Signal<never>, Set<() => void>>();
  const onSignal = (sig: Signal<never>, hear: () => void): Stop => {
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

  let mountedBlocks = 0;
  const armMidnight = () => {
    if (mountedBlocks <= 0 || context.signal.aborted) return;
    context.work.at(nextMidnightIso(context.now()), "midnight", () => {
      registry.refreshDay();
      if (mountedBlocks > 0) armMidnight();
    }, "every-device");
  };
  const trackMountedBlock = (): Stop => {
    mountedBlocks += 1;
    if (mountedBlocks === 1) {
      registry.refreshDay();
      armMidnight();
    }
    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      mountedBlocks = Math.max(0, mountedBlocks - 1);
      if (mountedBlocks === 0) context.work.forget("midnight");
    };
  };

  const operations = createAgentOperations(context, registry, notes.door);

  return {
    alarms() {
      registry.refreshDay();
      if (mountedBlocks > 0) armMidnight();
      presses.begin();
    },
    operations: { ...operations, ...presses.operations },
    gives: {
      "component.notes": given => { notes.set(given); presses.take(given); },
      "component.old-access": (text, screen, stay) => {
        mountBlock({ text, fence: "orbit-access", screen, stay, context, registry, questions, presses, onMount: trackMountedBlock });
      },
      "component.old-choice": (text, screen, stay) => {
        mountBlock({ text, fence: "orbit-choice", screen, stay, context, registry, questions, presses, onMount: trackMountedBlock });
      },
      "component.old-decision": (text, screen, stay) => {
        mountBlock({ text, fence: "orbit-decision", screen, stay, context, registry, questions, presses, onMount: trackMountedBlock });
      },
      "component.orbit": (text, screen, stay) => {
        mountBlock({ text, fence: "orbit", screen, stay, context, registry, questions, presses, onMount: trackMountedBlock });
      },
    },
  };
});
