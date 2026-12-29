import { strict as assert } from "node:assert";
import { test, type TestContext } from "node:test";
import {
  guardGit,
  handOverMaintainers,
  maintainers,
  type GitMaintainerSnapshot,
  type GuardGit,
  type Maintainers,
} from "../../../src/contracts/guard-team.ts";
import { guardModule } from "../../../src/contracts/guard.ts";
import {
  identityModule,
  identityReads,
  listDevices,
  removeDevice,
  trustDevice,
  type Card,
  type DeviceRow,
  type IdentityReads,
  type Signed,
} from "../../../src/contracts/identity.ts";
import {
  offer,
  Orbit,
  views,
  type Draw,
  type Operation,
  type Screen,
  type Stamp,
} from "../../../src/kernel/index.ts";
import {
  device as thisDeviceOf,
  person as personOf,
  type ThisDevice,
} from "../../../src/platform/host/device.ts";
import { deviceServices } from "../../../src/platform/host/kernel.ts";
import { attachRole } from "../../../src/platform/host/role.ts";
import { projection } from "../../../src/platform/host/storage.ts";
import { Disk, hash, random, Time } from "../../kernel/store/disk.ts";
import { domHost } from "../../ui/dom-host.ts";

let seatSeq = 0;

interface TeamSeatOptions {
  readonly team?: boolean;
  readonly person?: string;
  readonly called?: string;
  readonly form?: Card["form"];
  readonly language?: "zh" | "en";
  readonly founding?: readonly string[];
}

function fakeGuardGit(founding: readonly string[]): ReturnType<typeof offer> {
  const snapshot: GitMaintainerSnapshot = {
    verified: true,
    genesis: "1".repeat(40),
    maintainers: [...founding],
    diverged: false,
    terms: [],
  };
  const impl: GuardGit = {
    replayMaintainers: async () => snapshot,
    signerStatus: async () => {
      throw new Error("unused");
    },
    verifyTeamFile: async () => {
      throw new Error("unused");
    },
    syncPreCommitHook: async () => {
      throw new Error("unused");
    },
    checkBinaryAttributes: async () => [],
    sortPrivate: async () => ({
      moved: [],
      removed: [],
      secrets: 0,
      waiting: 0,
      failed: 0,
    }),
  };
  return offer(guardGit, impl);
}

class TeamSeat {
  readonly team: boolean;
  readonly name: string;
  readonly called: string;
  readonly form: Card["form"];
  readonly language: "zh" | "en";
  readonly fixedPerson?: string;
  readonly founding?: readonly string[];
  readonly #random = random(++seatSeq * 7919);
  readonly disk = new Disk();
  readonly local = new Disk();
  readonly secrets = projection();
  readonly clock = new Time();
  host!: ThisDevice;
  orbit!: Orbit;
  identity!: IdentityReads;
  guard!: Maintainers;
  person = "";
  #roleStop?: AbortController;

  private constructor(name: string, options: TeamSeatOptions) {
    this.team = options.team ?? true;
    this.name = name;
    this.called = options.called ?? name;
    this.form = options.form ?? "computer";
    this.language = options.language ?? "en";
    if (options.person !== undefined) this.fixedPerson = options.person;
    if (options.founding !== undefined) this.founding = options.founding;
  }

  static async at(name: string, options: TeamSeatOptions = {}): Promise<TeamSeat> {
    const seat = new TeamSeat(name, options);
    await seat.open();
    return seat;
  }

