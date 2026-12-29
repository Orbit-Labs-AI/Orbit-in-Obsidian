import { identityChanged, identityReads, type IdentityReads } from "../../contracts/identity.ts";
import {
  applyTeamLayout, deleteTeamLayout, deviceState, dismissTeamLayout, openDeviceTabs,
  restorePreviousSidebars, tabHandoff, teamTemplate,
  type DeviceLayoutRec, type TabHandoffRec, type TeamTemplateRec,
} from "../../contracts/layout.ts";
import type { Screen, Stay } from "../../kernel/index.ts";
import { authorLabel, isOpaqueId, nameAuthor } from "../../shared/author.ts";
import {
  ActionRow, AlertBar, Button, Chip, confirm, Disclosure, EmptyState, FootLine,
  h, mount, PropertyList, state, toast, type Child, type Property, type State, type Words,
} from "../../ui/index.ts";

const w = {
  undoBar: ["已应用团队推荐侧边栏；可一键撤销并恢复你原本的布置。", "A team sidebar arrangement was applied; undo to restore your exact prior layout."],
  undoBtn: ["撤销并恢复原布置", "Undo and restore prior layout"],
  undoDone: ["已恢复之前的侧边栏布置。", "Restored your previous sidebar layout."],
  teamIntro: ["团队仅提供可选方案；未经你确认，窗口布置不会改变。", "Team layouts are offers only; nothing in your window changes without your press."],
  multipleNote: ["当前有多个并列方案，请对比后再决定，系统不会替你选定。", "Multiple offers stand side by side; compare them and choose — none is marked latest."],
  offerTitle: ["团队方案", "Team offer"],
  applyBtn: ["应用（保留我的栏宽）", "Apply keeping my sizes"],
  keepMineBtn: ["保留我的", "Keep mine"],
  deleteBtn: ["删除方案", "Delete offer"],
  deleteConfirmTitle: ["删除这个团队布局方案？", "Delete this team layout offer?"],
  deleteConfirmSay: ["系统会核对该方案的内容摘要未变化后再删除。", "Orbit checks that this offer has not changed before deleting it."],
  deleteConfirmBtn: ["确认删除", "Delete"],
  appliedToast: ["已应用团队推荐侧边栏布局。", "Applied team sidebar layout."],
  dismissedToast: ["已保留你当前的侧边栏布局。", "Kept your current sidebar layout."],
  deletedToast: ["已删除该团队布局方案。", "Deleted that team layout offer."],
  previewTitle: ["预览内容", "Preview details"],
  publisher: ["发布者", "Published by"],
  digestLabel: ["内容摘要", "Digest"],
  startupLabel: ["附带启动条目", "Startup entries"],
  tabsSection: ["其他设备打开的标签页", "Open tabs from other devices"],
  tabsOpenAppend: ["在旁边打开", "Open alongside"],
  tabsOpenReplace: ["替换当前标签页", "Replace open tabs"],
  tabsOpenDone: ["已打开其他设备的标签页。", "Opened tabs from the other device."],
  tabsMissing: ["部分文件已不存在，已跳过。", "Some files no longer exist and were skipped."],
  emptySolo: ["当前没有待接续的其他设备标签页。", "No pending tabs from your other devices right now."],
  emptyTeam: ["团队现在没有新的窗口布局。", "Your team has no new window layout right now."],
  footTeam: ["在团队仓库里，打开的标签页还不会带到你的其他设备。", "In a team vault, your open tabs aren't carried to your other devices yet."],
  footSolo: ["离开设备时会记录非私有标签页，供你的其他设备接续。", "Non-private open tabs are handed off when leaving a device."],
} satisfies Record<string, Words>;

