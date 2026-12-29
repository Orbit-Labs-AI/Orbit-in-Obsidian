import {
  confirmDevice,
  devices,
  identityChanged,
  identityModule,
  identityRefusals,
  identitySeed,
  known,
  linkRecords,
  page,
  removeDevice,
  personChangeUnavailable,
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
  Signed,
  Source,
} from "../../contracts/identity.ts";
import { implement, Refusal } from "../../kernel/index.ts";
import type { Draw, Eye, Of, Rec, Revision, Tx } from "../../kernel/index.ts";
import { isOpaqueId } from "../../shared/author.ts";
import { fill, screens, toast } from "../../ui/index.ts";
import { W } from "./words.ts";
import { drawOverview } from "./overview.ts";
import * as rules from "./rules.ts";
import type { Found, List, Me, No, Proven, Row } from "./rules.ts";
import { drawStatus } from "./status.ts";
import { drawIdentityPage } from "./view.ts";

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
    const language: "zh" | "en" = context.say({ zh: "zh", en: "en" }) === "zh" ? "zh" : "en";
    const form: Card["form"] = options.first?.form ?? provided?.form ?? seed?.form ?? "computer";
    const first: FirstCard = {
      name: options.first?.name ?? provided?.name ?? seed?.name ?? defaultDeviceName(form, language),
      form,
      called: options.first?.called ?? provided?.called ?? seed?.called ?? "",
    };

    const keyNow = () => host.key ?? rules.unsignedKey(host.id);
    const me: Me = { key: keyNow(), device: host.id, person: context.me };
    const over = () => keyNow() !== me.key;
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
    const foundIn = (look: Pick<Eye, "all">): Found =>
      new Map([...look.all(devices)].flatMap(record => {
        const heads = verified.get(record);
        return heads ? [[record.key, heads] as const] : [];
      }));

    let claims: Found = new Map();
    let claimsFingerprint = "";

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

    const open = (tx: Tx, found: Found): Map<Source, Row> | undefined => {
      if (over() || tx.by.person !== me.person) return;
      let list = listOf(tx);
      const own = list.get(me.key);
      if (!own) {
        list = rules.begin(me, first, listOf(tx, host.previous ?? rules.unsignedKey(me.device)), host.previous);
        if (list.get(me.key)!.conflict) tx.say(context.say(listLost));
      } else if (!own.self && own.card?.key === me.key && own.card.device === me.device && own.card.person === me.person) {
        list.set(me.key, { ...own, self: true });
      }
      return rules.hasLeft(list.get(me.key)!) ? undefined : rules.hear(list, me, found);
    };

    const keep = (tx: Tx, list: Map<Source, Row>, found: Found) => {
      const card = rules.ownCard(list, me, found.get(me.key), tx.get(known, me.key)?.card);
      save(tx, list.set(me.key, { ...list.get(me.key)!, card }).values());
    };

    const byHand = <I>(change: (list: List, input: I, found: Found, tx: Tx) => Row | No) => ({
      look: read,
      do(tx: Tx, input: I) {
        const found = foundIn(tx), list = open(tx, found);
        if (!list) throw new Refusal("over", identityRefusals.over);
        const row = change(list, input, found, tx);
        if (typeof row === "string") throw new Refusal(row, identityRefusals[row]);
        list.set(row.source, row);
        keep(tx, row.source === me.key ? list : rules.hear(list, me, found, [row.source]), found);
      },
    });

    const schedulePublish = () => {
      if (!host.key) return;
      context.work.once("publish", "soon", async turn => {
        const current = context.get(devices, me.key);
        await turn.call(setDevice, {}, current ? { expect: current.$.revision } : {});
      });
    };

    context.live(devices, {}, () =>
      context.work.once("hear", "soon", async turn => {
        const before = claimsFingerprint, act = context.newest(known)?.act;
        await turn.call(updateKnown, {});
        if (claimsFingerprint !== before && context.newest(known)?.act === act) context.emit(identityChanged, null, turn);
        schedulePublish();
      }),
    );
    const previous = new Map<Source, Rec<typeof known>>();
    context.live(known, {}, (rows, change, caller) => {
      if (over()) return;
      const own = now().get(me.key);
      if (own && rules.hasLeft(own)) {
        context.emit(identityChanged, null, caller);
        if (provided) {
          if (own.conflict && context.has(screens)) context.use(screens).host.report(new Refusal("incomplete", listLost));
          return context.work.once("renew", "now", () => host.renew(own.answer === "no" ? "person" : "removed"));
        }
        return;
      }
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
      context.emit(identityChanged, null, caller);
    });

    const reads: IdentityReads = {
      here() {
        const list = now(), own = list.get(me.key) ?? rules.begin(me, first).get(me.key)!;
        const stoppedKeys = [...rules.stops(list, me, me.key)];
        return {
          device: me.device,
          key: host.key,
          code: host.key ? rules.codeOf(host.key) : null,
          person: me.person,
          called: own.card!.called,
          name: own.card!.name,
          agents: rules.agentsOf(own),
          stoppedBy: stoppedKeys.map(one => {
            const name = (list.get(one) ?? claims.get(one))?.card?.name ?? "";
            return isOpaqueId(name) ? "" : name;
          }),
          stoppedKeys,
          restoredConflict: own.conflict,
          waiting: rules.waitingCount(list, me, claims.keys()),
        };
      },
      localAgents: () => reads.here().agents,
      owner: key => rules.owner(now(), me, first, key),
      byline: wrote => rules.byline(now(), me, first, wrote, claimOf, language),
      who: (id, written) => rules.who(now(), me, id, written),
      author: wrote => rules.author(now(), me, wrote),
      mine: () => rules.mine(now(), me),
      places: () => rules.places(now(), me),
      verify: (purpose, signed) => rules.verify(now, me, purpose, signed),
      isHere: to => host.key !== null && !over() && to.key === me.key && to.device === me.device,
      answers: agent => rules.answers(now(), me, agent),
      mayAsk: (purpose, signed, to) => rules.mayAsk(now, me, purpose, signed, to),
      vouches: (key, device, person) => rules.vouches(now(), me, key, device, person),
    };

    const unanswered = () => {
      const list = now();
      return [...claims.values()].map(({ card }) => card).filter(({ key }) => {
        const row = list.get(key);
        return key !== me.key && !rules.isGone(list, me, key) && (!row || (!row.self && row.answer === null));
      });
    };

    return {
      operations: {
        confirmDevice: byHand<Of<typeof confirmDevice.input>>((list, { seen }) =>
          rules.confirmSelf(list, me, seen ?? []),
        ),
        getIdentity: () => reads.here(),
        linkRecords: byHand<Of<typeof linkRecords.input>>((list, { source }, found) =>
          rules.claim(list, me, source, found.get(source), true),
        ),
        listAgents: (_, eye) => [...rules.places(listOf(eye), me)],
        listDevices: async (_, eye) => {
          await read(_, eye);
          const seenAt = (key: KeyText) => eye.get(devices, key)?.$.last.at ?? null;
          return [...rules.rows(listOf(eye), me, first, foundIn(eye).values(), seenAt)];
        },
        openIdentity({ source }) {
          if (options.open) {
            options.open(source ?? null);
            return;
          }
          if (context.has(screens)) {
            void context.use(screens).open(page, source ? { source } : undefined);
            return;
          }
          throw new Refusal("off", identityModule.name);
        },
        removeDevice: byHand<Of<typeof removeDevice.input>>((list, { key }, found) =>
          rules.remove(list, me, key, found.get(key)),
        ),
        renewDevice: byHand<Of<typeof renewDevice.input>>((list, { before }, _, tx) => {
          if (before !== "me") throw new Refusal("forbidden", personChangeUnavailable);
          const lost = !!tx.get(devices, me.key)?.$.open.some(one => one.is === "incomplete");
          if (lost) tx.say(context.say(listLost));
          return rules.renew(list.get(me.key)!, me, before, lost);
        }),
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
        trustDevice: byHand<Of<typeof trustDevice.input>>((list, { key, seen, person }, found) =>
          rules.trust(list, me, key, found.get(key), person ?? context.me, seen ?? []),
        ),
        unlinkRecords: byHand<Of<typeof unlinkRecords.input>>((list, { source, undecided }, found, tx) => {
          if (tx.by.agent && list.get(source)?.answer === "yes") throw new Refusal("person-only", identityRefusals["person-only"]);
          const row = rules.claim(list, me, source, found.get(source), false);
          return undecided && typeof row !== "string" ? { ...row, answer: null } : row;
        }),
        update: byHand<Of<typeof update.input>>((list, { called, device }) => {
          const own = list.get(me.key)!, card = own.card!;
          return { ...own, card: { ...card, called: called ?? card.called, name: device ?? card.name } };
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
          look: read,
          do(tx) {
            const found = foundIn(tx), list = open(tx, found);
            claims = found;
            claimsFingerprint = JSON.stringify([...found.values()].map(one => one.signatures));
            if (list) keep(tx, list, found);
          },
        },
      },
      gives: {
        "identity.reads": reads,
        "identity.page": options.draw ?? drawIdentityPage(key => claims.get(key)?.card.person ?? null, source => now().get(source)?.answer ?? null),
        "identity.overview": drawOverview(reads, unanswered),
        "identity.status": drawStatus(reads, unanswered, language),
      },
    };
  });

export default createIdentityModule();
