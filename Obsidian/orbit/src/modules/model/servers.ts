import { checkServer, createServer, deleteServer, servers, updateServer, type AccountFacts, type ServerModel, type serverTroubles } from "../../contracts/model.ts";
import type { Keys, OtherWay } from "../../contracts/auth.ts";
import { net, surroundings } from "../../contracts/services.ts";
import { Refusal, type Context, type Eye, type Look, type Of, type Tx } from "../../kernel/index.ts";
import { belongsTo } from "../../shared/model/profiles.ts";
import { placeOf, reachAt } from "./address.ts";
import { nameFor, readModels, type Server } from "./own.ts";

const MOST = 20, PATIENCE = 15_000, MOST_BYTES = 2_000_000;

export interface Ring {
  keys(): Keys | undefined;
  /** The accounts as they stand in `look`, or none while they can't be read. */
  accounts(look: Look): Promise<readonly AccountFacts[]>;
}

function addressFrom(typed: string): string {
  const place = placeOf(typed);
  if (typeof place === "string") throw new Refusal(place, createServer.refuses[place]!);
  return place.address;
}
function nameIn(rows: Server[], wanted: string, own?: string): string {
  const taken = new Set(rows.filter(({ key }) => key !== own).map(({ name }) => name));
  let name = wanted;
  for (let n = 2; taken.has(name); n += 1) name = `${wanted.slice(0, 56)} ${n}`;
  return name;
}

type Found = { readonly models: readonly ServerModel[] } | { readonly trouble: typeof serverTroubles[number] };
/** What was found, with the use that the person gave a model of the same name. A server that lists nothing keeps the names he entered. */
const merged = (before: readonly ServerModel[], found: readonly ServerModel[]) => {
  const had = new Map(before.map(one => [one.id, one]));
  return found.map(one => ({ ...one, work: had.get(one.id)?.work ?? one.work, window: one.window ?? had.get(one.id)?.window ?? null }));
};

export function serverWay({ key: provider, name: providerName, address, keyed, models, checked, trouble }: Server): OtherWay {
  const here = reachAt(address) === "here", place = address.replace(/^https?:\/\//, "");
  const [zh, en, act]: readonly [string, string, OtherWay["act"]] = trouble === "unreachable" ? [`上次检查时，“${providerName}”${here ? "在这台电脑上" : ""}没有回应。`, `“${providerName}” didn't answer${here ? " on this computer" : ""} when Orbit last checked.`, "check"]
    : trouble === "refused" ? [`上次检查时，“${providerName}”拒绝了请求。`, `“${providerName}” turned the last check away.`, keyed ? "connect" : "check"]
    : models.length ? [`“${providerName}”（${place}）有 ${models.length} 个模型。`, `“${providerName}” (${place}) has ${models.length} ${models.length === 1 ? "model" : "models"}.`, "choose"]
    : [checked ? `“${providerName}”没有列出它的模型。` : `还没有检查过“${providerName}”。`, checked ? `“${providerName}” doesn't list its models.` : `“${providerName}” hasn't been checked yet.`, "check"];
  return { provider, providerName, key: provider, method: "server", name: { zh: "自己的模型服务", en: "Own model server" }, says: { zh, en }, act, blocked: null, ...(keyed && { keyAt: address }) };
}

export function serverOperations(context: Context, { keys, accounts }: Ring) {
  let serial = 0;
  const gone = (): never => { throw new Refusal("gone", updateServer.refuses.gone); };
  const mine = belongsTo(context), owned = (look: Look) => [...look.all(servers)].filter(mine);
  const at = (look: Look, server: Server["key"]) => {
    const row = look.get(servers, server);
    return row && mine(row) ? row : gone();
  };
  const within = async <T>(signal: AbortSignal, ask: (signal: AbortSignal) => Promise<T>): Promise<T> => {
    const late = new AbortController(), timer = `server:${++serial}`;
    context.work.after(PATIENCE, timer, () => late.abort());
    try { return await ask(AbortSignal.any([signal, late.signal])); } finally { context.work.forget(timer); }
  };
  return {
    createServer(tx: Tx, { address: typed, name, keyed }: Of<typeof createServer.input>) {
      if (context.use(surroundings).form !== "computer") throw new Refusal("not-on-phone", createServer.refuses["not-on-phone"]);
      if (owned(tx).length >= MOST) throw new Refusal("too-many", createServer.refuses["too-many"]);
      const address = addressFrom(typed);
      return { server: tx.create(servers, { name: nameIn(owned(tx), name?.trim() || nameFor(address)), address, keyed: keyed ?? false, revision: 1, models: [] }) };
    },
    updateServer(tx: Tx, { server, name, address: typed, keyed, models }: Of<typeof updateServer.input>) {
      const row = at(tx, server), address = typed ? addressFrom(typed) : row.address, needs = keyed ?? row.keyed;
      tx.change(servers, server, {
        address, keyed: needs, ...(name?.trim() && { name: nameIn(owned(tx), name.trim(), server) }), ...(models && { models }),
        ...((address !== row.address || needs !== row.keyed) && { revision: row.revision + 1, checked: null, trouble: null }),
      });
    },
    deleteServer: {
      look: (_: Of<typeof deleteServer.input>, eye: Eye) => accounts(eye),
      do(tx: Tx, { server }: Of<typeof deleteServer.input>, known: readonly AccountFacts[]) {
        at(tx, server);
        if (known.some(({ provider }) => provider === server)) throw new Refusal("has-key", deleteServer.refuses["has-key"]);
        tx.delete(servers, server);
      },
    },
    checkServer: {
      async look({ server }: Of<typeof checkServer.input>, eye: Eye): Promise<{ readonly revision: number; readonly found: Found }> {
        const row = at(eye, server), url = `${row.address}/models`;
        const ask = (headers: Readonly<Record<string, string>>, signal: AbortSignal): Promise<Found> => within(signal, async signal => {
          let status: number, body = "";
          try {
            const answer = await context.use(net).open({ url, headers: { accept: "application/json", ...headers }, most: MOST_BYTES, why: checkServer.id }, signal), decoder = new TextDecoder();
            for await (const piece of answer.out) body += decoder.decode(piece, { stream: true });
            body += decoder.decode();
            ({ status } = answer);
          } catch { return { trouble: "unreachable" }; }
          if (status === 401 || status === 403) return { trouble: "refused" };
          const models = status === 200 ? readModels(body) : null;
          return models?.length ? { models } : { trouble: "no-list" };
        });
        const { revision } = row;
        if (!row.keyed) return { revision, found: await ask({}, eye.signal) };
        const account = (await accounts(eye)).find(one => one.provider === server && one.state === "ready"), ring = keys();
        if (!account || !ring) throw new Refusal("no-key", checkServer.refuses["no-key"]);
        return { revision, found: await ring.use({ account: account.account, revision: account.revision, address: url }, ask, eye.signal) };
      },
      do(tx: Tx, { server }: Of<typeof checkServer.input>, { revision, found }: { readonly revision: number; readonly found: Found }) {
        const row = at(tx, server), trouble = "trouble" in found ? found.trouble : null;
        if (row.revision !== revision) return { models: row.models.length, trouble: row.trouble };
        const models = "models" in found ? merged(row.models, found.models) : row.models;
        tx.change(servers, server, { models, checked: tx.now, trouble });
        return { models: models.length, trouble };
      },
    },
  };
}
