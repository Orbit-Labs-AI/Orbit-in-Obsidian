import { deviceAccess, type Net, type NetOpening, type NetRequest, type Processes, type SaveAs, type Secrets, type Web } from "../../contracts/services.ts";
import { releaseRoot } from "../../contracts/system-build.ts";
import { start } from "../../contracts/config.ts";
import { deviceSettings, Refusal, type Orbit, type ServiceCall, type Setting, type Stop } from "../../kernel/index.ts";

type Rule = { net?: string; web?: string; processes?: string };
type Bound<T> = { for(who: ServiceCall): T };
type Subscription = { readonly module: string; readonly setting: string; readonly url: string };
const rule = (who: ServiceCall): Rule => Object.hasOwn(deviceAccess, who.module) ? deviceAccess[who.module as keyof typeof deviceAccess] : {};
const closed = () => Object.assign(new Refusal("off", {
  en: "Enable this feature on this device first.",
  zh: "请先在此设备上启用这项功能。",
}), { sent: false });

function isOfficialRelease(raw: string): boolean {
  let url: URL;
  try { url = new URL(raw); } catch { return false; }
  return url.protocol === "https:" && !url.username && !url.password && !url.port && (
    url.href.startsWith(releaseRoot + "/") ||
    url.hostname === "objects.githubusercontent.com" || url.hostname === "release-assets.githubusercontent.com"
  );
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
  #programs = new Set<string>();

  constructor(usage?: Subscription) { this.#usage = usage; }

  preference(key: string, on: boolean) {
    const last = this.#active.get(key);
    if (on && !last) this.#active.set(key, new AbortController());
    if (!on && last) {
      this.#active.delete(key);
      last.abort();
    }
  }

  dispose() {
    for (const stop of this.#stops.splice(0)) stop();
    for (const key of this.#active.keys()) this.preference(key, false);
    this.#keys.clear();
    this.#programs.clear();
  }

  attach(orbit: Orbit) {
    this.dispose();
    const me = orbit.me;
    this.#stops.push(me.live(deviceSettings, { where: row => row.id === "card" || row.id === "cite" }, rows => {
      for (const key of [deviceAccess.card.web, deviceAccess.cite.web, "cite.zotero"]) {
        this.preference(key, rows.find(row => row.id === key.split(".")[0])?.values[key] === true);
      }
    }));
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
    if (programs?.place === "device") this.#stops.push(me.live(programs, {}, rows => {
      const next = new Set<string>();
      for (const row of rows) if (row.status === "ready" && typeof row.executable === "string") next.add(row.executable);
      for (const path of this.#programs) if (!next.has(path)) this.preference("program:" + path, false);
      for (const path of next) this.preference("program:" + path, true);
      this.#programs = next;
    }));
  }

  #credential(who: ServiceCall, name: string, present: boolean, changed: boolean) {
    if (who.module === "auth" && name.startsWith("auth/account:")) {
      if (!present || changed) {
        if (this.#keys.delete(name)) this.preference("key", false);
      }
      if (present) this.#keys.add(name);
      this.preference("key", this.#keys.size > 0);
    }
    if (who.module === "forge" && name.startsWith("github.com/")) {
      if (changed) this.preference("connection", false);
      this.preference("connection", present);
      this.preference("verify", changed && !present);
    }
  }

  secrets(provider: Bound<Secrets>): Bound<Secrets> {
    return { for: who => {
      const service = provider.for(who);
      return {
        get: async name => {
          const value = await service.get(name);
          this.#credential(who, name, !!value, false);
          return value;
        },
        set: async (name, value) => {
          await service.set(name, value);
          this.#credential(who, name, !!value, true);
        },
      };
    } };
  }

  #scope(who: ServiceCall, stop: AbortSignal, key?: string) {
    const grant = key ? this.#active.get(key) : undefined;
    if (who.signal.aborted || stop.aborted || key && !grant) throw closed();
    return AbortSignal.any(grant ? [who.signal, stop, grant.signal] : [who.signal, stop]);
  }

  net(service: Net): Bound<Net> {
    return { for: who => {
      let checkedRelease = false;
      const permission = rule(who).net;
      const usage = this.#usage?.module === who.module ? this.#usage : undefined;
      const ready = () => !!permission && this.#active.has(permission) || !!usage && this.#active.has(usage.setting)
        || permission === "connection" && this.#active.has("verify")
        || permission === deviceAccess.system.net && !!who.pressed && who.operation === deviceAccess.system.net;
      const authorize = (request: NetRequest | NetOpening, stop: AbortSignal, open: boolean) => {
        if (usage && open && request.why === usage.setting && request.method === "POST" && request.url === usage.url) {
          return this.#scope(who, stop, usage.setting);
        }
        if (!permission || permission === "never") throw closed();
        if (permission === "connection" && !this.#active.has(permission)) {
          if (!open || request.url !== "https://api.github.com/user" || (request.method ?? "GET") !== "GET" || !request.headers?.authorization) throw closed();
          return this.#scope(who, stop, "verify");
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
        get online() { return !who.signal.aborted && service.online && ready(); },
        get streams() { return service.streams; },
        fetch: async (request, stop) => service.fetch(request, authorize(request, stop, false)),
        open: async (request, stop) => service.open(request, authorize(request, stop, true)),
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
      const scope = (path: string, stop: AbortSignal, scan: boolean) => {
        if (!rule(who).processes) throw closed();
        if (scan && who.pressed && who.operation === "agent.scan-programs") return this.#scope(who, stop);
        return this.#scope(who, stop, "program:" + path);
      };
      return {
        run: async (command, stop) => {
          const probe = command.args.length === 1 && (command.args[0] === "--version" || command.args[0] === "--list-models")
            && !command.env && !command.input && !command.cwd;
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
