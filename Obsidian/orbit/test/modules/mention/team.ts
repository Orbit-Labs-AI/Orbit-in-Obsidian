import { members, type Member, type Members } from "../../../src/contracts/identity.ts";
import { privateFolder } from "../../../src/contracts/guard.ts";
import { contract, give, implement, updateSettings, type Module } from "../../../src/kernel/index.ts";
import { home } from "../access/home.ts";

export const path = "Notes/Harbour.md";
export const people: readonly Member[] = ["Ada", "Bob", "Chen", "Former"].map(name => ({
  key: name.toLowerCase(), name, also: name === "Bob" ? ["Bobby"] : [], ids: [name.toLowerCase()],
  me: name === "Ada", left: name === "Former", stands: "confirmed", hue: 20,
}));
const roster: Members = {
  list: () => people, of: id => people.find(row => row.key === id) ?? null,
  groups: () => [{ key: "boats", name: "Crew", members: ["ada", "bob", "chen", "former"] }],
  folder: () => null,
};
const of = contract({ id: "directory", points: [members], gives: [give(members, { id: "directory.members", feature: members.feature, data: {} })] });
const directory: Module = { of, load: async () => ({ default: implement(of, () => ({ gives: { "directory.members": roster } })) }) };

export async function vault(text: string, team = true, more: readonly Module[] = [], extra: readonly string[] = []) {
  const app = await home({ [path]: text }, {
    person: "ada", team, more: team ? [directory, ...more] : more,
    only: ["access", "document", "docmodel", "guard", "comment", "mention", "inbox", ...extra],
  });
  if (team) {
    app.orbit.setRole("maintainer");
    await app.press(updateSettings, { for: "team", set: { [privateFolder.id]: "Secret" } });
    app.orbit.setRole(undefined);
  }
  await app.world.finish(app.orbit.part("mention").start());
  await app.world.run();
  return app;
}
