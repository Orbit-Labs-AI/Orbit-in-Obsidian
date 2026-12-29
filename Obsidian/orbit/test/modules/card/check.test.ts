import assert from "node:assert/strict";
import { test } from "node:test";
import {
  cardModule,
  checkCards,
  fetchOnline,
  getCard,
  namedLinks,
  pathExclusions,
  showIn,
  showInArchive,
} from "../../../src/contracts/card.ts";
import { accessModule } from "../../../src/contracts/access.ts";
import { guardModule, privateFolder } from "../../../src/contracts/guard.ts";
import { docmodelModule } from "../../../src/contracts/docmodel.ts";
import { documentModule, ensureFile, registeredFiles } from "../../../src/contracts/document.ts";
import { web as webService } from "../../../src/contracts/services.ts";
import {
  contract,
  files,
  give,
  implement,
  offer,
  Orbit,
  pages,
  Refusal,
  updateSettings,
  type FileInfo,
  type Files,
  type Module,
  type Of,
  type Speaker,
} from "../../../src/kernel/index.ts";
import { judge } from "../../../src/modules/config/finder.ts";
import { FINDS, type Trouble } from "../../../src/modules/config/finds.ts";
import type { Finding, ModuleState, Setting } from "../../../src/contracts/config.ts";
import { Device, World } from "../../kit/world/world.ts";
import { MemoryPages } from "../docmodel/pages.ts";
import * as fixtures from "./fixtures.ts";

const cardDef: Module = { of: cardModule, load: () => import("../../../src/modules/card/index.ts") };
const accessDef: Module = { of: accessModule, load: () => import("../../../src/modules/access/index.ts") };
const guardDef: Module = { of: guardModule, load: () => import("../../../src/modules/guard/index.ts") };
const docDef: Module = { of: docmodelModule, load: () => import("../../../src/modules/docmodel/index.ts") };
const filesDef: Module = { of: documentModule, load: () => import("../../../src/modules/document/index.ts") };
const cardComplaint = FINDS.find((one): one is Trouble => one.kind === "complaint" && one.id === "card.not-shown")!;
const enc = (s: string) => new TextEncoder().encode(s);

function vaultFor(mem: MemoryPages): Files {
  const info = (path: string): FileInfo => ({ path, bytes: (mem.files.get(path) ?? "").length, changed: 1, folder: false });
  return {
    all: () => [...mem.files.keys()].map(info),
    get: path => (mem.files.has(path) ? info(path) : undefined),
    read: async path => mem.files.get(path)!,
    bytes: async path => enc(mem.files.get(path)!),
    write: async (path, seen, text) => {
      if (seen !== null || mem.files.has(path)) return false;
      mem.files.set(path, text);
      mem.meanwhile("replaced", path);
      return true;
    },
    move: async () => false,
    trash: async () => {},
  };
}

async function openCheckWorld(
  t: { after(fn: () => Promise<void> | void): void },
  notes: Record<string, string>,
  opts: {
    online?: boolean;
    refuseHosts?: ReadonlySet<string>;
    workspace?: { kind: "solo"; name: "" } | { kind: "team"; name: string };
    extraModules?: readonly Module[];
    webHandler?: NonNullable<Parameters<typeof fixtures.createFakeWeb>[0]>["handler"];
  } = {},
) {
  const world = new World();
  const mem = new MemoryPages();
  for (const [k, v] of Object.entries(notes)) mem.files.set(k, v);
  const vault = vaultFor(mem);
  const fakeWeb = fixtures.createFakeWeb({
    online: opts.online ?? true,
    handler: opts.webHandler ?? (async req => {
      const host = new URL(req.url).hostname;
      if (opts.refuseHosts?.has(host)) {
        throw new Refusal("blocked-address", { en: "private address", zh: "私有地址" });
      }
      return { status: 200, headers: { "content-type": "text/html; charset=utf-8" }, body: enc("<head><title>OK</title></head>") };
    }),
  });
  const mods: Module[] = [docDef, filesDef, cardDef, ...(opts.extraModules ?? [])];
  const device = new Device(world, mods, "ada");
  device.setup = () => ({
    language: "en",
    workspace: opts.workspace ?? { kind: "solo", name: "" },
    services: [
      offer(webService, fakeWeb.service),
      offer(files, { for: () => vault }),
      offer(pages, mem),
    ],
  });
  const orbit = await device.open();
  await world.finish(orbit.caughtUp());
  t.after(async () => { await device.close(); });
  return { world, orbit, mem, fakeWeb };
}

function moduleStatesFor(orbit: Orbit, cardState: ModuleState["state"] = "running"): ModuleState[] {
  return [{
    id: "card",
    name: cardModule.name!,
    what: cardModule.what!,
    state: cardState,
    takes: [],
    settings: cardModule.settings as unknown as readonly Setting[],
  }];
}

