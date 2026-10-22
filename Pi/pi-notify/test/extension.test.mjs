import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import test from "node:test";
import notify from "../examples/pi-notify-extension.ts";

function harness(t, childMarker, launchError) {
	const previousMarker = process.env.PI_SUBAGENT_CHILD;
	if (childMarker === undefined) delete process.env.PI_SUBAGENT_CHILD;
	else process.env.PI_SUBAGENT_CHILD = childMarker;

	const calls = [];
	const warnings = [];
	const execFile = t.mock.method(childProcess, "execFile", (...args) => {
		calls.push(args);
		if (launchError) throw launchError;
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
		warnings,
		complete: (error, stderr = "") => calls.at(-1)[3](error, "", stderr),
		settle: (event = {}, ctx = {}) => handlers.get("agent_settled")(
			{ aborted: false, ...event },
			{
				cwd: "/work/project", mode: "tui", hasUI: true,
				ui: { notify: (...args) => warnings.push(args) }, ...ctx,
			},
		),
	};
}

test("registers only the settled handler and does not notify during loading", (t) => {
	const { calls, handlers } = harness(t);
	assert.deepEqual([...handlers.keys()], ["agent_settled"]);
	assert.equal(calls.length, 0);
});

test("explicitly requests one banner when the main interactive run settles", async (t) => {
	const { calls, warnings, settle, complete } = harness(t);
	await settle();
	assert.equal(calls.length, 1);
	assert.equal(calls[0][0], "pi-notify");
	assert.deepEqual(calls[0][1], [
		"--mode", "banner", "--title", "Pi · project", "--sound", "--bell", "--", "Ready for input",
	]);
	assert.deepEqual(calls[0][2], { timeout: 25_000, maxBuffer: 8_192, shell: false, signal: undefined });
	assert.equal(typeof calls[0][3], "function");
	complete(null);
	assert.deepEqual(warnings, []);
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
	assert.equal(calls[0][1][3], "Pi · /");
});

test("folder text cannot inject shell commands or extra CLI options", async (t) => {
	const { calls, settle } = harness(t);
	const folder = '--mode=dialog; $(false) "quoted"\\backslash\n完成';
	await settle({}, { cwd: `/work/${folder}` });
	assert.equal(calls[0][1][3], `Pi · ${folder}`);
	assert.equal(calls[0][1].length, 8);
	assert.equal(calls[0][2].shell, false);
});

for (const mode of ["print", "json"]) {
	test(`${mode} stays silent even with inconsistent UI metadata`, async (t) => {
		const { calls, settle } = harness(t);
		await settle({}, { mode, hasUI: true });
		assert.equal(calls.length, 0);
	});
}

test("an aborted context signal suppresses the notification", async (t) => {
	const { calls, settle } = harness(t);
	await settle({}, { signal: AbortSignal.abort() });
	assert.equal(calls.length, 0);
});

test("an abort while the command exits suppresses error UI", async (t) => {
	const { calls, warnings, settle, complete } = harness(t);
	const controller = new AbortController();
	await settle({}, { signal: controller.signal });
	assert.equal(calls[0][2].signal, controller.signal);
	controller.abort();
	complete(new Error("aborted"));
	assert.deepEqual(warnings, []);
});

test("a missing CLI reports an in-Pi warning, never a dialog fallback", async (t) => {
	const { calls, warnings, settle, complete } = harness(t);
	await settle();
	complete(Object.assign(new Error("spawn failed"), { code: "ENOENT" }));
	assert.deepEqual(warnings, [["pi-notify: pi-notify was not found on PATH.", "warning"]]);
	assert.equal(calls.length, 1);
});

test("CLI stderr diagnostics are bounded and terminal controls are removed", async (t) => {
	const { warnings, settle, complete } = harness(t);
	await settle();
	complete(new Error("failed"), "\x1b\x9b\x07\nPermission denied " + "x".repeat(1000));
	assert.equal(warnings.length, 1);
	assert.equal(warnings[0][1], "warning");
	assert.match(warnings[0][0], /^pi-notify: Permission denied/);
	assert.ok(warnings[0][0].length <= 511);
	assert.doesNotMatch(warnings[0][0], /[\u0000-\u001f\u007f-\u009f]/);
});

test("timeout or process errors with no stderr are still reported", async (t) => {
	const { calls, warnings, settle, complete } = harness(t);
	await settle();
	complete(new Error("notification command timed out"));
	assert.match(warnings[0][0], /timed out/);
	assert.equal(calls.length, 1);
});

test("synchronous launch failures do not reject the settled handler", async (t) => {
	const { warnings, settle } = harness(t, undefined, new Error("invalid arguments"));
	await assert.doesNotReject(() => settle());
	assert.match(warnings[0][0], /invalid arguments/);
});

test("a UI that has shut down cannot crash a late process callback", async (t) => {
	const { settle, complete } = harness(t);
	await settle({}, { ui: { notify() { throw new Error("closed"); } } });
	assert.doesNotThrow(() => complete(new Error("failed")));
});