  async open(): Promise<void> {
    this.host = await thisDeviceOf(this.secrets);
    this.person = this.fixedPerson ?? (await personOf(this.secrets, this.called || undefined, this.language)).id;
    const { host } = this;
    const mods = [
      { of: identityModule, load: () => import("../../../src/modules/identity/index.ts") },
      { of: guardModule, load: () => import("../../../src/modules/guard/index.ts") },
    ];
    const services = [
      ...deviceServices(host, { name: this.name, form: this.form, called: this.called }),
      ...(this.founding ? [fakeGuardGit(this.founding)] : []),
    ];
    this.orbit = await Orbit.open(
      {
        disk: this.disk,
        local: this.local,
        clock: this.clock,
        device: { id: host.id },
        hash: async text => hash(text),
        random: length => Array.from({ length }, () => "0123456789abcdefghijklmnopqrstuvwxyz"[this.#random(36)]).join(""),
      },
      mods,
      {
        workspace: { kind: this.team ? "team" : "solo", name: "Harbour" },
        language: this.language,
        person: this.person,
        services,
      },
    );
    this.#roleStop = new AbortController();
    attachRole(this.orbit, this.#roleStop.signal);
    await this.orbit.caughtUp();
    await this.orbit.part("guard").start();
    await this.orbit.part("identity").start();
    this.identity = await new Promise<IdentityReads>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("identity did not start")), 2000);
      timer.unref();
      this.orbit.me.items(identityReads, ([item]) => {
        if (item?.code) {
          clearTimeout(timer);
          resolve(item.code);
        }
      });
    });
    this.guard = await new Promise<Maintainers>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("guard maintainers did not start")), 2000);
      timer.unref();
      this.orbit.me.items(maintainers, ([item]) => {
        if (item?.code) {
          clearTimeout(timer);
          resolve(item.code);
        }
      });
    });
    await this.rest();
  }

  async close(): Promise<void> {
    this.#roleStop?.abort();
    await this.orbit.close();
  }

  async rest(): Promise<void> {
    for (let n = 0; n < 5; n++) {
      await this.orbit.still();
      await new Promise(resolve => setTimeout(resolve, 2));
    }
  }

  async press<I, O>(operation: Operation<I, O, never>, input: I): Promise<O> {
    const { out } = await this.orbit.me.call(operation, input, { press: this.orbit.press() });
    await this.rest();
    return out;
  }

  async devices(): Promise<readonly DeviceRow[]> {
    return (await this.orbit.me.call(listDevices, {})).out;
  }

  async is(other: TeamSeat): Promise<string> {
    const key = other.host.key ?? `unsigned:${other.host.id}`;
    return (await this.devices()).find(row => row.source === key)?.is ?? "unseen";
  }

  ask(to: TeamSeat, agent = "alphaino"): Promise<Signed> {
    return this.host.sign(
      "delivery",
      JSON.stringify({
        to: { agent, device: to.host.id, key: to.host.key },
        device: this.host.id,
        by: { person: this.person },
        what: "Check device standing.",
      }),
    );
  }
}

async function meet(...seats: readonly TeamSeat[]): Promise<void> {
  for (let round = 0; round < 3; round++) {
    const all = new Map(seats.flatMap(seat => [...seat.disk.data]));
    for (const seat of seats) {
      for (const [path, text] of all) {
        if (!seat.disk.data.has(path)) seat.disk.data.set(path, text);
      }
      seat.disk.notify();
      await seat.rest();
    }
  }
}

async function trustAll(seats: readonly TeamSeat[]): Promise<void> {
  await meet(...seats);
  for (const at of seats) {
    for (const to of seats) {
      if (at === to) continue;
      if (!at.team || at.person === to.person) {
        await at.press(trustDevice, { key: to.host.key! });
      } else {
        await at.press(trustDevice, { key: to.host.key!, person: to.person });
      }
    }
  }
  await meet(...seats);
}

function stampOf(seat: TeamSeat, at: string, act = "act.1"): Stamp {
  return {
    act,
    n: 1,
    at,
    device: seat.host.id,
    by: { person: seat.person },
  };
}

const refused = (code: string) => (error: unknown) => (error as { code?: string }).code === code;

async function openIdentityPage(t: TestContext, seat: TeamSeat) {
  const { host, win, errors, dispose, flushFrames } = domHost();
  const doc = win.document;
  const container = doc.createElement("div");
  doc.body.appendChild(container);
  const ac = new AbortController();
  t.after(() => {
    ac.abort();
    dispose();
  });
  const stay = seat.orbit.stay(seat.orbit.me, ac.signal);
  let stopView: (() => void) | undefined;
  const draw = await new Promise<Draw>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => reject(new Error("identity.page view did not register")), 2000);
    timer.unref();
    stopView = stay.items(views, items => {
      if (settled) return;
      const found = items.find(item => item.id === "identity.page");
      if (!found) return;
      settled = true;
      clearTimeout(timer);
      void Promise.resolve(found.code ?? found.load()).then(code => resolve(code as Draw), reject);
    });
  });
  stopView?.();
  const screen: Screen & { readonly host: typeof host } = {
    el: container,
    signal: ac.signal,
    input: null,
    host,
    title() {},
    close() {},
    pressed: () => seat.orbit.press(),
  };
  void draw(screen as never, stay as never);
  const settle = async (predicate: () => boolean) => {
    for (let i = 0; i < 40; i++) {
      flushFrames();
      if (predicate()) return;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
  };
  return { doc, container, errors, flushFrames, settle };
}

