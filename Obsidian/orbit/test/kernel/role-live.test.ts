import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert";
import { test } from "node:test";
import {
  collection, contract, implement, key, operation, Refusal, shape, text, view, views, writes,
  type Module, type Screen, type Setup, type Stay, type When,
} from "../../src/kernel/index.ts";
import { Device, World } from "../kit/world/world.ts";

const reason = (wanted: string) => (error: unknown): boolean => {
  strictEqual((error as Refusal).reason, wanted, String(error));
  return true;
};

class TeamDevice extends Device {
  readonly #role?: When["role"];
  constructor(world: World, modules: readonly Module[], person: string, role?: When["role"]) {
    super(world, modules, person);
    this.#role = role;
  }
  override setup(): Setup {
    return {
      ...super.setup(),
      workspace: { kind: "team", name: "Studio" },
      ...(this.#role ? { environment: { role: this.#role } } : {}),
    };
  }
}

const drafts = collection({
  id: "maint.drafts", feature: "maint.edit", place: "device",
  key: { id: key("draft") },
  fields: { body: text(200) },
});

const roster = collection({
  id: "team.roster", feature: "team.roster",
  key: { id: key("roster") },
  fields: { holder: text(80) },
});

const writeDraft = operation({
  id: "maint.write-draft", feature: "maint.edit", does: "write", agent: "may", silent: true,
  name: { en: "Save draft", zh: "保存草稿" },
  what: { en: "Saves a maintainer draft on this device.", zh: "在本机保存维护者草稿。" },
  input: shape({ id: key("draft"), body: text(200) }),
  output: shape({ id: key("draft") }),
  writes: [writes(drafts, { create: true, fields: ["body"] })],
});

const readDraft = operation({
  id: "maint.read-draft", feature: "maint.edit", does: "read", agent: "may",
  name: { en: "Read draft", zh: "读取草稿" },
  what: { en: "Reads a maintainer draft on this device.", zh: "读取本机的维护者草稿。" },
  input: shape({ id: key("draft") }),
  output: shape({ body: text(200) }),
});

const maintPage = view({
  id: "maint.page", feature: "maint.edit", icon: "shield", place: "main",
  name: { en: "Maintainer page", zh: "维护者页面" },
});

const maintOnly = contract({
  id: "maint",
  when: { workspace: "team", role: "maintainer" },
  name: { en: "Maintainer tools", zh: "维护者工具" },
  what: { en: "Only runs for maintainers.", zh: "仅维护者可用。" },
  collections: [drafts],
  operations: { writeDraft, readDraft },
  gives: [maintPage],
});

const setHolder = operation({
  id: "team.set-holder", feature: "team.roster", does: "write", agent: "never",
  name: { en: "Set holder", zh: "设置维护者" },
  what: { en: "Records who holds the maintainer list.", zh: "记录维护者名单。" },
  input: shape({ holder: text(80) }),
  output: shape({ id: key("roster") }),
  writes: [writes(roster, { create: true, fields: ["holder"] })],
  says: ({ holder }, lang) => lang === "zh" ? `设置 ${holder}` : `Set ${holder}`,
});

const gatedAct = operation({
  id: "team.gated", feature: "team.roster", does: "read", agent: "may",
  when: { workspace: "team", role: "maintainer" },
  name: { en: "Maintainer check", zh: "维护者检查" },
  what: { en: "Only callable by a maintainer.", zh: "仅维护者可调用。" },
  input: shape({}),
  output: shape({ ok: text(10) }),
});

const gatedView = view({
  id: "team.gated-view", feature: "team.roster", icon: "key", place: "main",
  when: { workspace: "team", role: "maintainer" },
  name: { en: "Gated view", zh: "受限视图" },
});

const sharedHost = contract({
  id: "team", fixed: true,
  name: { en: "Team", zh: "团队" },
  what: { en: "Stays on and exposes a maintainer-only view and operation.", zh: "常驻并提供仅维护者可用的视图与操作。" },
  collections: [roster],
  operations: { setHolder, gatedAct },
  gives: [gatedView],
});

function makeModules(events: string[], flushed: string[], seenRoleHook: { context: boolean; caller: boolean; stay: boolean }): readonly Module[] {
  const maintMod: Module = {
    of: maintOnly,
    load: async () => ({
      default: implement(maintOnly, (context, caller) => {
        seenRoleHook.context ||= "setRole" in context;
        seenRoleHook.caller ||= "setRole" in caller;
        events.push("maint:start");
        context.defer(() => { events.push("maint:stop"); });
        return {
          operations: {
            writeDraft: (tx, { id, body }) => {
              if (tx.get(drafts, id)) { tx.change(drafts, id, { body }); return { id }; }
              return { id: tx.create(drafts, { body }) };
            },
            readDraft: ({ id }, eye) => ({ body: eye.get(drafts, id)?.body ?? "" }),
          },
          gives: {
            "maint.page": (_screen: Screen, stay: Stay) => {
              seenRoleHook.stay ||= "setRole" in stay;
              events.push("maint.page:open");
              stay.leaving(() => {
                flushed.push("maint.page:draft");
                events.push("maint.page:leaving");
              });
              stay.signal.addEventListener("abort", () => { events.push("maint.page:abort"); }, { once: true });
            },
          },
        };
      }),
    }),
  };

  const teamMod: Module = {
    of: sharedHost,
    load: async () => ({
      default: implement(sharedHost, () => ({
        operations: {
          setHolder: (tx, { holder }) => ({ id: tx.create(roster, { holder }) }),
          gatedAct: () => ({ ok: "yes" }),
        },
        gives: {
          "team.gated-view": (_screen: Screen, stay: Stay) => {
            events.push("team.gated-view:open");
            stay.leaving(() => {
              flushed.push("team.gated-view:draft");
              events.push("team.gated-view:leaving");
            });
            stay.signal.addEventListener("abort", () => { events.push("team.gated-view:abort"); }, { once: true });
          },
        },
      })),
    }),
  };

  return [maintMod, teamMod];
}

const dummyScreen = (signal: AbortSignal): Screen => ({
  el: {} as HTMLElement,
  signal,
  input: undefined,
  pressed: {} as Screen["pressed"],
  title: () => undefined,
  close: () => undefined,
});

test("role arrives a second after start, unknown never counts, and duplicate values do nothing", async () => {
  const world = new World(101);
  const events: string[] = [], flushed: string[] = [];
  const seenRoleHook = { context: false, caller: false, stay: false };
  const mac = new TeamDevice(world, makeModules(events, flushed, seenRoleHook), "alice");
  const orbit = await mac.open();
  await world.finish(orbit.still());

  strictEqual(orbit.part("maint").state, "off");
  strictEqual(orbit.unmet({ role: "maintainer" }), "role");
  await rejects(world.finish(orbit.me.call(gatedAct, {})), reason("off"));

  let stateFires = 0, rightsFires = 0, viewIds: string[] = [];
  const stop = new AbortController();
  const stay = orbit.stay(orbit.me, stop.signal);
  stay.items(views, items => { viewIds = items.map(g => g.id).sort(); });
  stay.rights(() => { rightsFires++; });
  stay.modules(() => { stateFires++; });
  await world.finish(orbit.still());
  deepStrictEqual(viewIds, []);
  const baseStates = stateFires, baseRights = rightsFires;

  // Unknown / null / non-maintainer values count as not a maintainer and do nothing when already unset.
  orbit.setRole(undefined);
  orbit.setRole(null);
  orbit.setRole("unknown" as unknown as undefined);
  await world.finish(orbit.still());
  strictEqual(stateFires, baseStates, "setting unset role again fires no state change");
  strictEqual(rightsFires, baseRights, "setting unset role again fires no rights change");
  strictEqual(orbit.part("maint").state, "off");

  // One second after startup, host learns Alice is a maintainer.
  world.later(1000, () => { orbit.setRole("maintainer"); });
  await world.run();
  await world.finish(orbit.still());

  strictEqual(orbit.unmet({ role: "maintainer" }), undefined);
  strictEqual(orbit.part("maint").state, "idle");
  deepStrictEqual(viewIds, ["maint.page", "team.gated-view"]);
  ok(stateFires > baseStates, "state watchers notified on role change");
  ok(rightsFires > baseRights, "rights watchers notified on role change");
  deepStrictEqual((await world.finish(orbit.me.call(gatedAct, {}))).out, { ok: "yes" });

  // Setting the same role again does nothing.
  const afterStates = stateFires, afterRights = rightsFires;
  orbit.setRole("maintainer");
  await world.finish(orbit.still());
  strictEqual(stateFires, afterStates, "duplicate maintainer role is a no-op");
  strictEqual(rightsFires, afterRights, "duplicate maintainer role fires no rights refresh");

  // No module ever receives setRole.
  await world.finish(orbit.me.call(writeDraft, { id: "draft:1", body: "hello" }));
  strictEqual(seenRoleHook.context, false);
  strictEqual(seenRoleHook.caller, false);
  strictEqual(seenRoleHook.stay, false);

  stop.abort();
  await mac.close();
});

test("role taken away while maintainer pages are open stops the part cleanly and keeps drafts", async () => {
  const world = new World(102);
  const events: string[] = [], flushed: string[] = [];
  const seenRoleHook = { context: false, caller: false, stay: false };
  const mac = new TeamDevice(world, makeModules(events, flushed, seenRoleHook), "alice", "maintainer");
  const orbit = await mac.open();
  await world.finish(orbit.still());

  let viewIds: string[] = [];
  const watchStop = new AbortController();
  orbit.stay(orbit.me, watchStop.signal).items(views, items => { viewIds = items.map(g => g.id).sort(); });
  await world.finish(orbit.still());
  deepStrictEqual(viewIds, ["maint.page", "team.gated-view"]);

  // Open both a page of the maintainer-only module and a maintainer-only view gift on a staying module.
  const pageAbort = new AbortController();
  const savedDraft = (await world.finish(orbit.me.call(writeDraft, { id: "draft:keep", body: "unsent maintainer notes" }))).out.id;
  await world.finish(orbit.show(maintPage, dummyScreen(pageAbort.signal)));
  await world.finish(orbit.show(gatedView, dummyScreen(pageAbort.signal)));
  ok(events.includes("maint.page:open"));
  ok(events.includes("team.gated-view:open"));
  strictEqual(orbit.part("maint").state, "running");

  // Revoke role while both pages are open.
  orbit.setRole(undefined);
  await world.finish(orbit.still());

  strictEqual(orbit.part("maint").state, "off");
  deepStrictEqual(viewIds, []);
  ok(events.includes("maint:stop"), "maintainer-only module stopped cleanly");
  ok(events.includes("maint.page:leaving") && events.includes("maint.page:abort"), "maintainer module page ran leaving and ended");
  ok(events.includes("team.gated-view:leaving") && events.includes("team.gated-view:abort"), "maintainer view gift ran leaving and ended");
  deepStrictEqual(flushed.sort(), ["maint.page:draft", "team.gated-view:draft"]);
  await rejects(world.finish(orbit.me.call(gatedAct, {})), reason("off"));
  await rejects(world.finish(orbit.me.call(writeDraft, { id: "draft:2", body: "blocked" })), reason("off"));
  await rejects(world.finish(orbit.show(gatedView, dummyScreen(pageAbort.signal))), reason("unknown"));

  // Drafts in device collection are preserved intact when role returns.
  orbit.setRole("maintainer");
  await world.finish(orbit.still());
  const read = await world.finish(orbit.me.call(readDraft, { id: savedDraft }));
  strictEqual(read.out.body, "unsent maintainer notes");

  watchStop.abort();
  pageAbort.abort();
  await mac.close();
});

test("kill between list change and role update reopens fail-closed until host sets role", async () => {
  const world = new World(103);
  const events: string[] = [], flushed: string[] = [];
  const seenRoleHook = { context: false, caller: false, stay: false };
  const mac = new TeamDevice(world, makeModules(events, flushed, seenRoleHook), "alice");
  const first = await mac.open();
  first.setRole("maintainer");
  await world.finish(first.still());
  const draftId = (await world.finish(first.me.call(writeDraft, { id: "draft:before-kill", body: "survives kill" }))).out.id;
  // Maintainer list changes to remove Alice, then process is killed before host calls setRole(undefined).
  const rosterId = (await world.finish(first.me.call(setHolder, { holder: "bob" }, { press: first.press() }))).out.id;
  await world.finish(first.still());
  mac.cut("killed");

  // Reopen cold without setting role: fail-closed (not a maintainer).
  const second = await mac.open();
  await world.finish(second.still());
  strictEqual(second.unmet({ role: "maintainer" }), "role");
  strictEqual(second.part("maint").state, "off");
  await rejects(world.finish(second.me.call(gatedAct, {})), reason("off"));

  // Persisted roster reflects the handover to bob, so host keeps Alice as non-maintainer.
  await world.finish(second.part("team").start());
  const roleOf = (who: string | undefined): When["role"] => (who === "alice" ? "maintainer" : undefined);
  const holder = second.store.table(roster).get(rosterId)?.holder;
  strictEqual(holder, "bob");
  second.setRole(roleOf(holder));
  await world.finish(second.still());
  strictEqual(second.part("maint").state, "off");

  // Draft saved before the kill is still intact if Alice becomes maintainer again later.
  second.setRole("maintainer");
  await world.finish(second.still());
  strictEqual((await world.finish(second.me.call(readDraft, { id: draftId }))).out.body, "survives kill");

  await mac.close();
  // Calling setRole after close is a safe no-op.
  second.setRole(undefined);
  second.setRole("maintainer");
});

test("role revoked while a maintainer view's module is starting refuses before mounting the view", async () => {
  const world = new World(104);
  let releaseLoad!: () => void;
  const loadPaused = new Promise<void>(resolve => { releaseLoad = resolve; });
  let viewMounted = false;

  const slowView = view({
    id: "slow.maint-view", feature: "team.roster", icon: "key", place: "main",
    when: { workspace: "team", role: "maintainer" },
    name: { en: "Slow maintainer view", zh: "延迟加载的维护者视图" },
  });
  const slowContract = contract({
    id: "slow", fixed: true,
    name: { en: "Slow", zh: "延迟" },
    what: { en: "Starts slowly on demand.", zh: "按需延迟启动。" },
    gives: [slowView],
  });
  const slowMod: Module = {
    of: slowContract,
    load: async () => {
      await loadPaused;
      return {
        default: implement(slowContract, () => ({
          gives: {
            "slow.maint-view": () => { viewMounted = true; },
          },
        })),
      };
    },
  };

  const mac = new TeamDevice(world, [slowMod], "alice", "maintainer");
  const orbit = await mac.open();
  await world.finish(orbit.still());

  const pageAbort = new AbortController();
  const showing = orbit.show(slowView, dummyScreen(pageAbort.signal));
  // Revoke maintainer role while slowMod is still loading.
  orbit.setRole(undefined);
  releaseLoad();
  await rejects(world.finish(showing), reason("unknown"));
  strictEqual(viewMounted, false, "view must never mount after role revocation mid-start");

  pageAbort.abort();
  await mac.close();
});
