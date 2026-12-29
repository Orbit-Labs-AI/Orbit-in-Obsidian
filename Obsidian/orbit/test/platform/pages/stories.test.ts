import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { inStyle, joinPages, plain, type Origin } from "../../../src/platform/pages/index.ts";
import { MemoryPages, type MemoryPane } from "../../kit/pages/index.ts";
import { Device, seeded, World } from "../../kit/world/world.ts";

const START = "---\nadded: 2026-11-01\n---\n\n# Head\n\nalpha line.\n\nbeta line.\n\n- [ ] gamma\n- [ ] delta\n";
const windows = (text: string) => inStyle(text, { bom: true, crlf: true });
const ORBIT: Origin = { is: "orbit", by: { person: "ada" }, module: "docmodel" };
const OWN = ["Head", "alpha", "beta", "gamma", "delta"];
const WORD_RE = /\b(?:typed|orbit|team)\d+x\b/g;

function withWord(text: string, word: string, at: number, joined: boolean): string {
  const lines = text.split("\n");
  const fmEnd = lines.indexOf("---", 1);
  const first = fmEnd >= 0 ? fmEnd + 2 : 0;
  const line = first + Math.floor(at * Math.max(1, lines.length - first));
  if (joined && (lines[line] ?? "").trim()) lines[line] = (lines[line] ?? "") + " " + word;
  else lines.splice(line, 0, word);
  return lines.join("\n");
}

function typeWord(pane: MemoryPane, word: string, at: number, joined: boolean): void {
  const before = pane.text;
  const next = withWord(before, word, at, joined);
  let from = 0;
  let end = 0;
  while (from < before.length && from < next.length && before[from] === next[from]) from++;
  while (
    end < Math.min(before.length, next.length) - from
    && before[before.length - 1 - end] === next[next.length - 1 - end]
  ) {
    end++;
  }
  pane.type(next.slice(from, next.length - end), from, before.length - end);
}

function makeEnv(seed = 1) {
  const world = new World(seed);
  const device = new Device(world, []);
  const kit = new MemoryPages({ clock: device.clock, restMs: 40, composePollMs: 5 });
  kit.seed("notes/a.md", START);
  kit.seed("notes/b.md", windows(START));
  return { world, kit };
}

