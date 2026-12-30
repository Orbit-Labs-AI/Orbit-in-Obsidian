import assert from "node:assert/strict";
import { test } from "node:test";
import { settingsTab, type SettingsTab } from "../../../src/contracts/config.ts";
import { vaultIgnores } from "../../../src/contracts/document.ts";
import { privateFolder } from "../../../src/contracts/guard.ts";
import { beginTeam, teamOrigin } from "../../../src/contracts/guard-team.ts";
import { attachRole } from "../../../src/platform/host/role.ts";
import { SigningWorld } from "../../kit/world/signing-world.ts";
import { stubIdentityModule } from "../guard/team-fixtures.ts";
import { closedFolders, find, itemSources, type Findable } from "../../../src/contracts/search.ts";
import { Refusal, agentEntry, contract, give, implement, offer, updateSettings, type Context, type Key, type Module } from "../../../src/kernel/index.ts";
import { modules as appModules } from "../../../src/modules/index.ts";
import { readQuestion } from "../../../src/shared/search/words.ts";
import type { ToIndex } from "../../../src/shared/search/types.ts";
import { placesOf } from "../../../src/workers/index/excerpt.ts";
import { createIndex } from "../../../src/workers/index/held.ts";
import { nameFit } from "../../../src/workers/index/names.ts";
import { sheetOf } from "../../../src/workers/index/note.ts";
import { scoreOf } from "../../../src/workers/index/order.ts";
import { createTestServices } from "../../kit/services/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { noVectors } from "../../kit/vectors.ts";

const agentContract = contract({ id: "tool", name: { en: "Tool", zh: "工具" }, uses: [agentEntry] });
const commentSourceId = "kimi-comment-source.found";
const commentSourceContract = contract({
  id: "kimi-comment-source",
  name: { en: "Comment source", zh: "评论来源" },
  gives: [give(itemSources, {
    id: commentSourceId,
    feature: "search.items",
    data: { kind: "comment", name: { en: "Comments", zh: "评论" }, icon: "message" },
  })],
});
const commentEntries = (_eye: unknown, scope: "all" | "shared"): Findable[] => {
  const shared = [{ item: "comment-public-1" as Key, title: "PublicComment", texts: [{ at: null, text: "public comment words" }] }];
  const priv = [{ item: "comment-private-1" as Key, title: "CommentSecretTitle", texts: [{ at: null, text: "commentsecretbody sediment" }] }];
  return scope === "all" ? [...shared, ...priv] : shared;
};

