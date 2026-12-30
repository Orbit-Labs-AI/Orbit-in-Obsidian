import { openItem, type Act } from "../../contracts/detail.ts";
import { openInbox } from "../../contracts/inbox.ts";
import { words, type Matter } from "../../contracts/notify.ts";
import type { Banners } from "../../contracts/services.ts";
import { digest, type Context } from "../../kernel/index.ts";
import { toast, type Screens } from "../../ui/index.ts";
import { help } from "./check.ts";

type Toast = ReturnType<typeof toast>;

export interface Messages {
  track(note: Toast, matters?: readonly Matter[]): void;
  keep(still: (one: Matter) => boolean): void;
}

export function messages(context: Context): Messages {
  const active = new Set<Toast>(), tied = new Map<Toast, readonly Matter[]>();
  const forget = (note: Toast) => { active.delete(note); tied.delete(note); };
  context.defer(() => { for (const note of [...active]) note.close(); });
  return {
    track(note, matters) {
      for (const old of [...active]) if (!old.open) forget(old);
      active.add(note);
      if (matters) tied.set(note, matters);
    },
    keep(still) {
      for (const [note, matters] of [...tied]) {
        if (matters.some(still)) continue;
        note.close();
        forget(note);
      }
    },
  };
}

export function tell(track: Messages["track"], context: Context, ui: Screens | undefined, system: Banners | undefined, preview: boolean, batch: readonly Matter[], current: (one: Matter) => boolean, opens: () => Promise<Act | undefined>) {
  const group = batch.filter(current);
  if (!group.length) return true;
  const first = group[0]!, single = group.length === 1;
  const sentence = first.private ? context.say(words.private) : first.says;
  const body = !single ? context.say(words.more, { first: sentence, n: group.length - 1 })
    : !first.private && preview && first.words ? sentence + "\n" + first.words : sentence;
  const tag = digest(context.device + first.matter);
  const pressed = () => {
    if (!context.signal.aborted) context.work.once("open:" + tag, "now", async caller => {
      if (single && !current(first)) return;
      if (single && first.subject?.path && ui) {
        await ui.notes.show(first.subject.path);
        return;
      }
      const act = single && await opens();
      if (act) await caller.call(act.by, act.input);
      else if (single && first.item) await caller.call(openItem, { item: first.item });
      else await caller.call(openInbox, {});
    });
  };
  if (system) return system.show({ title: "Orbit", body, tag, pressed }, context.signal);
  if (!ui) return false;
  const note = toast(ui.here, { key: tag, text: [body, body], arrives: true, action: { label: [words.open.zh, words.open.en], onPress: pressed } });
  track(note, group);
  return true;
}

export function refusal(track: Messages["track"], ui: Screens | undefined, system?: Banners) {
  if (!ui?.here || !system) return;
  const steps = help(system);
  track(toast(ui.here, { key: "notify.refused", text: [words.refused.zh, words.refused.en], detail: [steps.zh, steps.en], tone: "warn", arrives: true }));
}
