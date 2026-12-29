import {
  confirmDevice,
  devices,
  getIdentity,
  identityChanged,
  known,
  linkRecords,
  listAgents,
  listDevices,
  removeDevice,
  renewDevice,
  trustDevice,
  unlinkRecords,
  update,
  updateAgent,
} from "../../contracts/identity.ts";
import type {
  DeviceRow,
  ElsewhereEntry,
  Here,
  Place,
  Source,
} from "../../contracts/identity.ts";
import type { Screen, Stay } from "../../kernel/index.ts";
import {
  ActionRow,
  Advanced,
  AlertBar,
  asWritten,
  Button,
  component,
  confirm,
  Disclosure,
  FailedState,
  fill,
  h,
  LoadingState,
  mount,
  Page,
  PlainField,
  popover,
  s,
  Segmented,
  SettingIntro,
  SettingItemRow,
  state,
  toast,
  UnfoldingAction,
  type Child,
  type From,
  type Surface,
  type Words,
} from "../../ui/index.ts";
import { isOpaqueId } from "../../shared/author.ts";
import { W } from "./words.ts";

const SILENT_MS = 180 * 86_400_000;
const NAME_LENGTH = 40;
const OLD_ME = "old:personal:me";

const nameProblem = (raw: string): Words | undefined => {
  const now = raw.trim().length;
  return now === 0 ? W.nameEmpty : now > NAME_LENGTH ? fill(W.nameLong, { length: NAME_LENGTH, now }) : undefined;
};

const deviceIcon = (form: DeviceRow["form"]): string =>
  form === "phone" ? "smartphone" : form === "tablet" ? "tablet" : "laptop";

const deviceLabel = (name: string): Words =>
  !isOpaqueId(name) ? asWritten(name) : ["另一台设备", "Another device"];

const elsewhereWords = (entry: ElsewhereEntry): Words =>
  entry.state === "stopped"
    ? W.elsewhereStopped
    : entry.state === "lets"
      ? entry.knowsMe
        ? W.elsewhereLetsSync
        : W.elsewhereLetsManual
      : W.elsewhereUnknown;

interface ViewDeps {
  readonly surface: Surface<Screen, Stay>;
  readonly claimPerson: (key: string) => string | null;
}

