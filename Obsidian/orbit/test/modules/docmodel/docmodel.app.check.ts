// Writing into notes in the real Obsidian, with the real store and the real way to the file, in an isolated profile and vault: node test/modules/docmodel/docmodel.app.check.ts [desk | door | phone] [folder for pictures] [part of the name of one step]
import assert from "node:assert/strict";
import { readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, installWith, pastFirstPage, walk } from "../../e2e/hand.ts";
import type { Driver } from "./keeper.ts";

export const appParts = ["desk", "door", "phone"] as const;
const [scenario = appParts[0], shots, only = ""] = process.argv.slice(2), META = 4, WORDS = "The dam holds back 120 million tonnes.";
const DELTA = "# Delta\n\nThe coast retreats each year.\n\n" + WORDS + "\n\n- [ ] call Anna\n- [ ] ask for the figures\n\nThe last paragraph stands here.\n";
const MIXED = "\uFEFF# Mixed\r\n\r\nWritten on Windows.\r\n\r\nA line of a Mac.\n\nThe end 🙂.\r\n";
const KEPT = "# Kept\n\n<keeper>\n3 boats\nseen: never\n</keeper>\n\nMine.\n\nThe last line.\n", kept = Object.fromEntries(["Open", "Closed", "Both", "Pair", "Between", "Stopped", "Left", "Cut", "Own"].map(name => [`Kept ${name}.md`, KEPT]));
const DIARY = "# Diary\n\nThe doctor comes on Friday.\n";
const long = KEPT + Array.from({ length: 300 }, (_, i) => `\nParagraph ${i} of a long note.\n`).join("");
const session = await openOrbitApp({ name: "docmodel", deadlineMs: 170_000, seedFiles: { ...kept, "Passage.md": "The river\nruns east.\n\nOther.\n", "Examples.md": "~~~orbit-example\nfirst\n~~~\n\n~~~orbit-example\nfail\n~~~\n\n~~~orbit-example\nlast\n~~~\n", "Private/Diary.md": DIARY, "Kept Long.md": long, "Code.md": "```js\nx\n```\n", "Delta.md": DELTA, "Formats.md": "First\n\nLast\n", "Mixed.md": MIXED, "Mixed open.md": MIXED, "Closed.md": DELTA, "Twice.md": DELTA, "Disk.md": DELTA, "Answer.md": DELTA, "Last.md": "# Last\n\nNo line break behind me", "Other.md": "# Other\n", "Formula.md": "$x$\n" } });
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, scenario + "-"));
const file = (name: string) => readFile(join(session.vault, name), "utf8"), rest = (ms = 700) => new Promise(done => setTimeout(done, ms));

if (scenario === "door") await installWith(session.pluginDir, "../../test/modules/docmodel/keeper.ts");

const ready = async () => {
  await hand.until("the kernel runs", () => (window as any).app.plugins.plugins.orbit?.running);
  if (scenario === "door") {
    await keeper.start();
    await hand.until("the keeper has its notes", () => (window as any).keeper.isReady());
  }
  await hand.run(() => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running, ada = () => orbit.as({ person: orbit.me.me, agent: { id: "alphaino" } }, "tool");
    const it = (window as any).check = {
      async call(name: string, input: unknown) { try { return { out: (await ada().call(orbit.named(name), input)).out }; } catch (error: any) { return { refused: error.code, says: error.says?.en ?? String(error), detail: error.detail }; } },
      async open(path: string, where?: string) { const { workspace, vault } = (window as any).app, leaf = where ? workspace.getLeaf("split", where) : workspace.getLeaf(false); await leaf.openFile(vault.getFileByPath(path), { state: { mode: "source", source: false } }); },
      editors(path: string) { return (window as any).app.workspace.getLeavesOfType("markdown").filter((leaf: any) => leaf.view.file?.path === path).map((leaf: any) => leaf.view.editor.cm); },
      put(path: string, words: string, which = 0) { const cm = it.editors(path)[which], at = cm.state.doc.toString().indexOf(words) + words.length; cm.focus(); cm.dispatch({ selection: { anchor: at }, scrollIntoView: true }); },
      answers: undefined as any, answer: undefined as any,
    };
    orbit.me.items(orbit.part("docmodel").of.points.find((one: any) => one.id === "docmodel.growing"), (items: any[]) => { it.answers = items[0]?.code; });
    return orbit.part("docmodel").start().then(() => undefined);
  });
};
const call = (name: string, input: unknown): Promise<any> => hand.run((name: string, input: unknown) => (window as any).check.call(name, input), name, input);
const open = (path: string, where?: string) => hand.run((path: string, where?: string) => (window as any).check.open(path, where), path, where);
const put = (path: string, words: string, which = 0) => hand.run((path: string, words: string, which: number) => (window as any).check.put(path, words, which), path, words, which);
const texts = (path: string): Promise<string[]> => hand.run((path: string) => (window as any).check.editors(path).map((cm: any) => cm.state.doc.toString()), path);
const read = async (path: string, words: string) => { const { out, says } = await call("docmodel.get", { file: path, words }); assert.ok(out, says); return { at: out.blocks[0].at as string, since: out.version as string }; };
const patch = async (path: string, since: string | undefined, edits: unknown[]) => { const done = await call("docmodel.patch", { file: path, ...(since && { since }), edits }); assert.ok(done.out, done.says); return done.out; };
const saved = async (name: string, wanted: string) => { for (const end = Date.now() + 6000; Date.now() < end && await file(name) !== wanted; await rest(80)); assert.equal(await file(name), wanted); };
const begin = async (path: string, at: string, since: string, key: string, where = "after") => assert.equal(await hand.run(async (file: string, at: string, since: string, key: string, where: string) => {
  const it = (window as any).check, { orbit } = (window as any).app.plugins.plugins.orbit.running;
  it.answer = await it.answers.begin({ file, at, since, where, key }, orbit.as({ person: orbit.me.me, agent: { id: "alphaino" } }, "tool"));
  return it.answer.state ?? JSON.stringify(it.answer);
}, path, at, since, key, where), "open");
const push = (more: string) => hand.run((more: string) => (window as any).check.answer.push(more), more);
const finish = (): Promise<any> => hand.run(async () => { const { refused, saved } = await (window as any).check.answer.finish(); return { refused, saved }; });
const box = () => hand.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-growing")].map(one => one.innerText.replace(/\n+/g, "\n").trim()));

