import { modelDoor, type ModelAnswer, type ModelDoor, type WorkerModelSend, type WorkerStreamReply } from "../../../src/contracts/door.ts";
import { contract, give, implement, type Module } from "../../../src/kernel/index.ts";

export const MODEL = "google/gemini-4-neon";
const enc = new TextEncoder();
export const piece = (parts: readonly object[], more: object = {}): Uint8Array => enc.encode(`data: ${JSON.stringify({ candidates: [{ content: { role: "model", parts }, ...more }], usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 5, totalTokenCount: 14 } })}\n\n`);

/** One request that has gone out to the model: the test plays the provider. */
export interface Sent {
  readonly event: WorkerModelSend;
  readonly answer: Opened;
  bytes(bytes: Uint8Array): void;
  say(...words: string[]): void;
  end(reason?: string): void;
  no(reason: Extract<WorkerStreamReply, { kind: "no" }>["reason"]): void;
}
interface Opened { readonly input: Parameters<ModelDoor["open"]>[0]; readonly took: string[]; closed: number }

export class StandInDoor implements ModelDoor {
  readonly opened: Opened[] = [];
  readonly sent: Sent[] = [];
  play: (sent: Sent) => void = sent => { sent.say("Twelve ", "labels."); sent.end(); };
  refuses: { terms?: Error; open?: Error } = {};
  /** Happens between the last reading and the moment at which the request leaves. */
  between: (() => unknown) | undefined;
  /** Happens before the door asks for the body, as the key and the writes do. */
  before: (() => unknown) | undefined;
  asked = 0;
  choice: { readonly model: string; readonly level: string | null } | null = null;
  chosen: ModelDoor["chosen"] = () => this.choice;
  terms: ModelDoor["terms"] = async () => {
    if (this.refuses.terms) throw this.refuses.terms;
    return {
      work: "answers", here: false, window: 1_000_000, model: MODEL, name: "Gemini 4 Neon", level: "high", provider: "google", providerName: "Google", account: "account:work", accountLabel: "Work key", destination: "https://models.example/v1",
      price: { read: 1, written: 4 }, dearest: { read: 1, written: 4 }, answer: null, month: { limit: 20, used: 0 }, disclosure: { zh: "发给 Google", en: "Goes to Google" }, notice: "notice-1", seal: "seal-1",
    };
  };
  open: ModelDoor["open"] = async input => {
    if (this.refuses.open) throw this.refuses.open;
    const opened: Opened = { input, took: [], closed: 0 };
    this.opened.push(opened);
    const answer: ModelAnswer = {
      route: { handle: "handle:1", model: input.model ?? MODEL, level: "high", longest: 2_000, method: "api-key" },
      take: (event, last) => {
        opened.took.push(event.kind);
        if (event.kind !== "send" || input.signal.aborted) return;
        const { exchangeId } = event, reply = (message: WorkerStreamReply): void => { if (!input.signal.aborted) input.reply(message); };
        let begun = false;
        const bytes = (bytes: Uint8Array): void => { if (!begun) { begun = true; reply({ kind: "status", exchangeId, status: 200 }); } reply({ kind: "bytes", exchangeId, bytes }); };
        const sent: Sent = {
          event, answer: opened, bytes,
          say: (...words) => { for (const text of words) bytes(piece([{ text }])); },
          end: (reason = "STOP") => { bytes(piece([], { finishReason: reason })); reply({ kind: "end", exchangeId }); },
          no: reason => reply({ kind: "no", exchangeId, reason }),
        };
        void (async () => {
          let body: string | null = null;
          await this.before?.();
          while (body === null) {
            const leaves = await last!(), { between } = this;
            this.asked++;
            this.between = undefined;
            await between?.();
            body = leaves();
          }
          if (input.signal.aborted) return;
          this.sent.push({ ...sent, event: { ...event, body } });
          this.play(this.sent.at(-1)!);
        })().catch(() => reply({ kind: "no", exchangeId, reason: "changed" }));
      },
      close: async () => { opened.closed++; },
    };
    return answer;
  };
}
export const doorPart = (door: ModelDoor, points: readonly [typeof modelDoor] | readonly [] = [], id = "standindoor"): Module => {
  const of = contract({ id, points, gives: [give(modelDoor, { id: `${id}.door`, feature: "model.disclosure", data: {} })] });
  return { of, load: async () => ({ default: implement(of, () => ({ gives: { [`${id}.door`]: door } }) as never) }) };
};
