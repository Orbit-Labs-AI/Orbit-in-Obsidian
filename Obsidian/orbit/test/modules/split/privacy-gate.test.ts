import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import * as ts from "typescript/ast";
import { API } from "typescript/sync";
import {
  createInPane, createSnapshot, deviceRules, followPaths, importRules, inspectPath, markKind, moveDeviceRulesToVault,
  panes, places, restoreSnapshot, switchSection, updatePane, updateRules, vaultRules,
} from "../../../src/contracts/split.ts";
import { pathPrivacy, privateFolder, transferGuard, type Guard } from "../../../src/contracts/guard.ts";
import { resolveConflict, undo, updateSettings } from "../../../src/kernel/index.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device, World } from "../../kit/world/world.ts";
import { openSplit } from "./kit.ts";

const team = { kind: "team", name: "Studio" } as const;
const solo = { kind: "solo" } as const;
const folder = (path: string) => ({ path, icon: "folder" });
const rule = (pattern: string, foldersOnly = false) => ({ pattern, target: "agent" as const, negated: false, foldersOnly });
const logText = (dev: Device) => dev.disk.names("log/").map(p => dev.disk.peek(p)).join("");

function changesAfter(device: Device) {
  const before = new Map(device.disk.names("log/").map(name => [name, device.disk.peek(name) ?? ""]));
  return () => device.disk.names("log/").map(name => {
    const old = before.get(name) ?? "", current = device.disk.peek(name)!;
    assert.ok(current.startsWith(old), "old shared bytes must remain unchanged");
    return current.slice(old.length);
  }).join("");
}

async function guardPair(options: {
  privateFolder?: string | null;
  ignoredPrefixes?: string[];
  legacy?: string;
  files?: Record<string, string>;
} = {}) {
  const world = new World(2026), hub = new Hub(world);
  let privFolder = options.privateFolder ?? "Secret";
  const ignored = new Set(options.ignoredPrefixes ?? []);
  const privacy = (path: string) => {
    const norm = path.replaceAll("\\", "/");
    const isIgnored = [...ignored].some(p => norm === p || norm.startsWith(p + "/"));
    return pathPrivacy(path, { folder: privFolder, ignored: isIgnored });
  };
  const baseFiles = {
    "Notes/brief.md": "",
    "Team/Private/diary.md": "",
    "Private/diary.md": "",
    "Secret/plan.md": "",
    "Design/a.md": "",
    "Contracts/b.md": "",
    ...options.files,
  };
  const open = (person: string) => openSplit({
    world, person, workspace: team, privacy,
    files: { ...baseFiles, ...person === "ann" && options.legacy !== undefined ? { ".split-explorer": options.legacy } : {} },
  });
  const ann = await open("ann"), ben = await open("ben");
  const meet = async () => {
    await world.finish(ann.orbit.still());
    for (const d of [ann.dev, ben.dev, ann.dev, ben.dev]) await world.finish(hub.meet(d, "git"));
    await world.finish(Promise.all([ann.orbit.still(), ben.orbit.still()]));
  };
  const move = async (from: string, to: string, isFolder = true, origin: "carrier" | "other" = "other") => {
    ann.emitFilesChanged({ files: [], moved: [{ from, to, folder: isFolder, origin: { is: origin } }] });
    await world.run(world.now + 500);
    await world.finish(ann.orbit.still());
  };
  const at = async (d: typeof ann, path: string) => (await world.finish(d.orbit.me.call(inspectPath, { path }))).out;
  return {
    world, ann, ben, call: ann.orbit.me.call, meet, move, at, ignored,
    setFolder(f: string) { privFolder = f; },
  };
}

test("only the single share() function in share.ts writes places, panes, or vaultRules", { tags: ["split.section-rules"] }, () => {
  const dir = join(import.meta.dirname, "../../../src/modules/split");
  const files = readdirSync(dir).filter(name => name.endsWith(".ts")).sort();
  assert.ok(files.includes("share.ts"), "share.ts must exist as the single sharing gate");
  assert.ok(!files.includes("privacy.ts"), "old privacy.ts should be removed once replaced by share.ts");

  const sharedImported = new Set(["places", "panes", "vaultRules"]);
  const writeMethods = new Set(["create", "change", "resolve", "delete", "restore"]);
  const violations: string[] = [];
  let shareWrites = 0;

  const api = new API();
  try {
    for (const file of files) {
      const text = readFileSync(join(dir, file), "utf8");
      const lease = api.createSourceFile(file, text);
      try {
        const sf = lease.sourceFile;
        const localNames = new Set<string>();
        for (const stmt of sf.statements) {
          if (ts.isImportDeclaration(stmt) && ts.isStringLiteralLikeNode(stmt.moduleSpecifier) && stmt.moduleSpecifier.text.endsWith("contracts/split.ts")) {
            const bindings = stmt.importClause?.namedBindings;
            if (bindings && ts.isNamedImports(bindings)) {
              for (const el of bindings.elements) {
                const orig = (el.propertyName ?? el.name).text;
                if (sharedImported.has(orig)) localNames.add(el.name.text);
              }
            }
          }
        }

        const visit = (node: ts.Node, inShare: boolean) => {
          const nextInShare = inShare || (file === "share.ts" && (ts.isMethodDeclaration(node) || ts.isFunctionDeclaration(node))
            && node.name !== undefined && ts.isIdentifier(node.name) && node.name.text === "share");
          if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && ts.isIdentifier(node.initializer) && localNames.has(node.initializer.text)) {
            localNames.add(node.name.text);
          }
          if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && writeMethods.has(node.expression.name.text)) {
            const first = node.arguments[0];
            if (first && ts.isIdentifier(first) && localNames.has(first.text)) {
              if (nextInShare) shareWrites++;
              else violations.push(`${file}: ${node.expression.name.text}(${first.text}, ...)`);
            }
          }
          node.forEachChild(child => visit(child, nextInShare));
        };
        visit(sf, false);
      } finally {
        lease.dispose();
      }

      if (/\blocalOnly\b/.test(text)) violations.push(`${file}: still references localOnly`);
      if (/\bunsafe\s*\(/.test(text)) violations.push(`${file}: still defines unsafe()`);
      if (/\bsharing\.require\b|\brequire\s*\(\s*paths/.test(text)) violations.push(`${file}: still uses require()`);
    }
  } finally {
    api.close();
  }

  assert.deepEqual(violations, [], "Found shared-collection writes or legacy guard remnants outside share():\n" + violations.join("\n"));
  assert.ok(shareWrites >= 3, "share() in share.ts should write to places, panes, and vaultRules");
});

