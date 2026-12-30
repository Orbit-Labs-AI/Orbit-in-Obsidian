import type { MayChange } from "../../contracts/access.ts";
import {
  confirmDevice,
  devices,
  identityChanged,
  identityModule,
  identityRefusals,
  identitySeed,
  known, earlierNames, GITHUB_LOGIN, oldNameWriter,
  linkRecords,
  page,
  people,
  removeDevice,
  renewDevice,
  setDevice,
  thisDevice,
  trustDevice,
  unlinkRecords,
  update,
  updateAgent,
  updateKnown,
} from "../../contracts/identity.ts";
import type {
  Card,
  DeviceId,
  FirstCard,
  IdentityHost,
  IdentityReads,
  KeyText,
  PersonId,
  SeenActs,
  Signed,
  Source,
} from "../../contracts/identity.ts";
import { maintainers, type Maintainers } from "../../contracts/maintainers.ts";
import { implement, kernelProof, Refusal, Seen } from "../../kernel/index.ts";
import type { Act, ActProver, Draw, Eye, Of, Rec, Revision, Speaker, Tx } from "../../kernel/index.ts";
import { isOpaqueId } from "../../shared/author.ts";
import { fill, toast } from "../../ui/index.ts";
import { screens } from "../../ui/host.ts";
import { cardOperations } from "./card/index.ts";
import { teamRules } from "./team/access.ts";
import { folders, placed, planned, taken } from "./team/folders/keep.ts";
import { folderSays } from "./team/folders/words.ts";
import { changeGroup, dropGroup, makeGroup } from "./team/groups/change.ts";
import { addMembers, changeMember, dropMember, type Maintains } from "./team/members/change.ts";
import { directory } from "./team/members/list.ts";
import { inTeam } from "./team/members/names.ts";
import { baseOf } from "./team/members/naming.ts";
import { W as memberWords } from "./team/members/words.ts";
import { joinTeam } from "./team/join/join.ts";
import { acceptDevices, invitation } from "./team/devices/devices.ts";
import { drawCard } from "./card/view.ts";
import { drawOverview, drawWorkspace } from "./overview.ts";
import { W } from "./words.ts";
import * as rules from "./rules.ts";
import { oldNames } from "./old.ts";
import type { Found, List, Me, No, Proven, Row } from "./rules.ts";
import { drawStatus } from "./status.ts";
import { drawIdentityPage } from "./view.ts";
import { waitingForDevices, wakeInbox } from "./waiting.ts";

export interface IdentityOptions {
  readonly first?: FirstCard;
  open?(source: Source | null): void;
  readonly draw?: Draw;
}

const defaultDeviceName = (form: Card["form"], language: "zh" | "en"): string =>
  form === "phone" ? (language === "zh" ? "手机" : "Phone") : form === "tablet" ? (language === "zh" ? "平板" : "Tablet") : (language === "zh" ? "这台电脑" : "This computer");

const unsignedHost = (device: DeviceId): IdentityHost => ({
  id: device,
  key: null,
  async sign() {
    throw new Refusal("off", thisDevice.missing);
  },
  async renew() {
    throw new Refusal("off", thisDevice.missing);
  },
});

type Device = Rec<typeof devices>;
type Earlier = ReadonlyMap<Device, readonly Proven[]>;

const versionsOf = ({ key, line, signature, $ }: Device): Signed[] => {
  const versions = new Map([["", { line, signature }]]);
  for (const entry of $.open) {
    if (entry.is !== "other-value" || typeof entry.value !== "string") continue;
    versions.set(entry.wrote.act, { ...(versions.get(entry.wrote.act) ?? { line, signature }), [entry.field]: entry.value });
  }
  return [...versions.values()].map(version => ({ key, ...version }));
};

const listLost = {
  en: "Orbit could not check all the devices you removed. This device started with an empty list. Confirm your devices again.",
  zh: "Orbit 无法核对所有移除记录。这台设备已从空列表重新开始，请重新确认设备。",
};

