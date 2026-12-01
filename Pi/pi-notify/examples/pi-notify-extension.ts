/**
 * Pi extension: request a Notification Center banner when a run settles.
 * macOS controls display; never fall back to a centered dialog.
 *
 * The notification names the session's working directory, so with several
 * Pi windows you can tell which one is waiting for you. Headless runs and
 * marked subagents stay silent. Runs aborted with Escape do not notify —
 * you are already looking at them.
 *
 * Install:
 *   1. Make pi-notify available, e.g. `ln -s "$PWD/pi_notify.py" /usr/local/bin/pi-notify`
 *      (see Pi/pi-notify/README.md)
 *   2. Copy this file to ~/.pi/agent/extensions/notify.ts and restart Pi.
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { execFile } from "node:child_process";
import { basename } from "node:path";

function warn(ctx: ExtensionContext, signal: AbortSignal | undefined, detail: string) {
	if (signal?.aborted) { return; }
	const safeDetail = detail.replace(/\p{Cc}/gu, " ").trim().slice(0, 500);
	try {
		ctx.ui.notify(`pi-notify: ${safeDetail}`, "warning");
	} catch { /* The Pi UI may have shut down while the command was exiting. */ }
}

function requestBanner(ctx: ExtensionContext, signal: AbortSignal | undefined) {
	const folder = basename(ctx.cwd) || ctx.cwd;
	try {
		execFile("pi-notify", [
			"--mode", "banner", "--title", `Pi · ${folder}`, "--sound", "--bell", "--", "Ready for input",
		], { timeout: 25_000, maxBuffer: 8_192, shell: false, signal }, (error, _stdout, stderr) => {
			if (!error) { return; }
			const fallback = error.code === "ENOENT" ? "pi-notify was not found on PATH." : error.message;
			warn(ctx, signal, stderr || fallback);
		});
	} catch (error) {
		warn(ctx, signal, error instanceof Error ? error.message : "Could not start the banner request.");
	}
}

export default function (pi: ExtensionAPI) {
	// Wait for settlement rather than a low-level agent_end, which can still be retried.
	pi.on("agent_settled", (event, ctx) => {
		const signal = ctx.signal;
		const interactive = ctx.hasUI && ctx.mode !== "print" && ctx.mode !== "json";
		if (interactive && !event.aborted && !signal?.aborted && process.env.PI_SUBAGENT_CHILD !== "1") {
			requestBanner(ctx, signal);
		}
		// Resolve settlement immediately; the CLI callback handles any later failure.
		return Promise.resolve();
	});
}
