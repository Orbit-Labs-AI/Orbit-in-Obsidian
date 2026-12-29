import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { readOld, type OldFile, type OldMessage } from "../../../src/modules/message/old-format.ts";
import { readExpected, readStore } from "../transfer/records/source.ts";
import { cases } from "./old-cases.ts";

const orders = <T>(list: readonly T[]): T[][] => list.length > 4 ? [[...list], list.toReversed()] : list.length < 2 ? [[...list]] : list.flatMap((one, i) => orders(list.toSpliced(i, 1)).map(rest => [one, ...rest]));
const byPath = (all: readonly { path: string; entry?: number }[]) => all.toSorted((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : (a.entry ?? 0) - (b.entry ?? 0));
for (const one of cases) test(one.name, { tags: ["message.old-messages"] }, () => {
  for (const files of orders(one.files)) {
    const { messages, aside } = readOld(files);
    assert.equal(messages.length, one.messages.length);
    messages.forEach((message, i) => { for (const [field, want] of Object.entries(one.messages[i]!)) assert.deepEqual(message[field as keyof OldMessage], want, field); });
    assert.deepEqual(byPath(aside), byPath(one.aside ?? []));
  }
});

test("an address for just part of a notice cannot settle who received it", { tags: ["message.old-messages"] }, () => {
  const notice = cases[0]!.files[0]!, side = cases[2]!.files[1]!;
  const address = { ...side, text: JSON.stringify({ ...JSON.parse(side.text!), to: [{ login: "chenmo" }] }) };
  const result = readOld([notice, address]);
  assert.equal(result.messages[0]?.to.is, "open");
  assert.equal(result.aside[0]?.why, "does-not-fit");
});

test("an empty or whitespace-only agent report is set aside without affecting the next one", { tags: ["message.old-messages"] }, () => {
  const reports = cases.find(one => one.files[0]?.kind === "reports")!.files[0]!;
  const [one, , , two] = JSON.parse(reports.text!).notices;
  const result = readOld([{ ...reports, text: JSON.stringify({ notices: [{ ...one, summary: "  " }, two] }) }]);
  assert.deepEqual(result.messages.map(one => one.key), ["message:" + two.id]);
  assert.equal(result.aside[0]?.entry, 0);
});

interface Expected {
  oldId: string; title: string; text: string; when: string; expires: string; pages: string[]; addressFile?: string;
}

for (const store of ["accident-notice-missing-address", "team-dev20", "team-dev23", "team-mixed-dev20-dev23"]) test(`messages in the historical store ${store}`, { tags: ["message.old-messages"] }, () => {
  const files: OldFile[] = [];
  for (const [path, data] of readStore(store).files) {
    if (path.includes("/records/notices/")) files.push({ path, kind: "notice", text: data.toString() });
    if (path.includes("/records/notice-addresses/")) files.push({ path, kind: "address", text: data.toString() });
  }
  const { messages, aside } = readOld(files);
  const expected = (readExpected(store).collections as unknown as { messages: Expected[] }).messages;
  assert.deepEqual(aside, []);
  assert.deepEqual(messages.map(one => one.key).sort(), expected.map(one => `message:${one.oldId}`).sort());
  for (const want of expected) {
    const one = messages.find(each => each.key === `message:${want.oldId}`)!;
    assert.deepEqual([one.title, one.text, one.at, one.until, one.about.paths, one.to.is], [want.title, want.text, want.when, want.expires, want.pages, want.addressFile && files.some(file => file.path === want.addressFile) ? "known" : "open"]);
  }
});

test("dev.23's own writer: what a person posts to somebody and only to his agent is byte for byte the same, and stays open until its address says which", { tags: ["message.old-messages"] }, () => {
  const load = createRequire(new URL("../../../../orbit-core/collab/notices.js", import.meta.url)), M = load("./notices.js"), I = load("./identities.js");
  const base = { id: "94000000-0000-4000-8000-000000000001", at: "2026-09-10T09:00:00.000Z", by: "linwei", body: "看一下" }, place = (kind: string) => `Collaboration/records/${kind}/2026-09/${base.id}.json`;
  const write = (to: unknown[]) => { const targets = I.parseIdentities(to), notice = M.createNotice({ ...base, to: M.loginsOf(targets) }); return { targets, notice, text: JSON.stringify(notice) }; };
  const person = write(["chenmo"]), agent = write([{ login: "chenmo", agent: { harness: "Pi", model: "M1" } }]);
  assert.equal(person.text, agent.text);
  const files: OldFile[] = [{ kind: "notice", path: place("notices"), text: agent.text }], [before] = readOld(files).messages;
  const address = M.createAddresses({ id: base.id, by: base.by, at: base.at, to: agent.targets, from: [M.noticeSender(agent.notice)] });
  const [after] = readOld([{ kind: "address", path: place("notice-addresses"), text: JSON.stringify(address.record) }, ...files]).messages;
  assert.deepEqual([before!.to, after!.to, before!.key === after!.key], [{ is: "open", logins: ["chenmo"] }, { is: "known", names: [{ login: "chenmo", agent: { program: "Pi", model: "M1" } }] }, true]);
  let seed = 5; const below = (n: number) => (seed = (seed * 48_271) % 2_147_483_647) % n, people = ["linwei", "chenmo", "mayabrooks", "bob"], labels = [undefined, "*", { harness: "Pi", model: "M1" }, { harness: "Orbit Agent", model: "Synthetic-Lite" }];
  for (let n = 0; n < 500; n++) {
    const to = [...new Map(Array.from({ length: 1 + below(4) }, () => ({ login: people[below(4)], agent: labels[below(4)] })).map(one => [JSON.stringify(one), one.agent ? one : { login: one.login }])).values()], { targets, notice, text } = write(to);
    const from = [M.noticeSender(notice)], needs = M.needsAddresses(targets, from), sidecar = needs ? [{ kind: "address" as const, path: place("notice-addresses"), text: JSON.stringify(M.createAddresses({ id: base.id, by: base.by, at: base.at, to: targets, from }).record) }] : [];
    const { messages: [one], aside } = readOld([{ kind: "notice", path: place("notices"), text }, ...sidecar]);
    assert.deepEqual(aside, []);
    if (!needs) assert.equal(one!.to.is, "open");
    else assert.deepEqual(one!.to, { is: "known", names: targets.map((each: { login: string; agent: null | "*" | { harness: string; model: string } }) => ({ login: each.login, agent: each.agent === null ? null : each.agent === "*" ? "all" : { program: each.agent.harness, model: each.agent.model } })) });
  }
});
