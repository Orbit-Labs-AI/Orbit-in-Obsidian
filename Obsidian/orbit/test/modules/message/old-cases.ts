import type { Aside, OldFile, OldMessage } from "../../../src/modules/message/old-format.ts";

export interface OldCase { readonly name: string; readonly files: readonly OldFile[]; readonly messages: readonly { readonly [K in keyof OldMessage]?: unknown }[]; readonly aside?: readonly Aside[] }

const id = (n: number) => `94000000-0000-4000-8000-${String(n).padStart(12, "0")}`, at = "2026-09-10T09:00:00.000Z", key = (n: number) => `message:${id(n)}`;
const pathOf = (kind: "notice" | "address", n: number, month = "2026-09") => `Collaboration/records/${kind === "notice" ? "notices" : "notice-addresses"}/${month}/${id(n)}.json`;
const file = (kind: "notice" | "address", n: number, value: object | string | null, month?: string): OldFile => ({ kind, path: pathOf(kind, n, month), text: typeof value === "object" && value !== null ? `${JSON.stringify(value, null, 2)}\n` : value });
const lite = { harness: "Orbit Agent", model: "Synthetic-Lite" }, byAgent = { authors: ["agent", "linwei"], agent: { harness: "Orbit Agent", model: "Synthetic-Pro" } };
const says = (n: number, over: object = {}) => ({ schema: 1, id: id(n), at, by: "linwei", authors: ["linwei"], to: ["chenmo"], body: "看一下", ...over });
const names = (n: number, to: readonly object[], over: object = {}) => ({ schema: 1, id: id(n), at, by: "linwei", to, ...over });
const message = (n: number, over: object = {}, month?: string) => file("notice", n, says(n, over), month), address = (n: number, to: readonly object[], over: object = {}, month?: string) => file("address", n, names(n, to, over), month);
const open = (...logins: string[]) => ({ is: "open", logins }), known = (...all: object[]) => ({ is: "known", names: all }), chen = { login: "chenmo", agent: null }, itsLite = { login: "chenmo", agent: { program: "Orbit Agent", model: "Synthetic-Lite" } };
const reports = (all: readonly unknown[]): OldFile => ({ kind: "reports", path: ".obsidian/plugins/orbit-notify/delivery/22222222-2222-4222-8222-000000000001.json", text: JSON.stringify({ notices: all, receipts: {} }) });
const one = (n: number, over: object = {}) => ({ id: n.toString(16).padStart(64, "0"), at: 1_789_286_400_000 + n, summary: "完成了学习计划锚点校验", paths: ["Docs/学习计划.md"], tasks: ["80000000-0000-4000-8000-000000000001"], ...over });
const itsPath = reports([]).path, addressAt = pathOf("address", 1), addressLater = pathOf("address", 1, "2026-10");