test(
  "Q28: super administrator revoking a colleague's lost device propagates after sync to reject vouches, author, who and guard.maintained while keeping historical byline and the colleague's other alive device",
  { tags: ["identity.remove-device", "identity.writer", "guard.hand-over-maintainers"] },
  async t => {
    const alice = await TeamSeat.at("Alice Mac", { person: "p-alice", called: "Alice", founding: ["p-alice"] });
    const bobLost = await TeamSeat.at("Bob Lost", { person: "p-bob", called: "Bob" });
    const bobOther = await TeamSeat.at("Bob Phone", { person: "p-bob", called: "Bob", form: "phone" });
    const carol = await TeamSeat.at("Carol Mac", { person: "p-carol", called: "Carol" });
    const all = [alice, bobLost, bobOther, carol];
    t.after(async () => {
      for (const seat of all) {
        assert.deepEqual(seat.orbit.problems, [], seat.name);
        await seat.close();
      }
    });

    await alice.press(handOverMaintainers, { add: [bobLost.person] });
    await trustAll(all);

    for (const seat of [alice, carol, bobOther]) {
      assert.equal(seat.guard.administrator(), alice.person, seat.name);
      assert.equal(seat.guard.maintains(bobLost.person), true, seat.name);
    }

    const afterHandover = new Date(alice.clock.now() + 60_000).toISOString();
    const lostStamp = stampOf(bobLost, afterHandover, "act.lost.1");
    const otherStamp = stampOf(bobOther, afterHandover, "act.other.1");

    for (const seat of [alice, carol, bobOther]) {
      assert.equal(seat.identity.vouches(bobLost.host.key!, bobLost.host.id, bobLost.person), true, seat.name);
      assert.equal(seat.identity.author(lostStamp), bobLost.person, seat.name);
      assert.equal(seat.identity.who(bobLost.person, { device: bobLost.host.id }), bobLost.person, seat.name);
      assert.equal(seat.guard.maintained(lostStamp), true, seat.name);
      assert.equal(seat.guard.maintained(otherStamp), true, seat.name);
    }

    const preSigned = await bobLost.ask(carol);
    assert.equal((await carol.identity.verify("delivery", preSigned)).ok, true);

    await alice.press(removeDevice, { key: bobLost.host.key! });
    await meet(alice, carol, bobOther);

    for (const seat of [alice, carol, bobOther]) {
      assert.equal(await seat.is(bobLost), "gone", `${seat.name} marks lost laptop gone`);
      assert.equal(
        seat.identity.vouches(bobLost.host.key!, bobLost.host.id, bobLost.person),
        false,
        `${seat.name} rejects vouches for revoked lost laptop`,
      );
      assert.equal(
        seat.identity.author(lostStamp),
        null,
        `${seat.name} rejects author for revoked lost laptop`,
      );
      assert.equal(
        seat.identity.who(bobLost.person, { device: bobLost.host.id }),
        null,
        `${seat.name} rejects who for revoked lost laptop`,
      );
      assert.equal(
        seat.guard.maintained(lostStamp),
        null,
        `${seat.name} rejects guard.maintained for revoked lost laptop`,
      );

      const pastByline = seat.identity.byline(lostStamp);
      assert.equal(pastByline.name, "Bob", `${seat.name} preserves historical byline name`);
      assert.equal(pastByline.person, bobLost.person, `${seat.name} preserves historical byline person`);

      assert.equal(
        seat.identity.vouches(bobOther.host.key!, bobOther.host.id, bobOther.person),
        true,
        `${seat.name} keeps Bob's other alive device vouched`,
      );
      assert.equal(
        seat.identity.author(otherStamp),
        bobOther.person,
        `${seat.name} keeps Bob's other alive device author`,
      );
      assert.equal(
        seat.identity.who(bobOther.person, { device: bobOther.host.id }),
        bobOther.person,
        `${seat.name} keeps Bob's other alive device who`,
      );
      assert.equal(
        seat.guard.maintained(otherStamp),
        true,
        `${seat.name} keeps Bob's other alive device maintained`,
      );
    }

    assert.equal(await carol.is(bobOther), "other");
    assert.deepEqual(await carol.identity.verify("delivery", await bobLost.ask(carol)), { ok: false, why: "gone" });
    await assert.rejects(carol.press(trustDevice, { key: bobLost.host.key!, person: bobLost.person }), refused("gone"));
    await assert.rejects(bobOther.press(trustDevice, { key: bobLost.host.key! }), refused("gone"));
  },
);

