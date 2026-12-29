import {
  applyTeamLayout, deleteTeamLayout, deviceState, dismissTeamLayout, openDeviceTabs, restorePreviousSidebars,
  saveDeviceState, tabHandoff, teamTemplate, type DeviceLayoutRec, type LayoutHost, type TabHandoffRec, type TeamTemplateRec,
} from "../../contracts/layout.ts";
import { views, type Draw, type Item, type Operation, type Stay, type ViewData } from "../../kernel/index.ts";
import {
  ActionRow, asWritten, Button, confirm, counted, derived, EmptyState, fill, h, menu, mount, PersonMark, sentence, state, Time, toast,
  UnfoldingAction, WindowSketch, type From, type Line, type SketchPanel, type SketchSide, type Words,
} from "../../ui/index.ts";
import { changes, notesOf, sideTabs, sketchOf, typesOf, withStartup, type Naming } from "./panels.ts";
import { applyTeamToLayout } from "./workspace.ts";

export const localTabs: Words = ["打开的标签页只保留在这台设备上。", "Open tabs stay on this device."];

const w = {
  offer: ["团队的窗口布局", "Your team's window layout"],
  former: ["你原来的窗口布局", "Your former window layout"],
  tabs: ["{device}上开着的笔记", "Notes open on {device}"],
  tabsNone: ["其他设备上开着的笔记", "Notes open on your other devices"],
  layoutNone: ["窗口布局", "Window layout"],
  computer: ["另一台电脑", "another computer"],
  phone: ["手机", "your phone"],
  unknown: ["有位成员", "somebody"],
  mine: ["{when}，你给了团队这个窗口布局。", "You offered this window layout to the team, {when}."],
  mineUndated: ["你给了团队这个窗口布局。", "You offered this window layout to the team."],
  theirs: ["{when}，{who}给了团队这个窗口布局。你原来的会留着，随时能换回来。", "Offered to the team by {who}, {when}. Yours is kept, and you can go back to it."],
  theirsUndated: ["{who}给了团队这个窗口布局。你原来的会留着，随时能换回来。", "Offered to the team by {who}. Yours is kept, and you can go back to it."],
  same: ["你的窗口现在就是这样。", "Your window looks like this already."],
  formerSays: ["换布局之前，你的窗口是这样的。", "Your window looked like this before you changed its layout."],
  tabsSay: ["{when}你离开那里时，开着 {notes}。", "You left it with {notes} open, {when}."],
  tabsSayUndated: ["你离开那里时，开着 {notes}。", "You left it with {notes} open."],
  openHere: ["你开着的笔记", "Your open notes"],
  apply: ["应用这个布局", "Apply this layout"],
  keep: ["保留我的", "Keep mine"],
  back: ["换回这个布局", "Go back to it"],
  beside: ["在旁边打开", "Open alongside"],
  instead: ["替换当前标签页", "Replace open tabs"],
  anotherOffer: ["另一个布局：{name}", "Another layout: {name}"],
  others: ["另外 {n} 个", "{n} others"],
  more: ["更多", "More"],
  remove: ["删除这个布局", "Delete this layout"],
  removeAsk: ["不再向团队提供“{name}”？", "Stop offering “{name}” to the team?"],
  removeSay: ["谁都不会再看到它。已经用上它的人，窗口不变。", "Nobody will see it anymore. The windows of those who use it stay as they are."],
  removed: ["团队不再有“{name}”这个布局。", "“{name}” is no longer offered to the team."],
  applied: ["窗口换成了“{name}”。", "Your window now has the layout “{name}”."],
  kept: ["你的窗口布局没有变。", "Your window layout stays as it is."],
  restored: ["换回了你原来的窗口布局。", "Your former window layout is back."],
  opened: ["打开了 {notes}。", "Opened {notes}."],
  openedSome: ["打开了 {notes}，另有 {missing} 篇这台设备上没有。", "Opened {notes}; {missing} more are not on this device."],
  undo: ["撤销", "Undo"],
  emptySolo: ["你在另一台设备上关闭 Obsidian，或离开十分钟后，那里开着的笔记会列在这里；私密文件夹中的除外。", "When you close Obsidian on another device, or leave it for ten minutes, the notes open there are listed here, except those in a private folder."],
  emptyTeam: ["团队中有人分享窗口布局后，它会出现在这里，是否应用由你决定。在团队仓库里，打开的标签页暂不会同步到你的其他设备。", "When someone offers your team a window layout, it appears here, and you decide whether to use it. In a team vault, your open tabs aren't carried to your other devices yet."],
  emptyPhone: ["团队的窗口布局只用在电脑上。在团队仓库里，打开的标签页还不会带到你的其他设备。", "Your team's window layouts are for computers only. In a team vault, your open tabs aren't carried to your other devices yet."],
} satisfies Record<string, Words>;

