import {
  contextLimits, contextRefusals, type Ask, type ContextOmitted, type ContextPacket,
  type ContextSource, type OmissionReason,
} from "../../contracts/context.ts";
import { Refusal } from "../../kernel/index.ts";

export type Citation = Omit<ContextSource, "id" | "chars" | "text">;
const size = (value: unknown) => JSON.stringify(value).length;
const summaryReserve = 165;
const tooLong = () => new Refusal("too-long", contextRefusals["too-long"]);
const omission = (kind: ContextOmitted["kind"], address: string, why: OmissionReason, detail: string, seen: string | null): ContextOmitted =>
  ({ kind, address, title: null, why, seen, private: false, detail });

export class Packet {
  readonly #sources: ContextSource[] = [];
  readonly #omitted: ContextOmitted[] = [];
  readonly #packet: ContextPacket;
  #left: number;

  constructor(ask: Ask, limit: number) {
    this.#packet = {
      request: ask.request, words: ask.words, limit, used: limit, hasPrivate: false,
      sources: this.#sources, omitted: [],
    };
    this.#left = limit - size(this.#packet);
    if (this.#left < 0) throw tooLong();
  }

  get full() {
    return this.#left <= summaryReserve || this.#sources.length >= contextLimits.maxSources;
  }

  omit(kind: ContextOmitted["kind"], address: string, why: OmissionReason, detail = why === "not-allowed" ? "not allowed" : why, seen: string | null = null, title: string | null = null) {
    this.#omitted.push({ ...omission(kind, address, why, detail, seen), title });
  }

  add(source: Citation, units: Iterable<string>, separator = "\n\n", detail = source.kind + " remainder") {
    const { address, kind, seen } = source;
    const id = "S" + (this.#sources.length + 1);
    const cost = size({ ...source, id, text: "", chars: 0 }) + Number(this.#sources.length > 0);
    const budget = this.#sources.length >= contextLimits.maxSources ? 0 : this.#left - cost - (this.#omitted.length ? summaryReserve : 0);
    const parts: string[] = [], costs: number[] = [], sep = size(separator) - 2;
    let used = 0, chars = 0;
    for (const part of units) {
      if (!part) continue;
      const length = part.length + (parts.length ? separator.length : 0);
      const bytes = length > budget - used ? length : size(part) - 2 + (parts.length ? sep : 0);
      if (used + bytes + String(chars + length).length - 1 > budget) {
        const missing = omission(kind, address, "too-long", detail, seen);
        this.#omitted.push(missing);
        const available = budget - Math.max(size(missing), summaryReserve);
        while (parts.length && used + String(chars).length - 1 > available) {
          used -= costs.pop()!;
          chars -= parts.pop()!.length + (parts.length ? separator.length : 0);
        }
        break;
      }
      parts.push(part);
      chars += length;
      costs.push(bytes);
      used += bytes;
    }
    if (parts.length) {
      this.#sources.push({ ...source, id, text: parts.join(separator), chars });
      this.#left -= cost + used + String(chars).length - 1;
    }
  }

  finish(): ContextPacket {
    const left = this.#omitted;
    let omitted = left;
    while (left.length > contextLimits.maxOmitted || size(left) - 2 > this.#left) {
      const counts = new Map<string, number>();
      for (const entry of left) {
        const label = entry.detail.startsWith("more ") || entry.why === "unsupported" ? entry.detail : entry.kind;
        const part = label + " " + entry.why;
        counts.set(part, (counts.get(part) ?? 0) + 1);
      }
      const detail = [...counts].map(([part, n]) => n + " " + part).join("; ");
      const first = left[0]!, summary = detail.length <= contextLimits.maxDetail ? detail : left.length + " parts";
      omitted = [omission(first.kind, first.address, first.why, summary, null)];
      if (size(omitted) - 2 > this.#left) omitted = [omission(first.kind, "", first.why, summary, null)];
      if (size(omitted) - 2 <= this.#left) break;
      const last = this.#sources.pop();
      if (!last) throw tooLong();
      this.#left += size(last) + Number(this.#sources.length > 0);
      this.omit(last.kind, last.address, "too-long");
    }
    const packet = { ...this.#packet, omitted, hasPrivate: this.#sources.some(s => s.private) };
    const base = this.#packet.limit - this.#left + size(omitted) - 2 - Number(packet.hasPrivate) - String(packet.limit).length;
    while (packet.used !== base + String(packet.used).length) packet.used = base + String(packet.used).length;
    return packet;
  }
}