test(
  "Q28 privilege boundary: non-admin member and regular maintainer calling removeDevice on a colleague's device only stop trusting locally",
  { tags: ["identity.remove-device", "guard.hand-over-maintainers"] },
  async t => {
    const alice = await TeamSeat.at("Alice Mac", { person: "p-alice", called: "Alice", founding: ["p-alice"] });
    const bobLost = await TeamSeat.at("Bob Laptop", { person: "p-bob", called: "Bob" });
    const carol = await TeamSeat.at("Carol Mac", { person: "p-carol", called: "Carol" });
    const dave = await TeamSeat.at("Dave Mac", { person: "p-dave", called: "Dave" });
    const eve = await TeamSeat.at("Eve Mac", { person: "p-eve", called: "Eve" });
    const all = [alice, bobLost, carol, dave, eve];
    t.after(async () => {
      for (const seat of all) {
        assert.deepEqual(seat.orbit.problems, [], seat.name);
        await seat.close();
      }
    });

    await alice.press(handOverMaintainers, { add: [bobLost.person, dave.person] });
    await trustAll(all);

    const afterHandover = new Date(alice.clock.now() + 60_000).toISOString();
    const bobStamp = stampOf(bobLost, afterHandover, "act.bob.1");

    assert.equal(dave.guard.maintains(dave.person), true);
    assert.equal(dave.guard.administrator(), alice.person);
    assert.equal(carol.guard.maintains(carol.person), false);

    await carol.press(removeDevice, { key: bobLost.host.key! });
    await meet(carol, alice, dave, eve);

    assert.equal(await carol.is(bobLost), "gone");
    assert.equal(carol.identity.vouches(bobLost.host.key!, bobLost.host.id, bobLost.person), false);
    for (const peer of [alice, dave, eve]) {
      assert.equal(await peer.is(bobLost), "other", `non-admin Carol cannot revoke Bob on ${peer.name}`);
      assert.equal(peer.identity.vouches(bobLost.host.key!, bobLost.host.id, bobLost.person), true, peer.name);
      assert.equal(peer.identity.author(bobStamp), bobLost.person, peer.name);
      assert.equal(peer.identity.who(bobLost.person, { device: bobLost.host.id }), bobLost.person, peer.name);
      assert.equal(peer.guard.maintained(bobStamp), true, peer.name);
    }

    await dave.press(removeDevice, { key: bobLost.host.key! });
    await meet(dave, alice, eve);

    assert.equal(await dave.is(bobLost), "gone");
    for (const peer of [alice, eve]) {
      assert.equal(await peer.is(bobLost), "other", `regular maintainer Dave cannot revoke Bob on ${peer.name}`);
      assert.equal(peer.identity.vouches(bobLost.host.key!, bobLost.host.id, bobLost.person), true, peer.name);
      assert.equal(peer.identity.author(bobStamp), bobLost.person, peer.name);
      assert.equal(peer.identity.who(bobLost.person, { device: bobLost.host.id }), bobLost.person, peer.name);
      assert.equal(peer.guard.maintained(bobStamp), true, peer.name);
    }
  },
);