test("judge A1: real pathPrivacy keeps non-foldersOnly private folder globs on device without refusal", { tags: ["split.section-rules"] }, async () => {
  const { world, ann, ben, call, meet, at } = await guardPair();
  await world.finish(call(updateRules, {
    scope: "vault",
    patterns: [rule("/Private", false), rule("Private", false), rule("/Team/Private", false), rule("/Secret", false), rule("/Notes/brief.md", false)],
  }));
  await world.finish(call(importRules, { scope: "vault", patterns: [rule("/Private", false), rule("/Design/a.md", false)] }));
  await meet();
  const annLog = logText(ann.dev), benLog = logText(ben.dev);
  for (const secret of ["Private", "Secret"]) {
    assert.ok(!annLog.includes(secret), "ann shared log leaked " + secret);
    assert.ok(!benLog.includes(secret), "ben shared log leaked " + secret);
  }
  assert.equal((await at(ben, "Notes/brief.md")).section, "agent");
  assert.equal((await at(ben, "Design/a.md")).section, "agent");
  assert.equal((await at(ben, "Private/diary.md")).section, "human");
  assert.equal((await at(ann, "Private/diary.md")).section, "agent");
  assert.equal((await at(ann, "Team/Private/diary.md")).section, "agent");
  assert.equal((await at(ann, "Secret/plan.md")).section, "agent");
});

test("judge A1b: .split-explorer separates bare private folder lines to device without leaking", { tags: ["split.section-rules"] }, async () => {
  const { ann, ben, meet, at } = await guardPair({ legacy: "/Private\n/Secret\n/Notes/brief.md\n" });
  await meet();
  const benLog = logText(ben.dev);
  assert.ok(!benLog.includes("Private") && !benLog.includes("Secret"), "leaked via .split-explorer");
  assert.equal((await at(ben, "Notes/brief.md")).section, "agent");
  assert.equal((await at(ben, "Private/diary.md")).section, "human");
  assert.equal((await at(ann, "Private/diary.md")).section, "agent");
  assert.equal((await at(ann, "Secret/plan.md")).section, "agent");
});

