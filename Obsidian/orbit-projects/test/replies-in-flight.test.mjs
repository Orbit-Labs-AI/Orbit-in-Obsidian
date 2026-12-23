import test from "node:test";
import assert from "node:assert/strict";
import { createFakeGitHub, pullRequest } from "./helpers/fake-github.mjs";
import { createViewEnv } from "./helpers/view-env.mjs";

test("a reply on its way while the project settings cannot be read is posted once and leaves no draft", async t => {
  const fake = createFakeGitHub({ repos: { "o/r": { pulls: [pullRequest("o/r", 9)] } } });
  const h = await createViewEnv({ fake }), { plugin, view } = h;
  t.after(() => h.close());
  plugin.openViews = () => [view];
  plugin.confirmGitHub = async () => true;
  const read = plugin.readBindingsText.bind(plugin), settings = await read();
  const interrupt = async () => {
    plugin.readBindingsText = async () => { throw Object.assign(new Error("Not ready"), { code: "NOT_READY" }); };
    await plugin.loadBindings();
    await h.settle();
    assert.equal(view.mode(), "none");
    plugin.readBindingsText = async () => settings;
    await plugin.loadBindings();
    await h.settle();
  };
  view.openItem(9);
  await h.settle();
  view.item.composer.set("Looks good");
  await interrupt();
  assert.equal(view.item.composer.value, "Looks good");
  const release = fake.hold(q => q.method === "POST");
  t.after(release);
  const sent = view.item.composer.submit("comment");
  await h.settle();
  await interrupt();
  await view.item.composer.submit("comment");
  release();
  await sent;
  await h.settle();
  assert.equal(fake.count(q => q.method === "POST" && q.path.endsWith("/comments")), 1);
  assert.equal(view.item.composer.value, "");
  assert.match(view.item.conversation.textContent, /Looks good/);
});