test(
  "Q28 fail-closed: a revoked device of the super administrator cannot gossip removals to peers",
  { tags: ["identity.remove-device", "guard.hand-over-maintainers"] },
  async t => {
    const aliceMain = await TeamSeat.at("Alice Main", { person: "p-alice", called: "Alice", founding: ["p-alice"] });
    const aliceStolen = await TeamSeat.at("Alice Stolen", { person: "p-alice", called: "Alice" });
    const bobLost = await TeamSeat.at("Bob Laptop", { person: "p-bob", called: "Bob" });
    const carol = await TeamSeat.at("Carol Mac", { person: "p-carol", called: "Carol" });
    const all = [aliceMain, aliceStolen, bobLost, carol];
    t.after(async () => {
      for (const seat of all) {
        assert.deepEqual(seat.orbit.problems, [], seat.name);
        await seat.close();
      }
    });

    await aliceMain.press(handOverMaintainers, { add: [bobLost.person] });
    await trustAll(all);

    const afterHandover = new Date(aliceMain.clock.now() + 60_000).toISOString();
    const bobStamp = stampOf(bobLost, afterHandover, "act.bob.2");

    await aliceMain.press(removeDevice, { key: aliceStolen.host.key! });
    await meet(aliceMain, carol);
    assert.notEqual(await carol.is(aliceStolen), "other");

    await aliceStolen.press(removeDevice, { key: bobLost.host.key! });
    await meet(aliceStolen, carol);

    assert.equal(await carol.is(bobLost), "other", "revoked admin device cannot revoke Bob on Carol");
    assert.equal(carol.identity.vouches(bobLost.host.key!, bobLost.host.id, bobLost.person), true);
    assert.equal(carol.identity.author(bobStamp), bobLost.person);
    assert.equal(carol.identity.who(bobLost.person, { device: bobLost.host.id }), bobLost.person);
    assert.equal(carol.guard.maintained(bobStamp), true);
  },
);

test(
  "Q28 handover: a former super administrator loses cross-member revocation power while the successor gains it",
  { tags: ["identity.remove-device", "guard.hand-over-maintainers"] },
  async t => {
    const alice = await TeamSeat.at("Alice Mac", { person: "p-alice", called: "Alice", founding: ["p-alice"] });
    const dave = await TeamSeat.at("Dave Mac", { person: "p-dave", called: "Dave" });
    const bobLost = await TeamSeat.at("Bob Laptop", { person: "p-bob", called: "Bob" });
    const carol = await TeamSeat.at("Carol Mac", { person: "p-carol", called: "Carol" });
    const all = [alice, dave, bobLost, carol];
    t.after(async () => {
      for (const seat of all) {
        assert.deepEqual(seat.orbit.problems, [], seat.name);
        await seat.close();
      }
    });

    await alice.press(handOverMaintainers, { add: [bobLost.person, dave.person] });
    await trustAll(all);
    await alice.press(handOverMaintainers, { successor: dave.person });
    await meet(...all);

    assert.equal(carol.guard.administrator(), dave.person);
    assert.equal(carol.guard.maintains(alice.person), true);

    const afterHandover = new Date(alice.clock.now() + 60_000).toISOString();
    const bobStamp = stampOf(bobLost, afterHandover, "act.bob.3");

    await alice.press(removeDevice, { key: bobLost.host.key! });
    await meet(alice, carol, dave);

    for (const peer of [carol, dave]) {
      assert.equal(await peer.is(bobLost), "other", `former admin Alice cannot revoke Bob on ${peer.name}`);
      assert.equal(peer.identity.vouches(bobLost.host.key!, bobLost.host.id, bobLost.person), true, peer.name);
      assert.equal(peer.identity.author(bobStamp), bobLost.person, peer.name);
      assert.equal(peer.guard.maintained(bobStamp), true, peer.name);
    }

    await dave.press(removeDevice, { key: bobLost.host.key! });
    await meet(dave, carol);

    assert.equal(await carol.is(bobLost), "gone", "new super administrator Dave revokes Bob on Carol");
    assert.equal(carol.identity.vouches(bobLost.host.key!, bobLost.host.id, bobLost.person), false);
    assert.equal(carol.identity.author(bobStamp), null);
    assert.equal(carol.identity.who(bobLost.person, { device: bobLost.host.id }), null);
    assert.equal(carol.guard.maintained(bobStamp), null);
    assert.equal(carol.identity.byline(bobStamp).name, "Bob");
  },
);

