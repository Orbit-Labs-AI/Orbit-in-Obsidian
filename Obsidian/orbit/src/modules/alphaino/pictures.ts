import { cannot } from "../../contracts/agent.ts";
import type { Brought } from "../../contracts/alphaino.ts";
import { privateFiles } from "../../contracts/services.ts";
import type { Context } from "../../kernel/index.ts";
import { DEFAULT_MAX_REQUEST_BYTES } from "../../shared/model/exchange.ts";
import type { Picture } from "../../shared/model/session.ts";

export interface Attached extends Picture { readonly data: string }

const formats: Record<string, string> = { png: "png", jpg: "jpeg", jpeg: "jpeg", gif: "gif", webp: "webp" };

function base64(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 24_576) text += btoa(String.fromCharCode(...bytes.subarray(i, i + 24_576)));
  return text;
}

export async function pictures(context: Context, run: string, files: readonly Brought[]): Promise<Attached[]> {
  const attached: Attached[] = [];
  let left = DEFAULT_MAX_REQUEST_BYTES;
  for (const file of files) {
    const format = formats[(file.type.startsWith("image/") ? file.type.slice(6) : file.title.split(".").at(-1)!).toLowerCase()];
    if (!format || !context.has(privateFiles)) throw cannot("unavailable");
    const data = await context.use(privateFiles).get(file.name);
    if (!data?.length) throw cannot("unavailable");
    left -= Math.ceil(data.length / 3) * 4;
    if (left < 0) throw cannot("too-long");
    attached.push({ name: btoa(`${run}/${attached.length}`), mimeType: `image/${format}`, data: base64(data) });
  }
  return attached;
}
