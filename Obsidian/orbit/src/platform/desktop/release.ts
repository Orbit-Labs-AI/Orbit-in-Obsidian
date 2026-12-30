import type { Net } from "../../contracts/services.ts";
import { REDIRECT_CODES } from "../services/net.ts";

const github = /(^|\.)(github\.com|githubusercontent\.com)$/;
const official = (url: URL) => url.protocol === "https:" && !url.port && !url.username && !url.password && github.test(url.hostname);

/** The bytes of a release asset. GitHub answers with a redirect to its storage, and every hop has to stay on GitHub over HTTPS. */
export async function release(net: Pick<Net, "fetch">, url: string, signal: AbortSignal): Promise<Uint8Array> {
  for (let at = url, hop = 0; ; hop++) {
    if (!official(new URL(at))) throw new Error("the download leads to another address");
    const { status, headers, body } = await net.fetch({ url: at, redirect: "manual", most: 64_000_000, why: "model.manage-local" }, signal);
    if (!REDIRECT_CODES.has(status)) {
      if (status !== 200) throw new Error(`the download answered ${status}`);
      return body;
    }
    const next = new URL(headers.location ?? "", at);
    if (hop === 4 || !official(next)) throw new Error("the download leads to another address");
    at = next.href;
  }
}