export const createIdentityModule = (options: IdentityOptions = {}) =>
  implement(identityModule, context => {
    const provided = context.has(thisDevice) ? context.use(thisDevice) : null;
    const host: IdentityHost = provided ?? unsignedHost(context.device);
    const seed = context.has(identitySeed) ? context.use(identitySeed) : null;
    const language = () => (context.has(screens) ? context.use(screens).host?.language?.peek() : undefined)
      ?? (context.say({ zh: "中文", en: "English" }) === "中文" ? "zh" : "en");
    const form: Card["form"] = options.first?.form ?? provided?.form ?? seed?.form ?? "computer";
    const team = context.workspace.kind === "team";
    const supplied = options.first?.called ?? provided?.called ?? seed?.called ?? "";
    const suggested = team ? rules.loginFromEmail(supplied) : null;
    const suppliedName = options.first?.name || provided?.name || seed?.name || "";
    const generatedName = !suppliedName;
    const first: FirstCard = {
      name: suppliedName || defaultDeviceName(form, language()),
      form,
      called: suggested ? "" : supplied,
    };

    const keyNow = () => host.key ?? rules.unsignedKey(host.id);
    const me: Me = { key: keyNow(), device: host.id, person: context.me };
    const over = () => keyNow() !== me.key;
    const mayPublish: MayChange<typeof devices> = (change, by) =>
      change.key === host.key && !over() && by.person === me.person
        ? { yes: true }
        : { yes: false, code: "other-device", says: { en: "Only that device can change its signed record.", zh: "只有设备本身可以修改自己的签名记录。" } };
    const listOf = (look: Pick<Eye, "all">, home = me.key): Map<Source, Row> =>
      new Map([...look.all(known)]
        .filter(row => (row.home ?? rules.unsignedKey(me.device)) === home && row.$.last.by?.person === me.person)
        .map(({ $: _, home: __, ...row }) => [row.source, row]));

    let cached: { act: string | undefined; list: List } | undefined;
    const now = (): List => {
      const act = context.newest(known)?.act;
      if (!cached || cached.act !== act) cached = { act, list: listOf(context) };
      const own = cached.list.get(me.key);
      return !over() ? cached.list : new Map(own && [[me.key, { ...own, gone: true }]]);
    };

    const displayList = rules.displayList(now);
    const verified = new WeakMap<Device, Proven | undefined>();
    const verify = async (record: Device) => {
      if (!verified.has(record)) {
        const versions = await Promise.all(versionsOf(record).map(rules.Proven.read));
        verified.set(record, rules.Proven.together(versions.filter(one => one !== null)));
      }
      return verified.get(record);
    };
    const read = async (_: unknown, eye: Eye) => {
      await Promise.all([...eye.all(devices)].map(verify));
    };
    const earlierRemovals = async (eye: Eye): Promise<Earlier> => {
      const previous = new Map<Device, readonly Proven[]>(), list = listOf(eye);
      for (const record of eye.all(devices)) {
        if (record.key === me.key || !list.has(record.key)) continue;
        const standing = verified.get(record), earlier = new Map<string, Proven>();
        for await (const { changes, coverage } of eye.recordHistory(devices, record.key)) {
          eye.signal.throwIfAborted();
          if (over()) return previous;
          if (coverage === "incomplete") break;
          for (const { change } of changes) {
            const { line, signature } = change.set;
            if (typeof line !== "string" || typeof signature !== "string" || standing?.signatures.includes(signature) || earlier.has(signature)) continue;
            const version = await rules.Proven.read({ key: record.key, line, signature });
            if (version?.card.gone.length) earlier.set(signature, version);
          }
          if (coverage === "complete" && earlier.size) previous.set(record, [...earlier.values()]);
        }
      }
      return previous;
    };
    const foundIn = (look: Pick<Eye, "all">): Found =>
      new Map([...look.all(devices)].flatMap(record => {
        const heads = verified.get(record);
        return heads ? [[record.key, heads] as const] : [];
      }));

    let claims: Found = new Map();
    let claimsFingerprint = "";
    let renewing = false;

    const claimOf = (device: DeviceId, person: PersonId): Card | undefined => {
      let matched: Card | undefined;
      for (const { card } of claims.values()) {
        if (card.device !== device || card.person !== person) continue;
        if (matched && matched.name !== card.name) return undefined;
        matched = card;
      }
      return matched;
    };

    const save = (tx: Tx, rows: Iterable<Row>) => {
      const home = me.key;
      for (const { source, ...row } of rows) {
        const raw = tx.get(known, source);
        const values = { ...row, home };
        if (!raw) tx.create(known, values, { key: source });
        else {
          const patch = Object.fromEntries(Object.entries(values).filter(([field, value]) =>
            !rules.isSame(raw[field as keyof typeof values], value)));
          if (Object.keys(patch).length) tx.change(known, source, patch);
        }
      }
    };

    const open = (tx: Tx, found: Found, earlier?: Earlier): Map<Source, Row> | undefined => {
      if (over() || tx.by.person !== me.person) return;
      let list = listOf(tx);
      const own = list.get(me.key);
      if (!own) {
        list = rules.begin(me, first, listOf(tx, host.previous ?? rules.unsignedKey(me.device)), host.previous, host.former, found, generatedName);
        if (list.get(me.key)!.conflict) tx.say(context.say(listLost));
      } else {
        let next = own;
        if (!next.self && next.card?.key === me.key && next.card.device === me.device && next.card.person === me.person) {
          next = { ...next, self: true };
        }
        if (next.autoName === true && next.card) {
          const localized = defaultDeviceName(next.card.form, language());
          if (next.card.name !== localized) next = { ...next, card: { ...next.card, name: localized } };
        }
        if (next !== own) list.set(me.key, next);
      }
      if (rules.hasLeft(list.get(me.key)!)) return;
      const history = new Map<KeyText, readonly Proven[]>();
      for (const [record, versions] of earlier ?? []) {
        if (tx.get(devices, record.key) === record) history.set(record.key, versions);
      }
      return rules.hear(list, me, found, new Set([...found.keys(), ...history.keys()]), adminOf(), history);
    };

    const keep = (tx: Tx, list: Map<Source, Row>, found: Found) => {
      if (team) {
        const own = list.get(me.key)!, called = myself()?.name ?? own.beforeJoin ?? first.called;
        if (own.card && own.card.called !== called) list.set(me.key, { ...own, card: { ...own.card, called } });
      }
      const card = rules.ownCard(list, me, found.get(me.key), tx.get(known, me.key)?.card, adminOf());
      save(tx, list.set(me.key, { ...list.get(me.key)!, card }).values());
    };

    /** Which acts a removal had seen is read before it is written: whatever arrives in between comes after it. */
    const arrived = async (keys: readonly KeyText[], eye: Eye, late = false) => {
      if (!keys.length) return new Map<KeyText, SeenActs>();
      const signed = await context.teamActs(), found = foundIn(eye), list = listOf(eye);
      return new Map(await Promise.all(keys.map(async key => {
        const device = key === me.key ? me.device : (list.get(key)?.card ?? found.get(key)?.card)?.device;
        return [key, rules.arrived(list, me, found, key, device ? await context.signedRuns(device, key) : new Seen(), signed, late)] as const;
      })));
    };
    const byHand = <I>(change: (list: List, input: I, found: Found, tx: Tx, seen: ReadonlyMap<KeyText, SeenActs>) => Row | Row[] | No, leaving: (input: I) => { readonly key: KeyText; readonly late?: boolean } | undefined = () => undefined) => ({
      async look(input: I, eye: Eye) { await read(input, eye); const gone = leaving(input); return arrived(gone ? [gone.key] : [], eye, gone?.late); },
      do(tx: Tx, input: I, seen: ReadonlyMap<KeyText, SeenActs>) {
        const found = foundIn(tx), list = open(tx, found);
        if (!list) throw new Refusal("over", identityRefusals.over);
        const row = change(list, input, found, tx, seen);
        if (typeof row === "string") throw new Refusal(row, identityRefusals[row]);
        const changed = Array.isArray(row) ? row : [row];
        for (const one of changed) list.set(one.source, one);
        const others = changed.filter(one => one.source !== me.key).map(one => one.source);
        keep(tx, others.length ? rules.hear(list, me, found, others, adminOf()) : list, found);
      },
    });

    const schedulePublish = () => {
      if (!host.key) return;
      context.work.once("publish", "soon", async turn => {
        const current = context.get(devices, me.key);
        await turn.call(setDevice, {}, current ? { expect: current.$.revision } : {});
      });
    };

    const announce = (from: Speaker): void => {
      if (from.signal.aborted || context.signal.aborted || !context.isOn(identityModule)) return;
      context.emit(identityChanged, null, from);
    };
    const roster = directory(context, now, me, announce);
    let chain: Maintainers | undefined;
    let stopChain: (() => void) | undefined;
    const maintains: Maintains = person => chain?.maintains(person) ?? null;
    const selfIsAdmin = (admin: PersonId): boolean => {
      if (me.person === admin) return true;
      const ownMember = roster.list().find(member => member.me);
      return ownMember?.stands === "confirmed" && !ownMember.left && ownMember.key === admin;
    };
    const adminOf = (): rules.AdminCheck => {
      if (!team || !chain) return null;
      const admin = chain.administrator();
      if (!admin) return null;
      return person => {
        if (person === admin) return true;
        if (person === me.person) return selfIsAdmin(admin);
        const entry = roster.of(person);
        return entry?.stands === "confirmed" && entry.key === admin;
      };
    };
    const isAdmin = (): boolean => {
      const check = adminOf();
      return check !== null && (typeof check === "function" ? check(me.person) : check === me.person);
    };
    const verifiedRole = (ids: readonly PersonId[]): "administrator" | "maintainer" | null => {
      if (!team || !chain) return null;
      const admin = chain.administrator();
      if (admin && ids.includes(admin)) return "administrator";
      if (ids.some(id => chain!.maintains(id) === true)) return "maintainer";
      return null;
    };
    const memberRole = (member: { readonly ids: readonly PersonId[]; readonly me: boolean; readonly stands: string }): "administrator" | "maintainer" | null =>
      member.me || member.stands === "confirmed" ? verifiedRole(member.ids) : null;
    const myself = () => roster.list().find(member => member.me);
    const places = team ? folders(context, myself, caller => announce(caller)) : null;
    const claiming = (name: string) => fill(memberWords.claiming, { name })[language() === "zh" ? 0 : 1];
    let heard = context.newest(devices)?.read, isAwaited = false;
    const refresh = () => context.work.once("hear", "soon", async turn => {
        const before = claimsFingerprint, act = context.newest(known)?.act, cards = context.newest(devices)?.read;
        await turn.call(updateKnown, {});
        heard = cards;
        const wasAwaited = isAwaited;
        isAwaited = false;
        proofChanged(wasAwaited);
        if (wasAwaited || claimsFingerprint !== before && context.newest(known)?.act === act) announce(turn);
        wakeInbox(context);
        schedulePublish();
      });
    context.live(devices, {}, refresh);
    if (team) {
      context.live(people, {}, () => { refresh(); places!.again(); });
      context.defer(context.items(maintainers, ([item]) => {
        stopChain?.();
        chain = item?.code;
        if (chain) refresh();
        stopChain = chain?.watch(() => context.work.once("maintainers", "now", turn => { refresh(); announce(turn); }));
      }));
      context.defer(() => { stopChain?.(); });
    }
    const previous = new Map<Source, Rec<typeof known>>();
    let proofRows = new Map<string, string>();
    context.live(known, {}, (rows, change, caller) => {
      if (over()) return;
      const nextProof = new Map<string, string>();
      let impact = false, removal = false;
      for (const row of rows) {
        const state = JSON.stringify([row.answer, row.gone, row.until ?? null, row.card?.gone ?? null]);
        nextProof.set(row.source, state);
        const was = proofRows.get(row.source);
        if (was === state) continue;
        if (was !== undefined) {
          impact = true;
          if (row.gone || row.answer === "no" || (row.card?.gone?.length ?? 0) > 0) removal = true;
        } else impact = true;
      }
      proofRows = nextProof;
      if (removal) proofChanged(true);
      else if (impact || change.all) proofChanged(false);
      const own = now().get(me.key);
      if (own && rules.hasLeft(own)) {
        announce(caller);
        if (provided) {
          if (own.conflict && context.has(screens)) context.use(screens).host.report(new Refusal("incomplete", listLost));
          return context.work.once("renew", "now", () => host.renew(own.answer === "no" ? (own.whose ? { person: own.whose } : "person") : "removed"));
        }
        return;
      }
      wakeInbox(context);
      if (context.has(screens)) {
        const ui = context.use(screens);
        for (const row of rows) {
          const { source, card, answer, $ } = row, before = previous.get(source);
          if (change.all || before === row || !$.last.by?.agent || $.last.by.person !== me.person || row.home !== me.key) continue;
          const expect = $.revision, stay = () => ui.stay(context.signal);
          if (source === me.key && card && before?.card) {
            const { name, called } = before.card;
            if (name === card.name && called === card.called) continue;
            const text = fill(W.renamed, { name: [called !== card.called && card.called, name !== card.name && card.name].filter(Boolean).join(" · ") });
            toast(ui.here, { key: "identity.rename", text, action: { label: W.undo, onPress: () => stay().call(update, { called, device: name }, { expect }) } });
          } else if (source !== me.key && answer !== before?.answer && before?.answer !== "yes" && (answer === "words" || answer === "no")) {
            toast(ui.here, {
              key: `identity.author.${source}`, text: answer === "words" ? W.linked : W.unlinked,
              action: { label: W.undo, onPress: () => before?.answer === "words"
                ? stay().call(linkRecords, { source }, { expect })
                : stay().call(unlinkRecords, { source, undecided: !before?.answer }, { expect }) },
            });
          }
        }
        previous.clear();
        for (const row of rows) previous.set(row.source, row);
      }
      schedulePublish();
      announce(caller);
    });

    const effective = (): List => {
      const list = now();
      if (list.has(me.key) || over()) return list;
      return rules.begin(me, first, listOf(context, host.previous ?? rules.unsignedKey(me.device)), host.previous, host.former, claims, generatedName);
    };

    const isPrivate = ({ act }: { readonly act?: string }) => act !== undefined && context.isPrivateAct(act);
    const isCurrent = () => context.newest(devices)?.read === heard || (isAwaited = true, false);
    const proof = context.use(kernelProof);
    const reads: IdentityReads = {
      here() {
        const list = effective(), own = list.get(me.key) ?? rules.begin(me, first, new Map(), undefined, undefined, undefined, generatedName).get(me.key)!;
        const stoppedKeys = [...rules.stops(list, me, me.key)];
        return {
          device: me.device,
          key: host.key,
          code: host.key ? rules.codeOf(host.key) : null,
          person: me.person,
          called: own.card!.called,
          name: own.autoName === true ? defaultDeviceName(own.card!.form, language()) : own.card!.name,
          agents: rules.agentsOf(own),
          stoppedBy: stoppedKeys.map(one => {
            const name = (list.get(one) ?? claims.get(one))?.card?.name ?? "";
            return isOpaqueId(name) ? "" : name;
          }),
          stoppedKeys,
          restoredConflict: own.conflict,
          waiting: rules.waitingCount(list, me, claims.keys(), adminOf()),
          others: [...(host.others ?? [])],
        };
      },
      localAgents: () => reads.here().agents,
      owner: key => rules.owner(now(), me, first, key, adminOf()),
      byline: wrote => {
        const line = rules.byline(displayList(), me, first, wrote, claimOf, language(), host.former, claims, adminOf(), isCurrent(), team, isPrivate(wrote));
        const shown = team ? inTeam(line, wrote, me, roster.of, claiming) : line;
        if (shown !== line || !wrote.old || !wrote.by || shown.sure !== "as-written" || context.workspace.kind !== "team") return shown;
        if (typeof wrote.old !== "object" || !("from" in wrote.old) || typeof wrote.old.from !== "string" || !/^team(?:$|[:/])/.test(wrote.old.from)) return shown;
        const login = wrote.by.person.replace(/^gh-/, "");
        if (!GITHUB_LOGIN.test(login)) return shown;
        const label = context.get(earlierNames, login)?.label;
        return label && label !== login ? { ...shown, name: label + " (@" + login + ")" } : shown;
      },
      who: (id, written) => rules.who(displayList(), me, id, written, isPrivate(written), adminOf(), team ? claims : undefined, isCurrent()),
      listed: written => team && !isPrivate(written) ? rules.listedFor(displayList(), me, claims, written, adminOf(), isCurrent()) : undefined,
      author: wrote => rules.author(displayList(), me, wrote, isPrivate(wrote), adminOf(), claims, isCurrent(), team),
      mine: () => {
        const ids = rules.mine(now(), me);
        if (!team || over()) return ids;
        return [...new Set([...ids, ...roster.list().filter(member => member.me).flatMap(({ key }) => roster.of(baseOf(key))?.key === key ? [key, baseOf(key)] : [key])])];
      },
      devicesOf: person => rules.devicesOf(now(), me, claims, person),
      places: () => rules.places(now(), me, adminOf()),
      verify: (purpose, signed) => rules.verify(now, me, purpose, signed, adminOf()),
      isHere: to => host.key !== null && !over() && to.key === me.key && to.device === me.device,
      answers: agent => rules.answers(now(), me, agent, me.key, adminOf()),
      mayAsk: async (purpose, signed, to) => rules.isHeldHere(host.former, signed.key) ? { ok: false, why: "waiting" } : rules.mayAsk(now, me, purpose, signed, to, adminOf()),
      vouches: (key, device, person, act) => act ? rules.signedFor(now(), me, claims, key, device, person, act, adminOf()) : rules.vouches(now(), me, key, device, person, adminOf()),
      wasVouched: (key, device, person) => rules.wasVouched(now(), me, key, device, person),
      isCurrent,
      unconfirmed: () => proof.unconfirmed(),
      proof: wrote => rules.proof(displayList(), me, claims, wrote, isPrivate(wrote), adminOf(), isCurrent(), team),
    };
    const judge: ActProver = (key: string, act: Act) => rules.proves(now(), me, claims, key, act.device, act.by.person, act.act, adminOf(), isCurrent());
    const proofChanged = proof.share(judge, context.signal);
    const unconfirmed = { read: () => proof.unconfirmed(), watch: (hear: () => void, signal: AbortSignal) => proof.watch(hear, signal) };
    proof.watch(() => { void context.work.once("identity:unconfirmed", "now", async turn => { announce(turn); }); }, context.signal);

    const unanswered = () => {
      const list = effective();
      const admin = adminOf();
      return [...claims.values()].map(({ card }) => card).filter(({ key }) => {
        const row = list.get(key);
        return key !== me.key && !rules.isGone(list, me, key, admin) && (!row || (!row.self && row.answer === null));
      });
    };

    return {
      operations: {
        importNames: oldNameWriter.take,
        confirmDevice: byHand<Of<typeof confirmDevice.input>>((list, { seen }) =>
          rules.confirmSelf(list, me, seen ?? []),
        ),
        createMember: (tx, input) => addMembers(tx, input, listOf(tx), me),
        deleteMember: dropMember,
        updateMember: (tx, input) => changeMember(tx, input, listOf(tx), me, maintains),
        getIdentity: () => reads.here(),
        invite: () => {
          if (!team || over() || !host.key) throw new Refusal("off", thisDevice.missing);
          return invitation(host.key, reads.here(), context.workspace.name);
        },
        join(tx, input) {
          if (!team || over() || !host.key) throw new Refusal("off", thisDevice.missing);
          return joinTeam(tx, input, listOf(tx), me);
        },
        linkRecords: byHand<Of<typeof linkRecords.input>>((list, { source }, found) =>
          rules.claim(list, me, source, found.get(source), true),
        ),
        listAgents: (_, eye) => [...rules.places(listOf(eye), me, adminOf())],
        listDevices: async (_, eye) => {
          await read(_, eye);
          const found = foundIn(eye);
          const existing = listOf(eye);
          const list = existing.has(me.key)
            ? existing
            : rules.begin(me, first, listOf(eye, host.previous ?? rules.unsignedKey(me.device)), host.previous, host.former, found);
          const seenAt = (key: KeyText) => eye.get(devices, key)?.$.last.at ?? null;
          return [...rules.rows(list, me, first, found.values(), seenAt, host.former, adminOf(), team)];
        },
        keepFolders: { async run(_, turn) { await places?.run(turn); } },
        planFolder: planned,
        updateFolders: placed,
        takeFolder: (tx, input) => taken(tx, input, myself()),
        createGroup: (tx, input) => makeGroup(tx, input, listOf(tx), me),
        updateGroup: (tx, input) => changeGroup(tx, input, listOf(tx), me),
        deleteGroup: dropGroup,
        openMembers({ groups }) {
          if (!context.has(screens)) throw new Refusal("off", identityModule.name);
          void context.use(screens).open(page, { show: groups ? "groups" : "members" });
        },
        openIdentity({ source, invitedBy }) {
          if (options.open) {
            options.open(source ?? null);
            return;
          }
          if (context.has(screens)) {
            void context.use(screens).open(page, source ? { source, ...team && invitedBy && { invitedBy } } : undefined);
            return;
          }
          throw new Refusal("off", identityModule.name);
        },
        removeDevice: byHand<Of<typeof removeDevice.input>>((list, { key, late }, found, _, seen) =>
          rules.remove(list, me, key, found.get(key), seen.get(key), late === true), ({ key, late }) => ({ key, late: late === true }),
        ),
        renewDevice: (() => {
          const inner = byHand<Of<typeof renewDevice.input>>((list, { before, person }, _, tx, seen) => {
            if (before === "other" && person !== undefined && !host.others?.some(one => one.id === person)) {
              throw new Refusal("unknown", renewDevice.refuses.unknown);
            }
            const lost = before === "me" && !!tx.get(devices, me.key)?.$.open.some(one => one.is === "incomplete");
            if (lost) tx.say(context.say(listLost));
            return rules.renew(list.get(me.key)!, me, before, lost, before === "other" ? person : undefined, seen.get(me.key));
          }, ({ before }) => before === "me" ? { key: me.key } : undefined);
          return {
            ...inner,
            async look(input: Of<typeof renewDevice.input>, eye: Eye) {
              if (renewing) throw new Refusal("over", identityRefusals.over);
              renewing = true;
              try { return await inner.look(input, eye); }
              finally { renewing = false; }
            },
          };
        })(),
        setDevice: {
          async look(_, eye) {
            const own = over() ? undefined : listOf(eye).get(me.key), record = eye.get(devices, me.key), at = eye.get(known, me.key)?.$.revision;
            if (!host.key || !own?.card || rules.hasLeft(own)) return;
            const heads = record && await verify(record);
            if (heads && (heads.is(own.card) || !heads.acknowledgedBy(own.card))) return;
            return { signed: await host.sign("identity", JSON.stringify(own.card)), record, at };
          },
          do(tx, _, ready: { signed: Signed; record: Device | undefined; at: Revision | undefined } | undefined) {
            if (!ready || over()) return;
            const { signed: { key, line, signature }, record, at } = ready;
            if (key !== me.key || tx.get(known, key)?.$.revision !== at || tx.get(devices, key)?.$.revision !== record?.$.revision) return;
            if (record) {
              tx.expect(record.$.revision);
              tx.change(devices, key, { line, signature });
            } else tx.create(devices, { line, signature }, { key });
          },
        },
        trustDevice: byHand<Of<typeof trustDevice.input>>((list, input, found) =>
          acceptDevices(list, me, input, found, team, adminOf()),
        ),
        unlinkRecords: byHand<Of<typeof unlinkRecords.input>>((list, { source, undecided }, found, tx) => {
          if (tx.by.agent && list.get(source)?.answer === "yes") throw new Refusal("person-only", identityRefusals["person-only"]);
          if (list.get(source)?.answer === "yes" && !(team && rules.isHeldHere(host.former, source))) throw new Refusal("trusted", identityRefusals.trusted);
          const row = rules.claim(list, me, source, found.get(source), false);
          return undecided && typeof row !== "string" ? { ...row, answer: null } : row;
        }),
        update: byHand<Of<typeof update.input>>((list, { called, device }) => {
          const own = list.get(me.key)!, card = own.card!;
          const explicit = device !== undefined && device !== null;
          return {
            ...own,
            autoName: explicit ? false : (own.autoName ?? null),
            ...team && called != null && !myself() && { beforeJoin: called },
            card: { ...card, called: called ?? card.called, name: device ?? card.name },
          };
        }),
        updateAgent: byHand<Of<typeof updateAgent.input>>((list, { agent, name, answers }) => {
          const own = list.get(me.key)!, agents = rules.agentsOf(own), was = agents.find(one => one.id === agent);
          if (!was && !name) throw new Refusal("unknown", updateAgent.refuses.unknown);
          return {
            ...own,
            agents: [
              ...agents.filter(one => one.id !== agent),
              { id: agent, name: name ?? was!.name, answers: answers ?? was?.answers ?? false },
            ].sort((a, b) => (a.id < b.id ? -1 : 1)),
          };
        }),
        updateKnown: {
          async look(input, eye) {
            await read(input, eye);
            const earlier = await earlierRemovals(eye);
            if (!team || !host.key || over()) return { earlier };
            const own = listOf(eye).get(me.key);
            if (own?.broughtChecked) return { earlier };
            if (own?.card?.brought?.length) return { earlier, done: true as const };
            if (chain) {
              const admin = chain.administrator();
              if (!admin) return { earlier };
              if (!isAdmin()) return { earlier, done: true as const };
            } else if ([...eye.all(devices)].some(d => d.key !== me.key)) {
              return { earlier, done: true as const };
            }
            const sums = await proof.ownUnsignedGroups();
            return { earlier, done: true as const, sums };
          },
          do(tx, _, founding: { readonly earlier: Earlier; readonly done?: true; readonly sums?: readonly string[] }) {
            const found = foundIn(tx), list = open(tx, found, founding.earlier);
            claims = found;
            claimsFingerprint = JSON.stringify([...found.values()].map(one => one.signatures));
            if (!list) return;
            if (founding.done) {
              const own = list.get(me.key)!;
              const nextCard = own.card && founding.sums?.length && !own.card.brought?.length
                ? { ...own.card, brought: founding.sums }
                : own.card;
              list.set(me.key, { ...own, broughtChecked: true, card: nextCard });
            }
            keep(tx, list, found);
          },
        },
        ...cardOperations(context, reads, eye => ({ list: listOf(eye), me, team, claimOf, member: roster.of }), verifiedRole),
      },
      gives: {
        "identity.old": oldNames,
        [devices.id]: mayPublish,
        ...teamRules(context, now, me, maintains, places?.observed),
        "identity.card": drawCard,
        "identity.reads": reads,
        "identity.members": roster,
        "identity.page": options.draw ?? drawIdentityPage(key => claims.get(key)?.card.person ?? null, source => now().get(source)?.answer ?? null, team ? { members: roster, suggestion: suggested, maintains: () => maintains(me.person) === true, isAdmin, role: memberRole, folders: () => places!.waits() } : undefined, unconfirmed),
        "identity.overview": drawOverview(reads, unanswered),
        "identity.status": drawStatus(reads, unanswered, context.has(screens) ? context.use(screens).host?.language : undefined, () => { const waits = places?.waits(); return waits ? folderSays(waits) : null; }),
        "identity.workspace": drawWorkspace,
        "identity.waiting": waitingForDevices(context, async eye => {
          await read(undefined, eye);
          const seenAt = (key: KeyText) => eye.get(devices, key)?.$.last.at ?? null;
          return [...rules.rows(listOf(eye), me, first, foundIn(eye).values(), seenAt, undefined, adminOf())];
        }),
      },
    };
  });

export default createIdentityModule();
