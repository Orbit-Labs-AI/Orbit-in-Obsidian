import { deviceState, openOffers, saveDeviceState, setStartupViews, startupConfig, teamTemplate, type LayoutHost, type StartupEntry } from "../../contracts/layout.ts";
import { undo, type Context, type Of, type Speaker, type Stamp } from "../../kernel/index.ts";
import { toast, type Screens, type Words } from "../../ui/index.ts";
import { availableOffers, layoutNotice, offerOrder } from "./offers.ts";

type WindowLayout = Record<string, unknown>;
type DevicePatch = Of<typeof saveDeviceState.input>;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const startupList = (entries: readonly StartupEntry[] | null | undefined): readonly StartupEntry[] => entries ?? [];
const startupChanged: Words = ["已更新启动时打开的内容。", "Changed what opens at startup."];

export function undoLayout(before: WindowLayout, after: WindowLayout, current: WindowLayout): WindowLayout | null {
  const next = { ...current };
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (same(before[key], after[key])) continue;
    if (!same(after[key], current[key])) {
      if (key === "active") continue;
      return null;
    }
    if (key in before) next[key] = before[key];
    else delete next[key];
  }
  return next;
}

export function layoutFeedback(context: Context, ui: Screens | undefined, host: LayoutHost | undefined, mine: () => Speaker, checkGuards: () => Promise<void>) {
  const device = () => context.get(deviceState, context.device);
  const stale = () => ui && toast(ui.host.home, { key: "layout.changed", text: ["之后又有改动，已保留现在的布局。", "The layout changed again, so we kept it as it is."] });
  const say = (key: string, text: Words, back: () => PromiseLike<unknown>) => {
    if (ui) toast(ui.host.home, { key, text, action: { label: ["撤销", "Undo"], onPress: () => !context.signal.aborted && back() } });
  };
  const shared = (key: string, text: Words, { act, device, by, old }: Stamp) => {
    if (!old && device === context.device && by?.person === context.me) say(key, text, () => mine().call(undo, { act }));
  };

  if (ui) {
    context.defer(context.live(startupConfig, {}, (rows, change) => {
      if (!change.all) for (const row of rows) if (change.came.includes(row.owner) || change.changed.includes(row.owner)) {
        shared("layout.start:" + row.owner, startupChanged, row.$.last);
      }
    }));
    let previous = startupList(device()?.ownStartup);
    context.defer(context.live(deviceState, { where: row => row.device === context.device }, ([row], change) => {
      const before = previous;
      previous = startupList(row?.ownStartup);
      if (!change.all && row && !row.$.last.old && !same(before, previous)) say("layout.start:mine", startupChanged, () =>
        mine().call(setStartupViews, { scope: "person", entries: before }));
    }));
    if (context.workspace.kind === "team") {
      context.defer(context.live(teamTemplate, {}, (rows, change) => {
        if (!change.all) {
          for (const id of [...change.came, ...change.changed, ...change.went]) {
            const removed = change.went.includes(id), row = removed ? context.deleted(teamTemplate, id) : context.get(teamTemplate, id);
            if (row) shared("layout.offer:" + id, layoutNotice(removed ? "removed" : "published", row), row.$.last);
          }
        }
        const own = device(), latest = availableOffers(rows, own?.dismissedTeamTemplates ?? [])[0];
        if (!latest || !host?.desktop || latest.publishedBy === context.me || offerOrder(latest) <= (own?.lastOfferShown ?? "")) return;
        context.work.once("layout-offered", "soon", async turn => {
          await turn.call(saveDeviceState, { lastOfferShown: offerOrder(latest) });
          toast(ui.host.home, { key: "layout.available", text: layoutNotice("available", latest), arrives: true, action: {
            label: ["查看", "View"], onPress: () => mine().call(openOffers, {}),
          } });
        });
      }));
    }
  }

  return (text: Words, before: WindowLayout | null, restore: DevicePatch) => {
    const after = host?.getWorkspaceLayout?.(), saved = device();
    if (!before || !after || !host?.changeWorkspaceLayout) return;
    const restoreWindow = host.changeWorkspaceLayout.bind(host);
    say("layout.changed", text, async () => {
      await checkGuards();
      const current = host.getWorkspaceLayout?.(), next = current && undoLayout(before, after, current), now = device();
      if (!next || (Object.keys(restore) as (keyof DevicePatch)[]).some(key => !same(saved?.[key], now?.[key]))) return stale();
      await restoreWindow(next);
      if (Object.keys(restore).length) await mine().call(saveDeviceState, restore);
    });
  };
}