test("judge A2a-g: private folder paths stay on device across places, promotion, rename, policy, snapshot, unindexed, whitespace and prefixes", { tags: ["split.section-rules", "split.move-section"] }, async () => {
  {
    const { world, ann, ben, call, meet, at } = await guardPair();
    await world.finish(call(updateRules, { scope: "vault", patterns: [], places: { "Team/Private": { section: "agent" }, "Notes/brief.md": { section: "agent" } } }));
    await meet();
    assert.ok(!logText(ben.dev).includes("Team/Private"));
    assert.equal((await at(ann, "Team/Private/diary.md")).section, "agent");
    assert.equal((await at(ben, "Team/Private/diary.md")).section, "human");
    assert.equal((await at(ben, "Notes/brief.md")).section, "agent");
  }
  {
    const { world, ann, ben, call, meet, at } = await guardPair();
    await world.finish(call(switchSection, { paths: ["Team/Private"], section: "agent" }));
    await world.finish(call(switchSection, { paths: ["Notes/brief.md"], section: "agent", scope: "device" }));
    await world.finish(call(moveDeviceRulesToVault, {}));
    await meet();
    assert.ok(!logText(ben.dev).includes("Team/Private"));
    assert.equal((await at(ann, "Team/Private/diary.md")).section, "agent");
    assert.equal((await at(ben, "Team/Private/diary.md")).section, "human");
    assert.equal((await at(ben, "Notes/brief.md")).section, "agent");
  }
  {
    const { world, ann, ben, call, meet, move, at } = await guardPair();
    await world.finish(call(switchSection, { paths: ["Notes"], section: "agent" }));
    await meet();
    await move("Notes", "Secret", true);
    await meet();
    assert.ok(!logText(ben.dev).includes("Secret"));
    assert.equal((await at(ann, "Secret/plan.md")).section, "agent");
    assert.equal((await at(ben, "Secret/plan.md")).section, "human");
  }
  {
    const { world, ann, ben, call, meet, setFolder, at } = await guardPair({ files: { "OpenDir/a.md": "" } });
    await world.finish(call(switchSection, { paths: ["OpenDir"], section: "agent" }));
    await world.finish(call(updatePane, { action: "update", pane: "upper", folders: [folder("OpenDir")] }));
    await meet();
    const edits = changesAfter(ann.dev);
    setFolder("OpenDir");
    ann.policy();
    await world.run(world.now + 500);
    await meet();
    assert.ok(!edits().includes("OpenDir"));
    assert.equal([...ben.orbit.me.all(places)].some(r => r.file === "OpenDir" && r.section === "agent"), false);
    assert.deepEqual(ben.orbit.me.get(panes, "default")?.panes.find(p => p.id === "upper")?.folders ?? [], []);
    assert.equal((await at(ann, "OpenDir/a.md")).section, "agent");
    assert.equal((await at(ann, "OpenDir/a.md")).pane, "agent");
  }
  {
    const { world, ann, ben, call, meet, setFolder, at } = await guardPair({ files: { "OpenDir/a.md": "" } });
    const snapEmpty = (await world.finish(call(createSnapshot, { name: "Empty" }))).out.snapshot;
    await world.finish(call(switchSection, { paths: ["OpenDir", "Notes/brief.md"], section: "agent" }));
    await world.finish(call(updatePane, { action: "update", pane: "upper", folders: [folder("OpenDir"), folder("Notes")] }));
    const snap = (await world.finish(call(createSnapshot, { name: "S1" }))).out.snapshot;
    await world.finish(call(restoreSnapshot, { snapshot: snapEmpty }));
    await meet();
    const edits = changesAfter(ann.dev);
    setFolder("OpenDir");
    await world.finish(call(restoreSnapshot, { snapshot: snap }));
    await meet();
    assert.ok(!edits().includes("OpenDir"));
    assert.equal((await at(ben, "Notes/brief.md")).section, "agent");
    assert.equal((await at(ben, "OpenDir/a.md")).section, "human");
    assert.equal((await at(ann, "OpenDir/a.md")).section, "agent");
  }
  {
    const { world, ann, ben, call, meet, at } = await guardPair({ files: {} });
    await world.finish(call(switchSection, { paths: ["Ghost/Private"], section: "agent" }));
    await meet();
    assert.ok(!logText(ben.dev).includes("Ghost/Private"));
    assert.equal((await at(ann, "Ghost/Private/x.md")).section, "agent");
    assert.equal((await at(ben, "Ghost/Private/x.md")).section, "human");
  }
  {
    const { world, ann, ben, call, meet } = await guardPair();
    await world.finish(call(updateRules, {
      scope: "vault",
      patterns: [rule("  Private/diary.md", false)],
      hiddenExceptions: ["record: !Private/diary.md", "audit: /Secret/plan.md", "# Private/comment.md", "/Notes/hidden"],
    }));
    await meet();
    assert.ok(!logText(ben.dev).includes("Private"));
    assert.ok(!logText(ben.dev).includes("Secret"));
    assert.deepEqual(ben.orbit.me.get(vaultRules, "default")?.hiddenExceptions, ["/Notes/hidden"]);
    const dRec = [...ann.orbit.me.all(deviceRules)][0]!;
    assert.ok(dRec.patterns.some(r => r.pattern.includes("Private/diary.md")));
    assert.ok(dRec.hiddenExceptions.includes("record: !Private/diary.md"));
    assert.ok(dRec.hiddenExceptions.includes("audit: /Secret/plan.md"));
  }
});

test("judge B1: ops.undo of policyChanged resolution is refused and never writes rival private paths into act.words", { tags: ["split.section-rules"] }, async () => {
  const { world, ann, ben, meet, setFolder } = await guardPair();
  await world.finish(ann.orbit.me.call(updateRules, { scope: "vault", patterns: [rule("/Design/a.md")] }));
  await world.finish(ben.orbit.me.call(updateRules, { scope: "vault", patterns: [rule("/Contracts/b.md")] }));
  await meet();
  const winner = ann.orbit.me.get(vaultRules, "default")!.patterns[0]!.pattern;
  const loserFolder = winner.includes("Design") ? "Contracts" : "Design";
  const edits = changesAfter(ann.dev);
  setFolder(loserFolder);
  ann.policy();
  await world.run(world.now + 500);
  await meet();
  const policyAct = ann.orbit.me.get(vaultRules, "default")!.$.last.act;
  assert.ok(!edits().includes(loserFolder));
  await assert.rejects(world.finish(ann.orbit.me.call(undo, { act: policyAct })));
  await meet();
  assert.ok(!edits().includes(loserFolder), "undo of policyChanged leaked rival private path");
});

