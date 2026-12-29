import { Refusal } from "../../kernel/index.ts";

export const blocked = () => new Refusal("blocked-address", {
  en: "This address is private, reserved or could not be verified as public.",
  zh: "此地址是内网地址、保留地址，或无法核实为公网地址。",
});
export const redirected = () => new Refusal("blocked-redirect", {
  en: "The page redirects too many times or points to an address Orbit cannot open.",
  zh: "页面跳转次数过多，或跳转到了 Orbit 无法访问的地址。",
});
export const proxyError = () => new Refusal("proxy", {
  en: "Orbit could not use this device’s proxy. Check its address and whether it requires sign-in.",
  zh: "Orbit 无法使用这台设备的代理。请检查代理地址和登录要求。",
});

type Range = "public" | "synthetic" | "reserved";

export function range(ip: string): Range {
  if (ip.includes(":")) {
    if (!/^[\da-f:]{2,39}$/i.test(ip)) return "reserved";
    let normalized: string;
    try { normalized = new URL("https://[" + ip + "]").hostname.slice(1, -1); }
    catch { return "reserved"; }
    const [first = 0, second = 0, third = 0] = normalized.split(":").map(x => parseInt(x || "0", 16));
    if (first === 0x2001 && second === 2 && third === 0) return "synthetic";
    if ((first & 0xe000) !== 0x2000 || first === 0x2002 || (first === 0x3fff && second < 0x1000)
      || (first === 0x2001 && (second < 0x200 || second === 0xdb8))) return "reserved";
    return "public";
  }
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.join(".") !== ip || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return "reserved";
  const [a, b = 0, c] = parts;
  if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return "reserved";
  if (a === 198 && (b === 18 || b === 19)) return "synthetic";
  if (!a || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
    || (a === 192 && ((b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99)))
    || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113)) return "reserved";
  return "public";
}

const invalid = () => new Refusal("blocked-url", {
  en: "Use a public HTTPS address without a username, password or custom port.",
  zh: "请使用不含用户名、密码或自定义端口的公网 HTTPS 网址。",
});

export function target(raw: string, base?: URL) {
  let url: URL;
  try { url = new URL(raw, base); }
  catch { throw base ? redirected() : invalid(); }
  if (url.protocol !== "https:" || url.username || url.password || url.port || url.href.length > 8192) {
    throw base ? redirected() : invalid();
  }
  url.hash = "";
  url.hostname = url.hostname.replace(/\.$/, "");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const literal = host.includes(":") || /^[\d.]+$/.test(host);
  if (literal) {
    if (range(host) !== "public") throw base ? redirected() : blocked();
  } else if (host.length > 253 || host.split(".").some(label => !/^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/.test(label))
    || /(^|\.)(localhost|onion|metadata\.goog)$/.test(host)
    || !host.includes(".") || /(^|\.)(local|lan|internal|home\.arpa|localdomain)$/.test(host)) {
    throw base ? redirected() : invalid();
  }
  return { url, host, literal };
}

export function proxyOf(choice: string) {
  const first = choice.split(";", 1)[0]!.trim();
  if (first === "DIRECT") return;
  const match = /^(PROXY|SOCKS5) (\[[\da-f:]+\]|[a-z\d._-]+):([1-9]\d{0,4})$/i.exec(first);
  if (!match || Number(match[3]) > 65535) throw proxyError();
  let address: URL;
  try { address = new URL("http://" + match[2]); }
  catch { throw proxyError(); }
  const host = address.hostname.replace(/^\[|\]$/g, "");
  if (!host || host === "." || host.includes("..")) throw proxyError();
  return {
    kind: match[1]!.toUpperCase() === "PROXY" ? "http" as const : "socks5" as const,
    host: host === "localhost" ? "127.0.0.1" : host, port: Number(match[3]),
  };
}