const notesIn = (count: number) => counted(count, "篇笔记", "note", "notes");
export const offerName = (offer: Pick<TeamTemplateRec, "note">): Words => offer.note ? asWritten(offer.note) : w.offer;
export const anotherOfferLabel = (offer: Pick<TeamTemplateRec, "note">): Words => fill(w.anotherOffer, { name: offerName(offer) });
/** A device whose name nobody has told is called by what it is, never by its key. */
export const deviceCalled = ({ device, deviceName, form }: Pick<TabHandoffRec, "device" | "deviceName" | "form">): Words =>
  deviceName && deviceName !== device ? asWritten(deviceName) : form === "phone" ? w.phone : w.computer;
export const tabsName = (tab: TabHandoffRec): Words => fill(w.tabs, { device: deviceCalled(tab) });
export const emptyReason = (inTeam: boolean, desktop: boolean, carriesTabs: boolean): Words =>
  inTeam ? desktop ? w.emptyTeam : w.emptyPhone : carriesTabs ? w.emptySolo : localTabs;

const latest = (a: string | null | undefined, b: string | null | undefined) => (b ?? "").localeCompare(a ?? "");
/** What the person has not decided yet: the layouts of the team on a computer, and alone the notes open on his other devices. */
export function waiting(stay: Pick<Stay, "me" | "workspace">, device: string, desktop: boolean, own: DeviceLayoutRec | undefined, offers: readonly TeamTemplateRec[], tabs: readonly TabHandoffRec[]) {
  const inTeam = stay.workspace.kind === "team", seen = new Set(own?.dismissedTeamTemplates ?? []), applied = own?.lastAppliedTabsAt ?? "";
  return {
    offers: inTeam && desktop ? offers.filter(one => !seen.has(one.id)).sort((a, b) => latest(a.publishedAt, b.publishedAt)) : [],
    tabs: inTeam ? [] : tabs.filter(one => one.$.private && one.device !== device && one.paths.length > 0 && (!applied || (one.savedAt ?? "") > applied)).sort((a, b) => latest(a.savedAt, b.savedAt)),
  };
}

type Matter = { readonly key: string; readonly name: Words; readonly icon: string } & (
  | { readonly is: "offer"; readonly offer: TeamTemplateRec }
  | { readonly is: "former"; readonly sidebars: NonNullable<DeviceLayoutRec["priorSidebars"]> }
  | { readonly is: "tabs"; readonly tab: TabHandoffRec }
);

