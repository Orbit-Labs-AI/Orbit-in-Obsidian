import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test, { after } from "node:test";

// This optional suite must select the real host explicitly, never silently skip.
assert.ok(process.env.PI_SDK_PATH, "Set PI_SDK_PATH to Pi 1.4.0's dist/index.js for npm run test:host.");
const sdkPath = realpathSync(process.env.PI_SDK_PATH);
assert.equal(basename(sdkPath), "index.js");
assert.equal(basename(dirname(sdkPath)), "dist");
const manifest = JSON.parse(readFileSync(join(dirname(sdkPath), "../package.json"), "utf8"));
assert.equal(manifest.name, "@earendil-works/pi-coding-agent");
assert.equal(manifest.version, "1.4.0", "This compatibility suite targets Pi exactly 1.4.0.");

const root = realpathSync(mkdtempSync(join(tmpdir(), "pi-notify-host-")));
const savedEnv = new Map(["HOME", "PI_CODING_AGENT_DIR", "PI_SUBAGENT_CHILD", "JITI_FS_CACHE", "PI_OFFLINE"]
	.map(key => [key, process.env[key]]));
process.env.HOME = root;
process.env.PI_CODING_AGENT_DIR = join(root, "agent");
process.env.JITI_FS_CACHE = "false";
process.env.PI_OFFLINE = "1";
delete process.env.PI_SUBAGENT_CHILD;
mkdirSync(process.env.PI_CODING_AGENT_DIR);
after(() => {
	for (const [key, value] of savedEnv) {
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
	rmSync(root, { recursive: true, force: true });
});

const hostFile = relative => new URL(relative, pathToFileURL(sdkPath));
const { loadExtensions } = await import(hostFile("core/extensions/loader.js"));
const { ExtensionRunner } = await import(hostFile("core/extensions/runner.js"));
const { SessionManager } = await import(hostFile("core/session-manager.js"));
const entry = fileURLToPath(new URL("../examples/pi-notify-extension.ts", import.meta.url));

async function harness(t, launchError) {
	const calls = [], warnings = [], errors = [];
	const marker = process.env.PI_SUBAGENT_CHILD;
	delete process.env.PI_SUBAGENT_CHILD;
	const exec = t.mock.method(childProcess, "execFile", (...args) => {
		calls.push(args);
		if (launchError) throw launchError;
	});
	const forbidden = () => assert.fail("Host notification tests must not launch a process or call a model.");
	for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFileSync", "fork"]) {
		t.mock.method(childProcess, name, forbidden);
	}
	t.mock.method(globalThis, "fetch", forbidden);
	syncBuiltinESMExports();
	t.after(() => {
		t.mock.restoreAll();
		syncBuiltinESMExports();
		if (marker === undefined) delete process.env.PI_SUBAGENT_CHILD;
		else process.env.PI_SUBAGENT_CHILD = marker;
	});
	const loaded = await loadExtensions([entry], root);
	assert.deepEqual(loaded.errors, []);
	assert.deepEqual(loaded.warnings, []);
	assert.equal(loaded.extensions.length, 1);
	assert.deepEqual([...loaded.extensions[0].handlers.keys()], ["agent_settled"]);
	assert.equal(exec.mock.callCount(), 0, "loading does not send a notification");
	const registry = new Proxy({}, { get: forbidden });
	const runner = new ExtensionRunner(loaded.extensions, loaded.runtime, root, SessionManager.inMemory(root), registry);
	runner.onError(error => errors.push(error));
	t.after(() => { runner.invalidate(); assert.deepEqual(errors, [], "Pi must not swallow handler errors"); });
	const ui = { notify: (...args) => warnings.push(args) };
	const mode = (value, hasUI = true) => runner.setUIContext(hasUI ? ui : undefined, value);
	mode("tui");
	return { runner, calls, warnings, mode,
		settle: (aborted = false) => runner.emit({ type: "agent_settled", aborted }),
		complete: (error, stderr = "") => calls.at(-1)[3](error, "", stderr),
	};
}

