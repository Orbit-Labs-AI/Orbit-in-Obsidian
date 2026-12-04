"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const path = require("node:path");
const loader = require("../../orbit-collab-core/test/load.cjs");

const HOST = { Plugin: class {}, ItemView: class {}, PluginSettingTab: class {}, Notice: class {}, Modal: class {}, TFile: class {}, Setting: class {}, setIcon: () => {}, Menu: class {} };
const { addressingOptions } = loader.createSandbox(HOST).require(path.resolve(__dirname, "../src/notice-addressing.js"));
const MEMBERS = [{ id: "maint", values: { label: "Maint" } }, { id: "bob", values: { label: "Bob" } }, { id: "carol", values: {} }];
const keys = groups => Object.fromEntries(groups.map(group => [group.group, group.options.map(option => option.key)]));

test("the new-notice dialog offers everyone, the other members, the agents the store knows and every agent of each member as recipients", () => {
  const agents = [{ login: "bob", agent: { harness: "Codex", model: "GPT-6" } }, { login: "maint", agent: { harness: "Claude Code", model: "Opus 5.5" } }, { login: "stranger", agent: { harness: "Pi", model: "Opus 5.5" } }, "bob@*", "bob@Codex@GPT-6"];
  const { recipients } = addressingOptions({ actor: "maint", members: MEMBERS, agents });
  assert.deepEqual(keys(recipients), {
    everyone: ["*"],
    members: ["bob", "carol"],
    agents: ["bob@Codex@GPT-6", "maint@Claude Code@Opus 5.5", "maint@*", "bob@*", "carol@*"],
  }, "agents of people outside the roster and patterns from the store are not offered; every member's agents are");
});

test("co-senders are the other members and the known agents, never the poster and never a pattern", () => {
  const { senders } = addressingOptions({ actor: "maint", members: MEMBERS, agents: [{ login: "maint", agent: { harness: "Claude Code", model: "Opus 5.5" } }] });
  assert.deepEqual(keys(senders), { members: ["bob", "carol"], agents: ["maint@Claude Code@Opus 5.5"] });
  assert.deepEqual(keys(addressingOptions({ actor: "maint", members: [MEMBERS[0]] }).senders), {}, "alone with no known agent there is no one to send with");
});