test(
  "Q28 arrival order: an admin removal card heard before the maintainer roster syncs takes effect once the roster arrives",
  { tags: ["identity.remove-device", "guard.hand-over-maintainers"] },
  async t => {
    const alice = await TeamSeat.at("Alice Mac", { person: "p-alice", called: "Alice", founding: ["p-alice"] });
    const bobLost = await TeamSeat.at("Bob Laptop", { person: "p-bob", called: "Bob" });
    const carol = await TeamSeat.at("Carol Mac", { person: "p-carol", called: "Carol" });
    const all = [alice, bobLost, carol];
    t.after(async () => {
      for (const seat of all) {
        assert.deepEqual(seat.orbit.problems, [], seat.name);
        await seat.close();
      }
    });

    await trustAll(all);
    assert.equal(carol.guard.administrator(), null);

    await alice.press(removeDevice, { key: bobLost.host.key! });
    await meet(alice, carol);
    assert.equal(await carol.is(bobLost), "other", "unverified roster fails closed before roster arrives");

    await alice.press(handOverMaintainers, { add: [bobLost.person] });
    await meet(alice, carol);

    const afterHandover = new Date(alice.clock.now() + 60_000).toISOString();
    const bobStamp = stampOf(bobLost, afterHandover, "act.bob.4");

    assert.equal(carol.guard.administrator(), alice.person);
    assert.equal(await carol.is(bobLost), "gone", "once roster syncs, Carol applies Alice's earlier revocation");
    assert.equal(carol.identity.vouches(bobLost.host.key!, bobLost.host.id, bobLost.person), false);
    assert.equal(carol.identity.author(bobStamp), null);
    assert.equal(carol.identity.who(bobLost.person, { device: bobLost.host.id }), null);
    assert.equal(carol.guard.maintained(bobStamp), null);
  },
);

test(
  "solo mode safety: owner removal gossip stays unchanged with zero colleague or admin wording in UI",
  { tags: ["identity.remove-device", "ui.solo-copy-guard"] },
  async t => {
    const mac = await TeamSeat.at("Mac", { team: false, called: "Ada" });
    const pad = await TeamSeat.at("iPad", { team: false, called: "Ada", form: "tablet" });
    const phone = await TeamSeat.at("iPhone", { team: false, called: "Ada", form: "phone" });
    const all = [mac, pad, phone];
    t.after(async () => {
      for (const seat of all) {
        assert.deepEqual(seat.orbit.problems, [], seat.name);
        await seat.close();
      }
    });

    assert.equal(mac.guard.administrator(), null);
    assert.equal(pad.guard.administrator(), null);

    await trustAll(all);
    await mac.press(removeDevice, { key: phone.host.key! });
    await meet(mac, pad);

    assert.equal(await mac.is(phone), "gone");
    assert.equal(await pad.is(phone), "stopped");
    assert.equal(pad.identity.vouches(phone.host.key!, phone.host.id, phone.person), false);
    assert.equal(pad.identity.author({ by: { person: phone.person }, device: phone.host.id }), pad.person);
    assert.equal(pad.identity.byline({ by: { person: phone.person }, device: phone.host.id }).you, true);

    const { doc, container, errors, flushFrames, settle } = await openIdentityPage(t, mac);
    await settle(() => (container.textContent ?? "").includes("iPad"));
    const pageText = container.textContent ?? "";
    assert.deepEqual(errors, []);
    assert.doesNotMatch(
      pageText,
      /colleague|teammate|team|super administrator|administrator|revoke across|团队|同事|超级管理员/i,
    );

    const padRow = [...container.querySelectorAll<HTMLElement>(".orbit-setting-item")].find(el =>
      (el.textContent ?? "").includes("iPad"),
    );
    assert.ok(padRow, `solo iPad row rendered (got: ${pageText})`);
    const removeBtn = padRow.querySelector<HTMLButtonElement>("button");
    assert.ok(removeBtn, "solo iPad remove button rendered");
    removeBtn.click();
    await settle(() => doc.body.querySelector(".orbit-confirm-says") !== null);
    flushFrames();
    const dialogText = doc.body.querySelector(".orbit-confirm")?.textContent ?? doc.body.textContent ?? "";
    assert.doesNotMatch(
      dialogText,
      /colleague|teammate|team|super administrator|administrator|revoke across|团队|同事|超级管理员/i,
    );
  },
);

