import type { Host } from "../host.ts";
import type { Life } from "../life.ts";

/** The program for one session of a person. What the program finds only later, such as the words kept on this device, is asked anew each time, so its getters go along as they are. */
export function sessionHost(base: Host, life: Life, person: () => string | null): Host {
  const scope = (key: string) => {
    const now = person(), kind = now && /^(?:draft|recent):/.exec(key)?.[0];
    return kind ? kind + encodeURIComponent(now) + ":" + key.slice(kind.length) : key;
  };
  const own: Pick<Host, "life" | "keep" | "home"> = {
    life,
    keep: { read: key => base.keep.read(scope(key)), write: (key, value) => base.keep.write(scope(key), value) },
    get home() { return { ...base.home, host, view: life }; },
  };
  const host = Object.defineProperties({}, { ...Object.getOwnPropertyDescriptors(base), ...Object.getOwnPropertyDescriptors(own) }) as Host;
  return host;
}
