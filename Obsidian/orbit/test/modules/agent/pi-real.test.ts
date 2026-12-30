import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { scanPrograms, type PiSelection } from "../../../src/contracts/crew.ts";
import { Line, type Launch, type Said } from "../../../src/modules/agent/harness.ts";
import { folderFor, piOwner, selectPi } from "../../../src/modules/agent/pi-profile.ts";
import { rpc } from "../../../src/modules/agent/rpc.ts";
import { desk, type Desk } from "./program-lab.ts";

const ZERO_USAGE = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
const REAL_STATE = {
  model: { id: "standin-1", name: "Stand-in 1", provider: "standin", baseUrl: "http://127.0.0.1:47653/v1", input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, api: "openai-completions", reasoning: false, contextWindow: 128000, maxTokens: 4096 },
  thinkingLevel: "off", isStreaming: false, isCompacting: false, steeringMode: "one-at-a-time", followUpMode: "one-at-a-time", sessionId: "standin-session", autoCompactionEnabled: true, messageCount: 0, pendingMessageCount: 0,
};

test("the full get_state model and the extra events the real pi 1.12.0 writes are read as one answer, with no invented price", { tags: ["agent.programs"] }, async () => {
  const told: Record<string, unknown>[] = [], heard: Said[] = [], records = new TransformStream<Uint8Array, Uint8Array>(), out = records.writable.getWriter();
  const say = (record: object) => { void out.write(new TextEncoder().encode(JSON.stringify(record) + "\n")); };
  const launch: Launch = { kind: "pi", executable: "/opt/bin/pi", folder: "~/.orbit-pi-abcdefghij0123456789", model: "standin/standin-1", thinking: "medium" };
  const line = new Line(() => ({
    out: records.readable, err: Promise.resolve(""), ended: Promise.resolve(0), folder: Promise.resolve("/tmp/empty"),
    write: async text => {
      const record = JSON.parse(String(text));
      told.push(record);
      if (record.type === "get_state") say({ id: "state", type: "response", command: "get_state", success: true, data: REAL_STATE });
      if (record.type !== "prompt") return;
      say({ id: record.id, type: "response", command: "prompt", success: true, data: { disposition: "started" } });
      void (async () => {
        say({ type: "agent_start" });
        say({ type: "turn_start" });
        say({ type: "message_start", message: { role: "system", content: "", sections: { preamble: "You answer a question that a person has asked inside their own notes." } } });
        say({ type: "message_end", message: { role: "system", content: "" } });
        say({ type: "message_start", message: { role: "user", content: [{ type: "text", text: "How many boats pay?" }], timestamp: 1 } });
        say({ type: "message_end", message: { role: "user", content: [{ type: "text", text: "How many boats pay?" }] } });
        say({ type: "message_start", message: { role: "assistant", content: [{ type: "toolCall", id: "call_1", name: "orbit_read", arguments: { operation: "task.list", input: {} } }] } });
        say({ type: "message_update", assistantMessageEvent: { type: "toolcall_start", contentIndex: 0 } });
        say({ type: "message_update", assistantMessageEvent: { type: "toolcall_end", contentIndex: 0 } });
        say({ type: "message_end", message: { role: "assistant", content: [{ type: "toolCall", id: "call_1", name: "orbit_read", arguments: { operation: "task.list", input: {} } }], stopReason: "toolUse", usage: ZERO_USAGE } });
        say({ type: "message_start", message: { role: "toolResult", toolCallId: "call_1", toolName: "orbit_read", content: [{ type: "text", text: "{\"tasks\":[]}" }] } });
        say({ type: "message_end", message: { role: "toolResult", content: [{ type: "text", text: "{\"tasks\":[]}" }] } });
        say({ type: "turn_end", message: { role: "assistant", stopReason: "toolUse" } });
        say({ type: "turn_start" });
        say({ type: "message_start", message: { role: "assistant", content: [{ type: "text", text: "Nine " }], api: "openai-completions", provider: "standin", model: "standin-1" } });
        for (const delta of ["Nine ", "boats pay, ", "and three ", "lie empty."]) {
          say({ type: "message_update", assistantMessageEvent: { type: "text_start", contentIndex: 0 } });
          say({ type: "message_update", assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta } });
        }
        say({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text: "Nine boats pay, and three lie empty." }], stopReason: "stop", usage: ZERO_USAGE } });
        say({ type: "turn_end", message: { role: "assistant", stopReason: "stop" } });
        say({ type: "agent_end", messages: [], willRetry: false });
        say({ type: "agent_settled", aborted: false });
        await out.close();
      })();
    },
  }), new AbortController().signal, run => { run(); });
  for await (const said of rpc.talk(line, launch, async () => ({ text: "How many boats pay?" }))) heard.push(said);
  assert.deepEqual(told.find(one => one.type === "prompt"), { id: "ask", type: "prompt", message: "How many boats pay?" });
  assert.deepEqual(heard.filter(one => one.kind === "text").map(one => one.text), ["Nine ", "Nine boats pay, ", "Nine boats pay, and three ", "Nine boats pay, and three lie empty."]);
  assert.deepEqual(heard.at(-2), { kind: "usage", cost: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, amount: null, currency: null, source: "unknown", scope: "turn", cumulative: false } });
  assert.deepEqual(heard.at(-1), { kind: "answered", text: "Nine boats pay, and three lie empty." });
  assert.equal(heard.some(one => one.kind === "failed"), false);
});

const folderOf = (at: Desk, selection: PiSelection) => folderFor(piOwner({ device: at.orbit.store.device, me: at.orbit.person }), selectPi(null, selection));

test("the rounded model table and the not_ready sign-in status of the real pi 1.12.0 give Orbit its models, levels and pictures", { tags: ["agent.programs"] }, async t => {
  const at = await desk(t);
  await at.install("pi");
  copyFileSync(join(import.meta.dirname, "fixtures/pi.mjs"), join(at.dir, "pi.mjs"));
  writeFileSync(join(at.dir, "act"), "");
  mkdirSync(join(at.dir, folderOf(at, { slot: 1, add: "openai-codex" }).slice(2)), { recursive: true });
  await at.real(at.orbit.me.call(scanPrograms, { kinds: ["pi"], pi: { slot: 1, add: "openai-codex" } }, { press: at.orbit.press() }));
  const ready = await at.about("pi");
  assert.deepEqual(ready.models.map(({ model, levels, sees }) => [model, levels.length, sees]), [["openai-codex/gpt-6.2", 7, true], ["openai-codex/gpt-6.2-mini", 1, false]]);
  assert.equal(ready.signIn, "in");
  writeFileSync(join(at.dir, "act"), "signed-out");
  await at.real(at.orbit.me.call(scanPrograms, { kinds: ["pi"], pi: { slot: 1 } }, { press: at.orbit.press() }));
  const out = await at.about("pi");
  assert.deepEqual([out.status, out.act, out.signIn, out.models.length], ["ready", "check", "out", 0]);
});