test("judge B2 & B6: concurrent places edit vs clear leaves no private file in open after policyChanged", { tags: ["split.section-rules"] }, async () => {
  const { world, ann, ben, meet, setFolder, at } = await guardPair({ files: { "OpenDir/x.md": "" } });
  await world.finish(ann.orbit.me.call(switchSection, { paths: ["OpenDir/x.md"], section: "agent" }));
  await meet();
  await Promise.all([
    world.finish(ann.orbit.me.call(followPaths, { scope: "vault", moves: [{ from: "OpenDir", to: "OtherDir" }] })),
    world.finish(ben.orbit.me.call(markKind, { paths: ["OpenDir/x.md"], kind: "audit" })),
  ]);
  await meet();
  const edits = changesAfter(ann.dev);
  setFolder("OpenDir");
  ann.policy();
  await world.run(world.now + 500);
  await meet();
  assert.ok(!edits().includes("OpenDir"));
  const afterOpen = [...ben.orbit.me.all(places)].map(r => ({ id: r.path, file: r.file, open: r.$.open }));
  assert.ok(!JSON.stringify(afterOpen).includes("OpenDir/x.md"), "open rivals still mention OpenDir/x.md");
  assert.equal((await at(ben, "OpenDir/x.md")).kind, null);
});

for (const redo of [false, true]) test(`a folder can be marked again immediately after undo${redo ? ", redo and undo" : ""}`,
  { tags: ["split.section-history", "split.mark-logs-and-agent-notes"] }, async () => {
  const { world, ann, ben, call, at, meet } = await guardPair();
  const path = "Design";
  const first = await world.finish(call(markKind, { paths: [path], kind: "record" }));
  const back = await world.finish(call(undo, { act: first.act! }));
  if (redo) {
    const again = await world.finish(call(undo, { act: back.act! }));
    assert.equal((await at(ann, path)).kind, "record");
    await world.finish(call(undo, { act: again.act! }));
  }
  assert.equal((await at(ann, path)).kind, null);
  const changed = await world.finish(call(markKind, { paths: [path], kind: "audit" }));
  await meet();
  for (const who of [ann, ben]) assert.equal((await at(who, path)).kind, "audit");
  await world.finish(call(undo, { act: changed.act! }));
  await meet();
  for (const who of [ann, ben]) assert.equal((await at(who, path)).kind, null);
});

test("judge B5: resolveConflict and redo cannot restore a path after it becomes private", { tags: ["split.section-rules"] }, async () => {
  const { world, ann, ben, meet, setFolder } = await guardPair();
  await world.finish(ann.orbit.me.call(updateRules, { scope: "vault", patterns: [rule("/Design/a.md")] }));
  const benAct = (await world.finish(ben.orbit.me.call(updateRules, { scope: "vault", patterns: [rule("/Contracts/b.md")] }))).act!;
  await meet();
  const rev = ann.orbit.me.get(vaultRules, "default")!.$.revision;
  setFolder("Contracts");
  await assert.rejects(
    world.finish(ann.orbit.me.call(resolveConflict, { of: vaultRules.id, key: "default", field: "patterns", take: benAct }, { expect: rev })),
    { code: "private-in-vault" },
  );

  const p2 = await guardPair();
  const setAct = (await p2.world.finish(p2.ann.orbit.me.call(updateRules, { scope: "vault", patterns: [rule("/Design/x.md")] }))).act!;
  const undoSet = (await p2.world.finish(p2.ann.orbit.me.call(undo, { act: setAct }))).act!;
  await p2.meet();
  p2.setFolder("Design");
  await assert.rejects(p2.world.finish(p2.ann.orbit.me.call(undo, { act: undoSet })), { code: "private-in-vault" });

  const p3 = await guardPair();
  await p3.world.finish(p3.ann.orbit.me.call(updateRules, { scope: "vault", patterns: [rule("/Notes/brief.md")] }));
  const setAct3 = (await p3.world.finish(p3.ann.orbit.me.call(updateRules, { scope: "vault", patterns: [rule("/Design/x.md")] }))).act!;
  const undoSet3 = (await p3.world.finish(p3.ann.orbit.me.call(undo, { act: setAct3 }))).act!;
  await p3.meet();
  p3.setFolder("Design");
  await assert.rejects(p3.world.finish(p3.ann.orbit.me.call(undo, { act: undoSet3 })), { code: "private-in-vault" });
});

test("judge C1: solo user with real pagePrivacy has no refusal on Private/ or 私有/ and keeps sections across rename", { tags: ["split.move-section", "split.section-rules"] }, async () => {
  const soloDev = await openSplit({
    workspace: solo,
    privacy: "actual",
    files: { "Notes/plan.md": "# Plan", "Private/diary.md": "# Diary", "私有/笔记.md": "# Private ZH" },
  });
  const call = soloDev.orbit.me.call;
  await soloDev.world.finish(call(switchSection, { paths: ["Private/diary.md"], section: "agent" }));
  await soloDev.world.finish(call(switchSection, { paths: ["私有/笔记.md"], section: "agent" }));
  await soloDev.world.finish(call(markKind, { paths: ["Private/diary.md"], kind: "audit" }));
  await soloDev.world.finish(call(updateRules, { scope: "vault", patterns: [rule("/Private/diary.md")] }));
  await soloDev.world.finish(call(switchSection, { paths: ["Notes/plan.md"], section: "agent" }));
  soloDev.emitFilesChanged({ files: [], moved: [{ from: "Notes/plan.md", to: "Private/plan.md", folder: false, origin: { is: "other" } }] });
  await soloDev.world.run(soloDev.world.now + 500);
  await soloDev.world.finish(soloDev.orbit.still());
  assert.equal((await soloDev.world.finish(call(inspectPath, { path: "Private/plan.md" }))).out.section, "agent");
  assert.equal((await soloDev.world.finish(call(inspectPath, { path: "Private/diary.md" }))).out.kind, "audit");
  assert.equal((await soloDev.world.finish(call(inspectPath, { path: "私有/笔记.md" }))).out.section, "agent");
});