export function drawLayoutOffers(deviceId: string) {
  return (screen: Screen, stay: Stay) => {
    const host = screen.host;
    if (!host) return;
    const deviceRows = state<readonly DeviceLayoutRec[]>([]);
    const teamRows = state<readonly TeamTemplateRec[]>([]);
    const tabRows = state<readonly TabHandoffRec[]>([]);
    const identityNow = state<IdentityReads | undefined>(undefined);
    const identityTick = state(0);
    const openStates = new Map<string, State<boolean>>();
    const openFor = (key: string) => {
      let flag = openStates.get(key);
      if (!flag) openStates.set(key, flag = state(true));
      return flag;
    };
    const stopDevice = stay.live(deviceState, {}, rows => { deviceRows.value = rows; });
    const stopTeam = stay.live(teamTemplate, {}, rows => { teamRows.value = rows; });
    const stopTabs = stay.live(tabHandoff, {}, rows => { tabRows.value = rows; });
    const stopIdentity = typeof stay.items === "function"
      ? stay.items(identityReads, items => {
        const item = items[0];
        if (!item) { identityNow.value = undefined; return; }
        if (item.code) { identityNow.value = item.code; return; }
        void item.load().then(code => { if (!ended) identityNow.value = code; }, () => {});
      })
      : () => {};
    if (typeof stay.on === "function") stay.on(identityChanged, () => { identityTick.value += 1; });

    const mounted = mount(host, screen.el, () => {
      void identityTick.value;
      const isTeam = stay.workspace.kind === "team";
      const dev = deviceRows.value.find(row => row.device === deviceId);
      const dismissed = new Set(dev?.dismissedTeamTemplates ?? []);
      const offers = isTeam ? teamRows.value.filter(row => !dismissed.has(row.id)) : [];
      const lastApplied = dev?.lastAppliedTabsAt ?? "";
      const tabs = isTeam ? [] : tabRows.value.filter(row =>
        row.person === stay.me && row.device !== deviceId && row.paths.length > 0 && (!lastApplied || (row.savedAt ?? "") > lastApplied),
      );
      const canDelete = isTeam && stay.may(deleteTeamLayout, { id: "check", expectedDigest: "check" }).yes;
      const blocks: Child[] = [];

      if (dev?.priorSidebars) {
        blocks.push(h(AlertBar, {
          key: "undo-bar", tone: "warn", icon: "undo-2", text: w.undoBar,
          exits: [{
            label: w.undoBtn,
            onPress: async from => {
              await stay.call(restorePreviousSidebars, {}, { press: screen.pressed(from.event) });
              toast(from.ground, { key: "layout-undo", text: w.undoDone });
            },
          }],
        }));
      }

      if (isTeam && offers.length > 0) {
        blocks.push(h(AlertBar, { key: "team-info", tone: "ink", icon: "layout-panel-left", text: offers.length > 1 ? w.multipleNote : w.teamIntro }));
        for (const offer of offers) {
          const title: Words = offer.note ? [offer.note, offer.note] : w.offerTitle;
          const publisher = offer.publishedBy
            ? authorLabel(nameAuthor({ person: offer.publishedBy }, {
              me: stay.me,
              workspace: stay.workspace.kind,
              device: deviceId,
              identity: identityNow.value,
              nameOf: id => stay.nameOf(id),
            }))
            : null;
          const props: Property[] = [
            ...(publisher ? [{ id: "by", name: w.publisher, draw: publisher }] : []),
            { id: "digest", name: w.digestLabel, draw: [offer.digest, offer.digest] as Words },
            { id: "startup", name: w.startupLabel, draw: [`${offer.startupViews.length} 项`, `${offer.startupViews.length} items`] as Words },
          ];
          const actions: Child[] = [
            h(Button, {
              key: "apply", tone: "main", icon: "check", label: w.applyBtn,
              onPress: async from => {
                await stay.call(applyTeamLayout, { templateId: offer.id, preserveOwnSizes: true, preserveKeptCoreTabs: true, openTeamStartup: offer.startupViews.length > 0 }, { press: screen.pressed(from.event) });
                toast(from.ground, { key: `apply-${offer.id}`, text: w.appliedToast });
              },
            }),
            h(Button, {
              key: "keep", tone: "quiet", label: w.keepMineBtn,
              onPress: async from => {
                await stay.call(dismissTeamLayout, { templateId: offer.id }, { press: screen.pressed(from.event) });
                toast(from.ground, { key: `keep-${offer.id}`, text: w.dismissedToast });
              },
            }),
            ...(canDelete ? [h(Button, {
              key: "delete", tone: "quiet", icon: "trash-2", label: w.deleteBtn,
              onPress: confirm({
                title: w.deleteConfirmTitle, says: w.deleteConfirmSay, tone: "danger",
                act: {
                  label: w.deleteConfirmBtn,
                  onPress: async from => {
                    await stay.call(deleteTeamLayout, { id: offer.id, expectedDigest: offer.digest }, { press: screen.pressed(from.event), expect: [offer.$.revision] });
                    toast(from.ground, { key: `del-${offer.id}`, text: w.deletedToast });
                  },
                },
              }),
            })] : []),
          ];
          blocks.push(h(Disclosure, { key: `offer-${offer.id}`, title, summary: [`${offer.startupViews.length} 启动项`, `${offer.startupViews.length} startup`], open: openFor(`offer-${offer.id}`) },
            h(PropertyList, { key: "props", label: w.previewTitle, properties: props }),
            h(ActionRow, { key: "acts", label: title }, ...actions)));
        }
      }

      for (const tab of tabs) {
        const fromDevice: Words = !isOpaqueId(tab.deviceName, [tab.device, deviceId, tab.person])
          ? [tab.deviceName, tab.deviceName]
          : ["另一台设备", "Another device"];
        const label: Words = [`${fromDevice[0]}（${tab.paths.length} 个标签页）`, `${fromDevice[1]} (${tab.paths.length} tabs)`];
        const openTabs = (mode: "append" | "replace") => async (from: { event: Event; ground: Parameters<typeof toast>[0] }) => {
          const res = await stay.call(openDeviceTabs, { snapshotKey: tab.key, mode }, { press: screen.pressed(from.event) });
          toast(from.ground, { key: `${mode}-${tab.key}`, text: res.out.skippedMissing > 0 ? w.tabsMissing : w.tabsOpenDone });
        };
        blocks.push(h(Disclosure, { key: `tabs-${tab.key}`, title: label, summary: w.tabsSection, open: openFor(`tabs-${tab.key}`) },
          h(PropertyList, { key: "list", label, properties: tab.paths.slice(0, 8).map((p, i): Property => ({ id: `p-${i}`, name: [`标签 ${i + 1}`, `Tab ${i + 1}`], draw: [p, p] as Words })) }),
          h(ActionRow, { key: "acts", label },
            h(Button, { key: "append", tone: "main", label: w.tabsOpenAppend, onPress: openTabs("append") }),
            h(Button, { key: "replace", tone: "quiet", label: w.tabsOpenReplace, onPress: openTabs("replace") }))));
      }

      if (!blocks.length) blocks.push(h(EmptyState, { key: "empty", icon: "layout-panel-left", density: "inline", reason: isTeam ? w.emptyTeam : w.emptySolo }));
      blocks.push(h(FootLine, { key: "foot" }, h(Chip, { icon: "layout-panel-left", label: isTeam ? w.footTeam : w.footSolo })));
      return blocks;
    });

    let ended = false;
    const cleanup = () => { if (ended) return; ended = true; stopDevice(); stopTeam(); stopTabs(); stopIdentity(); mounted.end(); };
    host.life.on(screen.signal, "abort", cleanup, { once: true });
    stay.leaving(cleanup);
  };
}
