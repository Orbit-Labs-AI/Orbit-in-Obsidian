import test from "node:test";
import assert from "node:assert/strict";
import { createTeam, release, syncFile, SYNC, LIST, APP } from "./held-device.mjs";

const ACCESS = "Tools/obsidian/access.json";

for (const [how, own] of [["merges by itself", {}], ["joins them by itself with the maintainer's own change of the same files", { alpha: { policy: "local" } }]]) {
  test(`what a member writes into the list and the rules stays out on every device when a maintainer's device ${how}, and also after his next edit of these files`, async t => {
    const rules = owners => `${JSON.stringify({ schema: 1, enforce: true, rules: { "Plans/": { owners: ["maint"] }, "Secret/": { owners } } }, null, 2)}\n`, edit = (text, change) => `${JSON.stringify(change(JSON.parse(text)), null, 2)}\n`;
    const team = createTeam({ [SYNC]: syncFile(["maint"]), [LIST]: JSON.stringify(["tasks"]), ...release({ tasks: "v1" }), [APP]: "{\"a\":1}", [ACCESS]: rules(["maint"]) });
    t.after(() => team.cleanup());
    const maint = await team.device("second", { login: "maint", enabled: ["tasks"] }).start(), bob = await team.device("bob", { enabled: ["tasks"] }).start();
    const both = async () => { for (const device of [maint, bob]) await device.cycle(); };
    team.push("a member gives herself rights", { [SYNC]: syncFile(["maint", "mallory"]), [ACCESS]: rules(["mallory"]) }, "mallory");
    maint.write("Notes/meanwhile.md", "text\n");
    if (own.alpha) { maint.write(SYNC, syncFile(["maint"], own)); maint.write(ACCESS, edit(rules(["maint"]), value => ({ ...value, rules: { ...value.rules, "Design/": { owners: ["maint"] } } }))); }
    await both();
    const inForce = async () => [bob.config.trustedMaintainers(), JSON.parse(await bob.config.trustedText(ACCESS)).rules["Secret/"].owners, Object.keys(bob.config.sync.plugins)];
    assert.deepEqual(await inForce(), [["maint"], ["maint"], Object.keys(own)]);
    maint.write(SYNC, edit(maint.read(SYNC), value => ({ ...value, plugins: { ...value.plugins, beta: { policy: "local" } } })));
    maint.write(ACCESS, edit(maint.read(ACCESS), value => ({ ...value, rules: { ...value.rules, "Plans/": { owners: ["maint", "dave"] } } })));
    await both();
    assert.deepEqual(await inForce(), [["maint"], ["maint"], [...Object.keys(own), "beta"]]);
  });
}