test("judge D1: a person's own section or kind mark made while private can be changed after it becomes shared without stronger-rule", { tags: ["split.move-section", "split.mark-logs-and-agent-notes"] }, async () => {
  const { world, ann, call, setFolder, at } = await guardPair({ privateFolder: "Draft" });
  await world.finish(call(switchSection, { paths: ["Draft/a.md"], section: "agent" }));
  await world.finish(call(markKind, { paths: ["Draft/a.md"], kind: "audit" }));
  assert.equal((await at(ann, "Draft/a.md")).section, "agent");
  assert.equal((await at(ann, "Draft/a.md")).kind, "audit");
  setFolder("Other");
  ann.policy();
  await world.run(world.now + 500);
  await world.finish(call(switchSection, { paths: ["Draft/a.md"], section: "human" }));
  await world.finish(call(markKind, { paths: ["Draft/a.md"], kind: "ordinary" }));
  assert.equal((await at(ann, "Draft/a.md")).section, "human");
  assert.equal((await at(ann, "Draft/a.md")).kind, null);
  await world.finish(call(switchSection, { paths: ["Draft/a.md"], section: "agent", scope: "vault" }));
  assert.equal((await at(ann, "Draft/a.md")).section, "agent");
});

test("judge D3: connecting a team to a solo vault migrates all three collections once, hashing shared keys and moving private entries to device", { tags: ["split.section-rules", "split.move-section"] }, async () => {
  {
    const world = new World(777);
    const soloOpen = await openSplit({
      world, person: "ann", workspace: solo, privacy: "actual",
      files: { "Notes/personal.md": "# Personal", "Diary/2026.md": "# Diary", ".split-explorer": "/Diary/2026.md\n" },
    });
    await soloOpen.world.finish(soloOpen.orbit.me.call(switchSection, { paths: ["Notes/personal.md"], section: "agent" }));
    await soloOpen.world.finish(soloOpen.orbit.me.call(markKind, { paths: ["Notes/personal.md"], kind: "audit" }));
    await soloOpen.world.finish(soloOpen.orbit.me.call(updatePane, { action: "update", pane: "upper", folders: [folder("Notes")] }));
    await soloOpen.world.finish(soloOpen.orbit.still());
    await soloOpen.world.finish(soloOpen.orbit.close());

    const edits = changesAfter(soloOpen.dev);
    let confirmed = false;
    const teamOpen = await openSplit({
      world, device: soloOpen.dev, person: "ann", workspace: team,
      privacy: path => pathPrivacy(path, { folder: confirmed ? "Notes" : null, additional: confirmed ? ["Diary"] : [], ignored: false }),
      files: { "Notes/personal.md": "# Personal", "Diary/2026.md": "# Diary", ".split-explorer": "/Diary/2026.md\n" },
    });
    await world.finish(teamOpen.orbit.still());
    assert.equal([...teamOpen.orbit.me.all(places)].filter(row => row.file).length, 1);
    assert.equal(edits(), "");
    confirmed = true;
    teamOpen.policy();
    await world.run(world.now + 500);
    await world.finish(teamOpen.orbit.still());

    assert.deepEqual(teamOpen.orbit.problems, []);
    const activePlaces = [...teamOpen.orbit.me.all(places)].filter(r => r.section || r.kind || r.file);
    assert.deepEqual(activePlaces, []);
    const activePanes = teamOpen.orbit.me.get(panes, "default")?.panes ?? [];
    assert.deepEqual(activePanes.flatMap(p => p.folders), []);
    const activeVault = teamOpen.orbit.me.get(vaultRules, "default");
    assert.deepEqual(activeVault?.legacy?.patterns ?? [], []);
    assert.deepEqual(activeVault?.patterns ?? [], []);
    const dRec = [...teamOpen.orbit.me.all(deviceRules)][0]!;
    assert.deepEqual(dRec.places["Notes/personal.md"], { section: "agent", kind: "audit" });
    assert.deepEqual(dRec.paneFolders["upper"], [folder("Notes")]);
    assert.ok(dRec.patterns.some(r => r.pattern === "/Diary/2026.md"));
    const inspectPersonal = (await world.finish(teamOpen.orbit.me.call(inspectPath, { path: "Notes/personal.md" }))).out;
    assert.equal(inspectPersonal.section, "agent");
    assert.equal(inspectPersonal.kind, "audit");
    const newActs = edits().trim().split("\n").filter(Boolean).map(l => JSON.parse(l));
    for (const act of newActs) {
      assert.equal(act.words, undefined);
      for (const ch of act.do ?? []) {
        if (ch.in === places.id) assert.ok(Object.values(ch.set).every(v => v === null));
        else assert.ok(!JSON.stringify(ch.set).includes("Diary") && !JSON.stringify(ch.set).includes("Notes"));
      }
    }
  }
  {
    const world = new World(778);
    const soloOpen = await openSplit({
      world, person: "ann", workspace: solo, privacy: "actual",
      files: { "Notes/shared.md": "", "Private/secret.md": "" },
    });
    await soloOpen.world.finish(soloOpen.orbit.me.call(switchSection, { paths: ["Notes/shared.md", "Private/secret.md"], section: "agent" }));
    await soloOpen.world.finish(soloOpen.orbit.me.call(updatePane, { action: "update", pane: "upper", folders: [folder("Notes"), folder("Private")] }));
    await soloOpen.world.finish(soloOpen.orbit.close());

    const teamOpen = await openSplit({
      world, device: soloOpen.dev, person: "ann", workspace: team,
      privacy: path => pathPrivacy(path, { folder: "Secret", ignored: false }),
      files: { "Notes/shared.md": "", "Private/secret.md": "" },
    });
    await world.finish(teamOpen.orbit.still());
    assert.deepEqual(teamOpen.orbit.problems, []);
    const livePlaces = [...teamOpen.orbit.me.all(places)].filter(r => r.section || r.kind || r.file);
    assert.equal(livePlaces.length, 1);
    assert.match(livePlaces[0]!.path, /^split:[0-9a-z]{20}$/);
    assert.equal(livePlaces[0]!.file, "Notes/shared.md");
    const dRec2 = [...teamOpen.orbit.me.all(deviceRules)][0]!;
    assert.deepEqual(dRec2.places["Private/secret.md"], { section: "agent" });
    assert.deepEqual(teamOpen.orbit.me.get(panes, "default")?.panes.find(p => p.id === "upper")?.folders, [folder("Notes")]);
    assert.deepEqual(dRec2.paneFolders["upper"], [folder("Private")]);
  }
});