test(
  "Q28 UI distinction: non-admin and regular maintainer see local-only stop-trusting wording while super administrator sees team-wide revocation semantics",
  { tags: ["identity.remove-device", "guard.hand-over-maintainers"] },
  async t => {
    const alice = await TeamSeat.at("Alice Mac", { person: "p-alice", called: "Alice", founding: ["p-alice"] });
    const bobLost = await TeamSeat.at("Bob Lost", { person: "p-bob", called: "Bob" });
    const carol = await TeamSeat.at("Carol Mac", { person: "p-carol", called: "Carol" });
    const dave = await TeamSeat.at("Dave Mac", { person: "p-dave", called: "Dave" });
    const all = [alice, bobLost, carol, dave];
    t.after(async () => {
      for (const seat of all) {
        assert.deepEqual(seat.orbit.problems, [], seat.name);
        await seat.close();
      }
    });

    await alice.press(handOverMaintainers, { add: [bobLost.person, dave.person] });
    await trustAll(all);

    const openRemoveDialogForBob = async (seat: TeamSeat) => {
      const ui = await openIdentityPage(t, seat);
      await ui.settle(() => (ui.container.textContent ?? "").includes("Bob Lost"));
      const bobRow = [...ui.container.querySelectorAll<HTMLElement>(".orbit-setting-item")].find(el =>
        (el.textContent ?? "").includes("Bob Lost"),
      );
      assert.ok(bobRow, `Bob Lost row rendered on ${seat.name}`);
      const removeBtn = bobRow.querySelector<HTMLButtonElement>("button");
      assert.ok(removeBtn, `remove button rendered on Bob Lost row for ${seat.name}`);
      const buttonLabel = removeBtn.getAttribute("aria-label") ?? removeBtn.textContent?.trim() ?? "";
      removeBtn.click();
      await ui.settle(() => ui.doc.body.querySelector(".orbit-confirm-says") !== null);
      ui.flushFrames();
      const title = ui.doc.body.querySelector(".orbit-confirm-title")?.textContent ?? "";
      const says = ui.doc.body.querySelector(".orbit-confirm-says")?.textContent ?? "";
      const confirmBtn = ui.doc.body.querySelector<HTMLButtonElement>(".orbit-confirm-foot > button:last-child");
      assert.ok(confirmBtn, `confirm button rendered on ${seat.name}`);
      const confirmLabel = confirmBtn.textContent?.trim() ?? "";
      return { buttonLabel, title, says, confirmLabel, confirmBtn, ui };
    };

    const carolDialog = await openRemoveDialogForBob(carol);
    const carolAll = `${carolDialog.buttonLabel} | ${carolDialog.title} | ${carolDialog.says} | ${carolDialog.confirmLabel}`;
    assert.match(carolAll, /stop trusting.*this device|only on this device|this device only/i, carolAll);
    assert.doesNotMatch(carolAll, /across the team|across team|whole team|team-wide|super administrator/i, carolAll);

    const daveDialog = await openRemoveDialogForBob(dave);
    const daveAll = `${daveDialog.buttonLabel} | ${daveDialog.title} | ${daveDialog.says} | ${daveDialog.confirmLabel}`;
    assert.match(daveAll, /stop trusting.*this device|only on this device|this device only/i, daveAll);
    assert.doesNotMatch(daveAll, /across the team|across team|whole team|team-wide|super administrator/i, daveAll);

    const aliceDialog = await openRemoveDialogForBob(alice);
    const aliceAll = `${aliceDialog.buttonLabel} | ${aliceDialog.title} | ${aliceDialog.says} | ${aliceDialog.confirmLabel}`;
    assert.match(aliceAll, /revoke.*team|across the team|across team|whole team|team-wide/i, aliceAll);
    assert.notEqual(aliceDialog.says, carolDialog.says, "super administrator dialog copy differs from non-admin copy");

    aliceDialog.confirmBtn.click();
    await aliceDialog.ui.settle(() => !(aliceDialog.ui.container.textContent ?? "").includes("Confirmed device"));
    await alice.rest();
    await meet(alice, carol);
    assert.equal(await alice.is(bobLost), "gone");
    assert.equal(await carol.is(bobLost), "gone");
  },
);
