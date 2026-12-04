// Generated from Pi/pi-notify/shared/notification.js. Do not edit.
"use strict";

const LIMITS = Object.freeze({ title: 120, body: 500, tag: 128, active: 32 });
const TEXT_KEYS = Object.freeze(["title", "body", "tag"]);
const HANDLERS = Object.freeze(["onclick", "onerror", "onclose"]);
const CONTROL_CHAR = /[\u0000-\u001f\u007f-\u009f]/;

function boundedText(value, limit) {
  let out = "", count = 0;
  for (const ch of value) {
    if (count++ === limit) break;
    out += CONTROL_CHAR.test(ch) ? " " : ch;
  }
  return out.trim();
}

function createNotifier({ Notification: HostNotification, onError, focusWindow } = {}) {
  let disposed = false;
  const active = new Set();
  const fail = (status, message) => {
    const res = { ok: false, status, message };
    if (!disposed && typeof onError === "function") {
      try { Promise.resolve(onError(res)).catch(() => {}); } catch {}
    }
    return res;
  };
  const unavailable = () => fail("unsupported", "The host does not provide the public Web Notification API.");
  const permOf = p => p === "granted" ? { ok: true, status: "granted" }
    : p === "denied" ? fail("permission-denied", "Notifications are denied; check the host app and OS notification settings.")
    : p === "default" ? fail("permission-default", "Notification permission has not been granted; request it from a user gesture.")
    : unavailable();
  const focusHost = () => {
    try {
      if (typeof focusWindow === "function") focusWindow();
      else globalThis.window?.focus?.();
    } catch {}
  };

  async function requestPermission() {
    if (disposed) return fail("disposed", "The notifier has been disposed.");
    if (typeof HostNotification !== "function") return unavailable();
    try {
      let perm = HostNotification.permission;
      if (perm === "default") {
        if (typeof HostNotification.requestPermission !== "function") return unavailable();
        perm = await HostNotification.requestPermission();
      }
      return disposed ? fail("disposed", "The notifier has been disposed.") : permOf(perm);
    } catch {
      return fail(disposed ? "disposed" : "error", "Could not request notification permission.");
    }
  }

  function notify(input = {}) {
    if (disposed) return fail("disposed", "The notifier has been disposed.");
    if (!input || typeof input !== "object"
      || TEXT_KEYS.some(k => input[k] !== undefined && typeof input[k] !== "string")
      || (input.onClick !== undefined && typeof input.onClick !== "function")) {
      return fail("invalid", "Notification text must be strings and onClick must be a function.");
    }
    if (typeof HostNotification !== "function") return unavailable();
    let release;
    try {
      if (HostNotification.permission !== "granted") return permOf(HostNotification.permission);
      const title = boundedText(input.title ?? "Notification", LIMITS.title) || "Notification";
      const body = boundedText(input.body ?? "", LIMITS.body);
      const tag = boundedText(input.tag ?? "", LIMITS.tag);
      const note = new HostNotification(title, { body, ...(tag ? { tag } : {}) });
      let onClick = input.onClick, live = true;
      const cleanup = (close = false) => {
        if (!live) return;
        live = false;
        active.delete(cleanup);
        onClick = undefined;
        for (const k of HANDLERS) { try { note[k] = null; } catch {} }
        if (close) { try { note.close(); } catch { fail("error", "Could not close the host notification."); } }
      };
      release = cleanup;
      active.add(cleanup);
      note.onclick = () => {
        if (!live || disposed) return;
        const cb = onClick;
        cleanup(true);
        focusHost();
        if (!cb || disposed) return;
        try { Promise.resolve(cb()).catch(() => fail("error", "The notification click callback failed.")); }
        catch { fail("error", "The notification click callback failed."); }
      };
      note.onerror = () => {
        if (!live || disposed) return;
        cleanup(true);
        fail("error", "The notification host reported an error; check app and OS notification settings.");
      };
      note.onclose = () => cleanup();
      if (active.size > LIMITS.active) active.values().next().value?.(true);
      return { ok: true, status: "submitted", close: () => cleanup(true) };
    } catch {
      release?.(true);
      return fail("error", "Could not create the host notification; check app and OS notification settings.");
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const rel of active) rel(true);
    active.clear();
  }

  return { notify, requestPermission, dispose };
}

module.exports = { createNotifier, LIMITS };
