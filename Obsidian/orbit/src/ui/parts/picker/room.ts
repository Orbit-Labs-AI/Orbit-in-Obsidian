import type { Host } from "../../host.ts";
import { roomOf, watchRoom } from "../../layers.ts";

export function watchPickerRoom(host: Host, signal: AbortSignal): void {
  if (signal.aborted || host.hands.peek().form === "computer") return;
  const win = host.home.win.peek(), { style } = win.document.body, life = host.life.child();
  const sync = () => {
    const { top, height } = roomOf(win, true);
    style.setProperty("--orbit-picker-bottom", `${Math.max(0, win.innerHeight - top - height)}px`);
    style.setProperty("--orbit-picker-height", `${height}px`);
  };
  life.on(signal, "abort", () => life.end());
  life.own(() => {
    style.removeProperty("--orbit-picker-bottom");
    style.removeProperty("--orbit-picker-height");
  });
  sync();
  watchRoom(win, life, sync, true);
}
