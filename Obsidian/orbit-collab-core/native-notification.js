// Generated from Pi/pi-notify/shared/notification.js. Do not edit.
"use strict";

const LIMITS = Object.freeze({ title: 120, body: 500, tag: 128, active: 32 });
const TEXT_KEYS = Object.freeze(["title", "body", "tag"]);
const HANDLERS = Object.freeze(["onclick", "onerror", "onclose"]);
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/g;
const MSG = Object.freeze({
  disposed: "The notifier has been disposed.",
  unsupported: "The host does not provide the public Web Notification API.",
  "permission-denied": "Notifications are denied; check the host app and OS notification settings.",
  "permission-default": "Notification permission has not been granted; request it from a user gesture.",
  invalid: "Notification text must be strings and onClick must be a function.",
  perm: "Could not request notification permission.",
  close: "Could not close the host notification.",
  click: "The notification click callback failed.",
  host: "The notification host reported an error; check app and OS notification settings.",
  create: "Could not create the host notification; check app and OS notification settings.",
});

function boundedText(value, limit) {
  let out = "", count = 0;
  for (const ch of value) {
    if (count++ === limit) break;
    out += ch;
  }
  return out.replace(CONTROL_CHARS, " ").trim();
}

function createNotifier({ Notification: Host, onError, focusWindow } = {}) {
  let disposed = false;
  const active = new Set();
  const fail = (status, key = status) => {
    const res = { ok: false, status, message: MSG[key] };
    if (!disposed && typeof onError === "function") {
      try { Promise.resolve(onError(res)).catch(() => {}); } catch {}
    }
    return res;
  };
  const permOf = p => p === "granted" ? { ok: true, status: "granted" }
    : p === "denied" || p === "default" ? fail(`permission-${p}`) : fail("unsupported");

  async function requestPermission() {
    if (disposed) return fail("disposed");
    if (typeof Host !== "function") return fail("unsupported");
    try {
      let perm = Host.permission;
      if (perm === "default") {
        if (typeof Host.requestPermission !== "function") return fail("unsupported");
        perm = await Host.requestPermission();
      }
      return disposed ? fail("disposed") : permOf(perm);
    } catch {
      return fail(disposed ? "disposed" : "error", "perm");
    }
  }

  function notify(input = {}) {
    if (disposed) return fail("disposed");
    if (!input || typeof input !== "object"
      || TEXT_KEYS.some(k => input[k] !== undefined && typeof input[k] !== "string")
      || (input.onClick !== undefined && typeof input.onClick !== "function")) {
      return fail("invalid");
    }
    if (typeof Host !== "function") return fail("unsupported");
    let release;
    try {
      if (Host.permission !== "granted") return permOf(Host.permission);
      const title = boundedText(input.title ?? "Notification", LIMITS.title) || "Notification";
      const body = boundedText(input.body ?? "", LIMITS.body);
      const tag = boundedText(input.tag ?? "", LIMITS.tag);
      const note = new Host(title, { body, ...(tag ? { tag } : {}) });
      let onClick = input.onClick, live = true;
      const cleanup = (close = false) => {
        if (!live) return;
        live = false;
        active.delete(cleanup);
        onClick = undefined;
        for (const k of HANDLERS) { try { note[k] = null; } catch {} }
        if (close) { try { note.close(); } catch { fail("error", "close"); } }
      };
      release = cleanup;
      active.add(cleanup);
      note.onclick = () => {
        if (!live || disposed) return;
        const cb = onClick;
        cleanup(true);
        try { typeof focusWindow === "function" ? focusWindow() : globalThis.window?.focus?.(); } catch {}
        if (!cb || disposed) return;
        try { Promise.resolve(cb()).catch(() => fail("error", "click")); } catch { fail("error", "click"); }
      };
      note.onerror = () => { if (live && !disposed) { cleanup(true); fail("error", "host"); } };
      note.onclose = () => cleanup();
      if (active.size > LIMITS.active) active.values().next().value?.(true);
      return { ok: true, status: "submitted", close: () => cleanup(true) };
    } catch {
      release?.(true);
      return fail("error", "create");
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
