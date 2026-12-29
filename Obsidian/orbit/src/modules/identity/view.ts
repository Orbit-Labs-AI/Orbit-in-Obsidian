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
  LocalAgent,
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
import { W } from "./words.ts";

const SILENT_MS = 180 * 86_400_000;

const deviceIcon = (form: DeviceRow["form"]): string =>
  form === "phone" ? "smartphone" : form === "tablet" ? "tablet" : "laptop";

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
    const calledDraft = state("");
    let lastLoadedCalled: string | null = null;
    const oldMeLinked = state(false);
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
        if (lastLoadedCalled === null || calledDraft.peek() === lastLoadedCalled) {
          calledDraft.value = hRes.out.called;
        }
        lastLoadedCalled = hRes.out.called;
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
      const row = stay.get(known, "old:personal:me");
      oldMeLinked.value = row?.$.last.by?.person === stay.by.person && (row.answer === "words" || row.answer === "yes");
    };

    surface.title(W.title);
    syncOldLink();
    scheduleRefresh();
    stay.on(identityChanged, () => { syncOldLink(); scheduleRefresh(); });
    life.own(stay.live(known, {}, () => { syncOldLink(); scheduleRefresh(); }));
    life.own(stay.live(devices, {}, () => { scheduleRefresh(); }));

    const press = (from: From) => screen.pressed(from.event);

    const openRenameDevice = (current: string) =>
      Object.assign(
        (from: From) => {
          const draft = state(current);
          return confirm({
            title: W.renameDeviceTitle,
            says: W.renameDeviceSays,
            tone: "main",
            also: h(PlainField, { label: W.nameField, value: draft, kind: "words", first: true }),
            act: {
              label: W.save,
              onPress: async actFrom => {
                const next = draft.peek().trim();
                if (!next) return;
                await stay.call(update, { device: next }, { press: press(actFrom) });
                toast(ground, { text: W.savedToast });
              },
            },
          })(from);
        },
        { opens: "dialog" as const },
      );

    const openRenameAgent = (agent: LocalAgent) =>
      Object.assign(
        (from: From) => {
          const draft = state(agent.name);
          return confirm({
            title: fill(W.renameAgentTitle, { name: agent.name }),
            says: W.renameAgentSays,
            tone: "main",
            also: h(PlainField, { label: W.nameField, value: draft, kind: "words", first: true }),
            act: {
              label: W.save,
              onPress: async actFrom => {
                const next = draft.peek().trim();
                if (!next) return;
                await stay.call(updateAgent, { agent: agent.id, name: next }, { press: press(actFrom) });
                toast(ground, { text: W.savedToast });
              },
            },
          })(from);
        },
        { opens: "dialog" as const },
      );

    const openRemove = (row: DeviceRow) =>
      confirm({
        title: fill(W.removeTitle, { name: row.name }),
        says: W.removeSays,
        tone: "danger",
        act: {
          label: W.removeConfirm,
          onPress: async from => {
            await stay.call(removeDevice, { key: row.source }, { press: press(from) });
            toast(ground, { text: fill(W.removedToast, { name: row.name }) });
          },
        },
      });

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

      if (!info.key) {
        children.push(h(AlertBar, { tone: "warn", icon: "circle-alert", text: W.unsignedBar }));
      }

      children.push(
        h(
          Disclosure,
          { title: fill(W.localAgentsHead, { device: info.name }), open: localOpen },
          info.agents.map(agent => {
            const paused = info.stoppedBy.length > 0 || info.restoredConflict;
            const beside: Words = !info.key
              ? W.agentUnsigned
              : paused
                ? W.agentPaused
                : agent.answers
                  ? W.agentOn
                  : W.agentOff;
            return h(
              SettingItemRow,
              { key: agent.id, icon: "sparkles", name: asWritten(agent.name), beside },
              h(
                ActionRow,
                { label: asWritten(agent.name) },
                h(Button, {
                  label: agent.answers ? W.turnOff : W.turnOn,
                  tone: agent.answers ? "quiet" : "main",
                  blocked: !info.key ? W.agentUnsigned : undefined,
                  onPress: async from => {
                    await stay.call(
                      updateAgent,
                      { agent: agent.id, answers: !agent.answers },
                      { press: press(from) },
                    );
                  },
                }),
                h(UnfoldingAction, {
                  icon: "pencil",
                  label: W.rename,
                  toward: "start",
                  onPress: openRenameAgent(agent),
                }),
              ),
            );
          }),
        ),
      );

      if (multi || remotePlaces.value.length > 0) {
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
            { key: row.source, icon: deviceIcon(row.form), name: asWritten(row.name), beside, waits: true },
            h(
              ActionRow,
              { label: asWritten(row.name) },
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
              name: asWritten(row.name),
              beside: fill(W.stoppedBeside, { code: row.code ?? "" }),
              waits: true,
            },
            h(
              ActionRow,
              { label: asWritten(row.name) },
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
        const beside: Words = !thisRow.code
          ? W.thisDeviceUnsigned
          : multi
            ? fill(W.thisDeviceCode, { code: thisRow.code })
            : W.thisDevice;
        deviceItems.push(
          h(
            SettingItemRow,
            { key: thisRow.source, icon: deviceIcon(thisRow.form), name: asWritten(thisRow.name), beside },
            h(UnfoldingAction, {
              icon: "pencil",
              label: W.rename,
              toward: "start",
              onPress: openRenameDevice(thisRow.name),
            }),
          ),
        );
      }

      for (const row of trustedRows) {
        const beside: Words = row.is === "other"
          ? fill(W.otherDeviceBeside, { code: row.code ?? "" })
          : !row.code
            ? W.trustedNoCode
            : row.knowsMe
              ? fill(W.trustedBoth, { code: row.code })
              : fill(W.trustedOneSide, { name: row.name, code: row.code });
        deviceItems.push(
          h(
            SettingItemRow,
            { key: row.source, icon: deviceIcon(row.form), name: asWritten(row.name), beside },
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
              name: asWritten(row.name),
              beside: row.is === "was-mine" ? W.wasMineBeside : W.notMineBeside,
            },
            h(
              ActionRow,
              { label: asWritten(row.name) },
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
        children.push(h(SettingIntro, { text: W.oneDeviceHint }));
      }

      if (removedRows.length > 0) {
        const removedItems: Child[] = [];
        for (const row of removedRows) {
          removedItems.push(
            h(SettingItemRow, {
              key: row.source,
              icon: deviceIcon(row.form),
              name: asWritten(row.name),
              beside: W.goneBeside,
            }),
          );
          for (const entry of row.elsewhere) {
            removedItems.push(
              h(SettingItemRow, {
                key: `else:${row.source}:${entry.source}`,
                icon: entry.state === "stopped" ? "check" : entry.state === "lets" ? "clock" : "circle-help",
                name: asWritten(entry.device),
                beside: elsewhereWords(entry),
              }),
            );
          }
        }
        removedItems.push(h(SettingIntro, { text: W.elsewhereVaultNote }));
        children.push(h(Disclosure, { title: W.removedDevices, open: removedOpen }, removedItems));
      }

      const advancedChildren: Child[] = [
        h(PlainField, { label: W.myNameLabel, note: W.myNameNote, value: calledDraft, kind: "words", place: "dialog" }),
        h(
          ActionRow,
          { label: W.myNameLabel },
          h(Button, {
            label: W.save,
            onPress: async from => {
              const next = calledDraft.peek().trim();
              lastLoadedCalled = next;
              await stay.call(update, { called: next }, { press: press(from) });
              toast(ground, { text: W.savedToast });
            },
          }),
        ),
        h(
          SettingItemRow,
          {
            icon: "history",
            name: W.oldRecordsName,
            beside: oldMeLinked.value ? W.oldRecordsLinked : W.oldRecordsUnlinked,
          },
          h(
            ActionRow,
            { label: W.oldRecordsName },
            h(Button, {
              label: W.iWroteThat,
              tone: oldMeLinked.value ? "quiet" : "main",
              onPress: async from => {
                await stay.call(linkRecords, { source: "old:personal:me" }, { press: press(from) });
              },
            }),
            h(Button, {
              label: W.iDidntWrite,
              onPress: async from => {
                await stay.call(unlinkRecords, { source: "old:personal:me" }, { press: press(from) });
              },
            }),
          ),
        ),
        silentRows.length === 0
          ? h(SettingItemRow, { icon: "clock", name: W.silentName, beside: W.silentNone })
          : silentRows.map(row =>
              h(
                SettingItemRow,
                { key: `silent:${row.source}`, icon: deviceIcon(row.form), name: asWritten(row.name), beside: W.silentDays },
                h(Button, { label: W.remove, tone: "danger", onPress: openRemove(row) }),
              ),
            ),
        h(
          SettingItemRow,
          { icon: "rotate-ccw", name: W.renewName, beside: W.renewNote },
          h(Button, { label: W.startAnewBtn, onPress: openRenew() }),
        ),
        h(SettingIntro, { text: W.offlineRestoreNote }),
      ];

      children.push(
        h(
          Advanced,
          { holds: W.advancedHolds, changed: info.called ? 1 : 0, place: "identity.advanced" },
          advancedChildren,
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
