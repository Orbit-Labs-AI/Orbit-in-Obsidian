// Package version helper for @orbit-labs-ai/pi-antigravity.
// Reads ../package.json once per process so MCP server metadata and /agy doctor
// always match the shipped package manifest without hardcoded drift.

import fs from "node:fs";

const FALLBACK_VERSION = "0.0.1";
let cachedVersion: string | undefined;

export function getPackageVersion(): string {
	if (cachedVersion !== undefined) return cachedVersion;
	try {
		const pkgUrl = new URL("../package.json", import.meta.url);
		const parsed: unknown = JSON.parse(fs.readFileSync(pkgUrl, "utf8"));
		if (
			typeof parsed === "object" &&
			parsed !== null &&
			"version" in parsed &&
			typeof (parsed as { version?: unknown }).version === "string"
		) {
			const version = (parsed as { version: string }).version.trim();
			if (version.length > 0) {
				cachedVersion = version;
				return cachedVersion;
			}
		}
	} catch {
		/* fall through to static fallback */
	}
	cachedVersion = FALLBACK_VERSION;
	return cachedVersion;
}
