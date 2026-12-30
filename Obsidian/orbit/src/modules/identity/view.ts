import {
  confirmDevice,
  devices,
  getIdentity,
  identityChanged,
  known,
  linkRecords,
  listAgents,
  listDevices,
  openIdentity,
  removeDevice,
  renewDevice,
  takeFolder,
  trustDevice,
  unlinkRecords,
  update,
  updateAgent,
} from "../../contracts/identity.ts";
import type { DeviceRow, Here, Member, Place, Source } from "../../contracts/identity.ts";
import type { Gesture, Screen, Stay, Unconfirmed } from "../../kernel/index.ts";
import {
  ActionRow,
  Advanced,
  AlertBar,
  asWritten,
  Button,
  component,
  confirm,
  menu,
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
  SettingGroup,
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
import { localDay, stampText } from "../../shared/day.ts";
import { pageSays, type Line, type PageSays } from "./page.ts";
import { joining } from "./team/join/view.ts";
import { W as joinWords } from "./team/join/words.ts";
import { comparison } from "./team/devices/view.ts";
import { available, colleague } from "./team/devices/devices.ts";
import type { Waiting } from "./team/folders/keep.ts";
import { folderSays, W as folderWords } from "./team/folders/words.ts";
import { groupPage } from "./team/groups/page.ts";
import type { Head } from "./team/head.ts";
import { W as groupWords } from "./team/groups/words.ts";
import type { Directory } from "./team/members/list.ts";
import { memberPage } from "./team/members/page.ts";
import { W as memberWords } from "./team/members/words.ts";
import { deviceLabel, W } from "./words.ts";

const SILENT_MS = 180 * 86_400_000;
const NAME_LENGTH = 40;
const MY_NAME_LENGTH = 80;
const OLD_ME = "old:personal:me";

const nameProblem = (raw: string, max = NAME_LENGTH): Words | undefined => {
  const now = raw.trim().length;
  return now === 0 ? W.nameEmpty : now > max ? fill(W.nameLong, { length: max, now }) : undefined;
};

const deviceIcon = (form: DeviceRow["form"]): string =>
  form === "phone" ? "smartphone" : form === "tablet" ? "tablet" : "laptop";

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

/** The name that an act which doesn't count gives to its own author: his word, and nobody's proof. */
const saidName = ({ do: changes }: Unconfirmed["act"]): string | undefined => {
  const name = changes.map(({ set }) => set["name"]).find(value => typeof value === "string")?.trim();
  return name && !isOpaqueId(name) ? name : undefined;
};

const sourceOf = (input: unknown): Source | null =>
  typeof input === "object" && input !== null && "source" in input && typeof input.source === "string" ? input.source : null;

export interface UnconfirmedSource {
  read(): readonly Unconfirmed[];
  watch(hear: () => void, signal: AbortSignal): () => void;
}
interface ViewDeps {
  readonly surface: Surface<Screen, Stay>;
  readonly claimPerson: (key: string) => string | null;
  readonly oldAnswer: (source: string) => string | null;
  readonly team?: { readonly members: Directory; readonly suggestion: string | null; readonly maintains: () => boolean; readonly isAdmin?: () => boolean; readonly role: (member: Member) => "administrator" | "maintainer" | null; readonly folders: () => Waiting | null } | undefined;
  readonly unconfirmed?: UnconfirmedSource | undefined;
}
interface Pressed { readonly press: Gesture | undefined }

const IdentityPage = component(
  {
    id: "identity-page",
    name: W.title,
    purpose: [
      "查看我、我的 Agent 和我的设备，确认或移除设备，并管理这台设备上的 Agent 是否接受其他设备的请求。",
      "Shows me, my agents, and my devices, confirms or removes devices, and controls whether agents on this device answer other devices.",
    ],
    props: { deps: s.own<ViewDeps>() },
    words: W,
    role: "region",
    keys: [],
    states: { rest: ["平时", "At rest"] },
  },
  ui => {
    const { surface, claimPerson, oldAnswer, team, unconfirmed } = ui.props.peek().deps;
    const { screen, stay, ground, life } = surface;
    const focusSource = sourceOf(screen.input);
    const ledTo = state(focusSource);
    const asked = (screen.input ?? {}) as { readonly invitedBy?: string; readonly show?: string };
    const invited = team && focusSource && asked.invitedBy !== undefined ? focusSource : undefined;
    const mode = state<string>(invited ? "invite" : team && (asked.show === "members" || asked.show === "groups") ? asked.show : "home");
    const back = () => { mode.value = "home"; };
    const naming = team && joining(surface, team.members, team.suggestion, back);
    const comparing = team && comparison(surface, team.members, back);
    const myself = () => team?.members.list().find(member => member.me);
    const listing = team && memberPage(surface, team.members, {
      maintains: team.maintains, role: team.role, invite: () => myself() ? comparing!.copy() : undefined,
      renameMe: me => { naming!.begin(me); mode.value = "join"; },
    });
    const grouping = team && groupPage(surface, team.members);
    /** In a team the people stand beside my own things, each one press away. */
    const head = (): Head => ({ title: W.title, ...team && { views: { label: W.views, value: mode, options: [
      { id: "home", label: W.mine },
      { id: "members", label: memberWords.title, count: team.members.list().filter(member => !member.left).length || undefined },
      { id: "groups", label: groupWords.title, count: team.members.groups().length || undefined },
    ] } } });

    const read = state<{ readonly info: Here; readonly rows: readonly DeviceRow[]; readonly places: readonly Place[] } | null>(null);
    const error = state<unknown>(null);
    const oldMe = state<"mine" | "open" | null>(null);

    const fold = (id: string, says: Words, draw: () => Child) => h(Disclosure, { key: id, label: says, place: `identity.${id}`, folds: [{ id, says, draw }] });
    let refreshSerial = 0;
    const refresh = async () => {
      const at = ++refreshSerial;
      try {
        const [info, rows, places] = await Promise.all([stay.call(getIdentity, {}), stay.call(listDevices, {}), stay.call(listAgents, {})]);
        if (life.ended || at !== refreshSerial) return;
        comparing?.prepare(rows.out);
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
    if (unconfirmed) life.own(unconfirmed.watch(scheduleRefresh, life.signal));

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

    const renaming = (current: string, save: (next: string, by: Pressed) => PromiseLike<unknown>, options: { readonly label?: Words; readonly max?: number } = {}) =>
      h(UnfoldingAction, {
        icon: "pencil",
        label: W.rename,
        toward: "start",
        onPress: Object.assign(
          (from: From) => {
            const label = options.label ?? fill(W.nameField, { name: current }), max = options.max ?? NAME_LENGTH, value = state(current);
            return popover({
              title: label,
              head: "heard",
              draw: close => h(PlainField, {
                label,
                value,
                kind: "words",
                place: "slip",
                first: true,
                validate: raw => nameProblem(raw, max),
                onCommit: (raw, event) => save(raw.trim(), pressed(event)),
                onDone: () => close(),
              }),
            })(from);
          },
          { opens: "dialog" as const },
        ),
      });

    const colleagueRemove = (row: DeviceRow): "admin" | "local" | null => {
      if (!team || row.is === "this" || row.is === "mine" || row.is === "was-mine" || row.former || row.source.startsWith("old:")) return null;
      const mePerson = read.peek()?.info.person, owner = row.whose ?? row.person;
      if (owner === null || (mePerson !== undefined && owner === mePerson)) return null;
      return team.isAdmin?.() ? "admin" : "local";
    };
    const removeLabel = (kind: "admin" | "local" | null): Words =>
      kind === "admin" ? W.revokeTeam : kind === "local" ? W.stopTrusting : W.remove;

    const removing = (row: DeviceRow) => {
      const label = deviceLabel(row.name);
      const kind = colleagueRemove(row);
      const title = kind === "admin" ? W.revokeTeamTitle : kind === "local" ? W.stopTrustingTitle : W.removeTitle;
      const says = kind === "admin" ? W.revokeTeamSays : kind === "local" ? W.stopTrustingSays : W.removeSays;
      const actLabel = kind === "admin" ? W.revokeTeamConfirm : kind === "local" ? W.stopTrustingConfirm : W.removeConfirm;
      const doneToast = kind === "admin" ? W.revokedTeamToast : kind === "local" ? W.stoppedTrustingToast : W.removedToast;
      return Object.assign(
        (from: From) => confirm({
          title: fill(title, { name: label }),
          says,
          tone: "danger",
          act: {
            label: actLabel,
            onPress: async ({ event }) => {
              await answer(row.source, by => stay.call(removeDevice, { key: row.source }, by))({ ...from, event });
              toast(ground, { text: fill(doneToast, { name: label }) });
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
    const reclaiming = (source: Source) => async ({ event }: From) => {
      await stay.call(trustDevice, { key: source }, pressed(event));
      toast(ground, { text: W.rememberedToast });
    };
    const takingBack = (source: Source) => async ({ event }: From) => {
      await stay.call(unlinkRecords, { source }, pressed(event));
      toast(ground, { text: W.takenBackToast });
    };
    const removal = (row: DeviceRow) =>
      h(UnfoldingAction, { icon: "x", label: removeLabel(colleagueRemove(row)), toward: "start", onPress: removing(row) });
    const linking = (source: Source, linked: boolean) =>
      h(Button, { label: linked ? W.takeBack : W.iWroteThat, onPress: async ({ event }) => { await stay.call(linked ? unlinkRecords : linkRecords, { source }, pressed(event)); } });

    const actsOf = (row: DeviceRow, info: Here, leads: boolean): Child => {
      const claim = focusSource === row.source ? claimPerson(row.source) : null;
      const owner = team && claim ? colleague(team.members, claim, info.person)?.person : claim;
      if (row.is === "stopped" || row.removedBefore) return [
        trusting(row, W.stillMine, "quiet"),
        h(Button, { label: removeLabel(colleagueRemove(row)), tone: leads ? "danger" : "quiet", onPress: removing(row) }),
      ];
      switch (row.is) {
        case "this":
          return renaming(row.name, (device, by) => stay.call(update, { device }, by));
        case "waiting":
          return [
            trusting(row, W.itsMine, leads ? "main" : "quiet"),
            owner && owner !== info.person ? trusting(row, W.belongsOther, "quiet", owner) : null,
            h(Button, { label: W.notMine, onPress: answer(row.source, by => stay.call(unlinkRecords, { source: row.source }, by)) }),
            h(UnfoldingAction, { icon: "ellipsis", label: W.more, toward: "start", onPress: menu([{ id: "remove", label: removeLabel(colleagueRemove(row)), icon: "trash-2", section: "danger", onPress: removing(row) }]) }),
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
    const lineOf = ({ row, beside, code, notes }: Line, info: Here, leads: string | null) => {
      const acts = actsOf(row, info, row.source === leads), name = deviceLabel(row.name, row.is === "this" ? W.thisDevice : W.someDevice);
      return h(
        SettingItemRow,
        { key: row.source, id: row.source, icon: row.former ? "history" : deviceIcon(row.form), name, beside, notes, ...code && { code }, waits: row.is === "waiting" || row.is === "stopped" },
        acts && h(ActionRow, { label: name }, acts),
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
      const { source, remembered } = asks!;
      return h(AlertBar, {
        key: id,
        question: W.earlierQuestion,
        text,
        exits: [
          remembered ? { label: W.rememberedYes, onPress: async (from: From) => { answered = { at: from.at, source: own }; await reclaiming(source)(from); } }
            : { label: W.iWroteThat, onPress: answer(own, by => stay.call(linkRecords, { source }, by)) },
          { label: W.notByMe, onPress: async (from: From) => { await answer(own, by => stay.call(unlinkRecords, { source }, by))(from); ledTo.value = null; } },
        ],
      });
    };

    const folderBar = () => {
      const waits = team?.folders();
      if (!waits) return null;
      const { which, path } = waits;
      return h(AlertBar, { key: "folder", tone: "warn", text: folderSays(waits), exits: waits.is === "occupied" ? [{ label: folderWords.mine, onPress: async ({ event }: From) => {
        await stay.call(takeFolder, { which, path }, pressed(event));
        toast(ground, { text: fill(folderWords.used, { path }) });
      } }] : [] });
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

      const { info, rows, places } = read.value, page = pageSays(info, rows, places, id => team?.members.of(id)?.name, ledTo.value ?? undefined);
      const mine = myself();
      if (mode.value === "join" && naming) return naming.draw(mine);
      if (mode.value === "members" && listing) return listing.draw(head());
      if (mode.value === "groups" && grouping) return grouping.draw(head());
      if (comparing && (mode.value === "invite" || mode.value === "devices")) return comparing.draw(rows, info, mode.value === "invite" ? invited : undefined, mode.value === "invite" ? asked.invitedBy : undefined);
      const own = rows.find(row => row.is === "this")?.source ?? info.device, nowMs = ground.clock.now();
      const silent = rows.filter(row => (row.is === "mine" || row.is === "other") && row.lastSeen && nowMs - Date.parse(row.lastSeen) >= SILENT_MS);

      const unchecked = comparing && info.key ? rows.filter(available).length : 0;
      return h(Page, { ...head(), ...unchecked > 0 && { tools: [comparing!.tool(unchecked, () => { mode.value = "devices"; })] } }, [
        page.leads !== null && h(SettingIntro, { key: "lead", text: page.lead }),
        ...page.bars.map(bar => barOf(bar, page, info, own)),
        folderBar(),
        !!naming && !!info.key && h(SettingItemRow, { key: "name", icon: "user-round", name: joinWords.name, ...mine && { beside: asWritten(mine.name) } },
          h(ActionRow, { label: joinWords.name }, mine
            ? h(UnfoldingAction, { icon: "pencil", label: joinWords.change, toward: "start", onPress: () => { naming.begin(mine, info.called); mode.value = "join"; } })
            : h(Button, { label: joinWords.join, tone: "main", onPress: () => { naming.begin(mine, info.called); mode.value = "join"; } }))),
        !team && h(
          SettingItemRow,
          { key: "me", id: "me", icon: "user-round", name: W.myName, beside: info.called ? asWritten(info.called) : W.myNameEmpty },
          h(ActionRow, { label: W.myName }, renaming(info.called, (called, by) => stay.call(update, { called }, by), { label: W.myNameField, max: MY_NAME_LENGTH })),
        ),
        h(SettingGroup, { key: "devices", name: W.myDevices },
          [...page.devices, ...page.leaving].map(line => lineOf(line, info, page.leads)),
          page.leaving.some(({ row }) => !row.former) && h(SettingIntro, { text: W.vaultCopy }),
          rows.length === 1 && h(SettingItemRow, { key: "another", icon: "plus", name: W.anotherDevice, beside: info.key ? W.oneDeviceHint : W.notYetHint })),
        page.otherDevices.length > 0 && h(SettingGroup, { key: "other-devices", name: W.otherDevices },
          page.otherDevices.map(line => lineOf(line, info, page.leads))),
        (unconfirmed?.read() ?? []).length > 0 && h(SettingGroup, { key: "unconfirmed", name: W.unconfirmed },
          (unconfirmed?.read() ?? []).map(({ act, reason, signer }) => {
            const member = team?.members.of(act.by.person), said = member?.name || (act.op === "identity.join" ? saidName(act) : undefined);
            const who = !said ? W.unconfirmedSomeone : member?.stands === "confirmed" ? asWritten(said) : fill(W.unconfirmedSaid, { name: said });
            const today = localDay(nowMs), at: Words = [stampText(act.at, "zh", today), stampText(act.at, "en", today)];
            const kind = act.op === "review.approve" ? W.unconfirmedApprove
              : act.op === "review.send-back" ? W.unconfirmedSendBack
                : act.op === "decision.vote" || act.op === "decision.withdraw-vote" ? W.unconfirmedBallot
                  : act.op === "decision.conclude" || act.op === "decision.apply" || act.op === "decision.reopen" ? W.unconfirmedOutcome
                    : act.op === "decision.archive" || act.op === "decision.restore" ? W.unconfirmedArchive
                      : act.op === "identity.update-member" || act.op === "identity.create-member" || act.op === "identity.delete-member" ? W.unconfirmedMember
                        : act.op === "identity.join" ? W.unconfirmedJoin
                          : act.op === "review.submit" ? W.unconfirmedReviewSubmit
                            : act.op === "decision.create" ? W.unconfirmedDecisionCreate
                              : W.unconfirmedOther;
            return h(SettingItemRow, {
              key: "unconfirmed:" + act.act, id: "unconfirmed:" + act.act, icon: "shield-check", name: kind,
              beside: fill(W.unconfirmedWho, { who, at }),
              notes: [reason === "signature" ? W.unconfirmedSignature : W.unconfirmedDevice],
            }, reason === "device" && signer ? h(ActionRow, { label: W.unconfirmed },
              h(Button, { label: W.unconfirmedDeviceLink, tone: "quiet", onPress: async () => { await stay.call(openIdentity, { source: signer }); } })) : null);
          })),
        h(SettingGroup, { key: "agents", name: W.localAgentsHead }, page.agents.map(({ id, name, beside, turn }) => h(
          SettingItemRow,
          { key: id, icon: "orbit", name: asWritten(name), ...beside && { beside } },
          h(
            ActionRow,
            { label: asWritten(name) },
            turn && h(Button, {
              label: turn === "on" ? W.turnOn : W.turnOff,
              onPress: async ({ event }) => { await stay.call(updateAgent, { agent: id, answers: turn === "on" }, pressed(event)); },
            }),
            renaming(name, (next, by) => stay.call(updateAgent, { agent: id, name: next }, by)),
          ),
        ))),
        page.elsewhere.length > 0 && h(SettingGroup, { key: "elsewhere", name: W.remoteAgentsHead },
          page.elsewhere.map(({ place, beside }) => h(SettingItemRow, { key: `${place.key}:${place.agent}`, icon: "orbit", name: asWritten(place.name), beside }))),
        page.removed.length > 0 && fold(
          "removed",
          W.removedDevices,
          () => [
            ...page.removed.map(line => lineOf(line, info, page.leads)),
            h(SettingIntro, { text: W.vaultCopy }),
          ],
        ),
        h(
          Advanced,
          { key: "advanced", holds: W.advancedHolds, place: "identity.advanced" },
          oldMe.value && h(
            SettingItemRow,
            { icon: "history", name: W.oldRecordsName, beside: oldMe.value === "mine" ? W.oldRecordsLinked : W.oldRecordsUnlinked },
            linking(OLD_ME, oldMe.value === "mine"),
          ),
          page.earlier.map(({ row, beside, linked, trusted }) => h(SettingItemRow, { key: `earlier:${row.source}`, icon: "history", name: W.earlierName, beside }, trusted ? removal(row)
            : row.remembered ? h(Button, { label: linked ? W.takeBack : W.rememberedYes, onPress: (linked ? takingBack : reclaiming)(row.source) })
            : linking(row.source, linked))),
          silent.map(row => h(
            SettingItemRow,
            { key: `silent:${row.source}`, icon: deviceIcon(row.form), name: deviceLabel(row.name), beside: W.silentDays },
            h(Button, { label: removeLabel(colleagueRemove(row)), onPress: removing(row) }),
          )),
          h(SettingItemRow, { key: "diagnostics", icon: "info", name: W.diagnosticsName, beside: page.diagnostics }),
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

export function drawIdentityPage(claimPerson: ViewDeps["claimPerson"], oldAnswer: ViewDeps["oldAnswer"], team?: ViewDeps["team"], unconfirmed?: UnconfirmedSource) {
  return (screen: Screen, stay: Stay) => {
    mount(screen, stay, surface => () => h(IdentityPage, { deps: { surface, claimPerson, oldAnswer, team, unconfirmed } }));
  };
}
