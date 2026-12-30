import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { commentModule, commentSideView, createComment, replyTo, type CommentKey, type ThreadKey } from "../../../src/contracts/comment.ts";
import { ensureFile, type FileKey } from "../../../src/contracts/document.ts";
import type { ComposerOptions, FieldsService } from "../../../src/contracts/editor.ts";
import { privateFolder } from "../../../src/contracts/guard.ts";
import { identityReads, type IdentityReads } from "../../../src/contracts/identity.ts";
import { contract, give, implement, updateSettings, views, type Draw, type Json, type Module, type Operation, type Screen, type Stay } from "../../../src/kernel/index.ts";
import { createCommentModule } from "../../../src/modules/comment/index.ts";
import { proofStandIn } from "../../../src/shared/record-proof.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { domHost } from "../../ui/dom-host.ts";
import { anchorStand } from "./anchor-stand.ts";
import { createHarness, WiredDevice, type HarnessOptions } from "./wired.ts";

export const A = "Notes/Harbour.md", B = "Notes/Tide.md", C = "Notes/Quay.md";
export const TEXTS = { [A]: "# Harbour\n\nThe fee is 40 crowns.\n", [B]: "# Tide\n\nHigh water at six.\n", [C]: "# Quay\n\nNobody has said anything here.\n" };

const harbour = { kind: "team", name: "Harbour Team" } as const;
const whoIsWho = contract({ id: "who-is-who", gives: [give(identityReads, { id: "who-is-who.reads", feature: "identity.me", data: {} })] });
const reads: Pick<IdentityReads, "byline" | "mine" | "localAgents" | "places" | "author" | "proof"> = {
  byline: ({ by }) => ({ you: by?.person === "me", name: by?.person === "lin" ? "Lin Qiao" : "Me", person: by?.person ?? null, agent: null, sure: "known" }),
  author: ({ by }) => by?.person ?? null,
  mine: () => ["me"], localAgents: () => [], places: () => [],
  proof: proofStandIn("proven"),
};
/** A team of two, in which this person knows Lin. */
export const TEAM: HarnessOptions = {
  workspace: harbour, withGuard: true,
  extra: [{ of: whoIsWho, load: async () => ({ default: implement(whoIsWho, () => ({ gives: { "who-is-who.reads": reads as IdentityReads } })) }) }],
};

interface Box { readonly area: HTMLTextAreaElement; readonly options: ComposerOptions; focused: number; ended: boolean }

function boxes() {
  const all: Box[] = [];
  const fields = (() => ({
    field: () => { throw new Error("no field here"); },
    text: () => { throw new Error("no text here"); },
    show: (el: HTMLElement, { text }: { readonly text: string }) => { el.textContent = text; return { unload() {}, async update() {} }; },
    composer: (el: HTMLElement, options: ComposerOptions) => {
      const area = el.ownerDocument.createElement("textarea"), send = el.ownerDocument.createElement("button"), box: Box = { area, options, focused: 0, ended: false };
      send.textContent = options.sendLabel ?? "";
      el.append(area, send);
      all.push(box);
      return { el, field: { focus: () => { box.focused += 1; area.focus(); } }, get state() { return area.value ? "draft" : "empty"; }, unload: () => { box.ended = true; } };
    },
  })) as unknown as FieldsService;
  return { fields, all, get here() { return all.filter(({ area }) => area.isConnected); } };
}

/** The sign that stands beside who and when, once somebody has given this reaction. */
export function reactionSign(root: ParentNode, name: string): HTMLButtonElement | undefined {
  return [...root.querySelectorAll<HTMLButtonElement>(".orbit-thread-entry-head .orbit-thread-reaction")].find(one => {
    const id = one.getAttribute("aria-labelledby");
    return id && one.ownerDocument.getElementById(id)?.textContent === name;
  });
}

/** Given, it is a sign in the head of the entry; until then it is one of the entry's quiet acts. */
export function reactionButton(root: ParentNode, name: string): HTMLButtonElement {
  const button = reactionSign(root, name) ?? [...root.querySelectorAll<HTMLButtonElement>(".orbit-thread-entry-quiet button")]
    .find(one => one.getAttribute("aria-label") === name || one.textContent?.trim() === name);
  assert.ok(button, name);
  return button;
}