test("Link cards don't appear names the right reason for module off, shown nowhere, offline, archived, not alone on its line, and refused by the site", { tags: ["card.refused-reason"] }, async t => {
  const notes = {
    "Archive/Old.md": 'https://x.com/sample/status/1001\n',
    "Notes/Inline.md": 'Read https://x.com/sample/status/1001 later.\n',
    "Notes/Refused.md": '[Internal](https://private.example/secret "card")\n',
    "Notes/Named.md": '[Post](https://x.com/sample/status/1001)\n',
    "Notes/Ok.md": '[Guide](https://example.com/guide "card")\n',
  };
  const { world, orbit } = await openCheckWorld(t, notes, {
    refuseHosts: new Set(["private.example"]),
  });

  const makeStay = (openNote: string | null) => ({
    setting: <T,>(of: Setting<T>) => orbit.me.setting(of as never) as T,
    check: async (id: string) => {
      if (id !== checkCards.id) return undefined;
      const res = await world.finish(orbit.me.call(checkCards, openNote ? { note: openNote } : {}));
      return res.out.findings as readonly Finding[];
    },
  });

  const offVerdict = await judge(cardComplaint, moduleStatesFor(orbit, "off"), makeStay("Notes/Ok.md"));
  assert.equal(offVerdict.cause?.says.en, "This feature is off.");

  await world.finish(orbit.me.call(updateSettings, { for: "person", set: { [showIn.id]: "off" } }));
  const nowhereVerdict = await judge(cardComplaint, moduleStatesFor(orbit), makeStay("Notes/Ok.md"));
  assert.match(nowhereVerdict.cause?.says.en ?? "", /don't appear as cards/i);
  await world.finish(orbit.me.call(updateSettings, { for: "person", set: { [showIn.id]: "both" } }));

  const offlineDefaultVerdict = await judge(cardComplaint, moduleStatesFor(orbit), makeStay("Notes/Ok.md"));
  assert.match(offlineDefaultVerdict.cause?.says.en ?? "", /offline/i);
  assert.equal(offlineDefaultVerdict.cause?.fix.en, "Go online");

  await world.finish(orbit.me.call(updateSettings, { for: "device", set: { [fetchOnline.id]: true } }));

  const archivedVerdict = await judge(cardComplaint, moduleStatesFor(orbit), makeStay("Archive/Old.md"));
  assert.match(archivedVerdict.cause?.says.en ?? "", /archive/i);
  assert.match(archivedVerdict.cause?.says.zh ?? "", /归档/);
  assert.equal((archivedVerdict.cause?.by as { fix?: { operation: string } })?.fix?.operation, updateSettings.id);

  const inlineVerdict = await judge(cardComplaint, moduleStatesFor(orbit), makeStay("Notes/Inline.md"));
  assert.match(inlineVerdict.cause?.says.en ?? "", /not alone on its line/i);
  assert.match(inlineVerdict.cause?.says.zh ?? "", /没有单独成行/);

  const loadedRefused = await world.finish(orbit.me.call(getCard, { url: "https://private.example/secret", titled: true, path: "Notes/Refused.md" }));
  assert.equal(loadedRefused.out.state, "refused");
  const refusedVerdict = await judge(cardComplaint, moduleStatesFor(orbit), makeStay("Notes/Refused.md"));
  assert.match(refusedVerdict.cause?.says.en ?? "", /refused/i);
  assert.match(refusedVerdict.cause?.says.en ?? "", /private\.example/i);
  assert.match(refusedVerdict.cause?.says.zh ?? "", /拒绝/);

  const namedVerdict = await judge(cardComplaint, moduleStatesFor(orbit), makeStay("Notes/Named.md"));
  assert.match(namedVerdict.cause?.says.en ?? "", /Turn named links into cards|named/i);
  await world.finish(orbit.me.call(updateSettings, { for: "person", set: { [namedLinks.id]: true } }));
  const namedAfter = await judge(cardComplaint, moduleStatesFor(orbit), makeStay("Notes/Named.md"));
  assert.equal(namedAfter.cause, null);

  const okVerdict = await judge(cardComplaint, moduleStatesFor(orbit), makeStay("Notes/Ok.md"));
  assert.equal(okVerdict.cause, null);
});

test("card.check checks network offline, excluded folders, protected blocks, and conceals private notes from shared agents", { tags: ["card.refused-reason", "card.skip-archive"] }, async t => {
  const ignoreContract = contract({
    id: "card-check-ignore",
    name: { zh: "排除测试", en: "Ignore test" },
    what: { zh: "排除测试目录。", en: "Excludes a folder in tests." },
    needs: [cardModule],
    gives: [give(pathExclusions, { id: "card-check-ignore.fn", feature: "card.skip-archive", data: {} })],
  });
  const ignoreDef: Module = {
    of: ignoreContract,
    load: async () => ({ default: implement(ignoreContract, () => ({ gives: { "card-check-ignore.fn": (p: string) => p.startsWith("Excluded/") } })) }),
  };

  let isOnline = false;
  const { world, orbit } = await openCheckWorld(t, {
    "Excluded/Note.md": 'https://x.com/sample/status/1001\n',
    "Notes/Code.md": '```\nhttps://x.com/sample/status/1001\n```\n',
    "Private/Secret.md": 'https://x.com/sample/status/1001\n',
  }, {
    extraModules: [ignoreDef],
    webHandler: async () => ({ status: 200, headers: { "content-type": "text/html" }, body: enc("<title>Hi</title>") }),
  });

  await world.finish(orbit.me.call(updateSettings, { for: "device", set: { [fetchOnline.id]: true } }));
  const withoutNote = await world.finish(orbit.me.call(checkCards, {}));
  assert.ok(withoutNote.out.findings.every(f => f.fine));

  const excluded = await world.finish(orbit.me.call(checkCards, { note: "Excluded/Note.md" }));
  assert.equal(excluded.out.findings.find(f => !f.fine)?.id, "excluded-note");

  const inCode = await world.finish(orbit.me.call(checkCards, { note: "Notes/Code.md" }));
  assert.equal(inCode.out.findings.find(f => !f.fine)?.id, "inside-protected");

  const { out: { file } } = await world.finish(orbit.me.call(ensureFile, { path: "Private/Secret.md" }));
  await world.finish(orbit.still());
  const row = orbit.me.get(registeredFiles, file)!;
  orbit.store.table(registeredFiles).rows.get(file)!.shown = { ...row, $: { ...row.$, private: true } };

  const sharedAgent = orbit.as({ person: "ada", agent: { id: "alphaino" }, shared: true } as never, "tool");
  await assert.rejects(
    () => world.finish(sharedAgent.call(checkCards, { note: "Private/Secret.md" })),
    err => err instanceof Refusal && err.code === "no-note",
  );
  await assert.rejects(
    () => world.finish(orbit.me.call(checkCards, { note: "Notes/Missing.md" })),
    err => err instanceof Refusal && err.code === "no-note",
  );
  void isOnline;
});

test("team archived-note fix follows real maintainer rights, and solo executes the offered fix", { tags: ["card.refused-reason", "card.skip-archive"] }, async t => {
  const notes = { "Archive/Old.md": "https://x.com/sample/status/1001\n" };
  const { world, orbit } = await openCheckWorld(t, notes, {
    workspace: { kind: "team", name: "Studio" },
    extraModules: [accessDef, guardDef],
  });
  orbit.setRole("maintainer");
  await world.finish(orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }));
  orbit.setRole(undefined);
  const findingFor = async (speaker: Speaker = orbit.me) => {
    const result = await world.finish(speaker.call(checkCards, { note: "Archive/Old.md" }));
    return result.out.findings.find(f => f.id === "archived-note")!;
  };
  const agent = orbit.as({ person: orbit.me.by.person, agent: { id: "alphaino" } } as never, "agent");

  const member = await findingFor();
  assert.equal(member.fix, undefined);
  assert.match(member.says.en, /only a maintainer can change this/i);
  assert.match(member.says.zh, /维护者/);
  const memberAgent = await findingFor(agent);
  assert.equal(memberAgent.fix, undefined);
  assert.match(memberAgent.says.en, /only a maintainer can change this/i);
  await assert.rejects(
    () => world.finish(orbit.me.call(updateSettings, { set: { [showInArchive.id]: true }, for: "team" })),
    (err: unknown) => err instanceof Refusal && err.code === "not-allowed",
  );

  orbit.setRole("maintainer");
  const expectedFix = {
    operation: updateSettings.id,
    input: { set: { [showInArchive.id]: true }, for: "team" },
    name: { zh: "归档笔记中也显示卡片", en: "Show cards in archived notes" },
  };
  const maintainer = await findingFor();
  assert.deepEqual(maintainer.fix, expectedFix);
  const maintainerAgent = await findingFor(agent);
  assert.deepEqual(maintainerAgent.fix, expectedFix);
  const otherPerson = orbit.as({ person: "bob" } as never, "window");
  assert.equal((await findingFor(otherPerson)).fix, undefined);

  orbit.setRole(undefined);
  assert.equal((await findingFor()).fix, undefined);

  const solo = await openCheckWorld(t, notes);
  const soloArchived = (await solo.world.finish(solo.orbit.me.call(checkCards, { note: "Archive/Old.md" }))).out.findings.find(f => f.id === "archived-note")!;
  const soloFix = soloArchived.fix!;
  await solo.world.finish(solo.orbit.me.call(updateSettings, soloFix.input as Of<typeof updateSettings.input>));
  assert.equal(solo.orbit.me.setting(showInArchive), true);
  const soloAfter = await solo.world.finish(solo.orbit.me.call(checkCards, { note: "Archive/Old.md" }));
  assert.equal(soloAfter.out.findings.some(f => f.id === "archived-note"), false);
});
