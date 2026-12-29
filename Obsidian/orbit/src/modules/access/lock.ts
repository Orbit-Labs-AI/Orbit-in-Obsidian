import { accessWindow, askToEdit, noteLock, protectPlace, type Why } from "../../contracts/access.ts";
import { openItem, sends } from "../../contracts/detail.ts";
import { filesChanged, undo, type Context } from "../../kernel/index.ts";
import { AlertBar, h, menu, screens, state, toast, type Exit, type Screens, type Words } from "../../ui/index.ts";
import type { Places } from "./places.ts";

export function watchLocks(context: Context, here: Places) {
  if (!context.has(noteLock)) return;
  const { reads } = here;
  const by = { person: context.me };
  const check = (path: string) => reads.may({ does: "edit", path }, by);
  const refreshes = new Set<() => void>();
  context.hear(filesChanged, ({ files, moved }) => {
    if (files.some(file => file.origin.is === "carrier" || file.origin.is === "other") || moved.length)
      for (const refresh of refreshes) refresh();
  });
  context.defer(context.use(noteLock).watch(pane => {
    const refresh = () => pane.lock(!check(pane.path()).yes);
    refresh();
    refreshes.add(refresh);
    const stop = reads.watch(refresh);
    return () => { refreshes.delete(refresh); stop(); };
  }, path => {
    const about = reads.about(path);
    if (!about) return null;
    const lock = about.locked && context.say({ zh: "只读", en: "Read only" });
    if (context.workspace.kind === "solo") return lock || null;
    const owners = [...new Set(about.owners.map(one => context.say(here.nameOf(one.person))))];
    const people = owners.length && context.say({ zh: "负责人：{names}", en: "In charge: {names}" }, { names: owners.join(context.say({ zh: "、", en: ", " })) });
    return [lock, people, about.duty?.says].filter(Boolean).join(" · ") || null;
  }));
  if (!context.has(screens)) return;
  const ui = context.use(screens);
  if (!ui.noteTop) return;
  const revision = state(0);
  context.defer(reads.watch(() => { revision.value = revision.peek() + 1; }));
  context.defer(ui.noteTop(path => () => {
    void revision.value;
    const at = path.value;
    if (!at) return null;
    const verdict = check(at);
    const reason = verdict.yes ? verdict.reminds : verdict;
    if (!reason) return null;
    const action = reason.code === "locked" && reason.from && here.sets(reason.from, reason.from !== at, by).yes
      ? unlock(ui, context, reason.from)
      : requestAction(ui, context, at, reason);
    const { zh, en } = reason.says;
    const text: Words = verdict.yes ? [`仅提醒：${zh}`, `Reminder only: ${en}`] : [zh, en];
    const more: Exit | null = context.workspace.kind === "team" ? {
      label: ["更多", "More"], onPress: menu([{ id: "access.details", label: ["谁能修改…", "Who can edit…"], onPress: () => ui.open(accessWindow, { path: at }) }]),
    } : null;
    return h(AlertBar, { text, tone: verdict.yes ? "ink" : "warn", icon: verdict.yes ? "info" : "lock",
      exits: action && more ? [action, more] : action ? [action] : more ? [more] : [] });
  }));
}

function unlock(ui: Screens, context: Context, path: string): Exit {
  return { label: ["解锁", "Unlock"], async onPress({ event, ground }) {
    const send = sends(ui.stay(context.signal), ui.pressed);
    const { act } = await send({ by: protectPlace, input: { path, locked: false } }, event);
    if (act) toast(ground, { key: "access-unlocked", text: ["已解锁", "Unlocked"],
      action: { label: ["撤销", "Undo"], onPress: from => send({ by: undo, input: { act } }, from.event) } });
  } };
}

export function requestAction(ui: Screens, context: Context, path: string, reason: Why): Exit | null {
  if (context.workspace.kind !== "team" || !reason.ask.length || reason.code !== "in-charge" && reason.code !== "nobody") return null;
  return { label: ["申请修改", "Ask to edit"], async onPress({ event, ground }) {
    const stay = ui.stay(context.signal), send = sends(stay, ui.pressed);
    const { out, act } = await send({ by: askToEdit, input: { paths: [path] } }, event);
    const item = out.open[0];
    if (item) return stay.call(openItem, { item });
    if (act) toast(ground, { key: "access-request", text: ["已提交修改申请", "Edit request sent"],
      action: { label: ["撤销", "Undo"], onPress: from => send({ by: undo, input: { act } }, from.event) } });
  } };
}
