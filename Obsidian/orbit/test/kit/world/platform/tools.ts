import { Refusal, type Orbit, type Speaker } from "../../../../src/kernel/index.ts";

export interface Tool {
  readonly name: string;
  readonly label: string;
  readonly description: string;
  readonly parameters: Readonly<Record<string, unknown>>;
  execute(id: string, input: unknown, signal?: AbortSignal, step?: (step: unknown) => void): Promise<{ readonly text: string; readonly details: unknown; readonly failed?: true }>;
}

export function toolsOf(orbit: Orbit, speaker: Speaker): Tool[] {
  return orbit.operations().filter(operation => operation.who !== "person").map(operation => ({
    name: operation.name.replaceAll(".", "_"),
    label: operation.words.en,
    description: `${operation.words.en}. ${operation.does === "read" ? "Only reads." : "Changes records; can be undone with orbit_undo."}`,
    parameters: operation.input.json,
    async execute(id, input, signal, step) {
      try {
        const call = speaker.call(operation, input, { key: id, ...(signal ? { signal } : {}) });
        for await (const one of call) step?.(one);
        const done = await call;
        return { text: JSON.stringify(done.out ?? "done"), details: done };
      } catch (error) {
        if (!(error instanceof Refusal)) throw error;
        return { text: `${error.reason}: ${error.message}`, details: error.detail, failed: true };
      }
    },
  }));
}
