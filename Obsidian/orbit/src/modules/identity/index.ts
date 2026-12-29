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
import type { Draw, Eye, Of, Rec, Tx } from "../../kernel/index.ts";
import { screens } from "../../ui/host.ts";
import { drawOverview } from "./overview.ts";
import * as rules from "./rules.ts";
import type { List, Me, No, Proven, Row } from "./rules.ts";
import { drawStatus } from "./status.ts";
import { drawIdentityPage } from "./view.ts";

export interface IdentityOptions {
  readonly first?: FirstCard;
  open?(source: Source | null): void;
  readonly draw?: Draw;
}

const sameValue = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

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
type Found = ReadonlyMap<KeyText, Proven>;
type Deck = { readonly key: KeyText; readonly records: readonly Device[]; readonly found: Found };

async function readHeads(record: Device): Promise<Proven | undefined> {
  const { key, $ } = record;
  const others = new Map<string, { line: string; signature: string }>();
  let complete = true;
  for (const entry of $.open) {
    if (entry.is !== "other-value" || typeof entry.value !== "string") {
      complete = false;
      continue;
    }
    const pair = others.get(entry.wrote.act) ?? { line: record.line, signature: record.signature };
    if (entry.field === "line" || entry.field === "signature") pair[entry.field] = entry.value;
    others.set(entry.wrote.act, pair);
  }
  const checked = await Promise.all([record, ...others.values()].map(({ line, signature }) => rules.Proven.read({ key, line, signature })));
  return rules.Proven.together(checked, complete);
}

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

    const me = (): Me => ({ key: host.key ?? rules.unsignedKey(host.id), device: host.id, person: context.me });
    const listOf = (look: Pick<Eye, "all">, key = me().key): Map<Source, Row> =>
      new Map([...look.all(known)]
        .filter(row => row.home === key && row.$.last.by?.person === context.me)
        .map(({ $: _, home: __, ...row }) => [row.source, row]));

    let cached: { key: KeyText; act: string | undefined; list: List } | undefined;
    const now = (): List => {
      const act = context.newest(known)?.act, key = me().key;
      if (!cached || cached.key !== key || cached.act !== act) cached = { key, act, list: listOf(context, key) };
      return cached.list;
    };

    const verified = new WeakMap<Device, Promise<Proven | undefined>>();
    const proven = (record: Device) => {
      if (!verified.has(record)) verified.set(record, readHeads(record));
      return verified.get(record)!;
    };
    const cards = async (_: unknown, eye: Eye): Promise<Deck> => {
      const key = me().key, records = [...eye.all(devices)];
      const checked = await Promise.all(records.map(proven));
      const found = new Map(checked.filter(one => one !== undefined).map(one => [one.card.key, one]));
      return { key, records, found };
    };
    const isCurrent = (tx: Tx, { key, records }: Deck) =>
      key === me().key && records.every(row => tx.get(devices, row.key)?.$.revision === row.$.revision)
      && [...tx.all(devices)].length === records.length;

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
      const home = me().key;
      for (const { source, ...row } of rows) {
        const raw = tx.get(known, source);
        const values = { ...row, home };
        if (!raw) tx.create(known, values, { key: source });
        else {
          const patch = Object.fromEntries(Object.entries(values).filter(([field, value]) =>
            !sameValue(raw[field as keyof typeof values], value)));
          if (Object.keys(patch).length) tx.change(known, source, patch);
        }
      }
    };

    const heard = (tx: Tx, found: Found) => {
      const self = me();
      let list = listOf(tx);
      if (!list.has(self.key)) {
        const previous = host.previous;
        list = rules.transfer(previous ? listOf(tx, previous) : list, self, previous, previous ? found.get(previous) : undefined);
        if (list.get(self.key)?.conflict) tx.say(context.say(listLost));
      }
      for (const heads of found.values()) {
        const row = rules.hear(list, self, heads);
        if (row) list.set(row.source, row);
      }
      return list;
    };

    const keep = (tx: Tx, list: Map<Source, Row>, found: Found, draft?: Card) => {
      const self = me();
      const own = list.get(self.key) ?? rules.blank(self.key, null);
      const card = rules.ownCard(list, self, first, found.get(self.key), draft);
      list.set(self.key, { ...own, self: true, card });
      save(tx, list.values());
    };

    const byHand = <I>(change: (list: List, input: I, found: Found, own: Card) => Row | Card | No) => ({
      look: cards,
      do(tx: Tx, input: I, deck: Deck) {
        if (!isCurrent(tx, deck)) throw new Refusal("changed", identityRefusals["look-again"]);
        const list = heard(tx, deck.found);
        const result = change(list, input, deck.found, list.get(deck.key)?.card ?? rules.defaultCard(me(), first));
        if (typeof result === "string") throw new Refusal(result, identityRefusals[result]);
        if ("source" in result) list.set(result.source, result);
        keep(tx, list, deck.found, "source" in result ? undefined : result);
      },
    });

    const schedulePublish = () => {
      if (!host.key) return;
      context.work.once("publish", "soon", turn => turn.call(setDevice, {}).then(() => undefined));
    };

    context.live(devices, {}, () =>
      context.work.once("hear", "soon", async turn => {
        const prevFingerprint = claimsFingerprint;
        const prevAct = context.newest(known)?.act;
        await turn.call(updateKnown, {});
        const afterAct = context.newest(known)?.act;
        if (claimsFingerprint !== prevFingerprint && afterAct === prevAct) {
          context.emit(identityChanged, null, turn);
        }
        if (host.key) {
          const own = now().get(host.key);
          if (own?.card && !own.gone && own.answer !== "no" && context.get(devices, host.key)?.line !== JSON.stringify(own.card)) {
            schedulePublish();
          }
        }
      }),
    );
    context.live(known, {}, (_, __, caller) => {
      const own = now().get(me().key);
      if (own?.gone || own?.answer === "no") {
        context.emit(identityChanged, null, caller);
        if (provided) {
          if (own.conflict && context.has(screens)) context.use(screens).host.report(new Refusal("incomplete", listLost));
          return context.work.once("renew", "now", () => host.renew(own.answer === "no" ? "person" : "removed"));
        }
        return;
      }
      schedulePublish();
      context.emit(identityChanged, null, caller);
    });

    const reads: IdentityReads = {
      here() {
        const list = now();
        const current = me();
        const ownRow = list.get(current.key);
        const own = ownRow?.card ?? rules.defaultCard(current, first);
        const stoppedKeys = [...rules.stops(list, current, current.key, current.person)];
        return {
          device: current.device,
          key: host.key,
          code: host.key ? rules.codeOf(host.key) : null,
          person: current.person,
          called: own.called,
          name: own.name,
          agents: own.agents,
          stoppedBy: stoppedKeys.map(one => list.get(one)?.card?.name ?? ""),
          stoppedKeys,
          restoredConflict: !!ownRow?.conflict,
          waiting: rules.waitingCount(list, current, claims.keys()),
        };
      },
      localAgents: () => reads.here().agents,
      owner: key => rules.owner(now(), me(), first, key),
      byline: wrote => rules.byline(now(), me(), first, wrote, claimOf, language),
      who: (id, written) => rules.who(now(), me(), id, written),
      author: wrote => rules.author(now(), me(), wrote),
      mine: () => rules.mine(now(), me()),
      places: () => rules.places(now(), me()),
      verify: (purpose, signed) => rules.verify(now, me(), purpose, signed),
      isHere: to => host.key !== null && to.key === host.key && to.device === host.id,
      answers: agent => rules.answers(now(), me(), agent),
      mayAsk: (purpose, signed, to) => rules.mayAsk(now, me(), purpose, signed, to),
      vouches: (key, device, person) => rules.vouches(now(), me(), key, device, person),
    };

    const unanswered = () => {
      const list = now(), current = me();
      return [...claims.values()].map(({ card }) => card).filter(({ key }) => {
        const row = list.get(key);
        return key !== current.key && !rules.isGone(list, current, key) && (!row || (!row.self && row.answer === null));
      });
    };

    return {
      operations: {
        confirmDevice: byHand<Of<typeof confirmDevice.input>>((list, { seen }) =>
          rules.confirmSelf(list, me(), seen ?? []),
        ),
        getIdentity: () => reads.here(),
        linkRecords: byHand<Of<typeof linkRecords.input>>((list, { source }, found) =>
          rules.claim(list, me(), source, found.get(source), true),
        ),
        listAgents: (_, eye) => [...rules.places(listOf(eye), me())],
        listDevices: async (_, eye) => {
          const { found } = await cards(_, eye);
          const seenAt = (key: KeyText) => eye.get(devices, key)?.$.last.at ?? null;
          return [...rules.rows(listOf(eye), me(), first, found.values(), seenAt)];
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
          rules.remove(list, me(), key, found.get(key)),
        ),
        renewDevice: {
          look: cards,
          do(tx, { before }, deck: Deck) {
            if (before !== "me") throw new Refusal("forbidden", personChangeUnavailable);
            const own = rules.renew(listOf(tx), me(), before, isCurrent(tx, deck) ? deck.found.get(deck.key) : undefined);
            if (own.conflict) tx.say(context.say(listLost));
            save(tx, [own]);
          },
        },
        setDevice: {
          async look(_, eye) {
            if (!host.key) return;
            const own = eye.get(known, host.key);
            if (own?.home !== host.key || own.$.last.by?.person !== context.me || !own.self || !own.card || own.gone || own.answer === "no") return;
            const line = JSON.stringify(own.card);
            const record = eye.get(devices, host.key);
            if (record) {
              const heads = await proven(record);
              if (!heads?.complete || !heads.acknowledgedBy(own.card) || (own.conflict && heads.signatures.length > 1) || record.line === line) return;
            }
            return { signed: await host.sign("identity", line), record, own };
          },
          do(tx, _, ready: { signed: Signed; record: Device | undefined; own: Rec<typeof known> } | undefined) {
            if (!ready) return;
            const { signed: { key, line, signature }, record, own } = ready;
            if (key !== host.key || tx.get(known, key)?.$.revision !== own.$.revision || tx.get(devices, key)?.$.revision !== record?.$.revision) return;
            if (record) {
              tx.expect(record.$.revision);
              tx.change(devices, key, { line, signature });
            } else tx.create(devices, { line, signature }, { key });
          },
        },
        trustDevice: byHand<Of<typeof trustDevice.input>>((list, { key, seen, person }, found) =>
          rules.trust(list, me(), key, found.get(key), person ?? context.me, seen ?? []),
        ),
        unlinkRecords: byHand<Of<typeof unlinkRecords.input>>((list, { source }, found) =>
          rules.claim(list, me(), source, found.get(source), false),
        ),
        update: byHand<Of<typeof update.input>>((_, { called, device }, __, card) =>
          ({ ...card, called: called ?? card.called, name: device ?? card.name }),
        ),
        updateAgent: byHand<Of<typeof updateAgent.input>>((_, { agent, name, answers }, __, card) => {
          const was = card.agents.find(one => one.id === agent);
          if (!was && !name) throw new Refusal("unknown", updateAgent.refuses.unknown);
          return {
            ...card,
            agents: [
              ...card.agents.filter(one => one.id !== agent),
              { id: agent, name: name ?? was!.name, answers: answers ?? was?.answers ?? false },
            ].sort((a, b) => (a.id < b.id ? -1 : 1)),
          };
        }),
        updateKnown: {
          look: cards,
          do(tx, _, deck: Deck) {
            if (!isCurrent(tx, deck)) return;
            claims = deck.found;
            claimsFingerprint = JSON.stringify(deck.records.map(row => row.$.revision));
            const list = heard(tx, claims);
            const own = list.get(deck.key);
            if (!own?.gone && own?.answer !== "no") keep(tx, list, claims);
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