async function teamSetup(withSecrets: boolean) {
  const world = await SigningWorld.withPeople(240, ["ada"]);
  const stopRole = new AbortController();
  let agents!: Context;
  class SearchDevice extends Device {
    readonly ignored = new Set<string>();
    readonly indexed = new Set<string>();
    readonly kit = createTestServices({ clock: this.clock, omit: ["net"] });
    override setup() {
      this.kit.workers.register("index", worker => {
        const post = createIndex({
          store: noVectors(), readQuestion, sheetOf, placesOf, nameFit, scoreOf,
          send: worker.post, now: this.clock.now, later: (ms, run) => world.later(ms, run),
        });
        worker.onMessage(message => {
          const input = message as ToIndex;
          if (input.do === "text") this.indexed.add(input.path);
          post(input);
        });
      });
      const base = this.kit.setup(super.setup());
      return {
        ...base,
        workspace: { kind: "team" as const, name: "Harbour" },
        services: [
          ...base.services!,
          offer(vaultIgnores, { ignored: path => this.ignored.has(path), watch: () => () => {} }),
          offer(settingsTab, { device: { form: "computer" } } as unknown as SettingsTab),
          offer(teamOrigin, { mayBegin: async () => true }),
        ],
      };
    }
    override async close() { stopRole.abort(); await super.close(); await this.kit.dispose(); }
  }
  const modules: Module[] = [
    ...appModules.filter(part => part.of.id !== agentContract.id && part.of.id !== commentSourceContract.id && part.of.id !== "identity"),
    stubIdentityModule(world),
    { of: agentContract, load: async () => ({ default: implement(agentContract, context => { agents = context; return {}; }) }) },
    { of: commentSourceContract, load: async () => ({
      default: implement(commentSourceContract, () => ({
        gives: { [commentSourceId]: { tables: [], entries: commentEntries, watch: () => () => {} } },
      })),
    }) },
  ];
  const device = new SearchDevice(world, modules, "ada", { keys: world.keys("ada"), privacy: { sharedSync: true, tell: () => {} } } as any);
  modules.push(...device.kit.modules);
  const orbit = await device.open();
  attachRole(orbit, stopRole.signal);
  await world.finish(device.kit.attach(orbit));
  for (const id of ["identity", "guard", "task", "project", "tool", "search", "kimi-comment-source"]) await world.finish(orbit.part(id).start());
  await world.finish(orbit.still());
  await world.finish(orbit.me.call(beginTeam, { folder: "ExtraVault" }, { press: orbit.press() }));
  await world.finish(orbit.still());

  const disk = device.kit.files;
  const links = "[[Projects/Delta]] [[Private/SecretOne]] [[ClosedVault/HiddenTwo]] [[SecretIgnoredNote]] #harbourlink";
  const pad = " filler words between.".repeat(70);
  const harbourBody = "# Harbour\n" + links + "\n" + pad + "\nsediment core from the delta\n";
  disk.seed("Projects/Harbour.md", harbourBody);
  disk.seed("Projects/Delta.md", "Delta body with other words\n");
  disk.seed("Projects/CiteDelta.md", "Citation body\n[[Projects/Harbour]]\n");
  disk.seed("Projects/BridgeTag.md", "Bridge body\n#harbourlink\n[[Projects/TwoStepNote]]\n");
  disk.seed("Projects/TwoStepNote.md", "Two step body\n");
  if (withSecrets) {
    disk.seed("Projects/Harbour.md", harbourBody);
    disk.seed("Private/SecretOne.md", "topsecretalpha body\n[[Projects/Harbour]]\n[[Projects/Delta]]\n[[Projects/ShouldNotViaPrivate]]\n#harbourlink\n");
    disk.seed("ExtraVault/VaultSecretFour.md", "topsecretdelta body\n[[Projects/Harbour]]\n[[Projects/Delta]]\n#harbourlink\n");
    disk.seed("ClosedVault/HiddenTwo.md", "topsecretbeta body\n[[Projects/Harbour]]\n[[Projects/Delta]]\n#harbourlink\n");
    disk.seed("SecretIgnoredNote.md", "topsecretgamma body\n[[Projects/Harbour]]\n[[Projects/Delta]]\n#harbourlink\n");
    disk.seed("Private/PrivateChild.md", "topsecretchild body only linked from private\n");
    device.ignored.add("SecretIgnoredNote.md");
  }
  await world.finish(orbit.me.call(updateSettings, { for: "person", set: { [closedFolders.id]: ["ClosedVault"] } }));
  await world.run(world.now + 50);

  return {
    world, device, orbit,
    agent: (session: string) => agents.use(agentEntry).open({
      from: orbit.me, agent: { id: "assistant", session, model: "local" },
      bounds: () => ({ yes: true }), signal: new AbortController().signal,
    }),
    async close() { await device.close(); },
  };
}

const forbiddenPaths = [
  "Private/SecretOne.md", "ExtraVault/VaultSecretFour.md",
  "ClosedVault/HiddenTwo.md", "SecretIgnoredNote.md", "Private/PrivateChild.md", "PrivateChild",
];
const forbiddenWords = [
  "ExtraVault", "VaultSecretFour", "topsecretdelta", "SecretOne", "HiddenTwo", "ClosedVault",
  "SecretIgnoredNote", "topsecretalpha", "topsecretbeta", "topsecretgamma",
  "topsecretchild", "CommentSecretTitle", "commentsecretbody", "Private/",
];

function checkClean(label: string, out: any, allowPrivateComment = false) {
  find.output.check(out, "search.find");
  const words = allowPrivateComment ? forbiddenWords.filter(w => w !== "CommentSecretTitle" && w !== "commentsecretbody") : forbiddenWords;
  const text = JSON.stringify(out);
  for (const word of [...forbiddenPaths, ...words]) {
    assert.ok(!text.includes(word), label + " leaked " + word + " in " + text.slice(0, 900));
  }
  const files = out.found.map((row: any) => row.file);
  assert.equal(new Set(files).size, files.length, label + " has duplicate files");
  return out.found as Array<{ file: string | null; item: string | null; title: string; reached: { en: string; zh: string } | null }>;
}

