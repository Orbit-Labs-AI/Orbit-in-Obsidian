import { listEntries, openLogs } from "../../../contracts/logs.ts";
import type { Context, Draw, Of, Revision } from "../../../kernel/index.ts";
import { mount, state, type State, type Words } from "../../../ui/index.ts";
import { hereOf } from "./here.ts";
import { logView } from "./log-view.ts";
import { stateView } from "./state-view.ts";

const words = {
  title: ["日志与状态", "Logs and state"], views: ["看什么", "What to see"], log: ["日志", "Log"], state: ["状态", "State"],
} as const satisfies Record<string, Words>;
const options = [{ id: "log", label: words.log }, { id: "state", label: words.state }] as const;

export interface Head { readonly title: Words; readonly views?: { readonly label: Words; readonly options: typeof options; readonly value: State<string> } }

export const logsView = (context: Context, revisions: (of: "incidents" | "runs") => readonly Revision[]): Draw => (screen, stay) => {
  mount(screen, stay, surface => {
    surface.title(words.title);
    const asked = (screen.input ?? {}) as Of<typeof openLogs.input>, kept = (screen.look ?? {}) as { readonly tab?: unknown };
    const { tab: askedTab, ...rest } = asked, lists = surface.may(listEntries, {}).yes;
    const tab = state<string>(askedTab ?? (Object.keys(rest).length === 0 && kept.tab === "state" ? "state" : "log"));
    surface.life.effect(() => { screen.keep?.({ tab: tab.value }); });
    const head = (): Head => ({ title: words.title, ...lists && { views: { label: words.views, options, value: tab } } });
    const here = hereOf(context, screen, stay, surface), now = stateView(here, head, () => !lists || tab.value === "state"), log = lists ? logView(here, head, asked, screen.el, revisions) : null;
    return () => log && tab.value === "log" ? log() : now();
  });
};