for (const mode of ["tui", "rpc"]) {
	test(`Pi 1.4.0 loader/runner: ${mode} launches only at settlement, without waiting for the CLI`, async t => {
		const h = await harness(t);
		h.mode(mode);
		await h.runner.emit({ type: "agent_start" });
		await h.runner.emit({ type: "agent_end", messages: [] });
		assert.equal(h.calls.length, 0);
		await h.settle(); // The callback is deliberately still pending here.
		assert.equal(h.calls.length, 1);
		assert.equal(h.calls[0][0], "pi-notify");
		assert.deepEqual(h.calls[0][1], ["--mode", "banner", "--title", `Pi · ${basename(root)}`,
			"--sound", "--bell", "--", "Ready for input"]);
		assert.deepEqual(h.calls[0][2], { timeout: 25_000, maxBuffer: 8_192, shell: false, signal: undefined });
		h.complete(null);
		assert.deepEqual(h.warnings, []);
	});
}

test("Pi 1.4.0 aborted settlements, headless modes and no-UI contexts remain silent", async t => {
	const h = await harness(t);
	await h.settle(true); // Real idle runner context has no AbortSignal.
	for (const mode of ["print", "json", "tui", "rpc"]) {
		h.mode(mode, false);
		await h.settle();
		if (mode === "print" || mode === "json") { h.mode(mode); await h.settle(); }
	}
	assert.equal(h.calls.length, 0);
	h.mode("tui");
	await h.settle();
	assert.equal(h.calls.length, 1, "headless dispatch did not disable a later main-session notification");
});

test("Pi 1.4.0 marked children stay silent without suppressing unmarked main sessions", async t => {
	const h = await harness(t);
	process.env.PI_SUBAGENT_CHILD = "1";
	for (const mode of ["tui", "rpc"]) { h.mode(mode); await h.settle(); }
	assert.equal(h.calls.length, 0);
	process.env.PI_SUBAGENT_CHILD = "0";
	await h.settle();
	assert.equal(h.calls.length, 1);
});

test("Pi 1.4.0 runner contains bounded CLI failures without retries or dialog fallback", async t => {
	const h = await harness(t);
	await h.settle();
	h.complete(Object.assign(new Error("missing"), { code: "ENOENT" }));
	assert.deepEqual(h.warnings, [["pi-notify: pi-notify was not found on PATH.", "warning"]]);
	await h.settle();
	h.complete(new Error("failed"), "\x1b\x07\nDenied " + "x".repeat(1000));
	assert.equal(h.calls.length, 2);
	assert.equal(h.warnings.length, 2);
	assert.equal(h.warnings[1][1], "warning");
	assert.ok(h.warnings[1][0].length <= 511);
	assert.doesNotMatch(h.warnings[1][0], /[\u0000-\u001f\u007f-\u009f]/);
});

test("Pi 1.4.0 synchronous launch failures do not escape the real event dispatcher", async t => {
	const h = await harness(t, new Error("Synthetic launch failure"));
	await h.settle();
	assert.deepEqual(h.warnings, [["pi-notify: Synthetic launch failure", "warning"]]);
	assert.equal(h.calls.length, 1);
});

test("Pi 1.4.0 invalidation contains late callbacks through actual guarded context getters", async t => {
	const h = await harness(t);
	await h.settle();
	h.runner.invalidate();
	assert.doesNotThrow(() => h.complete(new Error("Late CLI failure")));
	assert.deepEqual(h.warnings, []);
	assert.equal(h.calls.length, 1);
	// A new runtime registers a single fresh handler; the invalidated one cannot warn.
	await t.test("replacement runtime", async t => {
		const fresh = await harness(t);
		await fresh.settle();
		assert.equal(fresh.calls.length, 1);
		fresh.complete(null);
		assert.deepEqual(fresh.warnings, []);
	});
});