const steps: [string, () => Promise<void>][] = [
  ["a person types in the paragraph in which an agent changes a word: every letter stands, and so does the word; one undo takes back the agent's", async () => {
    await open("Delta.md");
    const { at, since } = await read("Delta.md", "tonnes");
    await put("Delta.md", "million tonnes");
    let writing: Promise<any> | undefined;
    for (const [i, letter] of [..." or so, they say"].entries()) { await hand.type(letter); if (i === 5) writing = patch("Delta.md", since, [{ do: "words", at, find: "120", text: "118" }]); }
    assert.ok((await writing).saved !== undefined);
    const wanted = DELTA.replace("120 million tonnes", "118 million tonnes or so, they say");
    assert.deepEqual(await texts("Delta.md"), [wanted]);
    await saved("Delta.md", wanted);
    const now = await read("Delta.md", "retreats");
    await patch("Delta.md", now.since, [{ do: "replace", at: now.at, text: "The coast stays." }, { do: "insert", at: now.at, text: "Or does it?" }]);
    await hand.key("z", "KeyZ", 90, META);
    assert.deepEqual(await texts("Delta.md"), [wanted]);
    await saved("Delta.md", wanted);
  }],
  ["nothing is written into the middle of a character that is being composed", async () => {
    const { at, since } = await read("Delta.md", "last paragraph");
    await put("Delta.md", "stands here");
    await session.host.cdp!.send("Input.imeSetComposition", { text: "nihao", selectionStart: 5, selectionEnd: 5 });
    const writing = patch("Delta.md", since, [{ do: "words", at, find: "last", text: "final" }]);
    await rest(300);
    assert.ok((await texts("Delta.md"))[0]!.includes("The last paragraph"));
    await hand.type("你好");
    await writing;
    assert.ok((await texts("Delta.md"))[0]!.includes("The final paragraph stands here你好."));
  }],
  ["a note that is open twice: both editors and the file have the change, also after typing in turns in both", async () => {
    await open("Twice.md");
    await open("Twice.md", "vertical");
    await rest();
    const { at, since } = await read("Twice.md", "tonnes");
    for (const which of [0, 1, 0]) { await put("Twice.md", "million tonnes", which); await hand.type(String(which)); await rest(120); }
    const done = await call("docmodel.patch", { file: "Twice.md", since, edits: [{ do: "words", at, find: "120", text: "118" }] });
    assert.ok(done.out, done.says);
    const both = await texts("Twice.md");
    assert.equal(both.length, 2);
    assert.equal(both[0], both[1]);
    assert.ok(/118 million tonnes[01]{3}\./.test(both[0]!), both[0]);
    await saved("Twice.md", both[0]!);
  }],
  ["merge markers: Orbit leaves the note alone; a person types and chooses a version", async () => {
    const name = "Harbour.md";
    const conflict = "<<<<<<< HEAD\nOurs\n||||||| base\nBefore\n=======\nTheirs\n>>>>>>> origin/main";
    const text = "# Harbour\n\n- [ ] Load coal\n\n" + conflict + "\n\n# Leave alone\n\nLast\n";
    await hand.run(async (name: string, text: string) => { await (window as any).app.vault.create(name, text); }, name, text);
    await open(name);
    const { at, since } = await read(name, "Load coal");
    const no = await call("docmodel.patch", { file: name, since, edits: [{ do: "words", at, find: "[ ]", text: "[x]" }] });
    assert.equal(no.refused, "in-conflict", no.says);
    assert.equal(await file(name), text);
    await put(name, "Last");
    await hand.type("!");
    await saved(name, text.replace("Last", "Last!"));
    await hand.picture("conflict");
    const outline = (await call("docmodel.get-outline", { file: name })).out;
    const { section, version } = (await call("docmodel.get", { file: name, at: outline.headings[0].at })).out;
    await patch(name, version, [{ do: "replace", at: section, text: "# Harbour\n\n- [ ] Load coal\n\nTheirs" }]);
    await saved(name, text.replace("Last", "Last!").replace(conflict, "Theirs"));
    await hand.picture("resolved");
  }],
  ["file bytes: Obsidian's list, quotation and comment commands leave the place of an answer exact", async () => {
    const name = "Formats.md";
    await open(name);
    for (const id of ["toggle-checklist-status", "toggle-bullet-list", "toggle-numbered-list", "toggle-blockquote", "toggle-comments"]) {
      await put(name, "First");
      const { since, at } = await read(name, "Last");
      const before = (await texts(name))[0]!;
      assert.ok(await hand.run((id: string) => (window as any).app.commands.executeCommandById("editor:" + id), id), id);
      const changed = (await texts(name))[0]!;
      assert.notEqual(changed, before, id);
      const { out: done, says } = await call("docmodel.patch", { file: name, since, edits: [{ do: "replace", at, text: "Changed" }] });
      assert.ok(done, id + ": " + says);
      assert.equal((await texts(name))[0], changed.replace("Last", "Changed"), id);
      await patch(name, done.version, done.back);
      await saved(name, changed);
    }
    await hand.picture("formatting");
  }],
  ["file bytes: a closed note is changed in its file, and line ends and marks of Windows stay where they are, open or closed", async () => {
    const { at, since } = await read("Closed.md", "tonnes");
    assert.equal((await patch("Closed.md", since, [{ do: "words", at, find: "120", text: "118" }])).saved, true);
    assert.equal(await file("Closed.md"), DELTA.replace("120", "118"));
    const wanted = MIXED.replace("on Windows", "on an old PC").replace("a Mac.", "a Mac.\n\nAdded.");
    for (const name of ["Mixed.md", "Mixed open.md"]) {
      if (name === "Mixed open.md") { await open(name); await rest(); }
      const mixed = await read(name, "Windows"), mac = await read(name, "Mac");
      await patch(name, mac.since, [{ do: "words", at: mixed.at, find: "Windows", text: "an old PC" }, { do: "insert", at: mac.at, text: "Added." }]);
      await rest(300);
      const got = await file(name);
      assert.equal(got, wanted, name);
    }
  }],
  ["another program changes the file, closed or open: the write is refused with what stands there now, gets through at the second try, and all words are kept", async () => {
    const first = await read("Disk.md", "tonnes");
    await writeFile(join(session.vault, "Disk.md"), DELTA.replace("120", "121"));
    await rest(500);
    const no = await call("docmodel.patch", { file: "Disk.md", since: first.since, edits: [{ do: "remove", at: first.at }] });
    assert.ok(no.refused && no.detail.refused[0].candidates[0].text.includes("121"), JSON.stringify(no));
    assert.equal(await file("Disk.md"), DELTA.replace("120", "121"));
    await patch("Disk.md", no.detail.version, [{ do: "words", at: no.detail.refused[0].candidates[0].at, find: "121", text: "122" }]);
    await open("Disk.md");
    await rest();
    const { at, since } = await read("Disk.md", "tonnes");
    await writeFile(join(session.vault, "Disk.md"), DELTA.replace("120", "122").replace("stands here", "stands there"));
    const unsure = await call("docmodel.patch", { file: "Disk.md", since, edits: [{ do: "words", at, find: "122", text: "123" }] });
    assert.equal(unsure.refused, "unsure", "a change from the disk proves nothing, also in an open note");
    await patch("Disk.md", unsure.detail.version, [{ do: "words", at: unsure.detail.refused[0].candidates[0].at, find: "122", text: "123" }]);
    await saved("Disk.md", DELTA.replace("120", "123").replace("stands here", "stands there"));
    assert.deepEqual(await texts("Disk.md"), [await file("Disk.md")]);
  }],
  ["reading writes nothing", async () => {
    const before = (await stat(join(session.vault, "Other.md"))).mtimeMs;
    await call("docmodel.get-outline", { file: "Other.md" });
    await call("docmodel.get", { file: "Other" });
    await rest(300);
    assert.equal((await stat(join(session.vault, "Other.md"))).mtimeMs, before);
  }],
  ["an answer grows beside its block while the person writes, enters the note once, and one undo takes it back", async () => {
    // The first formula of a session makes Obsidian replace the first letter by itself, which is a step of undo.
    await open("Formula.md");
    await rest(900);
    await open("Answer.md");
    const { at, since } = await read("Answer.md", "tonnes");
    await begin("Answer.md", at, since, "one");
    await put("Answer.md", "million tonnes");
    const answer = "About a **third** of it:\n\n| Year | Tonnes |\n| --- | --- |\n| 1990 | 120 |\n\n- [ ] check $E = mc^2$\n";
    let typed = "";
    for (const [i, token] of answer.match(/\s*\S+/g)!.entries()) { await push(token); if (i % 3 === 0) { typed += "x"; await hand.type("x"); } }
    await put("Answer.md", "stands here");
    await hand.type(", still");
    const mine = DELTA.replace("million tonnes", "million tonnes" + typed).replace("stands here", "stands here, still");
    assert.deepEqual(await texts("Answer.md"), [mine]);
    await hand.until("the answer is drawn", () => document.querySelector(".orbit-growing table td") && document.querySelector(".orbit-growing strong"));
    await rest(300);
    await hand.picture("growing");
    const beside = await hand.run(() => { const lines = [...document.querySelectorAll(".cm-line")], block = lines.find(one => one.textContent!.includes("million"))!.getBoundingClientRect(), box = document.querySelector(".orbit-growing")!.getBoundingClientRect(), next = lines.find(one => one.textContent!.includes("call Anna"))!.getBoundingClientRect(); return [block.bottom <= box.top + 1, box.bottom <= next.top + 1, box.width <= document.querySelector(".cm-content")!.getBoundingClientRect().width + 1, box.bottom - document.querySelector(".orbit-growing-ground")!.lastElementChild!.getBoundingClientRect().bottom < 40]; });
    assert.deepEqual(beside, [true, true, true, true], "directly behind its block, before the next, no wider than the text, no higher than the answer");
    assert.equal((await finish()).refused, undefined);
    assert.deepEqual(await box(), []);
    const whole = mine.replace(typed + ".", typed + ".\n\n" + answer.trimEnd());
    assert.deepEqual(await texts("Answer.md"), [whole]);
    await saved("Answer.md", whole);
    await hand.picture("written");
    await hand.key("z", "KeyZ", 90, META);
    assert.deepEqual(await texts("Answer.md"), [mine]);
    await saved("Answer.md", mine);
  }],
  ["letters, Enter and Backspace beside a shown answer do what they do without one, also on the last line of a note", async () => {
    const enter = () => hand.key("Enter", "Enter", 13), back = () => hand.key("Backspace", "Backspace", 8);
    for (const [name, words, whole] of [["Answer.md", "tonnesxxxxxxxxx.", null], ["Last.md", "behind me", null], ["Answer.md", "Delta", null]] as const) {
      const results: string[] = [];
      for (const isShown of [false, true]) {
        await open("Other.md");
        await writeFile(join(session.vault, name), name === "Last.md" ? "# Last\n\nNo line break behind me" : DELTA.replace("million tonnes", "million tonnesxxxxxxxxx"));
        await rest(300);
        await open(name);
        await rest(200);
        if (isShown) { const { at, since } = await read(name, words); await begin(name, at, since, "keys-" + name + words); await push("One.\n\nTwo."); await rest(200); }
        await put(name, words);
        await hand.type("a"); await hand.type("b"); await enter(); await hand.type("c"); await enter(); await hand.type("d"); await back(); await back(); await back(); await hand.type("e");
        await hand.key("ArrowDown", "ArrowDown", 40); await hand.type("f"); await rest(150);
        results.push((await texts(name))[0]!);
        if (isShown) await hand.run(() => (window as any).check.answer.drop());
      }
      assert.equal(results[1], results[0], name + " " + words + String(whole ?? ""));
    }
  }],
  ["the note is closed and opened again, and opened a second time, while the answer grows: it is there each time", async () => {
    const { at, since } = await read("Answer.md", "retreats");
    await begin("Answer.md", at, since, "two");
    await push("Because the dam");
    await hand.until("it is drawn", () => document.querySelector(".orbit-growing")?.textContent?.includes("Because"));
    await open("Other.md");
    await rest();
    assert.deepEqual(await box(), []);
    await push(" keeps the sand.");
    await open("Answer.md");
    await hand.until("it stands there again", () => document.querySelector(".orbit-growing")?.textContent?.includes("Because the dam keeps the sand."));
    await open("Answer.md", "vertical");
    await hand.until("in both", () => document.querySelectorAll(".orbit-growing").length >= 2);
    await hand.run(() => (window as any).check.answer.drop());
    assert.deepEqual(await box(), []);
    assert.ok(!(await file("Answer.md")).includes("Because"));
  }],
  ["its paragraph is deleted: the answer says so, enters nowhere, and comes home with the undo", async () => {
    await hand.run(() => { const [, second] = (window as any).app.workspace.getLeavesOfType("markdown").filter((leaf: any) => leaf.view.file?.path === "Answer.md"); second?.detach(); });
    await open("Other.md");
    await writeFile(join(session.vault, "Answer.md"), DELTA);
    await rest(300);
    await open("Answer.md");
    await rest(200);
    const { at, since } = await read("Answer.md", "retreats");
    await begin("Answer.md", at, since, "three");
    await push("It has no home now.");
    await hand.run(() => { const [cm] = (window as any).check.editors("Answer.md"), from = cm.state.doc.toString().indexOf("The coast"); cm.focus(); cm.dispatch({ changes: { from, to: cm.state.doc.toString().indexOf("The dam") }, userEvent: "delete.selection" }); });
    await hand.until("it says so", () => document.querySelector(".orbit-growing[data-lost] .orbit-growing-lost"));
    await hand.picture("lost");
    assert.equal((await finish()).refused[0].why, "homeless");
    await hand.key("z", "KeyZ", 90, META);
    await hand.until("it is home", async () => { await (window as any).check.call("docmodel.get-outline", { file: "Answer.md" }); return !!document.querySelector(".orbit-growing:not([data-lost])"); });
    assert.equal((await finish()).refused, undefined);
    assert.ok((await texts("Answer.md"))[0]!.includes("The coast retreats each year.\n\nIt has no home now.\n\nThe dam"));
  }],
  ["a person writes over the whole paragraph, letter by letter or with a paste, also the same words: the answer enters nowhere, the undo brings it home, and nobody else gets its key", async () => {
    const WHOLE = "The coast retreats each year.";
    for (const how of ["typed", "pasted"]) {
      const { at, since } = await read("Answer.md", "retreats"), before = (await texts("Answer.md"))[0]!;
      await begin("Answer.md", at, since, how);
      assert.equal(await hand.run(async (at: string, since: string, key: string) => {
        const it = (window as any).check, { orbit } = (window as any).app.plugins.plugins.orbit.running;
        return (await it.answers.begin({ file: "Answer.md", at, since, where: "after", key }, orbit.as({ person: orbit.me.me, agent: { id: "alphaino" } }, "tool"))).refused?.[0].why;
      }, at, since, how), "busy");
      await push("Said once it was " + how + ".");
      await hand.run(() => { const [cm] = (window as any).check.editors("Answer.md"), line = cm.state.doc.line(3); cm.focus(); cm.dispatch({ selection: { anchor: line.from, head: line.to } }); });
      await rest(100);
      if (how === "typed") { await hand.type(WHOLE[0]!); await hand.type(WHOLE.slice(1)); }
      else await hand.run((text: string) => { const clipboardData = new DataTransfer(); clipboardData.setData("text/plain", text); (window as any).check.editors("Answer.md")[0].contentDOM.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true })); }, WHOLE);
      await hand.until("it says so", () => document.querySelector(".orbit-growing[data-lost] .orbit-growing-lost"));
      assert.equal((await texts("Answer.md"))[0], before);
      assert.equal((await finish()).refused[0].why, "homeless");
      await hand.key("z", "KeyZ", 90, META);
      assert.equal((await texts("Answer.md"))[0], before);
      assert.equal((await finish()).refused, undefined);
      assert.equal((await texts("Answer.md"))[0], before.replace(WHOLE, WHOLE + "\n\nSaid once it was " + how + "."));
    }
  }],
];
const keeper = new Proxy({}, { get: (_, name: string) => (...all: unknown[]) => hand.run((name: string, all: unknown[]) => (window as any).keeper[name](...all), name, all) }) as { [Name in keyof Driver]: (...all: Parameters<Driver[Name]>) => Promise<Awaited<ReturnType<Driver[Name]>>> };
const count = (text: string, words: string) => text.split(words).length - 1, one = async (path: string) => { const [text, ...more] = await texts(path); assert.deepEqual(more, more.map(() => text), path + " reads the same in every window"); return text!; };
/** What somebody does while a write waits at the file: its words stand in the open note, and nothing more is asked. */
async function atTheFile<T>(path: string, begin: () => Promise<T>, meanwhile: () => Promise<unknown>) {
  await keeper.hold(path);
  const writing = begin();
  try { await hand.until("the write waits at the file", () => (window as any).keeper.isHeld()); await meanwhile(); }
  finally { await keeper.release(); }
  return writing;
}
const settled = (path: string, writes: number) => hand.until(`${writes} writes into ${path} are known to be saved`, (path: string, writes: number) => { const states = (window as any).keeper.receipts(path); return states.length === writes && states.every((state: string) => state === "saved"); }, path, writes);
const FIRST = { file: "Kept Closed.md", now: "a new boat", key: "first" };
const door: typeof steps = [
  ["document core: a partial line quotes the block, typing tells of one block, and naming it is reversible", async () => {
    const fileName = "Passage.md";
    await open(fileName);
    await put(fileName, "east");
    await hand.type("ward");
    await hand.until("only the changed paragraph", () => (window as any).lastBlocks?.length === 1 && (window as any).lastBlocks[0].is === "changed");
    const { out, says } = await call("docmodel.excerpt", { file: fileName, line: 1 });
    assert.ok(out, says);
    assert.equal(out.passage.markdown, "The river\nruns eastward.");
    const { at, since } = await read(fileName, "eastward");
    const named = await patch(fileName, since, [{ do: "pin", at, text: "orbit-river" }]);
    await saved(fileName, "The river\nruns eastward. ^orbit-river\n\nOther.\n");
    await hand.picture("named");
    await patch(fileName, named.version, named.back);
    await saved(fileName, "The river\nruns eastward.\n\nOther.\n");
  }],
  ["document core: one broken renderer is recorded and its two neighbours still draw", async () => {
    await hand.run(async () => {
      const { workspace, vault } = (window as any).app;
      await workspace.getLeaf(false).openFile(vault.getFileByPath("Examples.md"), { state: { mode: "preview" } });
    });
    await hand.until("both examples and the reported failure", () => {
      const app = (window as any).app, text = app.workspace.activeLeaf.view.contentEl.innerText;
      return text.includes("Drawn: first") && text.includes("Drawn: last")
        && app.plugins.plugins.orbit.running.orbit.problems.some((item: any) => item.where === "keeper.example" && item.error.message === "Broken example");
    });
    await hand.picture("isolated");
  }],
  ["a module writes into an open note while a person types beside it: every letter stands, one undo takes back the module's step, and upkeep is no step", async () => {
    const file = "Kept Open.md";
    await open(file);
    await put(file, "The last line");
    let writing: ReturnType<Driver["write"]> | undefined;
    for (const [i, letter] of [..." grows"].entries()) { await hand.type(letter); if (i === 2) writing = keeper.write("me", { file, was: "3 boats", now: "4 boats" }); }
    const wanted = KEPT.replace("3 boats", "4 boats").replace("last line", "last line grows");
    assert.equal((await writing)?.out?.already, false);
    assert.equal(await one(file), wanted);
    await saved(file, wanted);
    assert.ok((await keeper.write("ao", { file, was: "4 boats", now: "5 boats" })).out);
    assert.ok((await keeper.write("me", { file, was: "never", now: "today", undo: "none" })).out);
    await hand.key("z", "KeyZ", 90, META);
    await saved(file, wanted.replace("never", "today"));
    assert.equal(await one(file), wanted.replace("never", "today"));
  }],
  ["a closed note, for an agent that may do nothing but what the module does there: once under one key, whatever a person does with it later", async () => {
    const line = await keeper.write("narrow", FIRST), wanted = KEPT.replace("</keeper>", "a new boat\n</keeper>");
    assert.deepEqual([line.out?.saved, line.out?.already], [true, false], line.says);
    assert.equal(await file(FIRST.file), wanted);
    assert.equal((await keeper.write("narrow", { file: FIRST.file, was: "Mine.", now: "Yours." })).refused, "not-allowed");
    await open(FIRST.file);
    await put(FIRST.file, "a new boat");
    for (const _ of "a new boat") await hand.key("Backspace", "Backspace", 8);
    await hand.type("sold");
    assert.equal((await keeper.write("narrow", FIRST)).out?.already, true);
    assert.ok((await keeper.write("narrow", { ...FIRST, now: "another boat" })).refused, "one key is one piece of work");
    await saved(FIRST.file, wanted.replace("a new boat", "sold"));
    const made = await keeper.create("ao", "New folder/Made.md", "# Made\n", "made");
    assert.deepEqual([made.out?.already, await file("New folder/Made.md")], [false, "# Made\n"], made.says);
    assert.equal((await keeper.create("ao", "New folder/Made.md", "# Made\n", "made")).out?.already, true);
  }],
  ["what an agent has read in the person's own chat goes into no note that others read, and for an answer that others read the private note isn't there", async () => {
    const diary = "Private/Diary.md", shared = "Kept Own.md", secret = "The doctor comes on Friday.", insert = (text: string) => [{ do: "insert" as const, text }];
    const [hidden, absent] = [await keeper.read("ao", diary), await keeper.read("ao", "Private/Nothing.md")];
    assert.deepEqual([hidden.refused, hidden.says], ["no-note", absent.says]);
    const before = await keeper.patch("own", { file: shared, edits: insert("Before it has read.") });
    assert.ok(before.out, before.says);
    const read = await keeper.read("own", diary);
    assert.ok(read.out?.blocks.some(({ text }) => text === secret), read.says);
    for (const told of [await keeper.patch("own", { file: shared, edits: insert(secret) }), await keeper.write("own", { file: shared, now: secret }), await keeper.create("own", "Told.md", secret + "\n", "told")]) assert.equal(told.refused, "private", told.says);
    await assert.rejects(keeper.begin("own", { file: shared, at: "", where: "end", key: "told" }));
    assert.deepEqual([await file(shared), await stat(join(session.vault, "Told.md")).catch(() => "none")], [KEPT + "\nBefore it has read.\n", "none"]);
    const denied = await keeper.patch("ao", { file: diary, edits: insert("Shared edit") });
    assert.equal(denied.refused, "no-note", denied.says);
    const upkeep = await keeper.write("me", { file: diary, was: secret, now: "Automatic edit", undo: "none" });
    assert.equal(upkeep.refused, "forbidden", upkeep.says);
    assert.equal(await file(diary), DIARY);
    const kept = await keeper.patch("own", { file: diary, edits: insert("Private reminder.") });
    assert.equal(kept.out?.saved, true, kept.says);
    assert.equal(await file(diary), DIARY + "\nPrivate reminder.\n");
  }],
  ["two agents write into one note and into another at once while a person types: every word is there once, and the same calls again write nothing", async () => {
    const [first, second] = ["Kept Both.md", "Kept Pair.md"] as const, bo = (file: string) => ({ file, edits: [{ do: "insert" as const, text: "By Bo." }], key: "at once" });
    await open(first);
    await put(first, "The last line");
    const calls = () => Promise.all([keeper.write("ao", { file: first, now: "by Ao", key: "at once" }), keeper.patch("bo", bo(first)), keeper.write("bo", { file: second, now: "by Bo", key: "beside" }), keeper.patch("ao", { ...bo(second), key: "beside" })]);
    const writing = calls();
    for (const letter of " grows") await hand.type(letter);
    for (const { out, says } of await writing) assert.equal(out?.already, false, says);
    for (const { out, says } of await calls()) assert.equal(out?.already, true, says);
    await settled(first, 2);
    await settled(second, 2);
    const wanted = (line: string) => KEPT.replace("</keeper>", line + "\n</keeper>") + "\nBy Bo.\n";
    assert.equal(await one(first), wanted("by Ao").replace("last line", "last line grows"));
    await saved(first, await one(first));
    assert.equal(await file(second), wanted("by Bo"));
  }],
  ["another program changes the file at the last moment and the person types on: the write is known to be saved as soon as the file has it, and never comes a second time", async () => {
    const path = "Kept Between.md", line = { file: path, now: "in between", key: "between" };
    await open(path);
    await put(path, "The last line");
    const done = await atTheFile(path, () => keeper.write("ao", line), async () => { await hand.type(" grows"); await writeFile(join(session.vault, path), KEPT.replace("Mine.", "Theirs.")); });
    assert.deepEqual([done.out?.saved, done.out?.already, await keeper.receipts(path)], [false, false, ["pending"]], done.says);
    for (const letter of " on") { await hand.type(letter); await rest(60); }
    await settled(path, 1);
    const wanted = KEPT.replace("</keeper>", "in between\n</keeper>").replace("Mine.", "Theirs.").replace("last line", "last line grows on");
    await saved(path, wanted);
    assert.equal(await one(path), wanted);
    await put(path, "in between");
    for (const _ of "in between") await hand.key("Backspace", "Backspace", 8);
    assert.equal((await keeper.write("ao", line)).out?.already, true);
    await saved(path, wanted.replace("in between", ""));
  }],
  ["an agent is stopped while its words stand in a note that is open twice: they go, the file never has them, and undo and redo know only what the person did", async () => {
    const path = "Kept Stopped.md";
    await open(path);
    await open(path, "vertical");
    await rest();
    for (const [i, line] of [{ now: "not wanted" }, { was: "3 boats", now: "not wanted" }].entries()) {
      const start = await one(path), key = "stopped " + i, call = () => keeper.write("bo", { file: path, key, ...line });
      await put(path, "Mine");
      await hand.type(" typed");
      const done = await atTheFile(path, call, async () => {
        for (const text of await texts(path)) assert.equal(count(text, "not wanted"), 1);
        await hand.picture("before the stop " + i);
        await put(path, "The last line");
        await hand.type(" too");
        await keeper.stop("bo");
      });
      assert.ok(done.refused, "it is told");
      const wanted = start.replace("Mine", "Mine typed").replace("The last line", "The last line too");
      for (const text of await texts(path)) assert.equal(count(text, "not wanted"), 0);
      await hand.type(" late");
      await hand.picture("after the stop " + i);
      await saved(path, wanted.replace(" too", " too late"));
      await rest(300);
      assert.equal(await one(path), wanted.replace(" too", " too late"));
      assert.deepEqual(await keeper.receipts(path), []);
      const seen: string[] = [];
      for (let i = 0; i < 4; i++) { await hand.key("z", "KeyZ", 90, META); seen.push((await texts(path))[0]!); }
      for (let i = 0; i < 4; i++) { await hand.key("Z", "KeyZ", 90, META | 8); seen.push((await texts(path))[0]!); }
      assert.deepEqual([...new Set(seen)], [wanted, start.replace("Mine", "Mine typed"), start, wanted.replace(" too", " too late")]);
      for (let i = 0; i < 3; i++) await hand.key("z", "KeyZ", 90, META);
      await saved(path, start);
      await rest(300);
    }
    assert.equal((await keeper.write("bo", { file: path, now: "wanted now", key: "stopped 0" })).out?.already, false);
    await saved(path, KEPT.replace("</keeper>", "wanted now\n</keeper>"));
  }],
  ["a long note stays where the person reads while an agent's words come and go above", async () => {
    const path = "Kept Long.md", top = () => hand.run((path: string) => { const { scrollTop } = (window as any).check.editors(path)[0].scrollDOM; return Math.round(scrollTop); }, path);
    await open(path);
    await put(path, "Mine");
    await hand.type(" typed");
    await hand.run((path: string) => { (window as any).check.editors(path)[0].scrollDOM.scrollTop = 1e6; }, path);
    await rest();
    const before = await top();
    assert.ok(before > 1000, String(before));
    const done = await atTheFile(path, () => keeper.write("bo", { file: path, was: "3 boats", now: "4 boats" }), () => keeper.stop("bo"));
    await rest();
    assert.ok(done.refused && !(await one(path)).includes("4 boats") && Math.abs(await top() - before) < 3, String([done.refused, before, await top()]));
  }],
  ["a note that is open to read, as it was opened or turned over from Live Preview: what a module writes stands on the page, in the properties and in the editor behind them, what is refused stands nowhere, and typing goes on from there", async () => {
    const path = "Kept Read.md", turn = (mode: string) => hand.run(async (mode: string) => { const { activeLeaf } = (window as any).app.workspace, now = activeLeaf.getViewState(); await activeLeaf.setViewState({ ...now, state: { ...now.state, mode, source: false } }); }, mode);
    const all = async () => [...await hand.run((path: string) => {
      const { view } = (window as any).app.workspace.getLeavesOfType("markdown").find((leaf: any) => leaf.view.file?.path === path), texts = [view.editor.cm.state.doc.toString(), view.data, view.getViewData()].map(text => /owner: (\w+)/.exec(text)![1] + " " + /(\w+) boats/.exec(text)![1]);
      return [...texts, view.contentEl.querySelector(".metadata-property-value").innerText.trim() + " " + /(\w+) boats/.exec(view.contentEl.querySelector(view.getMode() === "preview" ? ".markdown-preview-view" : ".cm-content").innerText)![1]];
    }, path), await file(path).then(text => /owner: (\w+)/.exec(text)![1] + " " + /(\w+) boats/.exec(text)![1])];
    for (const isTurned of [false, true]) {
      await open("Other.md");
      await writeFile(join(session.vault, path), "---\nowner: ben\n---\n" + KEPT);
      await rest(500);
      await open(path);
      if (!isTurned) { await open("Other.md"); await hand.run(async (path: string) => { const { workspace, vault } = (window as any).app; await workspace.getLeaf(false).openFile(vault.getFileByPath(path), { state: { mode: "preview" } }); }, path); }
      else await turn("preview");
      await rest(500);
      assert.ok((await keeper.write("me", { file: path, was: "3 boats", now: "4 boats" })).out);
      assert.ok((await keeper.write("me", { file: path, was: "owner: ben", now: "owner: gus" })).out);
      await rest(300);
      assert.deepEqual(await all(), Array(5).fill("gus 4"));
      const done = await atTheFile(path, () => keeper.write("bo", { file: path, was: "owner: gus", now: "owner: eve" }), async () => { assert.deepEqual(await all(), [...Array(4).fill("eve 4"), "gus 4"]); await keeper.stop("bo"); });
      assert.ok(done.refused, "it is told");
      assert.deepEqual(await all(), Array(5).fill("gus 4"));
      await hand.picture("page to read");
      await turn("source");
      await rest(300);
      await put(path, "Mine");
      await hand.type(" typed");
      await saved(path, "---\nowner: gus\n---\n" + KEPT.replace("3 boats", "4 boats").replace("Mine", "Mine typed"));
      assert.deepEqual(await all(), Array(5).fill("gus 4"));
    }
  }],
  ["another note takes its place in the same tab while the write waits at the file, or before a file that another program has changed is saved: everything is in the file once, whatever the same call is told", async () => {
    const path = "Kept Left.md", line = (now: string) => ({ file: path, now, key: now }), leave = () => open("Other.md");
    const wanted = (text: string, now: string) => text.replace("</keeper>", now + "\n</keeper>");
    await open(path);
    await rest(200);
    let leaving: Promise<void> | undefined;
    const first = await atTheFile(path, () => keeper.write("ao", line("one")), async () => { leaving = leave(); await rest(200); });
    await leaving;
    await rest();
    assert.equal(await file(path), wanted(KEPT, "one"), first.says);
    assert.equal((await keeper.write("ao", line("one"))).out?.already, true);
    await open(path);
    await rest(200);
    const theirs = wanted(KEPT, "one").replace("Mine.", "Theirs.");
    assert.equal((await atTheFile(path, () => keeper.write("ao", line("two")), () => writeFile(join(session.vault, path), theirs))).out?.saved, false);
    await leave();
    await saved(path, wanted(theirs, "two"));
    assert.equal((await keeper.write("ao", line("two"))).refused, "conflict", "nobody has seen this text while the write could still be followed");
    await rest();
    assert.equal(await file(path), wanted(theirs, "two"));
  }],
  ["an answer that was cut off in a code block is refused, and with what closes it, it stands in the note and everything behind it is what it was", async () => {
    const path = "Kept Cut.md";
    // With the first code of a session Obsidian replaces a letter by itself, which is a step of undo.
    await open("Code.md");
    await rest(900);
    await open(path);
    const { at, since } = await read(path, "Mine");
    assert.equal(await keeper.begin("ao", { file: path, at, since, where: "after", key: "cut" }), "open");
    await keeper.push("It is so:\n\n```js\nconst boats = 3");
    assert.ok((await keeper.finish()).refused, "it would take the last line into its code");
    assert.equal(await one(path), KEPT);
    assert.equal(await keeper.close(), "\n```");
    assert.equal((await keeper.finish()).refused, undefined);
    const wanted = KEPT.replace("Mine.", "Mine.\n\nIt is so:\n\n```js\nconst boats = 3\n```");
    await saved(path, wanted);
    assert.deepEqual(await hand.run((path: string) => { const [cm] = (window as any).check.editors(path); return [...cm.contentDOM.querySelectorAll(".cm-line")].filter((line: any) => /const boats|The last line/.test(line.textContent)).map((line: any) => /codeblock/i.test(line.className)); }, path), [true, false]);
    await hand.picture("closed");
    await put(path, "The last line");
    await hand.key("z", "KeyZ", 90, META);
    assert.equal(await one(path), KEPT);
  }],
  ["Obsidian is closed and opened again: every key still finds what was written under it, and nothing is written twice", async () => {
    const all = ["Kept Closed.md", "Kept Both.md", "Kept Between.md", "Kept Left.md", "New folder/Made.md"], before = await Promise.all(all.map(file));
    await session.relaunch({ enableOrbit: true });
    await ready();
    await pastFirstPage(hand);
    await open("Kept Both.md");
    const again = [await keeper.write("narrow", FIRST), await keeper.write("ao", { file: "Kept Both.md", now: "by Ao", key: "at once" }), await keeper.write("ao", { file: "Kept Between.md", now: "in between", key: "between" }), await keeper.write("ao", { file: "Kept Left.md", now: "one", key: "one" }), await keeper.create("ao", "New folder/Made.md", "# Made\n", "made")];
    assert.deepEqual(again.map(({ out, says }) => out?.already ?? says), again.map(() => true));
    await rest();
    assert.deepEqual(await Promise.all(all.map(file)), before);
  }],
];
const phone: typeof steps = [["on a phone, in Chinese and dark, 360 px wide: the answer stands in the width of the note, its table too, and says when it has lost its place", async () => {
  await hand.run(() => { localStorage.setItem("language", "zh"); const { vault } = (window as any).app; vault.setConfig("theme", "obsidian"); return vault.saveConfig?.(); });
  await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 360, height: 760, deviceScaleFactor: 2, mobile: true });
  await hand.run(() => { setTimeout(() => (window as any).app.emulateMobile(true), 0); });
  await rest(2500);
  await hand.until("the phone stands", () => (window as any).app?.isMobile && (window as any).app.workspace.layoutReady);
  await ready();
  await pastFirstPage(hand);
  await writeFile(join(session.vault, "Answer.md"), "# 三角洲\n\n大坝每年拦住 1.2 亿吨泥沙。\n\n@AlphainO 海岸为什么后退？\n\n- [ ] 给安娜打电话\n");
  await rest(400);
  await open("Answer.md");
  const { at, since } = await read("Answer.md", "海岸");
  await begin("Answer.md", at, since, "phone");
  await push("因为**三分之一**的泥沙留在了大坝后面：\n\n| 年份 | 泥沙 | 海岸线的变化和测量方法 |\n| --- | --- | --- |\n| 1990 | 1.2 亿吨 | 每年后退 3 米，由航空照片测得 |\n\n- [ ] 与 2025 年的测量核对\n");
  await hand.until("it is drawn", () => document.querySelector(".orbit-growing table td"));
  await rest(500);
  const [left, right, box] = await hand.run(() => { const { left, right } = document.querySelector(".orbit-growing")!.getBoundingClientRect(); const table = document.querySelector(".orbit-growing table td")!.getBoundingClientRect(); return [left, right, document.elementFromPoint(table.left + 4, table.top + 4)?.closest(".orbit-growing") && document.body.classList.contains("theme-dark") ? "seen in the dark" : "not seen"]; });
  assert.ok(left >= 0 && right <= 360 && box === "seen in the dark", String([left, right, box]));
  await hand.picture("growing");
  await hand.run(() => { const [cm] = (window as any).check.editors("Answer.md"), text = cm.state.doc.toString(); cm.dispatch({ changes: { from: text.indexOf("@AlphainO"), to: text.indexOf("- [ ]") }, userEvent: "delete.selection" }); });
  await hand.until("it says so", () => document.querySelector(".orbit-growing-lost")?.textContent?.includes("已无法确定所回答的是哪一段"));
  await hand.picture("lost");
  await hand.run(() => (window as any).check.answer.drop());
  await hand.until("it is gone", () => !document.querySelector(".orbit-growing"));
}]];
await walk(session, hand, "docmodel", ready, ({ phone, door }[scenario as string] ?? steps).filter(([name]) => name.includes(only)));
