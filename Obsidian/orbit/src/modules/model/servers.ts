import { checkServer, createServer, deleteServer, recordServerCheck, servers, updateServer, type AccountFacts, type ServerModel, type serverTroubles } from "../../contracts/model.ts";
import type { Keys, OtherWay } from "../../contracts/auth.ts";
import { net, surroundings } from "../../contracts/services.ts";
import { Refusal, type Context, type Eye, type Look, type Of, type Speaker, type Tx } from "../../kernel/index.ts";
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
function nameIn(rows: Server[], address: string, typed?: string, own?: string): string {
  const wanted = typed?.trim() || nameFor(address);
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
  const personal = ({ by }: Pick<Eye, "by">) => {
    if (by.agent || by.person !== context.me) throw new Refusal("person-only", { en: "Only the owner can change or check a server.", zh: "只有本人可以修改或检查模型服务。" });
  };
  const at = (look: Eye | Tx, server: Server["key"]) => {
    personal(look);
    const row = look.get(servers, server);
    return row && mine(row) ? row : gone();
  };
  const within = async (signal: AbortSignal, ask: (signal: AbortSignal) => Promise<Found>): Promise<Found> => {
    const timeout = new AbortController(), timer = `server:${++serial}`;
    context.work.after(PATIENCE, timer, () => timeout.abort());
    try { return await ask(AbortSignal.any([signal, timeout.signal])); }
    catch (error) {
      if (signal.aborted || error instanceof Refusal && (error.code === "off" || error.code === "stopped" && !timeout.signal.aborted)) throw error;
      return { trouble: "unreachable" };
    } finally { context.work.forget(timer); timeout.abort(); }
  };
  return {
    createServer(tx: Tx, { address: typed, name, keyed }: Of<typeof createServer.input>) {
      personal(tx);
      if (context.use(surroundings).form !== "computer") throw new Refusal("not-on-phone", createServer.refuses["not-on-phone"]);
      if (owned(tx).length >= MOST) throw new Refusal("too-many", createServer.refuses["too-many"]);
      const address = addressFrom(typed);
      return { server: tx.create(servers, { name: nameIn(owned(tx), address, name), address, keyed: keyed ?? false, revision: 1, models: [] }) };
    },
    updateServer(tx: Tx, { server, name, address: typed, keyed, models }: Of<typeof updateServer.input>) {
      const row = at(tx, server), address = typed ? addressFrom(typed) : row.address, needs = keyed ?? row.keyed;
      tx.change(servers, server, {
        address, keyed: needs, ...(name !== undefined && { name: nameIn(owned(tx), address, name, server) }), ...(models && { models }),
        ...((address !== row.address || needs !== row.keyed) && { revision: row.revision + 1, checked: null, trouble: null }),
      });
    },
    deleteServer: {
      look: ({ server }: Of<typeof deleteServer.input>, eye: Eye) => { at(eye, server); return accounts(eye); },
      do(tx: Tx, { server }: Of<typeof deleteServer.input>, known: readonly AccountFacts[]) {
        at(tx, server);
        if (known.some(({ provider }) => provider === server)) throw new Refusal("has-key", deleteServer.refuses["has-key"]);
        tx.delete(servers, server);
      },
    },
    checkServer: {
      async run({ server }: Of<typeof checkServer.input>, eye: Eye & Speaker) {
        const row = at(eye, server), url = `${row.address}/models`;
        if (context.use(surroundings).form !== "computer") gone();
        const account = row.keyed ? (await accounts(eye)).find(one => one.provider === server && one.state === "ready") : undefined;
        const ring = row.keyed ? keys() : undefined;
        if (row.keyed && (!account || !ring)) throw new Refusal("no-key", checkServer.refuses["no-key"]);
        const modelServer = { id: server, revision: row.revision, ...(account && { account: account.account }) };
        const ask = (headers: Readonly<Record<string, string>>, signal: AbortSignal): Promise<Found> => within(signal, async signal => {
          const { status, out } = await context.use(net, eye).open({ url, modelServer, headers: { accept: "application/json", ...headers }, most: MOST_BYTES, why: checkServer.id }, signal);
          const decoder = new TextDecoder();
          let body = "";
          for await (const piece of out) body += decoder.decode(piece, { stream: true });
          body += decoder.decode();
          if (status === 401 || status === 403) return { trouble: "refused" };
          const models = status === 200 ? readModels(body) : null;
          return models?.length ? { models } : { trouble: "no-list" };
        });
        const found = account && ring
          ? await ring.use({ account: account.account, revision: account.revision, address: url }, ask, eye.signal)
          : await ask({}, eye.signal);
        return (await context.own.call(recordServerCheck, { server, revision: row.revision, ...found }, { signal: eye.signal })).out;
      },
    },
    recordServerCheck(tx: Tx, { server, revision, models: listed, trouble: problem }: Of<typeof recordServerCheck.input>) {
      if (tx.by !== context.own.by) throw new Refusal("not-allowed", recordServerCheck.refuses["not-allowed"]);
      const row = at(tx, server);
      if (row.revision !== revision) return { models: row.models.length, trouble: row.trouble };
      const models = listed ? merged(row.models, listed) : row.models, trouble = problem ?? null;
      tx.change(servers, server, { models, checked: tx.now, trouble });
      return { models: models.length, trouble };
    },
  };
}