for (const maintainer of [false, true]) test(`unresolved privacy never clears a shared split on a ${maintainer ? "maintainer" : "member"} device`, { tags: ["split.manage-panes", "split.section-rules"] }, async () => {
  const { world, orbit, dev } = await openSplit({ workspace: team, privacy: "guarded", person: "bob" });
  const call = orbit.me.call;
  await world.finish(call(updateSettings, { for: "team", set: { [privateFolder.id]: "Hidden" } }));
  await world.finish(orbit.still());
  await world.finish(call(updatePane, { action: "update", pane: "upper", folders: [folder("Notes")] }));
  await world.finish(call(updateRules, { scope: "vault", patterns: [rule("/Notes")], places: { "Notes/x.md": { section: "agent" } } }));
  if (!maintainer) orbit.setRole(undefined);
  await world.finish(orbit.still());
  const shared = () => [
    [...orbit.me.all(places)].filter(p => p.file).length,
    orbit.me.get(vaultRules, "default")!.patterns.length,
    orbit.me.get(panes, "default")!.panes.flatMap(p => p.folders).length,
  ];
  assert.deepEqual(shared(), [1, 1, 1]);
  const edits = changesAfter(dev);
  let guard: Guard | undefined;
  const stop = orbit.me.items(transferGuard, items => { guard = items[0]?.code; });
  assert.ok(guard);
  guard.ignoresChanged(() => null);
  await world.finish(orbit.still());
  assert.deepEqual(shared(), [1, 1, 1]);
  assert.equal(edits(), "");
  guard.ignoresChanged(path => path.startsWith("Notes"));
  await world.finish(orbit.still());
  assert.deepEqual(shared(), maintainer ? [0, 0, 0] : [1, 1, 1]);
  if (!maintainer) assert.equal(edits(), "");
  assert.deepEqual(orbit.problems.map(p => String(p.error)), []);
  stop();
});

test("pane creation checks the final folder for members and agents, including fallback", { tags: ["split.new-item-routing"] }, async () => {
  const made: string[] = [];
  const { world, orbit } = await openSplit({
    workspace: team, privacy: "guarded", maintainer: false, confirmedFolder: "",
    files: { "Tools/obsidian/setup.md": "", "Notes/one.md": "" },
    host: { topFolders: () => ["Tools/obsidian"], createFile: async path => { made.push(path); return path; } },
  });
  const agent = orbit.as({ person: orbit.person, agent: { id: "helper" } }, "agent");
  for (const speaker of [orbit.me, agent]) {
    for (const kind of ["note", "folder"] as const) {
      await assert.rejects(world.finish(speaker.call(createInPane, { kind, folder: "Tools/obsidian", name: "Blocked" })), { code: "protected" });
    }
    await assert.rejects(world.finish(speaker.call(createInPane, { kind: "note", name: "Fallback" })), { code: "protected" });
  }
  await world.finish(orbit.me.call(createInPane, { kind: "note", folder: "Notes", name: "Welcome" }));
  await world.finish(orbit.me.call(createInPane, { kind: "folder", folder: "Notes", name: "Plans" }));
  assert.deepEqual(made, ["Notes/Welcome.md", "Notes/Plans"]);
});