const summary = (out: any) => ({
  found: out.found.map((r: any) => ({ file: r.file, item: r.item, title: r.title, where: r.where, matches: r.matches, reached: r.reached })),
  all: out.all, looked: out.looked, left: out.left, complete: out.complete,
});

test("in a team, person and agent hops 0/1/2 give identical visible results and counts with and without hidden notes, closed folders, ignored files and private comments", { tags: ["search.hops"] }, async t => {
  const full = await teamSetup(true);
  const bare = await teamSetup(false);
  t.after(async () => { await full.close(); await bare.close(); });

  const call = (v: Awaited<ReturnType<typeof teamSetup>>, who: "agent" | "person", input: any) => {
    const caller = who === "agent" ? v.agent("rights-" + input.hops) : v.orbit.me;
    return v.world.finish(caller.call(find, { words: "sediment", limit: 50, ...input })).then(r => r.out);
  };

  for (const who of ["agent", "person"] as const) {
    for (const hops of [0, 1, 2]) {
      const gotFull = await call(full, who, { hops });
      const gotBare = await call(bare, who, { hops });
      const finds = checkClean(who + " hops " + hops, gotFull);
      assert.deepEqual(summary(gotFull), summary(gotBare), who + " hops " + hops + " differs from clean vault: " + JSON.stringify(summary(gotFull)).slice(0, 500));
      assert.equal(gotFull.all.found, 1, who + " hops " + hops + " all.found counts only the public match");
      if (hops > 0) assert.ok(finds.some(r => r.file === "Projects/Delta.md"), who + " hops " + hops + " still reaches linked public Delta.md");
    }
  }

  const personPrivate = await call(full, "person", { hops: 2, private: true });
  const ppFinds = checkClean("person private:true", personPrivate, true);
  assert.ok(ppFinds.some(r => r.item === "comment-private-1"), "private:true person finds private items: " + JSON.stringify(ppFinds.map(r => r.item ?? r.file)));
  for (const r of ppFinds) if (r.reached) assert.ok(!r.reached.en.includes("CommentSecretTitle") && !r.reached.zh.includes("CommentSecretTitle"));

  const agentPrivate: any = await full.world.finish(full.agent("rights-priv-flag").call(find, { words: "sediment", hops: 2, limit: 50, private: true })).then(r => r.out).catch((error: unknown) => error);
  if (agentPrivate instanceof Error) {
    assert.ok(agentPrivate instanceof Refusal, "agent private:true refusal is a Refusal: " + String(agentPrivate));
  } else {
    checkClean("agent private:true", agentPrivate, true);
    for (const r of agentPrivate.found) if (r.reached) assert.ok(!r.reached.en.includes("CommentSecretTitle"));
  }

  const commentOnly = await call(full, "agent", { hops: 2, kinds: ["comment"] });
  find.output.check(commentOnly, "search.find");
  for (const r of commentOnly.found) assert.ok(r.file === null, "comment-only hops returns only items: " + JSON.stringify(r));
  assert.ok(!JSON.stringify(commentOnly).includes("CommentSecretTitle"));

  assert.deepEqual([...full.device.indexed].filter(p => forbiddenPaths.includes(p)), [], "worker never read hidden files");
});

test("in a team, a link target that becomes private disappears from hops for both person and agent", { tags: ["search.hops"] }, async t => {
  const v = await teamSetup(false);
  t.after(v.close);
  const { world, orbit } = v, disk = v.device.kit.files;

  const firstP = await world.finish(orbit.me.call(find, { words: "sediment", hops: 2, limit: 50 }));
  const firstA = await world.finish(v.agent("move-a").call(find, { words: "sediment", hops: 2, limit: 50 }));
  assert.ok(firstP.out.found.some((r: any) => r.file === "Projects/Delta.md"));
  assert.ok(firstA.out.found.some((r: any) => r.file === "Projects/Delta.md"));

  disk.rename("Projects/Delta.md", "Private/DeltaSecretMoved.md");
  await world.run(world.now + 50);
  for (const caller of [orbit.me, v.agent("move-b")]) {
    const after = await world.finish(caller.call(find, { words: "sediment", hops: 2, limit: 50 }));
    find.output.check(after.out, "search.find");
    const text = JSON.stringify(after.out);
    assert.ok(!text.includes("DeltaSecretMoved") && !text.includes("Projects/Delta.md") && !text.includes("Private/"), "moved private note leaves no trace: " + text);
  }
});
