import type { Web } from "../../contracts/services.ts";
import type { Clock } from "../../kernel/index.ts";
import type { NetController } from "../services/net.ts";
import { createWeb, offline, type WebPorts } from "./channel.ts";

export function createObsidianWeb(desktop: boolean, clock: Clock, signal: AbortSignal, net: NetController): Web {
  const online = () => net.service.online;
  const make = (ports: WebPorts) => createWeb({
    ports, signal, online, switchedOff: () => net.switchedOff,
    later(ms, run) {
      const stop = new AbortController();
      void clock.wait(ms, stop.signal).then(() => { if (!stop.signal.aborted && !signal.aborted) run(); });
      return () => stop.abort();
    },
  });
  let ready: Promise<Web> | undefined;
  return {
    needsPress: !desktop,
    get online() { return !signal.aborted && online(); },
    async fetch(request, stop) {
      const off = net.switchedOff;
      ready ??= desktop
        ? import("../desktop/web.ts").then(module => make(module.desktopWeb()))
        : import("obsidian").then(({ requestUrl }) => make({ requestUrl }));
      const service = await ready;
      if (off.aborted) throw offline();
      return service.fetch(request, stop);
    },
  };
}
