import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";

const shotsDir = process.argv[2] ?? process.env.ORBIT_APP_PICTURES ?? process.env.ORBIT_GATE_OUT;
const session = await openOrbitApp({
  name: "tool-settings",
  deadlineMs: 110_000,
  seedFiles: {
    "Notes/Welcome.md": "# Welcome\n\nSynthetic vault for tool settings walk.\n",
  },
});

const send = (method: string, params?: Record<string, unknown>) => session.host.cdp!.send(method, params as never);
const hand = new Hand(send, shotsDir && join(shotsDir, "tool-settings-"));

const ready = () => hand.until(
  "kernel and config commands",
  () => !!(window as any).app?.plugins?.plugins?.orbit?.running
    && !!(window as any).app.commands.commands["orbit:config.open"],
);

const callMe = (id: string, input: unknown, withPress = false) => hand.run(
  async (id: string, input: unknown, withPress: boolean) => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    const op = orbit.named(id);
    const opts = withPress ? { press: orbit.press() } : undefined;
    const res = await orbit.me.call(op, input, opts);
    await orbit.still();
    return res?.out ?? null;
  },
  id,
  input,
  withPress,
);

const approvalCount = () => hand.run(() => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  const col = orbit.part("tool").of.collections.find((c: any) => c.id === "tool.approvals");
  return [...orbit.me.all(col)].length;
});

const settingsText = () => hand.run(
  () => (document.querySelector<HTMLElement>(".vertical-tab-content-container")?.innerText ?? "").replace(/\s+/g, " "),
);

const searchText = () => hand.run(
  () => (document.querySelector<HTMLElement>(".orbit-setting-find-results")?.innerText ?? "").replace(/\s+/g, " "),
);

const findButton = (words: string, look: boolean) => {
  const found = [...document.querySelectorAll<HTMLElement>("button, [role=button], [role=menuitem]")]
    .filter(one => one.getClientRects().length && (one.innerText.trim() === words || one.getAttribute("aria-label") === words)).at(-1);
  if (found && !look) found.scrollIntoView({ block: "center" });
  return !!found;
};
const press = async (label: string, words: string) => {
  await hand.until(label + ": no " + words, findButton, words, true);
  await hand.run(findButton, words, false);
  await hand.press(label, words);
};

await walk(session, hand, "tool-settings in Obsidian", ready, [
    ["Agents settings shows tool.approvals default sentence and restores a person exception with saw-time revision", async () => {
      await hand.run(() => {
        const { app } = window as any;
        app.vault.setConfig("settingsPopoutWindow", false);
        app.plugins.plugins.orbit.shell.host.language.value = "en";
        document.body.classList.remove("theme-dark");
        document.body.classList.add("theme-light");
      });
      await callMe("tool.create-approval", { agent: "alphaino", rule: { kind: "ask", operation: "task.create" } }, true);
      assert.equal(await approvalCount(), 1);

      await callMe("config.open", { page: "agents" });
      await hand.until(
        "tool.approvals renders default sentence and exception",
        () => {
          const text = document.querySelector<HTMLElement>(".vertical-tab-content-container")?.innerText ?? "";
          return text.includes("Reversible changes go ahead with Undo") && text.includes("Ask me first");
        },
      );
      await hand.picture("1-agents-approvals");

      await press("restore default approval", "Restore default");
      await hand.until("approval deleted via Press.expect revision", async () => {
        const { orbit } = (window as any).app.plugins.plugins.orbit.running;
        const col = orbit.part("tool").of.collections.find((c: any) => c.id === "tool.approvals");
        return [...orbit.me.all(col)].length === 0;
      });
      assert.equal(await approvalCount(), 0);
      await hand.until("exception row removed from Agents settings", () => !(document.querySelector<HTMLElement>(".vertical-tab-content-container")?.innerText ?? "").includes("Restore default"));
      const afterText = await settingsText();
      assert.equal(afterText.includes("Restore default"), false, "exception row removed after Restore default");
    }],

    ["Agents Advanced shows tool.programs and opens connectDialog cleanly", async () => {
      await hand.reach("open Advanced settings", () =>
        [...document.querySelectorAll<HTMLButtonElement>(".vertical-tab-content-container button.orbit-setting-fold")]
          .find(el => /^Advanced settings\b/.test(el.innerText.trim())) ?? null,
      );
      await hand.until(
        "tool.programs renders in Advanced",
        () => {
          const fold = document.querySelector<HTMLButtonElement>(".vertical-tab-content-container button.orbit-setting-fold");
          const text = document.querySelector<HTMLElement>(".vertical-tab-content-container")?.innerText ?? "";
          return fold?.getAttribute("aria-expanded") === "true" && text.includes("Connect a program") && text.includes("Save the instructions");
        },
      );
      await hand.picture("2-agents-programs");

      await press("open Connect a program dialog", "Connect a program");
      await hand.until(
        "connectDialog opens",
        () => !!document.querySelector(".orbit-dialog .orbit-tool-connect"),
      );
      await hand.picture("3-connect-dialog");
      await hand.key("Escape", "Escape", 27);
      await hand.until("connectDialog closed", () => !document.querySelector(".orbit-dialog"));
    }],

    ["Settings search finds tool.approvals by 权限 and tool.programs by MCP and Claude", async () => {
      await callMe("config.open", {});
      await hand.until("settings search box appears", () => !!document.querySelector(".orbit-setting-find input"));

      const ask = async (query: string) => {
        await hand.run(() => {
          const input = document.querySelector<HTMLInputElement>(".orbit-setting-find input")!;
          input.focus();
          input.select();
        });
        await hand.type(query);
        await hand.run(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
        return searchText();
      };

      const permHits = await ask("权限");
      assert.ok(permHits.includes("When agents ask me first"), `expected tool.approvals hit for 权限, got: ${permHits}`);

      const claudeHits = await ask("Claude");
      assert.ok(claudeHits.includes("Other programs"), `expected tool.programs hit for Claude, got: ${claudeHits}`);

      const mcpHits = await ask("MCP");
      assert.ok(mcpHits.includes("Other programs"), `expected tool.programs hit for MCP, got: ${mcpHits}`);
      await hand.picture("4-search-mcp");
    }],
]);