const IdentityPage = component(
  {
    id: "identity-page",
    name: W.title,
    purpose: [
      "查看我、我的 Agent 和我的设备，确认或移除设备，并管理本机 Agent 是否接受其他设备的请求。",
      "Shows me, my agents and my devices, confirms or removes devices, and controls whether local agents answer other devices.",
    ],
    props: { deps: s.own<ViewDeps>() },
    words: W,
    role: "region",
    keys: [],
    states: { rest: ["平时", "At rest"] },
  },
  ui => {
    const { surface, claimPerson } = ui.props.peek().deps;
    const { screen, stay, ground, life } = surface;
    const focusSource =
      typeof screen.input === "object" && screen.input !== null && "source" in screen.input && typeof (screen.input as { source?: unknown }).source === "string"
        ? ((screen.input as { source: Source }).source)
        : null;

    const hereData = state<Here | null>(null);
    const deviceRows = state<readonly DeviceRow[] | null>(null);
    const remotePlaces = state<readonly Place[]>([]);
    const error = state<unknown>(null);
    const oldMe = state<"mine" | "open" | null>(null);
    const localOpen = state(true);
    const remoteOpen = state(true);
    const devicesOpen = state(true);
    const removedOpen = state(true);

    let refreshSerial = 0;
    const refresh = async () => {
      const at = ++refreshSerial;
      try {
        const [hRes, dRes, aRes] = await Promise.all([
          stay.call(getIdentity, {}),
          stay.call(listDevices, {}),
          stay.call(listAgents, {}),
        ]);
        if (life.ended || at !== refreshSerial) return;
        hereData.value = hRes.out;
        deviceRows.value = dRes.out;
        remotePlaces.value = aRes.out;
        error.value = null;
      } catch (err) {
        if (!life.ended && at === refreshSerial) error.value = err;
      }
    };

    let scheduled = false;
    const scheduleRefresh = () => {
      if (scheduled || life.ended) return;
      scheduled = true;
      void Promise.resolve().then(() => {
        scheduled = false;
        if (!life.ended) void refresh();
      });
    };

    const syncOldLink = () => {
      const row = stay.get(known, OLD_ME);
      const answer = row?.$.last.by?.person === stay.by.person ? row.answer : null;
      oldMe.value = answer === "words" || answer === "yes" ? "mine" : answer || focusSource === OLD_ME ? "open" : null;
    };

    surface.title(W.title);
    syncOldLink();
    scheduleRefresh();
    stay.on(identityChanged, () => { syncOldLink(); scheduleRefresh(); });
    life.own(stay.live(known, {}, () => { syncOldLink(); scheduleRefresh(); }));
    life.own(stay.live(devices, {}, () => { scheduleRefresh(); }));

    const press = (from: From) => screen.pressed(from.event);

    const renaming = (current: string, save: (next: string, from: From) => PromiseLike<unknown>) =>
      h(UnfoldingAction, {
        icon: "pencil",
        label: W.rename,
        toward: "start",
        onPress: Object.assign(
          (from: From) => {
            const label = fill(W.nameField, { name: current }), value = state(current);
            return popover({
              title: label,
              head: "heard",
              draw: close => h(PlainField, {
                label,
                value,
                kind: "words",
                place: "slip",
                first: true,
                validate: nameProblem,
                onCommit: async (raw: string) => {
                  await save(raw.trim(), from);
                  close();
                },
              }),
            })(from);
          },
          { opens: "dialog" as const },
        ),
      });

    const openRemove = (row: DeviceRow) => {
      const label = deviceLabel(row.name);
      return confirm({
        title: fill(W.removeTitle, { name: label }),
        says: W.removeSays,
        tone: "danger",
        act: {
          label: W.removeConfirm,
          onPress: async from => {
            await stay.call(removeDevice, { key: row.source }, { press: press(from) });
            toast(ground, { text: fill(W.removedToast, { name: label }) });
          },
        },
      });
    };

    const openRenew = () =>
      Object.assign(
        (from: From) => {
          const choice = state<string>("me");
          return confirm({
            title: W.renewTitle,
            says: W.renewSays,
            tone: "danger",
            also: h(Segmented, {
              label: W.renewChoiceLabel,
              value: choice,
              options: [
                { id: "me", label: W.renewMe },
                { id: "other", label: W.renewOther },
              ],
            }),
            act: {
              label: W.renewConfirm,
              onPress: async actFrom => {
                await stay.call(
                  renewDevice,
                  { before: choice.peek() === "other" ? "other" : "me" },
                  { press: press(actFrom) },
                );
              },
            },
          })(from);
        },
        { opens: "dialog" as const },
      );

    return () => {
      if (error.value) {
        return h(
          Page,
          { title: W.title },
          h(FailedState, {
            cause: W.failed,
            details: { raw: error.value instanceof Error ? error.value.message : String(error.value) },
            retry: { label: W.retry, onPress: () => { void refresh(); } },
          }),
        );
      }
      const info = hereData.value;
      const rows = deviceRows.value;
      if (!info || !rows) {
        return h(Page, { title: W.title }, h(LoadingState, { shape: "rows", count: 4, label: W.loading }));
      }

      const activeRows = rows.filter(row => row.is !== "gone");
      const waitingRows = rows.filter(row => row.is === "waiting");
      const stoppedRows = rows.filter(row => row.is === "stopped");
      const thisRow = rows.find(row => row.is === "this");
      const trustedRows = rows.filter(row => row.is === "mine" || row.is === "other");
      const otherNoteRows = rows.filter(row => row.is === "was-mine" || row.is === "not-mine");
      const removedRows = rows.filter(row => row.is === "gone");
      const halfPaired = trustedRows.find(row => row.is === "mine" && !row.knowsMe);
      const multi = rows.length > 1;
      const asking = multi && info.key !== null;
      const nowMs = ground.clock.now();
      const silentRows = trustedRows.filter(row => row.lastSeen && nowMs - Date.parse(row.lastSeen) >= SILENT_MS);

      const stoppers = info.stoppedBy.filter(Boolean);
      const lead: Words = info.stoppedBy.length > 0
        ? [
            `${stoppers.length > 0 ? stoppers.join("、") : "另一台设备"}说 ${info.name} 已不再是你的。`,
            `${stoppers.length > 0 ? stoppers.join(", ") : "Another device"} says ${info.name} isn’t yours any more.`,
          ]
        : info.restoredConflict
          ? W.conflictLead
          : !multi
            ? W.onlyYou
            : info.waiting > 0
              ? fill(W.multiWaiting, { total: activeRows.length, waiting: info.waiting })
              : fill(W.multiCount, { total: activeRows.length });

      const children: Child[] = [];

      if (info.stoppedBy.length > 0) {
        children.push(
          h(AlertBar, {
            tone: "crit",
            icon: "circle-alert",
            text: fill(W.stoppedBar, { device: info.name }),
            exits: [
              {
                label: W.confirmSelf,
                onPress: async from => {
                  await stay.call(confirmDevice, { seen: [...info.stoppedKeys] }, { press: press(from) });
                  toast(ground, { text: W.confirmedToast });
                },
              },
              { label: W.startAnewBtn, onPress: openRenew() },
            ],
          }),
        );
      }

      if (info.restoredConflict) {
        children.push(
          h(AlertBar, {
            tone: "warn",
            icon: "circle-alert",
            text: W.conflictBar,
            exits: [
              {
                label: W.confirmSelf,
                onPress: async from => {
                  await stay.call(confirmDevice, { seen: [...info.stoppedKeys] }, { press: press(from) });
                  toast(ground, { text: W.confirmedToast });
                },
              },
            ],
          }),
        );
      }

      children.push(
        h(
          Disclosure,
          { title: W.localAgentsHead, open: localOpen },
          info.agents.map(agent => {
            const paused = info.stoppedBy.length > 0 || info.restoredConflict;
            const beside: Words = paused ? W.agentPaused : agent.answers ? W.agentOn : W.agentOff;
            return h(
              SettingItemRow,
              { key: agent.id, icon: "sparkles", name: asWritten(agent.name), ...asking && { beside } },
              h(
                ActionRow,
                { label: asWritten(agent.name) },
                asking && h(Button, {
                  label: agent.answers ? W.turnOff : W.turnOn,
                  tone: agent.answers ? "quiet" : "main",
                  onPress: async from => {
                    await stay.call(
                      updateAgent,
                      { agent: agent.id, answers: !agent.answers },
                      { press: press(from) },
                    );
                  },
                }),
                renaming(agent.name, (name, from) => stay.call(updateAgent, { agent: agent.id, name }, { press: press(from) })),
              ),
            );
          }),
        ),
      );

      if (asking) {
        children.push(
          h(
            Disclosure,
            { title: W.remoteAgentsHead, open: remoteOpen },
            remotePlaces.value.length > 0
              ? remotePlaces.value.map(p =>
                  h(SettingItemRow, {
                    key: `${p.key}:${p.agent}`,
                    icon: "sparkles",
                    name: asWritten(p.name),
                    beside: fill(W.remotePlaceBeside, { on: p.on }),
                  }),
                )
              : h(SettingIntro, { text: W.firstRequestOrder }),
          ),
        );
      }

      const deviceItems: Child[] = [];
      for (const row of waitingRows) {
        const beside = row.stoppedBy.length > 0
          ? fill(W.waitingStopped, { code: row.code ?? "" })
          : row.knowsMe
            ? fill(W.waitingKnowsMe, { code: row.code ?? "" })
            : fill(W.waitingBeside, { code: row.code ?? "" });
        const foreignPerson = focusSource === row.source ? claimPerson(row.source) : null;
        deviceItems.push(
          h(
            SettingItemRow,
            { key: row.source, icon: deviceIcon(row.form), name: deviceLabel(row.name), beside, waits: true },
            h(
              ActionRow,
              { label: deviceLabel(row.name) },
              h(Button, {
                label: W.itsMine,
                tone: "main",
                onPress: async from => {
                  await stay.call(trustDevice, { key: row.source, seen: [...row.stoppedBy] }, { press: press(from) });
                },
              }),
              foreignPerson && foreignPerson !== info.person
                ? h(Button, {
                    label: W.belongsOther,
                    onPress: async from => {
                      await stay.call(
                        trustDevice,
                        { key: row.source, seen: [...row.stoppedBy], person: foreignPerson },
                        { press: press(from) },
                      );
                    },
                  })
                : null,
              h(Button, {
                label: W.notMine,
                onPress: async from => {
                  await stay.call(unlinkRecords, { source: row.source }, { press: press(from) });
                },
              }),
              h(UnfoldingAction, { icon: "x", label: W.remove, toward: "start", onPress: openRemove(row) }),
            ),
          ),
        );
      }

      for (const row of stoppedRows) {
        deviceItems.push(
          h(
            SettingItemRow,
            {
              key: row.source,
              icon: deviceIcon(row.form),
              name: deviceLabel(row.name),
              beside: fill(W.stoppedBeside, { code: row.code ?? "" }),
              waits: true,
            },
            h(
              ActionRow,
              { label: deviceLabel(row.name) },
              h(Button, {
                label: W.stillMine,
                tone: "main",
                onPress: async from => {
                  await stay.call(trustDevice, { key: row.source, seen: [...row.stoppedBy] }, { press: press(from) });
                },
              }),
              h(Button, { label: W.remove, tone: "danger", onPress: openRemove(row) }),
            ),
          ),
        );
      }

      if (thisRow) {
        const beside: Words = multi && thisRow.code ? fill(W.thisDeviceCode, { code: thisRow.code }) : W.thisDevice;
        deviceItems.push(
          h(
            SettingItemRow,
            { key: thisRow.source, icon: deviceIcon(thisRow.form), name: asWritten(thisRow.name), beside },
            renaming(thisRow.name, (device, from) => stay.call(update, { device }, { press: press(from) })),
          ),
        );
      }

      for (const row of trustedRows) {
        const label = deviceLabel(row.name);
        const beside: Words = row.is === "other"
          ? fill(W.otherDeviceBeside, { code: row.code ?? "" })
          : !row.code
            ? W.trustedNoCode
            : row.knowsMe
              ? fill(W.trustedBoth, { code: row.code })
              : fill(W.trustedOneSide, { name: label, code: row.code });
        deviceItems.push(
          h(
            SettingItemRow,
            { key: row.source, icon: deviceIcon(row.form), name: label, beside },
            h(UnfoldingAction, { icon: "x", label: W.remove, toward: "start", onPress: openRemove(row) }),
          ),
        );
      }

      for (const row of otherNoteRows) {
        deviceItems.push(
          h(
            SettingItemRow,
            {
              key: row.source,
              icon: deviceIcon(row.form),
              name: deviceLabel(row.name),
              beside: row.is === "was-mine" ? W.wasMineBeside : W.notMineBeside,
            },
            h(
              ActionRow,
              { label: deviceLabel(row.name) },
              h(Button, {
                label: W.itsMine,
                onPress: async from => {
                  await stay.call(trustDevice, { key: row.source, seen: [...row.stoppedBy] }, { press: press(from) });
                },
              }),
              h(UnfoldingAction, { icon: "x", label: W.remove, toward: "start", onPress: openRemove(row) }),
            ),
          ),
        );
      }

      children.push(h(Disclosure, { title: W.myDevices, open: devicesOpen }, deviceItems));

      if (halfPaired && info.code) {
        children.push(
          h(AlertBar, {
            tone: "ink",
            icon: "info",
            text: fill(W.halfStepBar, { name: halfPaired.name, code: info.code }),
          }),
        );
      }

      if (!multi) {
        children.push(h(SettingIntro, { text: info.key ? W.oneDeviceHint : W.notYetHint }));
      }

      if (removedRows.length > 0) {
        const removedItems: Child[] = [];
        for (const row of removedRows) {
          removedItems.push(
            h(SettingItemRow, {
              key: row.source,
              icon: deviceIcon(row.form),
              name: deviceLabel(row.name),
              beside: W.goneBeside,
            }),
          );
          for (const entry of row.elsewhere) {
            removedItems.push(
              h(SettingItemRow, {
                key: `else:${row.source}:${entry.source}`,
                icon: entry.state === "stopped" ? "check" : entry.state === "lets" ? "clock" : "circle-help",
                name: deviceLabel(entry.device),
                beside: elsewhereWords(entry),
              }),
            );
          }
        }
        removedItems.push(h(SettingIntro, { text: W.elsewhereVaultNote }));
        children.push(h(Disclosure, { title: W.removedDevices, open: removedOpen }, removedItems));
      }

      children.push(
        h(
          Advanced,
          { holds: W.advancedHolds, place: "identity.advanced" },
          oldMe.value && h(
            SettingItemRow,
            { icon: "history", name: W.oldRecordsName, beside: oldMe.value === "mine" ? W.oldRecordsLinked : W.oldRecordsUnlinked },
            h(Button, {
              label: oldMe.value === "mine" ? W.takeBack : W.iWroteThat,
              onPress: async from => {
                await stay.call(oldMe.peek() === "mine" ? unlinkRecords : linkRecords, { source: OLD_ME }, { press: press(from) });
              },
            }),
          ),
          silentRows.map(row =>
            h(
              SettingItemRow,
              { key: `silent:${row.source}`, icon: deviceIcon(row.form), name: deviceLabel(row.name), beside: W.silentDays },
              h(Button, { label: W.remove, tone: "danger", onPress: openRemove(row) }),
            ),
          ),
          info.key !== null && h(
            SettingItemRow,
            { icon: "rotate-ccw", name: W.renewName, beside: W.renewNote },
            h(Button, { label: W.startAnewBtn, onPress: openRenew() }),
          ),
        ),
      );

      return h(Page, { title: W.title, says: h(SettingIntro, { text: lead }) }, children);
    };
  },
);

export function drawIdentityPage(claimPerson: (key: string) => string | null) {
  return (screen: Screen, stay: Stay) => {
    mount(screen, stay, surface => () => h(IdentityPage, { deps: { surface, claimPerson } }));
  };
}
