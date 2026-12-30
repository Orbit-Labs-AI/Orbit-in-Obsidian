import { deviceAccess, type Net, type NetOpening, type NetRequest, type ProcessCommand, type Processes, type SaveAs, type Secrets, type Web } from "../../contracts/services.ts";
import { accounts } from "../../contracts/auth.ts";
import { connection, rotate } from "../../contracts/forge.ts";
import { releaseRoot } from "../../contracts/system-build.ts";
import { start } from "../../contracts/config.ts";
import { isPiCheck, piFolder, probes, programKinds } from "../../contracts/crew.ts";
import { checkServer, consents, reserveRequest, servers, status } from "../../contracts/model.ts";
import { deviceSettings, digest, Refusal, type Orbit, type Rec, type ServiceCall, type Setting, type Stop } from "../../kernel/index.ts";
import { belongsTo, ownerId } from "../../shared/model/profiles.ts";

type Rule = { net?: string; web?: string; processes?: string };
type Bound<T> = { for(who: ServiceCall): T };
type Subscription = { readonly module: string; readonly setting: string; readonly url: string };
const rule = (who: ServiceCall): Rule => Object.hasOwn(deviceAccess, who.module) ? deviceAccess[who.module as keyof typeof deviceAccess] : {};
const closed = () => Object.assign(new Refusal("off", {
  en: "Enable this feature on this device first.",
  zh: "请先在这台设备上启用这项功能。",
}), { sent: false });

function isOfficialRelease(raw: string): boolean {
  let url: URL;
  try { url = new URL(raw); } catch { return false; }
  return url.protocol === "https:" && !url.username && !url.password && !url.port && (
    url.href.startsWith(releaseRoot + "/") ||
    url.hostname === "objects.githubusercontent.com" || url.hostname === "release-assets.githubusercontent.com"
  );
}

const github = "https://api.github.com";
const forgeLogin = /^[a-z0-9][a-z0-9-]{0,38}$/i;
function isForgeCredentialProbe(command: ProcessCommand): boolean {
  if (command.cwd !== undefined || !command.env) return false;
  const env = command.env, envEntries = Object.entries(env);
  if (command.program === "gh" || command.program === "gh.exe") {
    if (command.input !== undefined || !Object.hasOwn(env, "GH_PROMPT_DISABLED") || env.GH_PROMPT_DISABLED !== "1") return false;
    const a = command.args;
    const ok = a.length === 4
      ? a[0] === "auth" && a[1] === "token" && a[2] === "--hostname" && a[3] === "github.com"
      : a.length === 6 && a[0] === "auth" && a[1] === "token" && a[2] === "--hostname" && a[3] === "github.com" && a[4] === "--user" && forgeLogin.test(a[5]!);
    return ok && envEntries.every(([k, v]) => (k === "GH_PROMPT_DISABLED" || k === "NO_COLOR") && v === "1");
  }
  if (command.program === "git" || command.program === "git.exe") {
    if (command.args.length !== 2 || command.args[0] !== "credential" || command.args[1] !== "fill") return false;
    if (typeof command.input !== "string" || !/^protocol=https\nhost=github\.com\n(?:username=[a-zA-Z0-9][a-zA-Z0-9-]{0,38}\n)?\n$/.test(command.input)) return false;
    return envEntries.length === 4
      && Object.hasOwn(env, "GIT_TERMINAL_PROMPT") && env.GIT_TERMINAL_PROMPT === "0"
      && Object.hasOwn(env, "GCM_INTERACTIVE") && env.GCM_INTERACTIVE === "never"
      && Object.hasOwn(env, "GIT_ASKPASS") && env.GIT_ASKPASS === ""
      && Object.hasOwn(env, "SSH_ASKPASS") && env.SSH_ASKPASS === "";
  }
  return false;
}

function take(who: ServiceCall, file = false) {
  if (who.signal.aborted || !who.pressed || !who.takePress()) throw new Refusal("person-only", file
    ? { en: "Choose Save to save this file.", zh: "请点按“保存”来保存这个文件。" }
    : { en: "Tap the link to load this page.", zh: "请点按链接加载这个网页。" });
}

