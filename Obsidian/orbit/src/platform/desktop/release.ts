import type { NetController } from "../services/net.ts";
import { REDIRECT_CODES } from "../services/net.ts";

const github = /(^|\.)(github\.com|githubusercontent\.com)$/;
const official = (url: URL) => url.protocol === "https:" && !url.port && !url.username && !url.password && github.test(url.hostname);

async function drain(out: AsyncIterable<Uint8Array>) {
  for await (const chunk of out) if (chunk.length) continue;
}

/** The bytes of a release asset. GitHub answers with a redirect to its storage, and every hop has to stay on GitHub over HTTPS. */
export async function release(net: Pick<NetController, "openRelease">, url: string, most: number, signal: AbortSignal): Promise<Uint8Array> {
  for (let at = url, hop = 0; ; hop++) {
    if (!official(new URL(at))) throw new Error("the download leads to another address");
    const answer = await net.openRelease(at, most, signal);
    if (REDIRECT_CODES.has(answer.status)) {
      const location = answer.headers.location;
      await drain(answer.out);
      if (!location) throw new Error("the download answered without an address");
      const next = new URL(location, at);
      if (hop === 4 || !official(next)) throw new Error("the download leads to another address");
      at = next.href;
      continue;
    }
    if (answer.status !== 200) { await drain(answer.out); throw new Error(`the download answered ${answer.status}`); }
    const chunks: Uint8Array[] = [];
    let total = 0;
    for await (const chunk of answer.out) {
      if (!chunk.length) continue;
      total += chunk.length;
      if (total > most) throw new Error("the download is larger than its pinned size");
      chunks.push(chunk);
    }
    const out = new Uint8Array(total);
    let at2 = 0;
    for (const chunk of chunks) { out.set(chunk, at2); at2 += chunk.length; }
    return out;
  }
}
