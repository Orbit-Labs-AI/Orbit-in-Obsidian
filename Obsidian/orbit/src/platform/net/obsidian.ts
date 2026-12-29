import type { Web } from "../../contracts/services.ts";
import type { Clock } from "../../kernel/index.ts";
import { createWeb, type WebPorts } from "./channel.ts";

export function createObsidianWeb(desktop: boolean, clock: Clock, signal: AbortSignal, online: () => boolean): Web {
  const make = (ports: WebPorts) => createWeb({
    ports, signal, online,
    later(ms, run) {
      const stop = new AbortController();
      void clock.wait(ms, stop.signal).then(() => { if (!stop.signal.aborted && !signal.aborted) run(); });
      return () => stop.abort();
    },
  });
  let ready: Promise<Web> | undefined;
  return {
    get online() { return !signal.aborted && online(); },
    async fetch(request, stop) {
      ready ??= desktop
        ? import("../desktop/web.ts").then(module => make(module.desktopWeb()))
        : import("obsidian").then(({ requestUrl }) => make({ requestUrl }));
      return (await ready).fetch(request, stop);
    },
  };
}
