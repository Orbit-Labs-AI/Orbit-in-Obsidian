import {
  contextLimits, contextRefusals, type Ask, type ContextOmitted, type ContextPacket,
  type ContextSource, type OmissionReason,
} from "../../contracts/context.ts";
import { Refusal } from "../../kernel/index.ts";

export type Citation = Omit<ContextSource, "id" | "chars" | "text">;
export interface OrderedPart {
  readonly order: number;
  readonly text: string;
}
export interface GroupBatch {
  readonly group: number;
  readonly parts: readonly OrderedPart[];
}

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

  get remaining() { return this.#left; }

  get full() {
    return this.#left <= summaryReserve || this.#sources.length >= contextLimits.maxSources;
  }

  /** Where the next source will stand. */
  get end() { return this.#sources.length; }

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

  addGroups(
    groups: readonly { readonly citation: Citation; readonly separator?: string }[],
    batches: Iterable<GroupBatch>,
    target: { readonly kind: ContextOmitted["kind"]; readonly address: string; readonly seen: string | null },
    detail: string | ((missing: number) => string),
    totalUnits = 0,
    /** Room goes to whatever is added first. To be read before some of that, these are put in front of it. */
    at = this.#sources.length,
  ) {
    const baseSources = this.#sources.length;
    const states = groups.map(({ citation, separator = "\n\n" }) => ({
      citation,
      separator,
      sepLen: separator.length,
      sepBytes: size(separator) - 2,
      shell: size({ ...citation, id: "", text: "", chars: 0 }),
      parts: [] as OrderedPart[],
      used: 0,
      chars: 0,
    }));
    const idCost = (count: number) => {
      let total = 0;
      for (let i = 0; i < count; i++) {
        total += ("S" + (baseSources + i + 1)).length + Number(baseSources + i > 0);
      }
      return total;
    };
    const stateBytes = (state: typeof states[number]) =>
      state.parts.length ? state.shell + state.used + String(state.chars).length - 1 : 0;

    let active = 0;
    let bodyBytes = 0;
    const history: { readonly state: typeof states[number]; readonly added: number; readonly prevUsed: number; readonly prevChars: number; readonly activated: boolean }[] = [];
    const budget = this.#left - (this.#omitted.length ? summaryReserve : 0);

    for (const batch of batches) {
      const state = states[batch.group]!;
      const parts = batch.parts.filter(part => part.text.length > 0);
      if (!parts.length) continue;
      const activated = state.parts.length === 0;
      const prevBytes = stateBytes(state);
      let nextUsed = state.used;
      let nextChars = state.chars;
      let count = state.parts.length;
      let overflow = activated && baseSources + active >= contextLimits.maxSources;
      if (!overflow) {
        const overhead = bodyBytes - prevBytes + idCost(active + Number(activated)) + state.shell;
        for (const part of parts) {
          const length = part.text.length + (count ? state.sepLen : 0);
          const bytes = length > budget - overhead - nextUsed
            ? length
            : size(part.text) - 2 + (count ? state.sepBytes : 0);
          nextUsed += bytes;
          nextChars += length;
          count += 1;
          if (overhead + nextUsed + String(nextChars).length - 1 > budget) {
            overflow = true;
            break;
          }
        }
      }
      if (overflow) {
        const makeMissing = () => {
          const countMissing = Math.max(1, totalUnits - history.length);
          const text = typeof detail === "function" ? detail(countMissing) : detail;
          return omission(target.kind, target.address, "too-long", text, target.seen);
        };
        let missing = makeMissing();
        while (history.length && bodyBytes + idCost(active) > this.#left - Math.max(size(missing), summaryReserve)) {
          const last = history.pop()!;
          bodyBytes -= stateBytes(last.state);
          last.state.parts.length -= last.added;
          last.state.used = last.prevUsed;
          last.state.chars = last.prevChars;
          if (last.activated) active -= 1;
          bodyBytes += stateBytes(last.state);
          missing = makeMissing();
        }
        this.#omitted.push(missing);
        break;
      }
      history.push({ state, added: parts.length, prevUsed: state.used, prevChars: state.chars, activated });
      for (const part of parts) state.parts.push(part);
      state.used = nextUsed;
      state.chars = nextChars;
      if (activated) active += 1;
      bodyBytes += stateBytes(state) - prevBytes;
    }

    for (const state of states) {
      if (!state.parts.length) continue;
      state.parts.sort((a, b) => a.order - b.order);
      const id = "S" + (this.#sources.length + 1);
      const text = state.parts.map(part => part.text).join(state.separator);
      const entry: ContextSource = { ...state.citation, id, text, chars: state.chars };
      const comma = Number(this.#sources.length > 0);
      this.#sources.splice(at++, 0, entry);
      this.#left -= size(entry) + comma;
    }
    this.#sources.forEach((source, i) => { this.#sources[i] = { ...source, id: "S" + (i + 1) }; });
  }

  finish(): ContextPacket {
    const left = this.#omitted;
    let omitted = left;
    while (left.length > contextLimits.maxOmitted || size(left) - 2 > this.#left) {
      const counts = new Map<string, number>();
      let replies = 0;
      for (const entry of left) {
        const match = entry.kind === "thread" && entry.why === "too-long"
          ? /^(\d+) repl(?:y|ies) missing$/.exec(entry.detail) : null;
        if (match) {
          replies += Number(match[1]);
          continue;
        }
        const label = entry.detail.startsWith("more ") || entry.why === "unsupported" ? entry.detail : entry.kind;
        const part = label + " " + entry.why;
        counts.set(part, (counts.get(part) ?? 0) + 1);
      }
      const parts = [
        ...(replies ? [`${replies} ${replies === 1 ? "reply" : "replies"} missing`] : []),
        ...[...counts].map(([part, n]) => n + " " + part),
      ];
      const detail = parts.join("; ");
      const first = left[0]!, summary = detail.length <= contextLimits.maxDetail ? detail : left.length + " parts";
      omitted = [omission(first.kind, first.address, first.why, summary, null)];
      if (size(omitted) - 2 > this.#left) omitted = [omission(first.kind, "", first.why, summary, null)];
      if (size(omitted) - 2 <= this.#left) break;
      const last = this.#sources.pop();
      if (!last) throw tooLong();
      this.#left += size(last) + Number(this.#sources.length > 0);
      this.omit(last.kind, last.private ? "" : last.address, "too-long");
      omitted = left;
    }
    const packet = { ...this.#packet, omitted, hasPrivate: this.#sources.some(s => s.private) };
    const base = this.#packet.limit - this.#left + size(omitted) - 2 - Number(packet.hasPrivate) - String(packet.limit).length;
    while (packet.used !== base + String(packet.used).length) packet.used = base + String(packet.used).length;
    return packet;
  }
}