test("pane creation waits when a team guard is unavailable", { tags: ["split.new-item-routing"] }, async () => {
  const { world, orbit, mem } = await openSplit({ workspace: team, maintainer: false });
  await assert.rejects(world.finish(orbit.me.call(createInPane, { kind: "note", folder: "Notes", name: "Wait" })), { code: "rights-unknown" });
  assert.equal(mem.map.has("Notes/Wait.md"), false);
});

test("revoking a maintainer blocks shared split writes but leaves device edits available", { tags: ["split.manage-panes", "split.section-rules", "split.move-section"] }, async () => {
  const { world, orbit, dev } = await openSplit({ workspace: team, privacy: "guarded" });
  const call = orbit.me.call;
  const set = (folder: string) => world.finish(call(updateSettings, { for: "team", set: { [privateFolder.id]: folder } }));
  await set("Hidden");
  orbit.setRole(undefined);
  await world.finish(orbit.still());
  await assert.rejects(set("Other"), { code: "not-allowed" });
  const edits = changesAfter(dev);
  const patterns = [rule("/Notes")];
  const results = await world.finish(Promise.allSettled([
    call(updatePane, { action: "update", pane: "upper", name: { zh: "改名", en: "Renamed" } }),
    call(updateRules, { scope: "vault", patterns }),
    call(switchSection, { scope: "vault", paths: ["Drafts/plan.md"], section: "agent" }),
  ]));
  assert.deepEqual(results.map(result => result.status === "rejected" ? result.reason.code : "committed"),
    ["forbidden", "forbidden", "forbidden"]);
  for (const result of results) if (result.status === "rejected") {
    assert.match(result.reason.says.en, /maintainer/);
    assert.match(result.reason.says.zh, /维护者/);
  }
  await world.finish(call(updatePane, { action: "hide", pane: "upper", scope: "device" }));
  await world.finish(call(updateRules, { scope: "device", patterns }));
  assert.equal((await world.finish(call(inspectPath, { path: "Notes/plan.md" }))).out.section, "agent");
  assert.equal(edits(), "");
});

test("the installed split module consults the live transfer guard for both files and bare folder names", { tags: ["split.section-rules"] }, async () => {
  const { world, orbit, dev } = await openSplit({ workspace: team, privacy: "guarded" });
  const set = (folder: string) => world.finish(orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: folder } }));
  await set("Secret");
  await world.finish(orbit.still());
  const edits = changesAfter(dev);
  await world.finish(orbit.me.call(markKind, { paths: ["Shared", "Secret", "Private/brief.md"], kind: "record" }, { key: "guarded" }));
  await world.finish(orbit.still());
  assert.deepEqual([...orbit.me.all(places)].filter(r => r.kind).map(r => r.file), ["Shared"]);
  assert.doesNotMatch(edits(), /Secret|Private/);
  const mine = () => [...orbit.me.all(deviceRules)][0]!.places;
  assert.equal(mine().Secret?.kind, "record");
  assert.equal(mine()["Private/brief.md"]?.kind, "record");
  await set("Shared");
  await world.run(world.now + 500);
  assert.equal(mine().Shared?.kind, "record");
  assert.ok(![...orbit.me.all(places)].some(r => r.kind));
  assert.deepEqual(orbit.problems.map(p => p.where), []);
});

test("a keyed no-op cannot quote a private path in an empty shared receipt", { tags: ["split.section-rules"] }, async () => {
  const { world, ann, call } = await guardPair();
  const input = { action: "update", pane: "upper", folders: [folder("Private")] } as const;
  await world.finish(call(updatePane, input));
  await world.finish(ann.orbit.still());
  const edits = changesAfter(ann.dev);
  await world.finish(call(updatePane, input, { key: "repeat" }));
  await world.finish(call(markKind, { paths: ["Private/never.md"], kind: "inherit" }, { key: "already-clear" }));
  await world.finish(ann.orbit.still());
  assert.doesNotMatch(edits(), /Private/);
});

test("old raw assignments migrate once; a clearing row has only its old key and null fields", { tags: ["split.move-section"] }, async () => {
  const first = await openSplit({ workspace: solo, privacy: "actual" });
  const { orbit, world, dev } = first;
  const table = orbit.store.table(places);
  await world.finish(orbit.store.commit({ by: { person: orbit.me.me }, via: "window", op: switchSection.id,
    do: ["Notes/public.md", "Private/hidden.md"].map(path => table.change(path, { section: "agent" }, true)) }));
  await world.finish(orbit.close());
  const edits = changesAfter(dev);
  const join = () => openSplit({ device: dev, workspace: team, privacy: p => pathPrivacy(p, { folder: "Secret", ignored: false }) });
  const joined = await join();
  await world.finish(joined.orbit.still());
  assert.deepEqual([...joined.orbit.me.all(places)].filter(r => r.section).map(r => r.file), ["Notes/public.md"]);
  assert.equal([...joined.orbit.me.all(deviceRules)][0]?.places["Private/hidden.md"]?.section, "agent");
  for (const line of edits().trim().split("\n").filter(Boolean)) {
    const act = JSON.parse(line);
    assert.equal(act.words, undefined);
    for (const ch of act.do ?? []) {
      if (ch.id === "Private/hidden.md") assert.deepEqual(ch.set, { section: null });
      assert.doesNotMatch(JSON.stringify(ch.set), /Private/);
    }
  }
  await world.finish(joined.orbit.close());
  const later = changesAfter(dev), again = await join();
  await world.finish(again.orbit.still());
  assert.doesNotMatch(later(), /split\.places|Private/);
  await world.finish(again.orbit.close());
});