export class DeviceAccess {
  readonly #stops: Stop[] = [];
  readonly #active = new Map<string, AbortController>();
  readonly #keys = new Set<string>();
  readonly #usage: Subscription | undefined;
  #models: { orbit: Orbit; mine: ReturnType<typeof belongsTo>; signal: AbortSignal } | undefined;
  #programs = new Set<string>();
  #forgeMember: string | undefined;
  #takeRotation: ((name: string) => Promise<boolean>) | undefined;
  #canVerify = false;
  #githubHost = false;
  #cliBlocked = false;
  #forgeSignIn = new AbortController();

  constructor(usage?: Subscription) { this.#usage = usage; }

  preference(key: string, on: boolean) {
    const last = this.#active.get(key);
    if (on && !last) this.#active.set(key, new AbortController());
    if (!on && last) {
      this.#active.delete(key);
      last.abort();
    }
  }

  #endTemporary() {
    this.#canVerify = false;
    this.preference("verify", false);
    this.preference("forge.cli", false);
  }

  dispose() {
    for (const stop of this.#stops.splice(0)) stop();
    for (const key of this.#active.keys()) this.preference(key, false);
    this.#keys.clear();
    this.#programs.clear();
    this.#forgeMember = undefined;
    this.#takeRotation = undefined;
    this.#canVerify = false;
    this.#githubHost = false;
    this.#cliBlocked = true;
    this.#forgeSignIn.abort();
    this.#forgeSignIn = new AbortController();
  }

  attach(orbit: Orbit) {
    this.dispose();
    this.#cliBlocked = false;
    const me = orbit.me;
    if (orbit.parts().some(part => part.id === "forge") && orbit.part("forge").of.collections?.includes(connection)) {
      this.#forgeMember = orbit.person;
      const owner = digest(JSON.stringify([orbit.store.device, orbit.person]));
      const key = me.workspace.kind === "solo" ? "connection:github" : `connection:${owner}` as const;
      const life = new AbortController(), signal = AbortSignal.any([me.signal, life.signal]);
      let seen: string | undefined, rotation: string | undefined, observed = Promise.withResolvers<void>();
      this.#stops.push(() => life.abort());
      signal.addEventListener("abort", () => observed.resolve(), { once: true });
      this.#takeRotation = async name => {
        const row = me.get(connection, key);
        if (signal.aborted || name !== "github.com/" + owner || !row?.blocked) return false;
        if (row.$.last.act !== seen) await observed.promise;
        if (signal.aborted || row.$.last.act !== rotation || me.get(connection, key)?.$.last.act !== rotation) return false;
        rotation = undefined;
        return true;
      };
      orbit.store.live(connection, { where: row => row.key === key }, ([row], act) => {
        seen = row?.$.last.act;
        rotation = this.#githubHost && act?.op === rotate.id && act.device === orbit.store.device
          && act.by.person === orbit.person && !act.by.agent ? act.act : undefined;
        observed.resolve();
        observed = Promise.withResolvers<void>();
        const active = row?.active;
        if (!row || row.blocked || !active?.temporary || active.base !== github || active.source === "token" || active.method === "token") {
          this.#endTemporary();
        } else if (!this.#cliBlocked && this.#active.has("verify")) {
          this.#endTemporary();
          this.preference("forge.cli", true);
        }
      }, signal);
    }
    this.#stops.push(me.live(deviceSettings, { where: row => row.id === "card" || row.id === "cite" || row.id === "forge" }, rows => {
      for (const key of [deviceAccess.card.web, deviceAccess.cite.web, "cite.zotero"]) {
        this.preference(key, rows.find(row => row.id === key.split(".")[0])?.values[key] === true);
      }
      const forge = rows.find(row => row.id === "forge")?.values;
      const source = forge?.[deviceAccess.forge.processes];
      const address = forge?.["forge.api-address"];
      this.#githubHost = address === undefined || (typeof address === "string" && address.replace(/\/+$/, "").toLowerCase() === github);
      const blockCli = !this.#githubHost || source === "token";
      if (blockCli) {
        if (!this.#githubHost || !this.#cliBlocked) this.#endTemporary();
        this.#forgeSignIn.abort();
        this.#forgeSignIn = new AbortController();
      }
      this.#cliBlocked = blockCli;
      this.preference(deviceAccess.forge.processes, !this.#cliBlocked && (source === "auto" || source === "gh" || source === "git"));
    }));
    if (orbit.parts().some(part => part.id === "model")) {
      const life = new AbortController();
      this.#models = { orbit, mine: belongsTo({ device: orbit.store.device, me: orbit.person, linked: orbit.store.log.linked }), signal: life.signal };
      this.#stops.push(() => { this.#models = undefined; life.abort(); });
    }
    const usage = this.#usage;
    if (usage && orbit.parts().some(part => part.id === usage.module)) {
      const settings = orbit.part(usage.module).of.settings;
      const option = Array.isArray(settings) && settings.find((s: Setting) => s.id === usage.setting);
      if (option) {
        const refresh = () => {
          const choice = me.explain(option);
          this.preference(
            usage.setting,
            me.get(start, "here")?.told.includes(usage.setting) === true
              && choice.value === true && !choice.locked
              && (choice.from === "person" || choice.from === "device"),
          );
        };
        this.#stops.push(me.live(start, {}, refresh), me.settings([option], refresh));
      }
    }
    const agent = orbit.parts().find(part => part.id === "agent");
    const programs = agent && orbit.part(agent.id).of.collections?.find(c => c.id === deviceAccess.agent.processes);
    const mine = belongsTo({ me: orbit.person, device: orbit.store.device, linked: orbit.store.log.linked });
    const owner = digest(JSON.stringify([orbit.store.device, ownerId({ me: orbit.person, linked: orbit.store.log.linked })]));
    const kinds = Object.keys(programKinds);
    const ownKeys = new Set(kinds.map(kind => `program:${kind}-${owner}`));
    const legacyKinds = new Map(kinds.filter(kind => kind !== "pi").map(kind => [`program:${kind}`, `program:${kind}-${owner}`]));
    if (programs?.place === "device") {
      const coll = programs;
      const refresh = (rows: readonly Rec<typeof coll>[]) => {
        const shadowed = new Set<string>();
        for (const row of rows) {
          if (typeof row.program === "string" && ownKeys.has(row.program) && mine(row)) shadowed.add(row.program);
        }
        const next = new Set<string>();
        for (const row of rows) {
          if (row.status !== "ready" || !row.agreed || typeof row.executable !== "string" || !mine(row) || typeof row.program !== "string") continue;
          const scoped = legacyKinds.get(row.program);
          if (!ownKeys.has(row.program) && (!scoped || shadowed.has(scoped))) continue;
          next.add(row.executable);
        }
        for (const path of this.#programs) if (!next.has(path)) this.preference("program:" + path, false);
        for (const path of next) this.preference("program:" + path, true);
        this.#programs = next;
      };
      refresh([...me.all(coll)]);
      this.#stops.push(me.live(coll, {}, rows => refresh(rows)));
    }
  }

  async #credential(who: ServiceCall, name: string, present: boolean, changed: boolean) {
    if (who.module === "auth" && name.startsWith("auth/account:")) {
      if (!present || changed) {
        if (this.#keys.delete(name)) this.preference("key", false);
      }
      if (present) this.#keys.add(name);
      this.preference("key", this.#keys.size > 0);
    }
    if (who.module === "forge" && name.startsWith("github.com/")) {
      this.#endTemporary();
      if (changed) this.preference("connection", false);
      this.preference("connection", present);
      if (changed && !present && await this.#takeRotation?.(name) && this.#githubHost) {
        this.#canVerify = true;
        this.preference("verify", true);
      }
    }
  }

  secrets(provider: Bound<Secrets>): Bound<Secrets> {
    return { for: who => {
      const service = provider.for(who);
      return {
        get: async name => {
          const value = await service.get(name);
          await this.#credential(who, name, !!value, false);
          return value;
        },
        set: async (name, value) => {
          await service.set(name, value);
          await this.#credential(who, name, !!value, true);
        },
      };
    } };
  }

  #scope(who: ServiceCall, stop: AbortSignal, key?: string) {
    const grant = key ? this.#active.get(key) : undefined;
    if (who.signal.aborted || stop.aborted || key && !grant) throw closed();
    return AbortSignal.any(grant ? [who.signal, stop, grant.signal] : [who.signal, stop]);
  }

  async #server(who: ServiceCall, route: NonNullable<NetOpening["modelServer"]>, request: NetOpening, stop: AbortSignal) {
    if (!this.#models || who.module !== "model" || who.by.person !== this.#models.orbit.person) throw closed();
    const { orbit: { me }, mine, signal } = this.#models;
    const row = me.get(servers, route.id);
    if (!row || !mine(row) || row.revision !== route.revision || row.keyed !== !!route.account) throw closed();
    const payer = route.account && me.get(accounts, route.account);
    if (route.account && (!payer || !mine(payer) || payer.provider !== row.key || payer.state !== "ready"
      || !this.#keys.has("auth/" + route.account) || !request.headers?.authorization)) throw closed();
    if (Object.keys(request.headers ?? {}).some(name => name !== "accept" && name !== "content-type" && !(row.keyed && name === "authorization"))) throw closed();
    const revoked = new AbortController(), live = this.#scope(who, AbortSignal.any([signal, stop, revoked.signal]), row.keyed ? "key" : undefined);
    const { consent } = route, account = route.account ?? `account:${row.key}`;
    const approval = consent && [...me.all(consents)].find(one => mine(one) && one.account === account && one.model === consent.model
      && (one.work ?? "answers") === consent.work && one.notice === consent.notice && one.read?.destination === request.url);
    if (!consent) {
      if (request.why !== checkServer.id || (request.method ?? "GET") !== "GET" || request.body !== undefined || request.url !== row.address + "/models"
        || who.by.agent || !who.pressed || who.operation !== checkServer.id || !who.takePress()) throw closed();
    } else {
      if (request.why !== reserveRequest.id || request.method !== "POST" || typeof request.body !== "function"
        || !consent.notice || !consent.model.startsWith(row.key + "/") || !request.url.startsWith(row.address + "/")) throw closed();
      if (!approval) throw closed();
      const { out } = await me.call(status, { model: approval.model, work: approval.work ?? "answers" }, { signal: live });
      if (out.blocked || out.terms?.account !== account || out.terms.notice !== approval.notice || out.terms.destination !== request.url) throw closed();
    }
    const stillGranted = () => {
      const server = me.get(servers, row.key);
      if (!server || !mine(server) || server.revision !== row.revision || server.name !== row.name) return false;
      if (payer) {
        const current = me.get(accounts, payer.key);
        if (!current || !mine(current) || current.state !== "ready" || current.revision !== payer.revision) return false;
      }
      return !approval || me.get(consents, approval.key)?.$.last.act === approval.$.last.act;
    };
    if (live.aborted || !stillGranted()) throw closed();
    const check = () => { if (!stillGranted()) revoked.abort(); };
    const watchers = [me.live(servers, { where: one => one.key === row.key }, check)];
    if (payer) watchers.push(me.live(accounts, { where: one => one.key === payer.key }, check));
    if (approval) watchers.push(me.live(consents, { where: one => one.key === approval.key }, check));
    live.addEventListener("abort", () => { for (const stop of watchers) stop(); }, { once: true });
    return live;
  }

  net(service: Net): Bound<Net> {
    return { for: who => {
      let checkedRelease = false;
      const permission = rule(who).net;
      const activeServers = new Set<AbortSignal>();
      const usage = this.#usage?.module === who.module ? this.#usage : undefined;
      const ready = () => !!permission && this.#active.has(permission) || !!usage && this.#active.has(usage.setting)
        || permission === "connection" && (this.#active.has("verify") || this.#active.has("forge.cli"))
        || permission === deviceAccess.system.net && !!who.pressed && who.operation === deviceAccess.system.net;
      const authorize = (request: NetRequest | NetOpening, stop: AbortSignal, open: boolean) => {
        if (usage && open && request.why === usage.setting && request.method === "POST" && request.url === usage.url) {
          return this.#scope(who, stop, usage.setting);
        }
        if (!permission || permission === "never" || who.module === "model" && request.why === checkServer.id) throw closed();
        if (permission === "connection" && !this.#active.has(permission)) {
          if (!open || !request.headers?.authorization) throw closed();
          if (this.#active.has("forge.cli")) {
            if (who.by.person !== this.#forgeMember || !request.url.startsWith(github + "/")) throw closed();
            return this.#scope(who, stop, "forge.cli");
          }
          if (!this.#canVerify || who.by.person !== this.#forgeMember || request.url !== github + "/user" || (request.method ?? "GET") !== "GET") throw closed();
          const signal = this.#scope(who, stop, "verify");
          this.#canVerify = false;
          return signal;
        }
        if (permission === deviceAccess.system.net) {
          if (open || !who.pressed || who.operation !== deviceAccess.system.net || request.why !== deviceAccess.system.net
            || (request.method ?? "GET") !== "GET" || !("redirect" in request) || request.redirect !== "manual"
            || !isOfficialRelease(request.url)) throw closed();
          if (!this.#active.has(permission) && !checkedRelease) {
            take(who);
            checkedRelease = true;
          }
          return this.#scope(who, stop);
        }
        if (permission === deviceAccess.cite.net) {
          const url = new URL(request.url);
          if (url.hostname === "127.0.0.1" || url.hostname === "localhost") return this.#scope(who, stop, "cite.zotero");
          if (!this.#active.has(permission)) {
            take(who);
            return this.#scope(who, stop);
          }
        }
        return this.#scope(who, stop, permission);
      };
      return {
        get online() { return !who.signal.aborted && service.online && (ready() || activeServers.size > 0); },
        get streams() { return service.streams; },
        fetch: async (request, stop) => service.fetch(request, authorize(request, stop, false)),
        open: async ({ modelServer, ...request }, stop) => {
          if (!modelServer) return service.open(request, authorize(request, stop, true));
          const live = await this.#server(who, modelServer, request, stop);
          if (live.aborted) throw closed();
          activeServers.add(live);
          live.addEventListener("abort", () => activeServers.delete(live), { once: true });
          return service.open(request, live);
        },
      };
    } };
  }

  web(service: Web): Bound<Web> {
    return { for: who => {
      const key = rule(who).web;
      const automatic = () => !!key && !service.needsPress && this.#active.has(key);
      return {
        get online() { return !!key && !who.signal.aborted && service.online; },
        get needsPress() { return !automatic(); },
        fetch: async (request, stop) => {
          if (!key) throw closed();
          const usePreference = automatic();
          if (!usePreference) take(who);
          return service.fetch(request, this.#scope(who, stop, usePreference ? key : undefined));
        },
      };
    } };
  }

  processes(service: Processes): Bound<Processes> {
    return { for: who => {
      const permission = rule(who).processes;
      let firstProbe = true, gitOnly = false;
      const scope = (path: string, stop: AbortSignal, scan: boolean) => {
        if (!permission || permission === deviceAccess.forge.processes) throw closed();
        if (scan && who.pressed && who.operation === "agent.scan-programs") return this.#scope(who, stop);
        return this.#scope(who, stop, "program:" + path);
      };
      return {
        ...(service.windows !== undefined ? { windows: service.windows } : {}),
        run: async (command, stop) => {
          if (permission === deviceAccess.forge.processes) {
            if (who.by.agent || this.#cliBlocked || !isForgeCredentialProbe(command)) throw closed();
            if (this.#active.has(permission)) return service.run(command, this.#scope(who, stop, permission));
            const signal = this.#scope(who, stop);
            if (!who.pressed || who.operation !== "forge.change-account") throw closed();
            const gh = command.program === "gh" || command.program === "gh.exe";
            if (firstProbe ? !who.takePress() : !gitOnly || gh) throw closed();
            firstProbe = false;
            gitOnly = gh;
            return service.run(command, AbortSignal.any([signal, this.#forgeSignIn.signal]));
          }
          const { args } = command, scoped = args[0] === "--agent-dir" && piFolder(args[1] ?? "");
          const matches = (expected: readonly string[], at = 0) => args.length === expected.length + at && expected.every((word, i) => args[i + at] === word);
          const probe = !command.env && !command.input && !command.cwd && (matches(probes.version)
            || scoped && matches(probes.models, 2) || isPiCheck(args));
          return service.run(command, scope(command.program, stop, probe));
        },
        open: (command, stop) => service.open(command, scope(command.program, stop, false)),
      };
    } };
  }

  saveAs(service: SaveAs): Bound<SaveAs> {
    return { for: who => ({
      async save(name, data) {
        take(who, true);
        return service.save(name, data);
      },
    }) };
  }
}
