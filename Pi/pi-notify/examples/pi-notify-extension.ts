/**
 * Pi extension: notify with pi-notify when a run settles.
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
		if (event.aborted || !ctx.hasUI || process.env.PI_SUBAGENT_CHILD === "1") return;
		const folder = basename(ctx.cwd) || ctx.cwd;
		execFile("pi-notify", ["Ready for input", "--title", `Pi · ${folder}`, "--sound", "--bell"], () => {});
	});
}