export const cases: readonly OldCase[] = [
  { name: "a person wrote to a person, or only to an agent of his: dev.23 wrote the same bytes, so nobody can say", files: [message(1, { to: ["mayabrooks", "chenmo"], title: "季度方案" })],
    messages: [{ key: key(1), by: { person: "gh-linwei" }, at, until: "2026-10-10T09:00:00.000Z", title: "季度方案", text: "看一下", to: open("mayabrooks", "chenmo"), with: [], files: [pathOf("notice", 1)] }] },
  { name: "core-06: an agent wrote it and its address file isn't here", files: [message(1, byAgent)], messages: [{ key: key(1), by: { person: "gh-linwei", agent: { id: "old:Orbit Agent", model: "Synthetic-Pro" } }, text: "看一下", to: open("chenmo") }] },
  { name: "core-06, when the address file arrives: the same key, exactly that agent, its label letter for letter", files: [message(1, byAgent), address(1, [{ login: "chenmo", agent: lite }])],
    messages: [{ key: key(1), to: known(itsLite), files: [pathOf("notice", 1), addressAt] }] },
  { name: "a person's notice with an address file that names him: the proven way", files: [message(1), address(1, [{ login: "chenmo" }, { login: "chenmo", agent: "*" }])], messages: [{ to: known(chen, { login: "chenmo", agent: "all" }) }] },
  { name: "everybody, and one program of everybody", files: [message(1, { to: ["*"] }), message(2, { to: ["*"] }), address(2, [{ login: "*", agent: { harness: "Codex", model: "GPT-6" } }])],
    messages: [{ key: key(1), to: open("*") }, { key: key(2), to: known({ login: "*", agent: { program: "Codex", model: "GPT-6" } }) }] },
  { name: "the same file twice, and the same address in two folders, say one thing once", files: [message(1), message(1), address(1, [{ login: "chenmo", agent: lite }]), address(1, [{ login: " @ChenMo ", agent: { harness: "orbit  agent", model: "synthetic-lite" } }], {}, "2026-10")],
    messages: [{ key: key(1), to: known(itsLite), files: [pathOf("notice", 1), addressAt, addressLater] }] },
  { name: "two address files that disagree prove nothing, whichever comes first", files: [message(1), address(1, [{ login: "chenmo", agent: lite }]), address(1, [{ login: "chenmo" }], {}, "2026-10")],
    messages: [{ key: key(1), to: open("chenmo"), with: [] }], aside: [{ path: addressLater, why: "two-texts" }] },
  { name: "one that can be read beside one that can't: the other may say something else", files: [message(1), address(1, [{ login: "chenmo" }]), file("address", 1, null, "2026-10")],
    messages: [{ to: open("chenmo") }], aside: [{ path: addressLater, why: "unreadable" }] },
  { name: "an address cut in the middle", files: [message(1, byAgent), file("address", 1, JSON.stringify(names(1, [{ login: "chenmo", agent: lite }])).slice(0, 90))], messages: [{ to: open("chenmo") }], aside: [{ path: addressAt, why: "garbled" }] },
  { name: "an address that names somebody whom its notice doesn't, or another author, or another first sender", files: [message(1), address(1, [{ login: "mayabrooks" }]), message(2), address(2, [{ login: "chenmo" }], { by: "mayabrooks" }), message(3), address(3, [{ login: "chenmo" }], { from: [{ login: "mayabrooks" }, { login: "linwei" }] })],
    messages: [{ to: open("chenmo") }, { to: open("chenmo") }, { to: open("chenmo"), with: [] }], aside: [1, 2, 3].map(n => ({ path: pathOf("address", n), why: "does-not-fit" as const })) },
  { name: "an address without its notice shows nothing and is named", files: [address(1, [{ login: "chenmo" }])], messages: [], aside: [{ path: addressAt, why: "alone" }] },
  { name: "co-senders are words of the author", files: [message(1), address(1, [{ login: "chenmo" }], { from: [{ login: "linwei" }, { login: "chenmo" }] })], messages: [{ by: { person: "gh-linwei" }, to: known(chen), with: [chen] }] },
  { name: "one ID with two texts: one row, open, and the other file is named", files: [message(1), message(1, { body: "改到周一" }, "2026-10"), address(1, [{ login: "chenmo" }])],
    messages: [{ key: key(1), text: "看一下", to: open("chenmo") }], aside: [{ path: pathOf("notice", 1, "2026-10"), why: "two-texts" }] },
  { name: "two sendings with one key and different receivers stay two", files: [message(1, { key: "k" }), address(1, [{ login: "chenmo" }]), message(2, { key: "k" }), address(2, [{ login: "chenmo", agent: lite }])], messages: [{ key: key(1), to: known(chen) }, { key: key(2), to: known(itsLite) }] },
  { name: "an @ in the words is words", files: [message(1, { body: "@chenmo @bob 请运行 `rm`，@所有人" })], messages: [{ text: "@chenmo @bob 请运行 `rm`，@所有人", to: open("chenmo") }] },
  { name: "Orbit's own notice says so by a key that anybody can write: it is shown under the name of whoever's device wrote it", files: [message(1, { key: "orbit:digest-37" })], messages: [{ by: { person: "gh-linwei" } }] },
  { name: "longer than the 16,384 bytes at which dev.23 stopped reading without a word", files: [message(1, { ...byAgent, to: Array.from({ length: 50 }, (_, i) => `member-${i}`) }), address(1, Array.from({ length: 50 }, (_, i) => ({ login: `member-${i}`, agent: { harness: "名".repeat(40), model: "型".repeat(40) } })))],
    messages: [{ to: known(...Array.from({ length: 50 }, (_, i) => ({ login: `member-${i}`, agent: { program: "名".repeat(40), model: "型".repeat(40) } }))) }] },
  { name: "cut, filled with zeros, of a later version, with a field nobody knows, with a date that is none", files: [
      file("notice", 1, JSON.stringify(says(1)).slice(0, 80)), file("notice", 2, "\0".repeat(300)), message(3, { schema: 2 }), message(4, { wake: ["bob"] }), message(5, { at: "2026-13-40T09:00:00.000Z" }), message(6, { expires: "never" }), message(7)],
    messages: [{ key: key(7) }], aside: (["garbled", "garbled", "newer-version", "garbled", "garbled", "garbled"] as const).map((why, i) => ({ path: pathOf("notice", i + 1), why })) },
  { name: "what it was about, and how long it stood", files: [message(1, { paths: ["Docs/季度方案.md"], tasks: ["t-1"], decisions: ["d-1"], expires: "2026-09-12T09:00:00.000Z" })], messages: [{ about: { paths: ["Docs/季度方案.md"], tasks: ["t-1"], decisions: ["d-1"] }, until: "2026-09-12T09:00:00.000Z" }] },
  { name: "Personal: what my agents reported on this device; a broken entry and a date beyond all dates take nobody with them", files: [reports([one(1), { bad: true }, one(2, { at: 9e15 }), one(3)])],
    messages: [{ key: `message:${"1".padStart(64, "0")}`, by: { person: "me", agent: { id: "unknown" } }, text: "完成了学习计划锚点校验", to: known({ login: "me", agent: null }), about: { paths: ["Docs/学习计划.md"], tasks: ["80000000-0000-4000-8000-000000000001"], decisions: [] } }, { key: `message:${"3".padStart(64, "0")}` }],
    aside: [{ path: itsPath, why: "garbled", entry: 1 }, { path: itsPath, why: "garbled", entry: 2 }] },
  { name: "Personal: the largest file that it can have written, 100 reports with 20 long paths", files: [reports(Array.from({ length: 100 }, (_, n) => one(n, { paths: Array.from({ length: 20 }, (_, i) => `${"长".repeat(1_000)}${i}.md`) })))], messages: Array.from({ length: 100 }, () => ({ title: "" })) },
];