/** The sidebar on the wired module, with three notes and no boxes but these. */
export async function side(t: TestContext, options: HarnessOptions = {}) {
  const dom = domHost(), write = boxes(), watched = new Map<Element, (seen: boolean) => void>();
  (dom.win as unknown as Record<string, unknown>)["IntersectionObserver"] = class {
    readonly #tell: (entries: readonly { readonly isIntersecting: boolean }[]) => void;
    constructor(tell: (entries: readonly { readonly isIntersecting: boolean }[]) => void) { this.#tell = tell; }
    observe(element: Element) { watched.set(element, seen => this.#tell([{ isIntersecting: seen }])); this.#tell([{ isIntersecting: true }]); }
    disconnect() {}
  };
  const h = await createHarness({ seed: 71, withAnchors: true, texts: TEXTS, ...options, drawnIn: { host: dom.host, fields: write.fields } });
  for (const [path, text] of Object.entries(TEXTS)) h.services.files.put(path, text);
  h.services.files.flush();
  await h.open();
  const { me } = h.device.orbit, ending = new AbortController();
  t.after(async () => { ending.abort(); await h.dispose(); dom.dispose(); assert.deepEqual(dom.errors.map(String), []); });
  const settle = async () => { for (let i = 0; i < 8; i += 1) { await h.world.run(); dom.flushFrames(); await new Promise(done => setImmediate(done)); } };
  const keyOf = async (path: string): Promise<FileKey> => (await h.world.finish(me.call(ensureFile, { path }))).out.file;
  let draw: Draw | undefined;
  h.device.orbit.stay(me, ending.signal).items(views, items => { const found = items.find(({ id }) => id === commentSideView.id); void found?.load().then(code => { draw = code; }); });
  await settle();
  const open = async (look?: Json) => {
    const el = dom.win.document.createElement("div"), closing = new AbortController(), kept: Json[] = [], stay = h.device.orbit.stay(me, closing.signal) as Stay;
    dom.win.document.body.append(el);
    el.getBoundingClientRect = () => ({ width: 300, height: 800, top: 0, left: 800, right: 1100, bottom: 800, x: 800, y: 0, toJSON() {} });
    const screen: Screen = { el, signal: closing.signal, input: undefined, host: dom.host, title() {}, close() { throw new Error("the sidebar never closes itself"); }, pressed: () => h.device.orbit.press(), ...look !== undefined && { look }, keep: next => { kept.push(next); } };
    await draw!(screen, stay);
    await settle();
    const all = (selector: string) => [...el.querySelectorAll<HTMLElement>(selector)];
    return {
      el, kept, all,
      text: () => el.textContent ?? "",
      title: () => el.querySelector(".orbit-page-title")?.textContent ?? "",
      rows: () => all("[data-id^='thread:']").map(row => row.dataset["id"] as ThreadKey),
      row: (thread: ThreadKey) => el.querySelector<HTMLElement>(`[data-id="${thread}"]`)!,
      entries: () => all("[data-entry]").map(entry => entry.dataset["entry"] as CommentKey),
      seen: (now: boolean) => { watched.get(el)?.(now); },
      async openFoot() {
        const foot = el.querySelector<HTMLElement>(".orbit-thread-foot-extra")!;
        const button = [...foot.querySelectorAll<HTMLElement>("button")].find(one => ["More", "更多", "More actions", "更多操作"].includes(one.textContent?.trim() ?? "") || (one.getAttribute("aria-label") ?? "").startsWith("More") || (one.getAttribute("aria-label") ?? "").startsWith("更多"));
        assert.ok(button, "foot More button exists");
        button.click();
        await settle();
      },
      async back() {
        await this.openFoot();
        const item = [...el.ownerDocument.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(one => ["All threads", "全部讨论"].includes(one.textContent?.trim() ?? ""));
        assert.ok(item, "All threads stands in the foot menu");
        item.click();
        await settle();
      },
      async press(label: string) {
        const menuItems = [...el.ownerDocument.querySelectorAll<HTMLElement>('[role="menuitem"]')];
        const button = [...all("button, [role='button'], a"), ...menuItems].find(one => [one.textContent?.trim(), one.getAttribute("aria-label")].includes(label));
        assert.ok(button, `no "${label}" in: ${el.textContent}`);
        button.click();
        await settle();
      },
      async type(selector: string, text: string) {
        const input = el.querySelector<HTMLInputElement>(selector)!;
        input.value = text;
        input.dispatchEvent(new dom.win.Event("input", { bubbles: true }));
        await settle();
      },
      async key(at: HTMLElement, key: string) { at.dispatchEvent(new dom.win.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); await settle(); },
      async close() { closing.abort(); el.remove(); await settle(); },
    };
  };
  const say = async (on: FileKey, ...said: readonly string[]) => {
    const { thread } = (await h.world.finish(me.call(createComment, { on: { item: on }, text: said[0]! }))).out;
    for (const text of said.slice(1)) await h.world.finish(me.call(replyTo, { thread, text }));
    await settle();
    return thread;
  };
  /** The team says which folder is private; before that nothing of it is shared. */
  const share = async (folder: string | null) => {
    const before = me.role();
    h.device.orbit.setRole("maintainer");
    try { await h.world.finish(me.call(updateSettings, { for: "team", set: { [privateFolder.id]: folder } })); }
    finally { h.device.orbit.setRole(before); }
    await settle();
  };
  /** Lin's device. What either of them does is with the other after they have met. */
  const lin = async () => {
    const hers: Module = { of: commentModule, load: async () => ({ default: createCommentModule({ privacy: () => "shared" }) }) }, modules = [hers, anchorStand];
    const hub = new Hub(h.world), device = new WiredDevice(h.world, modules, "lin", () => ({ workspace: harbour }));
    await device.open();
    for (const { of } of modules) await h.world.finish(device.orbit.part(of.id).start());
    t.after(() => device.close());
    return {
      call: async <I, O>(operation: Operation<I, O, any>, input: I) => (await h.world.finish(device.orbit.me.call(operation, input))).out,
      async meet() {
        for (const one of [device, h.device, device, h.device]) await h.world.finish(hub.meet(one, "git"));
        await settle();
      },
    };
  };
  return { ...h, me, dom, write, settle, keyOf, open, say, share, lin, go: async (path: string | null) => { h.activeNote.value = path === null ? null : { path, selected: false }; await settle(); } };
}
