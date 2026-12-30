import { commentModule } from "../../../../src/contracts/comment.ts";
import { decisionModule } from "../../../../src/contracts/decision.ts";
import { detailModule } from "../../../../src/contracts/detail.ts";
import { editorModule, fields, type FieldsService } from "../../../../src/contracts/editor.ts";
import { byMember, counted, listMetrics, metricsModule, recounted, type Asked, type Metric } from "../../../../src/contracts/metrics.ts";
import { projectModule } from "../../../../src/contracts/project.ts";
import { reviewModule } from "../../../../src/contracts/review.ts";
import { release } from "../../../../src/contracts/services.ts";
import { anchorModule } from "../../../../src/contracts/anchor.ts";
import { taskModule } from "../../../../src/contracts/task.ts";
import { updateSettings, contract, give, implement, offer, Orbit, Refusal, views, type Day, type Disk, type Draw, type Host as Kernel, type Json, type Module } from "../../../../src/kernel/index.ts";
import { addDays, localDay } from "../../../../src/shared/day.ts";
import { screens } from "../../../../src/ui/host.ts";
import type { Host } from "../../../../src/ui/index.ts";
import { pageHost } from "../../../ui/gallery/host.ts";
import themes from "../../../ui/host/themes.json" with { type: "json" };
import { standIn } from "../../detail/page/fields.ts";
import { answerOf, type Vault } from "./made.ts";

/** What the reviews declare, without the documents that they need. */
const reviews = contract({
  id: "reviews", name: reviewModule.name, what: reviewModule.what,
  gives: [give(counted, { id: "reviews.counted", feature: "metrics.team-facts", data: reviewModule.gives!.find(one => one.to === counted)!.data as { readonly metrics: readonly Metric[] } })],
});
const modules: readonly Module[] = [
  { of: projectModule, load: () => import("../../../../src/modules/project/index.ts") }, { of: anchorModule, load: () => import("../../../../src/modules/anchor/index.ts") }, { of: taskModule, load: () => import("../../../../src/modules/task/index.ts") }, { of: decisionModule, load: () => import("../../../../src/modules/decision/index.ts") },
  { of: commentModule, load: async () => ({ default: (await import("../../../../src/modules/comment/index.ts")).createCommentModule({ privacy: () => "shared" }) }) }, { of: reviews, load: async () => ({ default: implement(reviews, () => ({ gives: { "reviews.counted": { read: () => [] } } })) }) }, { of: metricsModule, load: () => import("../../../../src/modules/metrics/index.ts") },
  { of: detailModule, load: () => import("../../../../src/modules/detail/index.ts") }, { of: editorModule, load: () => import("../../../../src/modules/editor/index.ts") },
];
function memory(): Disk {
  const files = new Map<string, string>();
  return {
    async list(folder) { return [...files.keys()].filter(name => name.startsWith(folder)).sort(); }, async read(path) { return files.get(path); }, async write(path, text) { files.set(path, text); }, async flush() {},
    async rename(from, to) { files.set(to, files.get(from)!); files.delete(from); }, async remove(path) { files.delete(path); }, watch() {},
  };
}
const kernel = (): Kernel => ({
  disk: memory(), local: memory(),
  clock: { now: () => Date.now(), wait: (ms, signal) => new Promise(done => { const id = setTimeout(done, ms); signal.addEventListener("abort", () => { clearTimeout(id); done(); }, { once: true }); }), woke() {}, frame: () => new Promise(done => requestAnimationFrame(() => done())), idle: () => new Promise(done => setTimeout(done, 0)) },
  random: length => Array.from(crypto.getRandomValues(new Uint8Array(length)), one => "abcdefghijklmnopqrstuvwxyz0123456789"[one % 36]).join(""),
  hash: async text => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))), one => one.toString(16).padStart(2, "0")).join(""),
});

