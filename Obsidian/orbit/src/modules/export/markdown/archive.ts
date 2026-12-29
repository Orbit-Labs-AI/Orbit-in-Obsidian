import { checkExportPaths } from "../../../shared/export-name.ts";
import { crc32 } from "../../../shared/crc32.ts";
import type { BundleWatch, MarkdownBundle } from "./parts.ts";

const encoder = new TextEncoder();

function record(size: number, signature: number) {
  const bytes = new Uint8Array(size), view = new DataView(bytes.buffer);
  const word = (at: number, value: number) => view.setUint16(at, value, true);
  const long = (at: number, value: number) => view.setUint32(at, value, true);
  long(0, signature);
  return { bytes, word, long };
}

export async function archive(bundle: MarkdownBundle, watch: BundleWatch): Promise<Uint8Array> {
  const entries = [...bundle.texts, ...bundle.files], { signal } = watch;
  signal.throwIfAborted();
  bundle.check?.();
  checkExportPaths(entries);
  if (entries.length >= 0xffff) throw new RangeError("Too many files for ZIP");
  const data: Uint8Array[] = [], directory: Uint8Array[] = [];
  let offset = 0, size = 0;
  for (const [index, entry] of entries.entries()) {
    signal.throwIfAborted();
    const name = encoder.encode(entry.to);
    const raw = "text" in entry ? encoder.encode(entry.text) : await entry.read();
    signal.throwIfAborted();
    if (name.length > 0xffff || raw.length >= 0xffffffff) throw new RangeError("File too large for ZIP");
    const stream = new Blob([Uint8Array.from(raw)]).stream().pipeThrough(new CompressionStream("deflate-raw"), { signal });
    const compressed = new Uint8Array(await new Response(stream).arrayBuffer());
    signal.throwIfAborted();
    const local = record(30, 0x04034b50), central = record(46, 0x02014b50);
    local.word(4, 20);
    local.word(6, 0x800);
    local.word(8, 8);
    local.word(12, 0x21);
    local.long(14, crc32(raw));
    local.long(18, compressed.length);
    local.long(22, raw.length);
    local.word(26, name.length);
    central.word(4, 20);
    central.bytes.set(local.bytes.subarray(4), 6);
    central.long(42, offset);
    data.push(local.bytes, name, compressed);
    directory.push(central.bytes, name);
    offset += 30 + name.length + compressed.length;
    size += 46 + name.length;
    if (offset + size + 22 >= 0xffffffff) throw new RangeError("Archive too large for ZIP");
    watch.onProgress(index + 1, entries.length);
  }
  signal.throwIfAborted();
  const end = record(22, 0x06054b50);
  end.word(8, entries.length);
  end.word(10, entries.length);
  end.long(12, size);
  end.long(16, offset);
  const bytes = new Uint8Array(offset + size + 22);
  let at = 0;
  for (const part of [...data, ...directory, end.bytes]) {
    bytes.set(part, at);
    at += part.length;
  }
  bundle.check?.();
  return bytes;
}
