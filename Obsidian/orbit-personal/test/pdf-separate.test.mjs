import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { pdfApp } from "./helpers/pdf-app.mjs";

const NOTES = { "Set/One.md": "# One\n", "Set/Two.md": "# Two\n", "Set/Sub/One.md": "# One again\n" };

describe("one PDF for each note", () => {
  it("never replaces a PDF that is in the folder already, whatever its letter case", async () => {
    const world = await pdfApp({ files: { ...NOTES, "Out/one.pdf": "annotated", "Out/Two.pdf": "older" } }), folder = world.at("Out");
    const files = ["Set/One.md", "Set/Two.md", "Set/Sub/One.md"].map(world.file);
    await world.plugin.exportSeparately(files, world.plugin.settings, folder);
    assert.deepEqual([world.host.disk.text("Out/one.pdf"), world.host.disk.text("Out/Two.pdf")], ["annotated", "older"]);
    assert.deepEqual(await world.names(folder), ["One 2.pdf", "One 3.pdf", "Two 2.pdf", "Two.pdf", "one.pdf"]);
    await world.host.dispose();
  });

  it("exports the other notes when one of them fails and names the one that did", async () => {
    const world = await pdfApp({ files: { ...NOTES, "Out/keep.txt": "" } });
    world.host.onBuild = job => { if (job.files[0].path === "Set/One.md") throw new Error("The note is gone."); };
    const result = await world.plugin.exportSeparately(["Set/One.md", "Set/Two.md"].map(world.file), world.plugin.settings, world.at("Out"));
    assert.deepEqual([result.count, result.failed.map(entry => entry.file.path), result.failed[0].error.message], [1, ["Set/One.md"], "The note is gone."]);
    assert.deepEqual(await world.names(world.at("Out")), ["Two.pdf", "keep.txt"]);
    await world.host.dispose();
  });

  it("stops before the next note once it is told to", async () => {
    const world = await pdfApp({ files: { ...NOTES, "Out/keep.txt": "" } });
    let stop = false;
    world.host.onPrint = () => { stop = true; };
    const { count } = await world.plugin.exportSeparately(["Set/One.md", "Set/Two.md"].map(world.file), world.plugin.settings, world.at("Out"), { stopped: () => stop });
    assert.equal(count, 1);
    assert.deepEqual(await world.names(world.at("Out")), ["One.pdf", "keep.txt"]);
    await world.host.dispose();
  });
});