describe("dev.23 open-note guard stories ported to Pages", () => {
  it("needs-from-core #1: agent writes para 5 while Sync delivers colleague para 3 and member types para 7 — all three stay", async t => {
    const { kit } = makeEnv(10);
    t.after(() => kit.dispose());
    const base = "P1\n\nP2\n\nP3\n\nP4\n\nP5\n\nP6\n\nP7\n";
    kit.seed("notes/three.md", base);
    const pane = kit.openPane("notes/three.md");

    const p7At = pane.text.indexOf("P7") + 2;
    pane.type(" member-typing", p7At, p7At);

    kit.files.set("notes/three.md", base.replace("P3", "P3 colleague-sync"));

    const saved = await kit.service.turn("notes/three.md", ORBIT, now => ({
      write: now.raw.replace("P5", "P5 agent-answer"),
      then: s => s,
    }), new AbortController().signal);

    assert.equal(saved, true);
    const finalText = kit.readRaw("notes/three.md")!;
    assert.ok(finalText.includes("P3 colleague-sync"));
    assert.ok(finalText.includes("P5 agent-answer"));
    assert.ok(finalText.includes("P7 member-typing"));
    assert.equal(pane.text, finalText);
  });

  it("closing pane and Orbit turn changing neighbouring lines keep both edits", async t => {
    const { kit } = makeEnv(11);
    t.after(() => kit.dispose());
    const p1 = kit.openPane("notes/a.md", "win-1");
    const p2 = kit.openPane("notes/a.md", "win-2");

    typeWord(p1, "typed1x", 0.15, true);
    const closeTask = kit.closePane(p1);
    const turnTask = kit.service.turn("notes/a.md", ORBIT, now => ({
      write: withWord(now.raw, "orbit1x", 0.25, false),
      then: s => s,
    }), new AbortController().signal);

    await Promise.all([closeTask, turnTask]);
    await kit.save("notes/a.md");

    const disk = kit.readRaw("notes/a.md")!;
    assert.ok(disk.includes("typed1x"), disk);
    assert.ok(disk.includes("orbit1x"), disk);
    assert.equal(p2.text, disk);
  });

  it("recovers from a full-disk cut write without ever treating torn bytes as a real edit", async t => {
    const { kit } = makeEnv(12);
    t.after(() => kit.dispose());
    const p1 = kit.openPane("notes/a.md", "win-1");
    typeWord(p1, "typed1x", 0.7, false);

    kit.fault = "cut";
    await assert.rejects(() => kit.save("notes/a.md"), /ENOSPC/);
    assert.ok(kit.readRaw("notes/a.md")!.length < p1.text.length, "disk holds truncated torn bytes");

    const p2 = kit.openPane("notes/a.md", "win-2");
    const saved = await kit.service.turn("notes/a.md", ORBIT, now => {
      assert.ok(now.raw.includes("gamma"), "work must never see torn bytes");
      assert.ok(now.raw.includes("typed1x"));
      return {
        write: withWord(now.raw, "orbit1x", 0.9, true),
        then: s => s,
      };
    }, new AbortController().signal);

    assert.equal(saved, true);
    const finalDisk = kit.readRaw("notes/a.md")!;
    assert.ok(finalDisk.includes("typed1x"));
    assert.ok(finalDisk.includes("orbit1x"));
    assert.ok(finalDisk.includes("delta"));
    assert.equal(p1.text, finalDisk);
    assert.equal(p2.text, finalDisk);
  });

  it("keeps a line removed when a second pane removes what the first pane typed unsaved", async t => {
    const { kit } = makeEnv(13);
    t.after(() => kit.dispose());
    const p1 = kit.openPane("notes/a.md", "win-1");
    typeWord(p1, "typed1x", 0.5, false);

    const p2 = kit.openPane("notes/a.md", "win-2");
    assert.ok(p2.text.includes("typed1x"));

    const lines = p2.text.split("\n");
    const idx = lines.findIndex(line => line.includes("typed1x"));
    assert.ok(idx >= 0);
    const removed = lines.toSpliced(idx, 1).join("\n");
    p2.type(removed, 0, p2.text.length);

    await kit.save("notes/a.md");
    const finalDisk = kit.readRaw("notes/a.md")!;
    assert.ok(!finalDisk.includes("typed1x"), "removed line must not be resurrected by sibling pane");
    assert.equal(p1.text, finalDisk);
    assert.equal(p2.text, finalDisk);
  });

  it("never disturbs Chinese IME composition when a pull lands, and joins immediately on composition end", async t => {
    const { world, kit } = makeEnv(14);
    t.after(() => kit.dispose());
    const pane = kit.openPane("notes/a.md");

    pane.setCursor(pane.text.length);
    pane.setComposing(true);
    pane.type("pin");

    const pulled = START.replace("alpha line.", "alpha line. 团队已批准。");
    await kit.carrierWrite("notes/a.md", pulled);

    assert.equal(pane.text, START + "pin", "composing pane must remain untouched while IME is active");
    assert.equal(kit.engine.diskBase("notes/a.md"), START, "disk base must stay before pull while composing");

    pane.replace(pane.text.length - 3, pane.text.length, "拼音输入完成。\n", true);
    pane.setComposing(false);
    await world.run(world.now + 100);

    assert.equal(pane.text, pulled + "拼音输入完成。\n", "pull joins cleanly as soon as composition ends");
    await kit.save("notes/a.md");
    assert.equal(kit.readRaw("notes/a.md"), pulled + "拼音输入完成。\n");
  });

  it("waits cleanly when an editor refuses updates and converges once it accepts again", async t => {
    const { kit } = makeEnv(15);
    t.after(() => kit.dispose());
    const pane = kit.openPane("notes/a.md");
    const pulled = START.replace("alpha line.", "alpha line. remote");

    pane.refuses = true;
    await kit.carrierWrite("notes/a.md", pulled);
    assert.equal(kit.engine.diskBase("notes/a.md"), START, "diskBase must not advance when pane refuses");
    assert.equal(pane.text, START);

    pane.refuses = false;
    await kit.save("notes/a.md");
    assert.equal(kit.readRaw("notes/a.md"), pulled);
    assert.equal(pane.text, pulled);
  });

  it("keeps member undo isolated across both orders of Orbit write and team pull (note-undo.test.mjs)", async t => {
    const BASE = "---\nadded: 2026-12-01\n---\nPlan\n\nLast line\n";
    const signed = (text: string) => text.replace("---\n", "---\nAuthor: bob\n");
    const pulled = (text: string) => text.replace("Last line\n", "Last line\n\nA paragraph of the team\n");
    const typed = (text: string) => text.replace("Plan\n", "Plan typed\n");

    for (const order of [["orbit", "pull"], ["pull", "orbit"]] as const) {
      const { kit } = makeEnv(16);
      t.after(() => kit.dispose());
      kit.seed("Plan.md", BASE);
      const p1 = kit.openPane("Plan.md", "win-1");
      const p2 = kit.openPane("Plan.md", "win-2");
      kit.focusPane(p1);

      const at = p1.text.indexOf("Plan") + 4;
      p1.type(" typed", at, at);
      await kit.save("Plan.md");

      for (const step of order) {
        if (step === "orbit") {
          await kit.service.turn("Plan.md", ORBIT, now => ({
            write: signed(now.raw),
            then: s => s,
          }), new AbortController().signal);
        } else {
          await kit.carrierWrite("Plan.md", pulled(kit.readRaw("Plan.md")!));
        }
      }

      const all = pulled(signed(BASE));
      assert.equal(kit.readRaw("Plan.md"), typed(all));
      assert.equal(p1.text, typed(all));
      assert.equal(p2.text, typed(all));

      assert.equal(p2.undo(), false, "second pane never undoes Orbit/pull writes");
      assert.equal(p1.undo(), true, "first pane undoes only member typing");
      assert.equal(p1.text, all);
      assert.equal(p1.redo(), true);
      assert.equal(p1.text, typed(all));
      assert.equal(p1.undo(), true);
      await kit.save("Plan.md");
      assert.equal(kit.readRaw("Plan.md"), all);
      assert.equal(p2.text, all);
    }
  });

  it("tracks open panes and diskBase across note renames", async t => {
    const { world, kit } = makeEnv(17);
    t.after(() => kit.dispose());
    const pane = kit.openPane("notes/a.md");
    typeWord(pane, "typed1x", 0.2, true);

    kit.rename("notes/a.md", "moved/a.md");
    assert.deepEqual(kit.service.panes("notes/a.md"), []);
    assert.deepEqual(kit.service.panes("moved/a.md"), [pane]);

    await kit.carrierWrite("moved/a.md", START.replace("beta line.", "beta line. team1x"));
    await kit.save("moved/a.md");
    await world.run(world.now + 100);

    const disk = kit.readRaw("moved/a.md")!;
    assert.ok(disk.includes("typed1x"));
    assert.ok(disk.includes("team1x"));
    assert.equal(pane.text, disk);
  });

  it("preserves BOM and CRLF on Windows notes while merging frontmatter and body edits", async t => {
    const { kit } = makeEnv(18);
    t.after(() => kit.dispose());
    const pane = kit.openPane("notes/b.md");

    const from = pane.text.indexOf("added: 2026-11-01");
    pane.type("added: 2026-10-30", from, from + "added: 2026-11-01".length);

    await kit.carrierWrite("notes/b.md", windows(START.replace("beta line.", "beta line. 团队补充")));
    await kit.save("notes/b.md");

    const raw = kit.readRaw("notes/b.md")!;
    assert.ok(raw.startsWith("\uFEFF"), "BOM preserved");
    assert.ok(raw.includes("\r\n"), "CRLF preserved");
    assert.ok(raw.includes("added: 2026-10-30"));
    assert.ok(raw.includes("beta line. 团队补充"));
  });
});

