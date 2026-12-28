import { Refusal, type Call, type Orbit, type Speaker } from "../../../../src/kernel/index.ts";

export interface Port { postMessage(message: unknown): void; onmessage: ((event: any) => void) | null }
export type Ask =
  | { readonly id: number; readonly call: string; readonly input: unknown; readonly key?: string; readonly dry?: boolean; readonly expect?: Record<string, Record<string, unknown>> }
  | { readonly id: number; readonly cancel: true }
  | { readonly id: number; readonly list: true };
export type Answer =
  | { readonly id: number; readonly step: unknown }
  | { readonly id: number; readonly done: unknown }
  | { readonly id: number; readonly refused: { readonly reason: string; readonly message: string; readonly detail?: unknown } };

export function serve(orbit: Orbit, speaker: Speaker, port: Port): void {
  const open = new Map<number, Call<unknown, unknown>>();
  const say = (answer: Answer): void => port.postMessage(answer);
  port.onmessage = async ({ data }: { data: Ask }) => {
    const { id } = data;
    try {
      if ("cancel" in data) return void open.get(id)?.cancel();
      if ("list" in data) return say({ id, done: orbit.operations().map(({ id: name, name: words, does, agent, input, output }) => ({ name, words, does, ...(agent === "never" ? { who: "person" } : {}), input: input.json, ...(output ? { output: output.json } : {}) })) });
      const { key, dry, expect } = data;
      const call = speaker.call(orbit.named(data.call), data.input, { ...(key ? { key } : {}), ...(dry ? { dry } : {}), ...(expect ? { expect } : {}) });
      open.set(id, call);
      for await (const step of call) say({ id, step });
      say({ id, done: await call });
    } catch (error) {
      const { reason, message, detail } = error instanceof Refusal ? error : new Refusal("failed", String(error));
      say({ id, refused: { reason, message, ...(detail === undefined ? {} : { detail }) } });
    } finally { if (!("cancel" in data)) open.delete(id); }
  };
}
