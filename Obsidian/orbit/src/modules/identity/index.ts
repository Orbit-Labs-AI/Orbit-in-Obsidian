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
import type { Draw, Eye, Of, Tx } from "../../kernel/index.ts";
import { isOpaqueId } from "../../shared/author.ts";
import { screens } from "../../ui/host.ts";
import { cardOperations } from "./card/index.ts";
import { drawCard } from "./card/view.ts";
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

const claimsDigest = (claims: ReadonlyMap<KeyText, { readonly card: Card; readonly at: string | null }>): string =>
  JSON.stringify(
    [...claims.entries()]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, { card, at }]) => [key, card.n, card.name, card.knows.length, card.gone.length, at]),
  );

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

    const readCache = new Map<string, Promise<Proven | null>>();
    const me = (): Me => ({ key: host.key ?? rules.unsignedKey(host.id), device: host.id, person: context.me });
    const listOf = (look: Pick<Eye, "all">): List =>
      new Map(
        [...look.all(known)]
          .filter(row => row.$.last.by?.person === context.me)
          .map(({ $: _, ...row }) => [row.source, row]),
      );

    let cachedList: List = new Map();
    let built: string | null | undefined = null;
    const now = (): List => {
      const newest = context.newest(known)?.act;
      if (newest !== built) {
        cachedList = listOf(context);
        built = newest;
      }
      return cachedList;
    };

    const proven = ({ line, key, signature }: Signed) => {
      const id = signature + line;
      if (!readCache.has(id)) readCache.set(id, rules.Proven.read({ line, key, signature }));
      return readCache.get(id)!;
    };

    const cards = async (eye: Pick<Eye, "all">) =>
      (await Promise.all([...eye.all(devices)].map(proven))).filter((one): one is Proven => one !== null);

    let claims = new Map<KeyText, { readonly card: Card; readonly at: string | null }>();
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

    const keep = (tx: Tx, changed: readonly Row[], own?: (card: Card) => Card, published?: Card): boolean => {
      const before = listOf(tx);
      const list = new Map(before);
      const current = me();
      const demoted = rules.former(list, current);
      for (const row of [...changed, ...demoted]) list.set(row.source, row);
      const inheritedSaid = !before.has(current.key)
        ? demoted.flatMap(row => (row.answer === "no" ? [] : row.said)).filter(key => key !== current.key)
        : [];
      const oldBase = list.get(current.key) ?? { ...rules.blank(current.key, null), self: true };
      const old = inheritedSaid.some(key => !oldBase.said.includes(key))
        ? { ...oldBase, said: [...new Set([...oldBase.said, ...inheritedSaid])].sort() }
        : oldBase;
      const draft = own ? own(old.card ?? rules.defaultCard(current, first)) : undefined;
      const nextCard = rules.ownCard(new Map(list).set(current.key, old), current, first, published, draft);
      list.set(current.key, { ...old, self: true, card: nextCard });

      let wrote = false;
      for (const [source, row] of list) {
        const { source: _, ...values } = row;
        const prev = before.get(source);
        const raw = tx.get(known, source);
        if (!raw) {
          tx.create(known, values, { key: source });
          wrote = true;
        } else if (!prev) {
          tx.change(known, source, values);
          wrote = true;
        } else {
          const patch: Record<string, unknown> = {};
          for (const [field, value] of Object.entries(values)) {
            if (!sameValue(prev[field as keyof Row], value)) patch[field] = value;
          }
          if (Object.keys(patch).length > 0) {
            tx.change(known, source, patch);
            wrote = true;
          }
        }
      }
      return wrote;
    };

    const done = (row: Row | No): Row => {
      if (typeof row === "string") throw new Refusal(row, identityRefusals[row]);
      return row;
    };

    type Found = ReadonlyMap<Source, Proven>;
    const byHand = <I>(change: (list: List, input: I, found: Found) => Row | No) => ({
      look: async (_: I, eye: Eye): Promise<Found> => new Map((await cards(eye)).map(one => [one.card.key, one])),
      do: (tx: Tx, input: I, found: Found) => {
        keep(tx, [done(change(listOf(tx), input, found))]);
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
          stoppedBy: stoppedKeys.map(one => list.get(one)?.card?.name ?? "").filter(name => !isOpaqueId(name)),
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
      vouches: (key, device, person) => rules.vouches(now(), key, device, person),
    };

    const waitingName = () => {
      const list = now();
      const current = me();
      for (const [key, { card }] of claims) {
        if (key === current.key || rules.isGone(list, current, key)) continue;
        const row = list.get(key);
        if (!row || (!row.self && row.answer === null)) return card.name;
      }
      return null;
    };

    return {
      operations: {
        confirmDevice(tx, { seen }) {
          keep(tx, [done(rules.confirmSelf(listOf(tx), me(), seen ?? []))]);
        },
        getIdentity: () => reads.here(),
        linkRecords: byHand<Of<typeof linkRecords.input>>((list, { source }, found) =>
          rules.claim(list, me(), source, found.get(source), true),
        ),
        listAgents: (_, eye) => [...rules.places(listOf(eye), me())],
        listDevices: async (_, eye) => {
          const found = await cards(eye);
          const seenAt = (key: KeyText) => eye.get(devices, key)?.$.last.at ?? null;
          return [...rules.rows(listOf(eye), me(), first, found, seenAt)];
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
        renewDevice(tx, { before }) {
          const beforeList = listOf(tx);
          for (const row of rules.renew(beforeList, me(), before)) {
            const { source, ...values } = row;
            if (!tx.get(known, source)) {
              tx.create(known, values, { key: source });
            } else {
              tx.change(known, source, {
                self: values.self,
                answer: values.answer,
                whose: values.whose,
                gone: values.gone,
                said: values.said,
                kept: values.kept,
                conflict: values.conflict,
              });
            }
          }
        },
        setDevice: {
          async look(_, eye): Promise<Signed | null> {
            if (!host.key) return null;
            const own = listOf(eye).get(host.key);
            if (!own?.card || own.gone || own.answer === "no") return null;
            const line = JSON.stringify(own.card);
            return eye.get(devices, own.card.key)?.line !== line ? host.sign("identity", line) : null;
          },
          do(tx, _, signed: Signed | null) {
            if (!signed) return;
            const { key, line, signature } = signed;
            if (tx.get(devices, key)) tx.change(devices, key, { line, signature });
            else tx.create(devices, { line, signature }, { key });
          },
        },
        trustDevice: byHand<Of<typeof trustDevice.input>>((list, { key, seen, person }, found) =>
          rules.trust(list, me(), key, found.get(key), person ?? context.me, seen ?? []),
        ),
        unlinkRecords: byHand<Of<typeof unlinkRecords.input>>((list, { source }, found) =>
          rules.claim(list, me(), source, found.get(source), false),
        ),
        update: (tx, { called, device }) => {
          keep(tx, [], card => ({ ...card, called: called ?? card.called, name: device ?? card.name }));
        },
        updateAgent: (tx, { agent, name, answers }) => {
          keep(tx, [], card => {
            const was = card.agents.find(one => one.id === agent);
            if (!was && !name) throw new Refusal("unknown", updateAgent.refuses.unknown);
            return {
              ...card,
              agents: [
                ...card.agents.filter(one => one.id !== agent),
                { id: agent, name: name ?? was!.name, answers: answers ?? was?.answers ?? false },
              ].sort((a, b) => (a.id < b.id ? -1 : 1)),
            };
          });
        },
        updateKnown: {
          look: (_, eye) => cards(eye),
          do(tx, _, found: readonly Proven[]) {
            const nextClaims = new Map<KeyText, { readonly card: Card; readonly at: string | null }>();
            for (const { card } of found) {
              nextClaims.set(card.key, { card, at: tx.get(devices, card.key)?.$.last.at ?? null });
            }
            claims = nextClaims;
            claimsFingerprint = claimsDigest(nextClaims);

            const current = me();
            const list = listOf(tx);
            const selfRow = list.get(current.key);
            if (selfRow?.gone || selfRow?.answer === "no") return;
            const published = host.key ? found.find(one => one.card.key === host.key)?.card : undefined;
            const changed = found.map(one => rules.hear(list, current, one)).filter((row): row is Row => row !== null);
            keep(tx, changed, undefined, published);
          },
        },
        ...cardOperations(context, reads, eye => ({ list: listOf(eye), me: me(), team: context.workspace.kind === "team", claimOf })),
      },
      gives: {
        "identity.card": drawCard,
        "identity.reads": reads,
        "identity.page": options.draw ?? drawIdentityPage(key => claims.get(key)?.card.person ?? null),
        "identity.overview": drawOverview(reads, waitingName),
        "identity.status": drawStatus(reads, waitingName, language),
      },
    };
  });

export default createIdentityModule();