describe("seeded multi-actor stories: typing, saves, pulls, Orbit turns, composing, refusal and disk faults", () => {
  for (let seed = 1; seed <= 24; seed++) {
    it(`converges disk, team and all panes with no silently lost words or resurrected deletions (story ${seed})`, async t => {
      const rand = seeded(seed * 997 + 13);
      const int = (max: number) => Math.floor(rand() * max);
      const bool = (p = 0.5) => rand() < p;
      const { world, kit } = makeEnv(seed);
      t.after(() => kit.dispose());

      interface NoteState {
        readonly path: string;
        readonly encode: (plainText: string) => string;
        head: string;
        remote: string;
        synced: string;
      }

      const notes: NoteState[] = [
        { path: "notes/a.md", encode: s => s, head: START, remote: START, synced: START },
        { path: "notes/b.md", encode: windows, head: START, remote: START, synced: START },
      ];

      const openPanes: MemoryPane[] = [
        kit.openPane(notes[0]!.path, "win-1"),
        kit.openPane(notes[int(2)]!.path, "win-2"),
      ];
      const keptWords = new Map<string, number>();
      const removedWords = new Set<string>();
      const refusedWords = new Set<string>();
      let seq = 0;

      const syncTeam = async () => {
        for (const one of notes) {
          const saved = await kit.save(one.path).catch(() => false);
          if (!saved) continue;
          const diskText = plain(kit.readRaw(one.path)!);
          if (diskText !== one.head) one.head = diskText;
          if (one.remote === one.synced) {
            one.remote = one.synced = one.head;
            continue;
          }
          const merged = joinPages(one.path, one.synced, one.head, one.remote);
          if (!merged.clean) {
            for (const w of one.remote.match(WORD_RE) ?? []) {
              if (!one.head.includes(w)) refusedWords.add(w);
            }
            one.remote = one.synced = one.head;
            continue;
          }
          await kit.carrierWrite(one.path, one.encode(merged.text)).catch(() => {});
          one.head = one.remote = one.synced = merged.text;
        }
      };

      for (let step = 0; step < 26; step++) {
        const roll = rand();
        const pane = openPanes[int(openPanes.length)]!;
        const noteIdx = notes.findIndex(n => n.path === pane.path);
        const note = notes[noteIdx]!;

        if (roll < 0.28) {
          if (!pane.refuses) {
            for (const other of openPanes) if (other !== pane) other.setComposing(false);
            const word = `typed${++seq}x`;
            const before = pane.text;
            typeWord(pane, word, rand(), bool(0.35));
            if (pane.text !== before) keptWords.set(word, noteIdx);
          }
        } else if (roll < 0.36) {
          if (!pane.refuses && !pane.composing) {
            const lines = pane.text.split("\n");
            const removable = lines.findIndex(l => (l.match(WORD_RE) ?? []).length > 0);
            if (removable >= 0) {
              for (const w of lines[removable]!.match(WORD_RE) ?? []) removedWords.add(w);
              for (const own of OWN) if (lines[removable]!.includes(own)) removedWords.add(`${own}@${noteIdx}`);
              const next = lines.toSpliced(removable, 1).join("\n");
              pane.type(next, 0, pane.text.length);
            }
          }
        } else if (roll < 0.46) {
          await kit.save(note.path).catch(() => {});
        } else if (roll < 0.54) {
          pane.setComposing(!pane.composing);
        } else if (roll < 0.60) {
          pane.refuses = !pane.refuses;
        } else if (roll < 0.68) {
          if (openPanes.length < 4) openPanes.push(kit.openPane(notes[int(2)]!.path, `win-${openPanes.length + 1}`));
        } else if (roll < 0.74) {
          if (openPanes.length > 1) {
            openPanes.splice(openPanes.indexOf(pane), 1);
            await kit.closePane(pane).catch(() => {});
          }
        } else if (roll < 0.86) {
          const targetIdx = int(2);
          const target = notes[targetIdx]!;
          const word = `orbit${++seq}x`;
          for (const p of openPanes) if (p.path === target.path) p.setComposing(false);
          const ok = await kit.service.turn(target.path, ORBIT, now => ({
            write: target.encode(withWord(plain(now.raw), word, rand(), bool(0.35))),
            then: saved => saved,
          }), new AbortController().signal).catch(() => null);
          if (ok !== null) keptWords.set(word, targetIdx);
        } else if (roll < 0.94) {
          const targetIdx = int(2);
          const target = notes[targetIdx]!;
          const word = `team${++seq}x`;
          target.remote = withWord(target.remote, word, rand(), bool(0.35));
          keptWords.set(word, targetIdx);
          await syncTeam();
        } else {
          kit.fault = (["read", "write", "cut"] as const)[int(3)]!;
        }
        await world.run(world.now + 15);
      }

      kit.fault = "";
      for (const pane of openPanes) {
        pane.refuses = false;
        pane.setComposing(false);
      }
      for (let settle = 0; settle < 4; settle++) {
        await world.run(world.now + 60);
        for (const one of notes) await kit.save(one.path).catch(() => {});
        await syncTeam();
      }

      assert.ok(kit.readRaw("notes/b.md")!.startsWith("\uFEFF"), "Windows BOM preserved");
      assert.ok(kit.readRaw("notes/b.md")!.includes("\r\n"), "Windows CRLF preserved");

      const cleanSaved = new Set<string>();
      for (const one of notes) {
        if (await kit.save(one.path).catch(() => false)) cleanSaved.add(one.path);
      }

      for (const one of notes) {
        const diskPlain = plain(kit.readRaw(one.path)!);
        if (cleanSaved.has(one.path)) {
          for (const pane of openPanes) {
            if (pane.path === one.path) {
              assert.equal(pane.text, diskPlain, `seed ${seed} ${one.path}: open pane must equal disk after clean save`);
            }
          }
        }
        const noteIdx = notes.indexOf(one);
        for (const own of OWN) {
          if (removedWords.has(`${own}@${noteIdx}`)) continue;
          assert.ok(diskPlain.includes(own), `seed ${seed} ${one.path}: baseline word ${own} missing`);
        }
      }

      for (const [word, idx] of keptWords) {
        if (removedWords.has(word) || refusedWords.has(word)) continue;
        const one = notes[idx]!;
        const diskPlain = plain(kit.readRaw(one.path)!);
        const inPane = openPanes.some(p => p.path === one.path && p.text.includes(word));
        const inHeld = kit.engine.heldSnapshots(one.path).some(s => s.includes(word));
        const inRecord = [...kit.files].some(([key, text]) => key.startsWith("device:") && text.includes(word));
        const waitingRemote = !cleanSaved.has(one.path) && one.remote.includes(word);
        assert.ok(
          diskPlain.includes(word) || inPane || inHeld || inRecord || waitingRemote,
          `seed ${seed} ${one.path}: word ${word} was silently lost`,
        );
      }
    });
  }
});

it("keeps a person's paste or drop marked through a burst of typing, but not a plugin insertion", { tags: ["property.edit-credit"] }, async t => {
  const { world, kit } = makeEnv();
  t.after(() => kit.dispose());
  const path = "Draft.md";
  kit.seed(path, "one");
  const pane = kit.openPane(path);
  const edit = (text: string, source: boolean | "pasted") => kit.engine.onPaneEdited(path, pane, text, source, false);
  edit("one!", true);
  edit("one!two", "pasted");
  edit("one!two.", true);
  await world.run();
  edit("one!two.!", "pasted");
  edit("one!two.!plugin", false);
  await world.run();
  assert.deepEqual(kit.events.map(e => e.origin), [{ is: "typed", pasted: true }, { is: "other" }]);
});