/** The page on the real kernel, with the metrics that the real modules declare. Only the numbers are made: `metrics.list` has a test of its own. */
export async function start() {
  const asked = new URLSearchParams(location.search), around = pageHost((asked.get("lang") ?? "zh") as "zh" | "en"), host: Host = around.host, theme = asked.get("theme") ?? "orbit-light";
  document.body.className = `theme-${theme.endsWith("-dark") ? "dark" : "light"} mod-macos`;
  document.body.style.cssText = Object.entries((themes as Record<string, Record<string, string>>)[theme] ?? {}).map(([key, value]) => `${key}:${value}`).join(";");
  document.body.style.setProperty("--font-text-size", `${asked.get("size") ?? "16"}px`);
  const today = localDay(Date.now()) as Day, ago = (days: number) => addDays(today, -days) as Day, place = document.querySelector<HTMLElement>("#place")!, questions: Asked[] = [], off = (asked.get("off") ?? "").split(",");
  const vaults: Readonly<Record<string, Vault>> = {
    year: { since: ago(420), history: "read" }, first: { since: today }, empty: { since: ago(420), empty: true }, half: { since: ago(20), missing: [ago(9), ago(8)] },
    old: { since: ago(200), estimated: Array.from({ length: 90 }, (_, at) => ago(290 - at)) }, failed: { since: ago(45), history: "failed" }, "no-git": { since: ago(45), history: "none" },
  };
  let vault = vaults[asked.get("vault") ?? "year"]!, broken = false, shown: AbortController | undefined, look: unknown = JSON.parse(asked.get("look") ?? "null") ?? undefined, orbit!: Orbit, asking = new Set<() => void>(), recount = () => {};
  const pressed = (event: unknown) => (event as Event | undefined)?.isTrusted ? orbit.press() : undefined;
  const show = async (input?: Json) => {
    shown?.abort();
    const { signal } = shown = new AbortController();
    place.replaceChildren();
    const code = await new Promise<Draw>((done, fail) => { const stop = orbit.me.items(views, all => { const found = all.find(one => one.id === "metrics.main"); if (found) { void (found.load() as Promise<Draw>).then(done, fail); queueMicrotask(() => stop()); } }); });
    const stay = orbit.stay(orbit.me, signal);
    const answer = (operation: unknown, input: Asked, give: (answer: unknown) => void, failed?: (why: unknown) => void) => {
      if (operation !== listMetrics) return stay.answer(operation as never, input as never, give as never, failed);
      questions.push(input);
      let open = true;
      const tell = () => { setTimeout(() => { if (open) broken ? failed?.(new Refusal("failed", "the numbers are away")) : give(answerOf(input, today, vault)); }, 4); };
      asking.add(tell);
      tell();
      return () => { open = false; asking.delete(tell); };
    };
    await code({ el: place, signal, input, look, keep: (value: Json) => { look = value; }, title() {}, close() {}, pressed, host } as never, { ...stay, answer, nameOf: (id: string) => id === "p-robin" ? "Robin" : stay.nameOf(id), on: (signal: unknown, hear: () => void) => { stay.on(signal as never, hear); if (signal === recounted) recount = hear; } } as never);
  };
  orbit = await Orbit.open(kernel(), modules.filter(one => !off.includes(one.of.id)), {
    person: "me", language: around.host.language.value, workspace: { kind: asked.has("team") ? "team" : "solo", name: "Spring guide" },
    services: [offer(release, { version: "0.1.0-dev.24" }), offer(fields, standIn as unknown as FieldsService), offer(screens, { host, here: host.home, stay: (signal: AbortSignal) => orbit.stay(orbit.me, signal), pressed, lines: () => [], open: async (_: unknown, input?: Json) => { await show(input); } } as never)],
  });
  await orbit.caughtUp();
  Object.assign(window, { statistics: {
    async allow(on: boolean) {
      orbit.setRole("maintainer");
      await orbit.me.call(updateSettings, { for: "team", set: { [byMember.id]: on } }, { press: orbit.press() });
    },
    orbit, show, questions, errors: around.errors, waiting: around.waiting, speak: around.speak, today,
    look: () => look, vault: (name: string) => { vault = vaults[name]!; for (const tell of asking) tell(); }, breaks: (on: boolean) => { broken = on; for (const tell of asking) tell(); },
    recount: () => { recount(); }, end: () => { shown?.abort(); place.replaceChildren(); },
  } });
  await show(asked.has("input") ? JSON.parse(asked.get("input")!) as Json : undefined);
}
