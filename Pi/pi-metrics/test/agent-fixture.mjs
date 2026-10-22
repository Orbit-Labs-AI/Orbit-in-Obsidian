export const observation = (overrides = {}) => ({
  version: 1, source: "fixture", agentId: "worker-1", requestId: "request-1", sequence: 2,
  sessionId: "synthetic-session", anchorId: "anchor", toolCallId: "call-1", provider: "fixture", model: "model",
  state: "complete", timingBasis: "external_request_start", elapsedMs: 30000, ttftMs: 20000, responseMs: 25000,
  outputTokens: 200, reasoningTokens: 150, stopReason: "stop", ...overrides,
});

// Shape of Pi 1.3.0 examples/extensions/subagent, including fields we MUST NOT copy.
export const subagentDetails = (mode = "single") => ({ mode, agentScope: "user", projectAgentsDir: "/private-fixture",
  results: [{ agent: "worker", model: "fixture/model", exitCode: 0, step: 1, task: "PRIVATE TASK FIXTURE",
    messages: [{ role: "assistant", content: [{ type: "text", text: "PRIVATE RESULT FIXTURE" }] }], stderr: "PRIVATE STDERR FIXTURE",
    usage: { input: 30, output: 200, cacheRead: 10, cacheWrite: 4, cost: .2, turns: 2, contextTokens: 1000 } }],
});
