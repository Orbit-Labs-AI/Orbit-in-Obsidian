import type { App } from "obsidian";
import type { Banners, BannerState } from "../../contracts/services.ts";

type Note = Pick<Notification, "onclick" | "onshow" | "onerror" | "onclose" | "close">;
interface Desktop {
  host: {
    new(title: string, options: NotificationOptions): Note;
    readonly permission: NotificationPermission;
    requestPermission(): Promise<NotificationPermission>;
  };
  os: string;
  focused(): boolean;
  focus(): void;
  settings(url: string): Promise<void>;
  permission?: PermissionStatus;
}

const icon = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="31" fill="#5943bb"/><ellipse cx="32" cy="32" rx="26" ry="13" transform="rotate(-35 32 32)" fill="none" stroke="white" stroke-width="4"/><circle cx="32" cy="32" r="7" fill="white"/></svg>');

function bounded(value: string, limit: number) {
  let result = "";
  for (const point of value) {
    if (limit-- === 0) break;
    result += point;
  }
  return result.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").trim();
}

export function desktopBanners({ host, os, focused, focus, settings, permission }: Desktop): Banners {
  const url = os === "win32" ? "ms-settings:notifications" : os === "darwin" ? "x-apple.systempreferences:com.apple.Notifications-Settings.extension" : null;
  const active = new Map<string, () => void>();
  function state(): BannerState {
    return host.permission === "granted" ? "allowed" : host.permission === "default" ? "undecided" : "blocked";
  }
  return {
    os: os === "win32" ? "windows" : os === "darwin" ? "mac" : "linux",
    changed(tell, signal) { permission?.addEventListener("change", tell, { signal }); },
    get state() { return state(); },
    get inFront() { return focused(); },
    async ask() {
      if (state() === "undecided") await host.requestPermission();
      return state();
    },
    ...(url && { openSettings: () => settings(url) }),
    async show(banner, signal) {
      if (signal.aborted || state() !== "allowed") return false;
      const tag = bounded(banner.tag, 128), title = bounded(banner.title, 120) || "Orbit";
      let note: Note;
      try {
        note = new host(title, { tag, body: bounded(banner.body, 500), ...(os === "win32" && { icon }) });
      } catch {
        return false;
      }
      return new Promise<boolean>(resolve => {
        active.get(tag)?.();
        const close = () => {
          if (active.get(tag) !== close) return;
          active.delete(tag);
          signal.removeEventListener("abort", close);
          note.onclick = note.onshow = note.onclose = note.onerror = null;
          resolve(false);
          note.close();
        };
        active.set(tag, close);
        signal.addEventListener("abort", close, { once: true });
        note.onshow = () => resolve(true);
        note.onclose = note.onerror = close;
        note.onclick = () => {
          if (signal.aborted || active.get(tag) !== close) return;
          resolve(true);
          close();
          focus();
          if (!signal.aborted) banner.pressed();
        };
        if (active.size > 32) active.values().next().value?.();
      });
    },
  };
}

export async function obsidianBanners(app: App): Promise<Banners | undefined> {
  if (typeof window.Notification !== "function") return;
  const { remote, shell } = await import("electron");
  const owner = remote?.getCurrentWindow() as { isMinimized(): boolean; restore(): void; show(): void; focus(): void } | undefined;
  return desktopBanners({
    host: window.Notification, os: process.platform,
    permission: await navigator.permissions.query({ name: "notifications" }),
    focused() {
      let focused = document.hasFocus();
      if (!focused) app.workspace.iterateAllLeaves(({ view }) => { if (view.containerEl.ownerDocument.hasFocus()) focused = true; });
      return focused;
    },
    focus() {
      if (owner?.isMinimized()) owner.restore();
      owner?.show();
      if (owner) owner.focus();
      else window.focus();
    },
    settings: url => shell.openExternal(url),
  });
}
