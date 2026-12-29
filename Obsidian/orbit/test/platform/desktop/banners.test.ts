import assert from "node:assert/strict";
import { test } from "node:test";
import { desktopBanners } from "../../../src/platform/desktop/banners.ts";

function desk(os = "win32") {
  const events: string[] = [], live: Note[] = [], life = new AbortController();
  class Note {
    static permission: NotificationPermission = "granted";
    static async requestPermission() { events.push("ask"); return Note.permission = "granted" as const; }
    onclick: (() => void) | null = null;
    onclose: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onshow: (() => void) | null = null;
    closed = false;
    title: string;
    options: NotificationOptions;
    constructor(title: string, options: NotificationOptions) {
      this.title = title;
      this.options = options;
      live.push(this);
      queueMicrotask(() => this.onshow?.());
    }
    close() { this.closed = true; }
  }
  const windows = [false, false];
  const service = desktopBanners({
    host: Note, os, focused: () => windows.some(Boolean), focus: () => events.push("vault"),
    settings: async url => { events.push(url); },
  });
  const show = (tag = "a") => service.show({ title: "Orbit\n" + "💬".repeat(180), body: "\t" + "b".repeat(600), tag, pressed: () => events.push("pressed") }, life.signal);
  return { service, windows, events, live, Note, life, show };
}

test("a pop-out counts as in front; a Windows press focuses this vault once, before opening", { tags: ["notify.native-open-focus"] }, async () => {
  const { service, windows, events, live, show } = desk();
  assert.equal(service.inFront, false);
  windows[1] = true;
  assert.equal(service.inFront, true);
  assert.equal(await show("t".repeat(150)), true);
  const { title, options, onclick } = live[0]!;
  assert.match(title, /^Orbit /);
  assert.ok(options.icon);
  assert.deepEqual([[...title].length, options.body?.length, options.tag?.length], [120, 499, 128]);
  onclick!();
  onclick!();
  assert.deepEqual(events, ["vault", "pressed"]);
  assert.ok(live[0]!.closed);
});

test("same tag replaces, at most 32 stay open, stale callbacks and an aborted vault do nothing", { tags: ["notify.native-open-focus"] }, async () => {
  const { life, events, live, show } = desk();
  await show();
  const click = live[0]!.onclick!;
  await show();
  assert.ok(live[0]!.closed);
  for (let n = 0; n < 32; n++) await show(String(n));
  assert.equal(live.filter(one => !one.closed).length, 32);
  assert.ok(live[1]!.closed);
  life.abort();
  click();
  assert.ok(live.every(one => one.closed && !one.onclick));
  assert.equal(await show(), false);
  assert.deepEqual(events, []);
});

test("no permission request without a gesture; a native error before acceptance refuses the banner", { tags: ["notify.enable-native", "notify.retry-native"] }, async () => {
  const { service, events, Note, live, show } = desk();
  Note.permission = "denied";
  assert.equal(service.state, "blocked");
  assert.equal(await show(), false);
  Note.permission = "default";
  assert.equal(service.state, "undecided");
  assert.equal(await show(), false);
  assert.deepEqual(events, []);
  assert.equal(await service.ask(), "allowed");
  const result = show();
  live[0]!.onerror!();
  assert.equal(await result, false);
  assert.ok(live[0]!.closed);
  await service.openSettings!();
  assert.deepEqual(events, ["ask", "ms-settings:notifications"]);
  const mac = desk("darwin");
  await mac.service.openSettings!();
  assert.match(mac.events[0]!, /^x-apple.systempreferences:/);
  assert.equal(desk("linux").service.openSettings, undefined);
});
