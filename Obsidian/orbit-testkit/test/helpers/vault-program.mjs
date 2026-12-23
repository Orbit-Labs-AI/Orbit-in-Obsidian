export const VAULT_FILES = Object.freeze({ ".obsidian/app.json": "{}", "notes/a.md": "# A\n", "notes/sub/b.md": "b", "pic.png": "p", ".trash/x.md": "x" });

export async function vaultProgram({ vault, clock, disk }) {
  const seen = [];
  const answers = [];
  for (const name of ["create", "modify", "delete", "rename", "config-changed"]) vault.on(name, (file, before) => seen.push(name + " " + (file?.path ?? file) + (typeof before === "string" ? " from " + before : "")));
  const at = path => vault.getAbstractFileByPath(path);
  const step = async (name, work) => {
    const answer = await clock.until(Promise.resolve(work).then(value => value?.path ?? value ?? null, error => "! " + error.message.replaceAll("\u00a0", " ")));
    await clock.advance(400);
    answers.push({ name, answer, events: seen.splice(0).sort() });
  };
  await clock.until(vault.setupConfig());
  await step("load", vault.load());
  await step("create", vault.create("notes/c.md", "c"));
  await step("create what is there", vault.create("notes/c.md", "x"));
  await step("create in no folder", vault.create("none/x.md", "x"));
  await step("a name with a colon", vault.create("a:b.md", "x"));
  await step("modify", vault.modify(at("notes/c.md"), "cc"));
  await step("process", vault.process(at("notes/c.md"), text => text + "!"));
  await step("process without a change", vault.process(at("notes/c.md"), text => text));
  await step("append", vault.append(at("notes/c.md"), "?"));
  await step("rename onto another", vault.rename(at("notes/c.md"), "notes/a.md"));
  await step("rename the case only", vault.rename(at("notes/c.md"), "notes/C.md"));
  await step("rename a folder", vault.rename(at("notes"), "Docs"));
  answers.push({ name: "files", files: vault.getFiles().map(file => file.path).sort(), children: at("Docs").children.map(child => child.name).sort() });
  await step("delete a full folder", vault.delete(at("Docs/sub")));
  await step("delete it with force", vault.delete(at("Docs/sub"), true));
  await step("trash", vault.trash(at("pic.png"), false));
  await step("create a folder in none", vault.createFolder("New/deep"));
  await step("copy", vault.copy(at("Docs/a.md"), "New/a2.md"));
  disk.outside.write("Docs/out.md", "\ufeffo");
  await step("another program writes", null);
  await step("read drops the byte order mark", vault.read(at("Docs/out.md")));
  disk.outside.write("Docs/out.md", "o2");
  await step("a cached read before the change is seen", vault.cachedRead(at("Docs/out.md")));
  disk.outside.remove("Docs/out.md");
  await step("another program deletes", null);
  await step("read what is missing", vault.readRaw("none.md").catch(error => error.code));
  await step("plugin data that is missing", vault.readPluginData("x"));
  vault.setConfig("useMarkdownLinks", true);
  await clock.advance(1500);
  await step("settings on the disk", vault.readRaw(".obsidian/app.json"));
  answers.push({ name: "paths", paths: disk.paths().sort() });
  return JSON.parse(JSON.stringify(answers));
}