test("judge D4: mixed batch of 250 shared + 1 private shares the 250 and keeps the 1 on device with zero leak", { tags: ["split.move-section", "split.batch-actions"] }, async () => {
  const files: Record<string, string> = { "Private/secret.md": "" };
  const paths: string[] = [];
  for (let i = 0; i < 250; i++) {
    const p = "Notes/n-" + i + ".md";
    files[p] = "";
    paths.push(p);
  }
  paths.push("Private/secret.md");
  const { world, ann, ben, call, meet, at } = await guardPair({ files });
  await world.finish(call(switchSection, { paths, section: "agent", scope: "vault" }, { key: "big-batch" }));
  await meet();
  assert.ok(!logText(ann.dev).includes("Private") && !logText(ben.dev).includes("Private"));
  assert.equal([...ben.orbit.me.all(places)].filter(r => r.section === "agent").length, 250);
  assert.equal((await at(ann, "Private/secret.md")).section, "agent");
  assert.equal((await at(ben, "Private/secret.md")).section, "human");
});

test("mixed keyed updatePane, mixed own+shared switchSection, and promoting paneFolders stay leak-free and lossless", { tags: ["split.manage-panes", "split.move-section", "split.section-rules"] }, async () => {
  const { world, ann, ben, call, meet, setFolder, at } = await guardPair({ privateFolder: "Draft", files: { "Draft/a.md": "" } });
  await world.finish(call(updatePane, { action: "update", pane: "upper", folders: [folder("Notes"), folder("Draft")] }, { key: "pin-mix" }));
  await meet();
  assert.ok(!logText(ann.dev).includes("Draft") && !logText(ben.dev).includes("Draft"));
  assert.equal((await at(ann, "Draft/a.md")).pane, "upper");
  assert.equal((await at(ben, "Notes/brief.md")).pane, "upper");

  await world.finish(call(switchSection, { paths: ["Draft/a.md"], section: "agent" }));
  setFolder("Other");
  ann.policy();
  await world.run(world.now + 500);
  await world.finish(call(moveDeviceRulesToVault, {}));
  await meet();
  const upperFolders = ben.orbit.me.get(panes, "default")!.panes.find(p => p.id === "upper")!.folders.map(f => f.path);
  assert.deepEqual(upperFolders.sort(), ["Draft", "Notes"]);
  assert.equal((await at(ben, "Draft/a.md")).section, "agent");

  await world.finish(call(switchSection, { paths: ["Private/diary.md"], section: "agent" }));
  await world.finish(call(switchSection, { paths: ["Private/diary.md", "Notes/brief.md"], section: "human" }));
  await meet();
  assert.ok(!logText(ben.dev).includes("Private"));
  assert.equal((await at(ann, "Private/diary.md")).section, "human");
  assert.equal((await at(ben, "Notes/brief.md")).section, "human");
});

test("judge E1: .split-explorer is read once at takeover and late edits are never watched or re-imported", { tags: ["split.section-rules"] }, async () => {
  const { world, ann, ben, meet, at } = await guardPair({ legacy: "/Notes/brief.md\n" });
  await meet();
  assert.equal((await at(ben, "Notes/brief.md")).section, "agent");
  ann.mem.set(".split-explorer", "/Notes/brief.md\n/Design/a.md\n/Private\n");
  ann.emitFilesChanged({ files: [{ path: ".split-explorer", is: "changed", origin: { is: "other" } }], moved: [] });
  await world.run(world.now + 500);
  await meet();
  const benLegacy = ben.orbit.me.get(vaultRules, "default")?.legacy?.patterns.map(p => p.pattern) ?? [];
  assert.deepEqual(benLegacy, ["/Notes/brief.md"]);
  assert.equal((await at(ben, "Design/a.md")).section, "human");
  assert.ok(!logText(ben.dev).includes("Private"));
});

test("verdict note: legacy rule whose original becomes private keeps the still-shared relocated rule", { tags: ["split.section-rules"] }, async () => {
  const { world, ann, ben, meet, move, setFolder, at } = await guardPair({
    legacy: "/Design/a.md\n",
    files: { "Design/a.md": "", "Shared/a.md": "" },
  });
  await meet();
  await move("Design", "Shared", true);
  await meet();
  const edits = changesAfter(ann.dev);
  setFolder("Design");
  ann.policy();
  await world.run(world.now + 500);
  await meet();
  assert.ok(!edits().includes("Design"));
  const legacy = ben.orbit.me.get(vaultRules, "default")?.legacy?.patterns ?? [];
  assert.equal(legacy.length, 1);
  assert.equal(legacy[0]!.pattern, "/Shared/a.md");
  assert.equal(legacy[0]!.original, undefined);
  assert.equal((await at(ben, "Shared/a.md")).section, "agent");
});