/** `act` calls an operation for the person after the dialog has closed, as the Undo of a message does. */
export function drawLayoutOffers({ device, host, carriesTabs, filterTabs, act }: { readonly carriesTabs: () => boolean; readonly filterTabs?: (rows: readonly TabHandoffRec[]) => readonly TabHandoffRec[]; readonly device: string; readonly host: LayoutHost | undefined; readonly act: <I>(operation: Operation<I, any, any>, input: I, from: From) => Promise<unknown> }): Draw {
  return (screen, stay) => {
    mount(screen, stay, surface => {
      const { ground } = surface, inTeam = stay.workspace.kind === "team", desktop = host?.desktop ?? true;
      const devices = surface.live<DeviceLayoutRec>(deviceState), layouts = surface.live<TeamTemplateRec>(teamTemplate), handed = surface.live<TabHandoffRec>(tabHandoff);
      const shownViews = surface.items<Item<ViewData, Draw>>(views), chosen = state<string | null>(null);
      const own = derived(() => devices.value.find(row => row.device === device));
      const naming = derived((): Naming => ({
        own: new Map(shownViews.value.flatMap(view => typesOf(view).map(type => [type, { name: [view.data.name.zh, view.data.name.en] as Words, icon: view.data.icon }] as const))),
        called: type => host?.viewName?.(type) ?? null, has: path => host?.hasNote?.(path) ?? true,
      }));
      const matters = derived((): readonly Matter[] => {
        const { offers, tabs } = waiting(stay, device, desktop, own.value, layouts.value, carriesTabs() ? (filterTabs ? filterTabs(handed.value) : handed.value) : []), sidebars = desktop ? own.value?.priorSidebars : undefined;
        return [
          ...offers.map((offer): Matter => ({ key: `offer:${offer.id}`, name: offerName(offer), icon: "layout-panel-left", is: "offer", offer })),
          ...tabs.map((tab): Matter => ({ key: `tabs:${tab.key}`, name: tabsName(tab), icon: tab.form === "phone" ? "smartphone" : "monitor", is: "tabs", tab })),
          ...(sidebars ? [{ key: "former", name: w.former, icon: "undo-2", is: "former", sidebars } as const] : []),
        ];
      });
      const shown = derived(() => matters.value.find(one => one.key === chosen.value) ?? matters.value[0]);
      surface.title(derived(() => shown.value?.name ?? (inTeam ? w.layoutNone : w.tabsNone)));

      const pressed = (from: From) => ({ press: screen.pressed(from.event) });
      const home = (from: From) => ({ ...ground.host.home, win: from.ground.win });
      const sideways = (sides: { readonly left: SketchSide; readonly right: SketchSide }) => {
        const open = new Set(host?.getOpenMarkdownTabs?.().paths ?? []);
        return { open, middle: open.size ? [{ name: w.openHere, icon: "files" }] : [] as readonly SketchPanel[], ...sides };
      };
      const windowNow = () => { own.value; const now = host?.getWorkspaceLayout?.() ?? null; return now && { layout: now, left: now.left, right: now.right }; };

      const offerDrawn = (matter: Matter & { readonly is: "offer" }) => {
        const { offer } = matter, now = windowNow(), then = now && offer.sidebars
          ? applyTeamToLayout(now.layout, offer.sidebars, { keptCoreTabs: own.value?.keptCoreTabs ?? [], ownTabs: sideTabs(shownViews.value) }) : offer.sidebars ?? now?.layout ?? {};
        const before = now ?? { left: then.left, right: then.right }, { open, middle, left, right } = sideways(sketchOf(before, { left: then.left, right: then.right }, naming.value));
        const all = withStartup({ left, right }, middle, offer.startupViews, open, naming.value), differs = changes(all.left, all.middle, all.right);
        const { publishedBy, publishedAt } = offer, name = publishedBy ? stay.nameOf(publishedBy) : "", when = publishedAt && h(Time, { at: publishedAt });
        const who = h(PersonMark, { name: name && !/^[0-9a-f]{16,}$/.test(name) ? name : ground.host.language.value === "zh" ? w.unknown[0] : w.unknown[1] });
        const says = !differs ? sentence(w.same, {})
          : publishedBy === stay.me ? when ? sentence(w.mine, { when }) : sentence(w.mineUndated, {})
          : when ? sentence(w.theirs, { who, when }) : sentence(w.theirsUndated, { who });
        const apply = async (from: From) => {
          await stay.call(applyTeamLayout, { templateId: offer.id, preserveOwnSizes: true, preserveKeptCoreTabs: true, openTeamStartup: offer.startupViews.length > 0 }, pressed(from));
          screen.close();
          toast(home(from), { key: "layout.offer", text: fill(w.applied, { name: matter.name }), action: { label: w.undo, onPress: again => act(restorePreviousSidebars, {}, again) } });
        };
        const keep = async (from: From) => {
          const seen = [...own.peek()?.dismissedTeamTemplates ?? []], last = matters.peek().length === 1;
          await stay.call(dismissTeamLayout, { templateId: offer.id }, pressed(from));
          if (last) screen.close();
          toast(home(from), { key: "layout.offer", text: w.kept, action: { label: w.undo, onPress: again => act(saveDeviceState, { dismissedTeamTemplates: seen }, again) } });
        };
        const remove = confirm(() => ({
          title: fill(w.removeAsk, { name: matter.name }), says: w.removeSay, tone: "danger",
          act: { label: w.remove, onPress: async from => {
            await stay.call(deleteTeamLayout, { id: offer.id, expectedDigest: offer.digest }, { ...pressed(from), expect: [offer.$.revision] });
            toast(from.ground, { key: "layout.offer", text: fill(w.removed, { name: matter.name }) });
          } },
        }));
        const may = stay.may(deleteTeamLayout, { id: offer.id, expectedDigest: offer.digest }).yes;
        return {
          says, sketch: h(WindowSketch, { key: matter.key, label: matter.name, ...all }), acts: [
            differs && h(Button, { key: "apply", tone: "main", label: w.apply, onPress: apply }),
            h(Button, { key: "keep", label: w.keep, onPress: keep }),
            may && h(UnfoldingAction, { key: "more", icon: "ellipsis", label: w.more, words: "icon", onPress: menu([{ id: "layout.delete", label: w.remove, icon: "trash-2", section: "danger", onPress: remove }]) }),
          ],
        };
      };

      const formerDrawn = (matter: Matter & { readonly is: "former" }) => {
        const now = windowNow() ?? matter.sidebars, { middle, left, right } = sideways(sketchOf(now, matter.sidebars, naming.value));
        const back = async (from: From) => {
          await stay.call(restorePreviousSidebars, {}, pressed(from));
          screen.close();
          toast(home(from), { key: "layout.offer", text: w.restored });
        };
        return { says: sentence(w.formerSays, {}), sketch: h(WindowSketch, { key: matter.key, label: matter.name, left, right, middle: { groups: [middle] } }), acts: [h(Button, { key: "back", tone: "main", label: w.back, onPress: back })] };
      };

      const tabsDrawn = (matter: Matter & { readonly is: "tabs" }) => {
        const { tab } = matter, { open, middle } = sideways({ left: { groups: [] }, right: { groups: [] } }), notes = notesIn(tab.paths.length);
        const go = (mode: "append" | "replace") => async (from: From) => {
          const { opened, skippedMissing: missing } = (await stay.call(openDeviceTabs, { snapshotKey: tab.key, mode }, pressed(from))).out;
          screen.close();
          toast(home(from), { key: "layout.offer", text: missing ? fill(w.openedSome, { notes: notesIn(opened), missing }) : fill(w.opened, { notes: notesIn(opened) }) });
        };
        return {
          says: tab.savedAt ? sentence(w.tabsSay, { when: h(Time, { at: tab.savedAt }), notes }) : sentence(w.tabsSayUndated, { notes }),
          sketch: h(WindowSketch, { key: matter.key, label: matter.name, middle: { groups: [[...middle, ...notesOf(tab.paths, open, naming.value)]] } }),
          acts: [h(Button, { key: "beside", tone: "main", label: w.beside, onPress: go("append") }), h(Button, { key: "instead", label: w.instead, onPress: go("replace") })],
        };
      };

      const choose = (one: Matter) => () => { chosen.value = one.key; };
      return () => {
        const matter = shown.value;
        if (!matter) return h(EmptyState, { density: "inline", reason: emptyReason(inTeam, desktop, carriesTabs()) });
        const { says, sketch, acts } = matter.is === "offer" ? offerDrawn(matter) : matter.is === "former" ? formerDrawn(matter) : tabsDrawn(matter);
        const others = matters.value.filter(one => one !== matter);
        const endLabel = (one: Matter): Words => one.is === "offer" ? anotherOfferLabel(one.offer) : one.name;
        const end = others.length > 2
          ? h(Button, { label: fill(w.others, { n: others.length }), onPress: menu(() => others.map((one): Line => ({ id: `layout.${one.key}`, label: one.name, icon: one.icon, onPress: choose(one) }))) })
          : others.map(one => h(Button, { key: one.key, icon: one.icon, label: endLabel(one), onPress: choose(one) }));
        return [says, sketch, h(ActionRow, { key: "acts", label: matter.name, ...(others.length ? { end } : {}) }, ...acts)];
      };
    });
  };
}
