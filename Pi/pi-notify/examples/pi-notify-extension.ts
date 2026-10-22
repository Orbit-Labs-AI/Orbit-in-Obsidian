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

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { execFile } from "node:child_process";
import { basename } from "node:path";

export default function (pi: ExtensionAPI) {
	// `agent_end` fires after each low-level run; Pi may still retry, compact,
	// or continue with queued follow-ups. Notify only after the full run settles.
	pi.on("agent_settled", async (event, ctx) => {
		// Headless children can share the parent's process without a child marker.
		const signal = ctx.signal;
		if (event.aborted || signal?.aborted || !ctx.hasUI ||
			ctx.mode === "print" || ctx.mode === "json" || process.env.PI_SUBAGENT_CHILD === "1") return;
		const folder = basename(ctx.cwd) || ctx.cwd;
		const warn = (detail: string) => {
			if (signal?.aborted) return;
			const safeDetail = detail.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").trim().slice(0, 500);
			// This is a Pi UI warning, not a desktop notification or modal fallback.
			try {
				ctx.ui.notify(`pi-notify: ${safeDetail}`, "warning");
			} catch { /* The Pi UI may have shut down while the command was exiting. */ }
		};
		try {
			execFile("pi-notify", [
				"--mode", "banner", "--title", `Pi · ${folder}`, "--sound", "--bell", "--", "Ready for input",
			], { timeout: 25_000, maxBuffer: 8_192, shell: false, signal }, (error, _stdout, stderr) => {
				if (!error) return;
				warn(stderr || (error.code === "ENOENT" ? "pi-notify was not found on PATH." : error.message));
			});
		} catch (error) {
			warn(error instanceof Error ? error.message : "Could not start the banner request.");
		}
	});
}
