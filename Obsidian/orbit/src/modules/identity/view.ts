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
import type { DeviceRow, Here, Place, Source } from "../../contracts/identity.ts";
import type { Gesture, Screen, Stay } from "../../kernel/index.ts";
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
  type Option,
  type Surface,
  type Words,
} from "../../ui/index.ts";
import { isOpaqueId } from "../../shared/author.ts";
import { pageSays, type Line, type PageSays } from "./page.ts";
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

const MONTHS_EN = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const dayLabel = (day: string, nowMs: number): Words => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return [day, day];
  const year = Number(match[1]), month = Number(match[2]), date = Number(match[3]);
  if (month < 1 || month > 12 || date < 1 || date > 31) return [day, day];
  const currentYear = new Date(nowMs).getUTCFullYear();
  return [
    year !== currentYear ? `${year}年${month}月${date}日` : `${month}月${date}日`,
    year !== currentYear ? `${date} ${MONTHS_EN[month - 1]} ${year}` : `${date} ${MONTHS_EN[month - 1]}`,
  ];
};

const sourceOf = (input: unknown): Source | null =>
  typeof input === "object" && input !== null && "source" in input && typeof input.source === "string" ? input.source : null;

interface ViewDeps {
  readonly surface: Surface<Screen, Stay>;
  readonly claimPerson: (key: string) => string | null;
  readonly oldAnswer: (source: string) => string | null;
}
interface Pressed { readonly press: Gesture | undefined }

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
    const { surface, claimPerson, oldAnswer } = ui.props.peek().deps;
    const { screen, stay, ground, life } = surface;
    const focusSource = sourceOf(screen.input);

    const read = state<{ readonly info: Here; readonly rows: readonly DeviceRow[]; readonly places: readonly Place[] } | null>(null);
    const error = state<unknown>(null);
    const oldMe = state<"mine" | "open" | null>(null);
    const agentsOpen = state(true);
    const elsewhereOpen = state(true);
    const devicesOpen = state(true);
    const removedOpen = state(true);

    let refreshSerial = 0;
    const refresh = async () => {
      const at = ++refreshSerial;
      try {
        const [info, rows, places] = await Promise.all([stay.call(getIdentity, {}), stay.call(listDevices, {}), stay.call(listAgents, {})]);
        if (life.ended || at !== refreshSerial) return;
        read.value = { info: info.out, rows: rows.out, places: places.out };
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
      const answer = oldAnswer(OLD_ME);
      oldMe.value = answer === "words" || answer === "yes" ? "mine" : answer || focusSource === OLD_ME ? "open" : null;
    };

    surface.title(W.title);
    syncOldLink();
    scheduleRefresh();
    stay.on(identityChanged, () => { syncOldLink(); scheduleRefresh(); });
    life.own(stay.live(known, {}, () => { syncOldLink(); scheduleRefresh(); }));
    life.own(stay.live(devices, {}, () => { scheduleRefresh(); }));

    let answered: { readonly at: Element; readonly source: Source } | null = null;
    ui.drawn(() => {
      if (!answered || answered.at.isConnected) return;
      const win = ground.win.peek(), { activeElement, body } = win.document, { source } = answered;
      answered = null;
      if (!activeElement || activeElement === body) screen.el.querySelector<HTMLElement>(`[data-id="${win.CSS.escape(source)}"]`)?.focus();
    });
    const pressed = (event: Event | undefined): Pressed => ({ press: screen.pressed(event) });
    const answer = (source: Source, act: (by: Pressed) => PromiseLike<unknown>) => async ({ at, event }: From) => {
      answered = { at, source };
      try {
        await act(pressed(event));
      } catch (error) {
        answered = null;
        throw error;
      }
    };

    const renaming = (current: string, save: (next: string, by: Pressed) => PromiseLike<unknown>) =>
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
                onCommit: (raw, event) => save(raw.trim(), pressed(event)),
                onDone: () => close(),
              }),
            })(from);
          },
          { opens: "dialog" as const },
        ),
      });

    const removing = (row: DeviceRow) => {
      const label = deviceLabel(row.name);
      return Object.assign(
        (from: From) => confirm({
          title: fill(W.removeTitle, { name: label }),
          says: W.removeSays,
          tone: "danger",
          act: {
            label: W.removeConfirm,
            onPress: async ({ event }) => {
              await answer(row.source, by => stay.call(removeDevice, { key: row.source }, by))({ ...from, event });
              toast(ground, { text: fill(W.removedToast, { name: label }) });
            },
          },
        })(from),
        { opens: "dialog" as const },
      );
    };

    const startingAnew = () =>
      Object.assign(
        (from: From) => {
          const choice = state<string>("me");
          const others = read.peek()?.info.others ?? [];
          const nowMs = ground.clock.now();
          const unnamedByDay = new Map<string, number>();
          const options: Option[] = [
            { id: "me", label: W.renewMe, note: W.renewMeNote },
            { id: "other", label: W.renewOther, note: W.renewOtherNote },
            ...others.map((entry): Option => {
              const [zhDay, enDay] = dayLabel(entry.lastDay, nowMs);
              const named = entry.name?.trim() && !isOpaqueId(entry.name.trim()) ? entry.name.trim() : null;
              if (named) {
                return {
                  id: `person:${entry.id}`,
                  label: [`${named}（写到${zhDay}）`, `${named} (wrote here until ${enDay})`],
                  note: W.renewReturnNote,
                };
              }
              const count = (unnamedByDay.get(entry.lastDay) ?? 0) + 1;
              unnamedByDay.set(entry.lastDay, count);
              const suffixZh = count > 1 ? `（${count}）` : "";
              const suffixEn = count > 1 ? ` (${count})` : "";
              return {
                id: `person:${entry.id}`,
                label: [`写到${zhDay}的那位作者${suffixZh}`, `Whoever wrote here until ${enDay}${suffixEn}`],
                note: W.renewReturnNote,
              };
            }),
          ];
          return confirm({
            title: W.renewTitle,
            says: W.renewSays,
            tone: "danger",
            also: h(Segmented, {
              label: W.renewChoiceLabel,
              along: "column",
              value: choice,
              options,
            }),
            act: {
              label: W.renewConfirm,
              onPress: async ({ event }) => {
                const picked = choice.peek();
                const input = picked === "me"
                  ? { before: "me" as const }
                  : picked === "other"
                    ? { before: "other" as const }
                    : { before: "other" as const, person: picked.slice(7) };
                await stay.call(renewDevice, input, pressed(event));
              },
            },
          })(from);
        },
        { opens: "dialog" as const },
      );

    const trusting = (row: DeviceRow, label: Words, tone: "main" | "quiet", person?: string) =>
      h(Button, { label, tone, onPress: answer(row.source, by => stay.call(trustDevice, { key: row.source, seen: [...row.stoppedBy], ...person && { person } }, by)) });
    const removal = (row: DeviceRow) => h(UnfoldingAction, { icon: "x", label: W.remove, toward: "start", onPress: removing(row) });
    const linking = (source: Source, linked: boolean) =>
      h(Button, { label: linked ? W.takeBack : W.iWroteThat, onPress: async ({ event }) => { await stay.call(linked ? unlinkRecords : linkRecords, { source }, pressed(event)); } });

    const actsOf = (row: DeviceRow, info: Here, leads: boolean): Child => {
      const owner = focusSource === row.source ? claimPerson(row.source) : null;
      if (row.is === "stopped" || row.removedBefore) return [
        trusting(row, W.stillMine, "quiet"),
        h(Button, { label: W.remove, tone: leads ? "danger" : "quiet", onPress: removing(row) }),
      ];
      switch (row.is) {
        case "this":
          return renaming(row.name, (device, by) => stay.call(update, { device }, by));
        case "waiting":
          return [
            trusting(row, W.itsMine, leads ? "main" : "quiet"),
            owner && owner !== info.person ? trusting(row, W.belongsOther, "quiet", owner) : null,
            h(Button, { label: W.notMine, onPress: answer(row.source, by => stay.call(unlinkRecords, { source: row.source }, by)) }),
            removal(row),
          ];
        case "was-mine":
        case "not-mine":
          return [trusting(row, W.itsMine, "quiet"), removal(row)];
        case "gone":
          return null;
        default:
          return removal(row);
      }
    };
    const lineOf = ({ row, beside, notes }: Line, info: Here, leads: string | null) => {
      const acts = actsOf(row, info, row.source === leads);
      const label = deviceLabel(row.name);
      return h(
        SettingItemRow,
        { key: row.source, id: row.source, icon: row.former ? "history" : deviceIcon(row.form), name: label, beside, notes, waits: row.is === "waiting" || row.is === "stopped" },
        acts && h(ActionRow, { label }, acts),
      );
    };

    const barOf = ({ id, text }: PageSays["bars"][number], { asks }: PageSays, info: Here, own: Source) => {
      const confirming = {
        label: W.confirmSelf,
        onPress: async (from: From) => {
          await answer(own, by => stay.call(confirmDevice, { seen: [...info.stoppedKeys] }, by))(from);
          toast(ground, { text: W.confirmedToast });
        },
      };
      if (id === "stopped") return h(AlertBar, { key: id, tone: "crit", text, exits: [confirming, { label: W.startAnewBtn, onPress: startingAnew() }] });
      if (id === "restored") return h(AlertBar, { key: id, tone: "warn", text, exits: [confirming] });
      const { source } = asks!;
      return h(AlertBar, {
        key: id,
        text,
        exits: [
          { label: W.iWroteThat, onPress: answer(own, by => stay.call(linkRecords, { source }, by)) },
          { label: W.notByMe, onPress: answer(own, by => stay.call(unlinkRecords, { source }, by)) },
        ],
      });
    };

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
      if (!read.value) return h(Page, { title: W.title }, h(LoadingState, { shape: "rows", count: 4, label: W.loading }));

      const { info, rows, places } = read.value, page = pageSays(info, rows, places);
      const own = rows.find(row => row.is === "this")?.source ?? info.device, nowMs = ground.clock.now();
      const silent = rows.filter(row => (row.is === "mine" || row.is === "other") && row.lastSeen && nowMs - Date.parse(row.lastSeen) >= SILENT_MS);

      return h(Page, { title: W.title, says: h(SettingIntro, { text: page.lead }) }, [
        ...page.bars.map(bar => barOf(bar, page, info, own)),
        h(
          Disclosure,
          { key: "agents", title: W.localAgentsHead, open: agentsOpen },
          page.agents.map(({ id, name, beside, turn }) => h(
            SettingItemRow,
            { key: id, icon: "sparkles", name: asWritten(name), ...beside && { beside } },
            h(
              ActionRow,
              { label: asWritten(name) },
              turn && h(Button, {
                label: turn === "on" ? W.turnOn : W.turnOff,
                onPress: async ({ event }) => { await stay.call(updateAgent, { agent: id, answers: turn === "on" }, pressed(event)); },
              }),
              renaming(name, (next, by) => stay.call(updateAgent, { agent: id, name: next }, by)),
            ),
          )),
        ),
        page.elsewhere.length > 0 && h(
          Disclosure,
          { key: "elsewhere", title: W.remoteAgentsHead, open: elsewhereOpen },
          page.elsewhere.map(({ place, beside }) => h(SettingItemRow, { key: `${place.key}:${place.agent}`, icon: "sparkles", name: asWritten(place.name), beside })),
        ),
        h(Disclosure, { key: "devices", title: W.myDevices, open: devicesOpen }, page.devices.map(line => lineOf(line, info, page.leads))),
        rows.length === 1 && h(SettingIntro, { key: "hint", text: info.key ? W.oneDeviceHint : W.notYetHint }),
        page.removed.length > 0 && h(
          Disclosure,
          { key: "removed", title: W.removedDevices, open: removedOpen },
          page.removed.map(line => lineOf(line, info, page.leads)),
          h(SettingIntro, { text: W.vaultCopy }),
        ),
        h(
          Advanced,
          { key: "advanced", holds: W.advancedHolds, place: "identity.advanced" },
          oldMe.value && h(
            SettingItemRow,
            { icon: "history", name: W.oldRecordsName, beside: oldMe.value === "mine" ? W.oldRecordsLinked : W.oldRecordsUnlinked },
            linking(OLD_ME, oldMe.value === "mine"),
          ),
          page.earlier.map(({ row, beside, linked }) => h(SettingItemRow, { key: `earlier:${row.source}`, icon: "history", name: W.earlierName, beside }, linking(row.source, linked))),
          silent.map(row => h(
            SettingItemRow,
            { key: `silent:${row.source}`, icon: deviceIcon(row.form), name: deviceLabel(row.name), beside: W.silentDays },
            h(Button, { label: W.remove, onPress: removing(row) }),
          )),
          info.key !== null && h(
            SettingItemRow,
            { icon: "rotate-ccw", name: W.renewName, beside: W.renewNote },
            h(Button, { label: W.startAnewBtn, onPress: startingAnew() }),
          ),
        ),
      ]);
    };
  },
);

export function drawIdentityPage(claimPerson: ViewDeps["claimPerson"], oldAnswer: ViewDeps["oldAnswer"]) {
  return (screen: Screen, stay: Stay) => {
    mount(screen, stay, surface => () => h(IdentityPage, { deps: { surface, claimPerson, oldAnswer } }));
  };
}
