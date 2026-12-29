import { strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { listWays } from "../../../src/contracts/auth.ts";

test("one list carries an explanation and a single applicable action for each way to connect", { tags: ["auth.ways"] }, () => {
  const name = { en: "Codex", zh: "Codex" }, says = { en: "Check whether Codex is installed.", zh: "检查是否安装了 Codex。" };
  const way = { provider: "openai", providerName: "OpenAI", method: "program", name, says, act: "check", blocked: null };
  const accepts = (row: unknown) => listWays.output.check({ ways: [row], blocked: null }).ok;
  for (const act of ["check", "open", "choose", "none"]) strictEqual(accepts({ ...way, act, key: "codex", notice: { id: "terms", says } }), true, act);
  strictEqual(accepts({ ...way, notice: { id: "terms" } }), false);
  for (const method of ["server", "api-key"]) strictEqual(accepts({ ...way, method, act: "connect" }), true, method);
  strictEqual(accepts({ ...way, act: "log-in" }), false);
  strictEqual(accepts({ ...way, says: { en: says.en } }), false);
});
