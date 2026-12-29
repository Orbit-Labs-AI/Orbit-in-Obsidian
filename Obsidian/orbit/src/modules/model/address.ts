/** Where a model server of somebody's own stands, as Orbit writes its address. */
export interface ServerPlace {
  readonly address: string;
  readonly reach: "here" | "network" | "internet";
}
export type WrongAddress = "address" | "http";

const PRIVATE_NAMES = /(?:^|\.)(?:local|lan|internal|localdomain|home\.arpa)$/;
const ENDS = /\/(?:chat\/completions|embeddings|rerank|responses|systemone|models)$/;

function reachOf(hostname: string): ServerPlace["reach"] {
  const host = hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  if (host.includes(":")) return host === "::1" ? "here" : /^(?:f[cd]|fe[89ab])/.test(host) ? "network" : "internet";
  if (/^\d+(?:\.\d+){3}$/.test(host)) {
    const [a = 0, b = 0] = host.split(".").map(Number);
    if (a === 127) return "here";
    return a === 10 || a === 172 && b >= 16 && b <= 31 || a === 192 && b === 168 || a === 169 && b === 254 || a === 100 && b >= 64 && b <= 127 ? "network" : "internet";
  }
  if (host === "localhost" || host.endsWith(".localhost")) return "here";
  return !host.includes(".") || PRIVATE_NAMES.test(host) ? "network" : "internet";
}

/**
 * From what a person typed to the address below which the server answers. Text and keys may cross the internet only encrypted, so http is for this computer
 * and a private network. Without a path it is `/v1`, where all such servers speak.
 */
export function placeOf(typed: string): ServerPlace | WrongAddress {
  const words = typed.trim(), named = /^[a-z][a-z\d+.-]*:\/\//i.test(words);
  let url: URL;
  try { url = new URL(named ? words : `http://${words}`); } catch { return "address"; }
  if (!words || /\s/.test(words) || !/^https?:$/.test(url.protocol) || !url.hostname || url.username || url.password || url.search || url.hash) return "address";
  const reach = reachOf(url.hostname);
  if (reach === "internet" && url.protocol === "http:") {
    if (named) return "http";
    url.protocol = "https:";
  }
  return { address: url.origin + (url.pathname.replace(/\/+$/, "").replace(ENDS, "") || "/v1"), reach };
}
export const reachAt = (address: string): ServerPlace["reach"] => reachOf(new URL(address).hostname);
