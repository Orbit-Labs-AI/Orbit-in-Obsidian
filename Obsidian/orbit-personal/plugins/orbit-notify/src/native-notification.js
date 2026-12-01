// Generated from Pi/pi-notify/shared/notification.js. Do not edit.
"use strict";

const LIMITS = Object.freeze({ title: 120, body: 500, tag: 128, active: 32 });

function boundedText(value, limit) {
	let text = "";
	let count = 0;
	for (const character of value) {
		if (count++ === limit) break;
		text += /[\u0000-\u001f\u007f-\u009f]/.test(character) ? " " : character;
	}
	return text.trim();
}

function createNotifier({ Notification: HostNotification, onError } = {}) {
	let disposed = false;
	const active = new Set();

	function failure(status, message) {
		const result = { ok: (false), status, message };
		if (!disposed && typeof onError === "function") {
			try {
				Promise.resolve(onError(result)).catch(() => {});
			} catch {}
		}
		return result;
	}

	function unavailable() {
		return failure("unsupported", "The host does not provide the public Web Notification API.");
	}

	function permissionResult(permission) {
		if (permission === "granted") return { ok: true, status: "granted" };
		if (permission === "denied") {
			return failure("permission-denied", "Notifications are denied; check the host app and OS notification settings.");
		}
		if (permission === "default") {
			return failure("permission-default", "Notification permission has not been granted; request it from a user gesture.");
		}
		return unavailable();
	}

	async function requestPermission() {
		if (disposed) return failure("disposed", "The notifier has been disposed.");
		if (typeof HostNotification !== "function") return unavailable();
		try {
			let permission = HostNotification.permission;
			if (permission === "default") {
				if (typeof HostNotification.requestPermission !== "function") return unavailable();
				permission = await HostNotification.requestPermission();
			}
			if (disposed) return failure("disposed", "The notifier has been disposed.");
			return permissionResult(permission);
		} catch {
			return failure(disposed ? "disposed" : "error", "Could not request notification permission.");
		}
	}

	function notify(input = {}) {
		if (disposed) return failure("disposed", "The notifier has been disposed.");
		if (!input || typeof input !== "object" ||
			(["title", "body", "tag"]).some((key) => input[key] !== undefined && typeof input[key] !== "string") ||
			(input.onClick !== undefined && typeof input.onClick !== "function")) {
			return failure("invalid", "Notification text must be strings and onClick must be a function.");
		}
		if (typeof HostNotification !== "function") return unavailable();
		let release;
		try {
			const permission = HostNotification.permission;
			if (permission !== "granted") return permissionResult(permission);
			const title = boundedText(input.title ?? "Notification", LIMITS.title) || "Notification";
			const body = boundedText(input.body ?? "", LIMITS.body);
			const tag = boundedText(input.tag ?? "", LIMITS.tag);
			const notification = new HostNotification(title, { body, ...(tag ? { tag } : {}) });
			let onClick = input.onClick;
			let live = true;
			const cleanup = (close = false) => {
				if (!live) return;
				live = false;
				active.delete(cleanup);
				onClick = undefined;
				for (const key of (["onclick", "onerror", "onclose"])) {
					try { notification[key] = null; } catch {}
				}
				if (close) {
					try { notification.close(); } catch { failure("error", "Could not close the host notification."); }
				}
			};
			release = cleanup;
			active.add(cleanup);
			notification.onclick = () => {
				if (!live || disposed) return;
				const callback = onClick;
				cleanup(true);
				if (!callback || disposed) return;
				try {
					Promise.resolve(callback()).catch(() => failure("error", "The notification click callback failed."));
				} catch {
					failure("error", "The notification click callback failed.");
				}
			};
			notification.onerror = () => {
				if (!live || disposed) return;
				cleanup(true);
				failure("error", "The notification host reported an error; check app and OS notification settings.");
			};
			notification.onclose = () => cleanup();
			if (active.size > LIMITS.active) active.values().next().value?.(true);
			return { ok: true, status: "submitted", close: () => cleanup(true) };
		} catch {
			release?.(true);
			return failure("error", "Could not create the host notification; check app and OS notification settings.");
		}
	}

	function dispose() {
		if (disposed) return;
		disposed = true;
		for (const release of active) release(true);
		active.clear();
	}

	return { notify, requestPermission, dispose };
}

module.exports = { createNotifier, LIMITS };
