import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import test from "node:test";
import notify from "../examples/pi-notify-extension.ts";

function harness(t, childMarker) {
	const previousMarker = process.env.PI_SUBAGENT_CHILD;
	if (childMarker === undefined) delete process.env.PI_SUBAGENT_CHILD;
	else process.env.PI_SUBAGENT_CHILD = childMarker;

	const calls = [];
	const execFile = t.mock.method(childProcess, "execFile", (...args) => {
		calls.push(args);
	});
	syncBuiltinESMExports();
	t.after(() => {
		execFile.mock.restore();
		syncBuiltinESMExports();
		if (previousMarker === undefined) delete process.env.PI_SUBAGENT_CHILD;
		else process.env.PI_SUBAGENT_CHILD = previousMarker;
	});

	const handlers = new Map();
	notify({ on: (event, handler) => handlers.set(event, handler) });
	return {
		calls,
		handlers,
		settle: (event = {}, ctx = {}) => handlers.get("agent_settled")(
			{ aborted: false, ...event },
			{ cwd: "/work/project", mode: "tui", hasUI: true, ...ctx },
		),
	};
}

test("registers only the settled handler and does not notify during loading", (t) => {
	const { calls, handlers } = harness(t);
	assert.deepEqual([...handlers.keys()], ["agent_settled"]);
	assert.equal(calls.length, 0);
});

test("notifies once when the main interactive run settles", async (t) => {
	const { calls, settle } = harness(t);
	await settle();
	assert.equal(calls.length, 1);
	assert.equal(calls[0][0], "pi-notify");
	assert.deepEqual(calls[0][1], [
		"Ready for input", "--title", "Pi · project", "--sound", "--bell",
	]);
	assert.equal(typeof calls[0][2], "function");
	assert.doesNotThrow(() => calls[0][2](new Error("pi-notify not found")));
});

test("aborted runs stay silent", async (t) => {
	const { calls, settle } = harness(t);
	await settle({ aborted: true });
	assert.equal(calls.length, 0);
});

for (const mode of ["print", "json"]) {
	test(`${mode} children stay silent without an environment marker`, async (t) => {
		const { calls, settle } = harness(t);
		await settle({}, { mode, hasUI: false });
		assert.equal(calls.length, 0);
	});
}

for (const mode of ["tui", "rpc"]) {
	test(`marked subagents stay silent even with ${mode} UI`, async (t) => {
		const { calls, settle } = harness(t, "1");
		await settle({}, { mode, hasUI: true });
		assert.equal(calls.length, 0);
	});
}

test("main RPC sessions retain notifications", async (t) => {
	const { calls, settle } = harness(t);
	await settle({}, { mode: "rpc", hasUI: true });
	assert.equal(calls.length, 1);
});

test("a silent in-process child does not disable main-session notifications", async (t) => {
	const { calls, settle } = harness(t);
	await settle({}, { mode: "print", hasUI: false });
	assert.equal(calls.length, 0);
	await settle();
	assert.equal(calls.length, 1);
});

test("a disabled child marker does not suppress the main session", async (t) => {
	const { calls, settle } = harness(t, "0");
	await settle();
	assert.equal(calls.length, 1);
});

test("uses the full working directory when it has no folder name", async (t) => {
	const { calls, settle } = harness(t);
	await settle({}, { cwd: "/" });
	assert.equal(calls[0][1][2], "Pi · /");
});
