import assert from "node:assert/strict";
import test from "node:test";
import { createMockPdfWorld } from "./helpers/pdf-host.ts";

for (const mode of ["obsidian", "embed", "path", "plain"] as const) {
  test("quick PDF checks the rendered links before a save in " + mode + " mode", { tags: ["export.pdf-quick", "export.pdf-links"] }, async t => {
    const world = await createMockPdfWorld({
      files: { "One.md": "[[Other]]", "Other.md": "Elsewhere" },
      settings: { internalLinks: mode },
      useRealEngine: true,
      saveDialog: async () => "/out/One.pdf",
      async renderMarkdown(_, container) {
        container.innerHTML = '<a class="internal-link" data-href="Other">See also</a>';
      },
    });
    t.after(() => world.dispose());
    await world.module.load();
    const shown: string[] = [];
    world.exports.open = (files, format) => { shown.push(files[0]!.path + ":" + format); };
    await world.clock.until(world.exports.quick(world.note("One.md")));
    assert.deepEqual(shown, mode === "plain" ? [] : ["One.md:pdf"]);
    assert.equal(world.asked.save.length, mode === "plain" ? 1 : 0);
    assert.equal(world.writtenFiles.size, mode === "plain" ? 1 : 0);
    assert.equal(world.resources.openWindows, 0);
    assert.equal(world.module.activeJobs.size, 0);
  });
}

test("quick mobile PDF offers the link choices before applying or sending the job", { tags: ["export.pdf-quick", "export.pdf-links"] }, async t => {
  const world = await createMockPdfWorld({ files: { "One.md": "[[Other]]", "Other.md": "Other" }, available: { available: true, mode: "mobile" } });
  t.after(() => world.dispose());
  await world.module.load();
  const steps: string[] = [];
  world.onBuild = job => {
    steps.push("build");
    job.vaultLinks = () => 1;
    job.printToNative = async () => { steps.push("sent"); throw new Error("unexpected native print"); };
  };
  world.onApply = () => { steps.push("apply"); };
  world.exports.open = (_, format) => { steps.push("dialog:" + format); };
  await world.exports.quick(world.note("One.md"));
  assert.deepEqual(steps, ["build", "dialog:pdf"]);
  assert.equal(world.module.activeJobs.size, 0);
  assert.equal(world.resources.openWindows, 0);
});

test("quick PDF keeps local headings and unresolved targets on the direct path, using the inspected render once", { tags: ["export.pdf-quick", "export.pdf-links"] }, async t => {
  let renders = 0;
  const world = await createMockPdfWorld({
    files: { "One.md": "# First\n\n[[#First]] [[Missing]]" },
    useRealEngine: true,
    saveDialog: async () => "/out/One.pdf",
    async renderMarkdown(_, container) {
      renders++;
      container.innerHTML = '<h1 data-heading="First">First</h1><a class="internal-link" data-href="#First">First</a><a class="internal-link" data-href="Missing">Missing</a>';
    },
  });
  t.after(() => world.dispose());
  await world.module.load();
  await world.clock.until(world.exports.quick(world.note("One.md")));
  assert.equal(renders, 1);
  assert.equal(world.writtenFiles.has("/out/One.pdf"), true);
  assert.deepEqual(world.openedPaths, ["/out/One.pdf"]);
});
