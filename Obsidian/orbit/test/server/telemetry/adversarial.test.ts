import { deepStrictEqual, match, ok, strictEqual } from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { readFile, readdir } from "node:fs/promises";
import { connect } from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import { reportOf } from "../../../server/telemetry/report.ts";
import { serve } from "../../../server/telemetry/server.ts";
import { lock } from "../../../server/telemetry/settings.ts";
import { floors, type Build, type Message } from "../../../src/shared/usage.ts";
import { builds, good, today } from "../../shared/usage/examples.ts";
import { ask, send, signIn, world } from "./http.ts";
import { all, at, map, newId, newStore } from "./kit.ts";
import { inTime } from "../../kit/timing.ts";

function shiftDay(iso: string, delta: number): string {
  const date = new Date(iso + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}

function diffDays(a: string, b: string): number {
  return Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86_400_000);
}

function weekStart(iso: string): string {
  const date = new Date(iso + "T00:00:00Z");
  const dow = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - dow);
  return date.toISOString().slice(0, 10);
}

function makeRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 4_294_967_296;
  };
}

function encodeVlq(value: number): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let v = value < 0 ? ((-value) << 1) | 1 : value << 1;
  let out = "";
  do {
    let digit = v & 31;
    v >>>= 5;
    if (v > 0) digit |= 32;
    out += alphabet[digit]!;
  } while (v > 0);
  return out;
}

function shiftedMap(shift: number, extraError: boolean): string {
  const srcLines = [
    ...Array<string>(shift).fill("// shifted"),
    "function err0() { throw new TypeError('e0'); }",
    "function err1() { throw new RangeError('e1'); }",
    ...(extraError ? ["function errNew() { throw new ReferenceError('eNew'); }"] : []),
  ];
  let prev = 0;
  const segments = srcLines.map((_, i) => {
    const delta = i - prev;
    prev = i;
    return encodeVlq(0) + encodeVlq(0) + encodeVlq(delta) + encodeVlq(0);
  });
  return JSON.stringify({
    version: 3,
    names: [],
    sources: ["../src/core.ts"],
    sourcesContent: [srcLines.join("\n")],
    mappings: ";" + segments.join(";"),
  });
}

test("an independent 65-day simulation matches every device, operation, error and repeat-after-close invariant", { tags: ["telemetry.send"] }, async t => {
  const rng = makeRng(13_379_001);
  let clock = Date.parse("2026-12-01T12:00:00Z");
  const { store, place } = await newStore(t, { now: () => clock });
  const ops = ["doc.open", "doc.save", "task.add", "unused.op"];
  const mods = ["doc", "task", "unused"];
  const reasons = ["denied", "locked"];
  const versions = [
    { version: "0.1.0-dev.24", releaseDay: "2026-12-01", shift: 0, extra: false },
    { version: "0.1.0-dev.25", releaseDay: "2026-12-22", shift: 4, extra: true },
    { version: "0.1.0-dev.26", releaseDay: "2027-01-14", shift: 8, extra: true },
  ] as const;
  for (const v of versions) {
    await store.addBuild(JSON.stringify({ version: v.version, operations: ops, modules: mods, reasons } satisfies Build), shiftedMap(v.shift, v.extra));
  }

  const monthDev = new Map<string, Set<number>>();
  const dayDev = new Map<string, Set<number>>();
  const dayMsgs = new Map<string, number>();
  const weekDev = new Map<string, Set<number>>();
  const opMonthDev = new Map<string, Set<number>>();
  const opMonthBy = new Map<string, number>();
  const opMonthCalls = new Map<string, [number, number, number, number]>();
  const errVerDev = new Map<string, Set<number>>();
  const errMonthMsg = new Map<string, number>();
  const addSet = (table: Map<string, Set<number>>, key: string, value: number): void => {
    const set = table.get(key) ?? new Set<number>();
    set.add(value);
    table.set(key, set);
  };
  const inc = (table: Map<string, number>, key: string): void => { table.set(key, (table.get(key) ?? 0) + 1); };

  const systems = ["mac", "windows", "linux", "ios", "android", "other"] as const;
  const carriers = ["none", "git", "obsidian-sync"] as const;
  const errLabels = [
    "src/core.ts function err0() { throw new TypeError('e0'); }",
    "src/core.ts function err1() { throw new RangeError('e1'); }",
    "src/core.ts function errNew() { throw new ReferenceError('eNew'); }",
  ] as const;

  const devices = Array.from({ length: 16 }, (_, id) => ({
    id,
    system: systems[id % systems.length]!,
    workspace: (id % 2 === 0 ? "solo" : "team") as "solo" | "team",
    carrier: carriers[id % carriers.length]!,
    notes: (id % 5) as 0 | 1 | 2 | 3 | 4,
    app: "1." + (15 + (id % 4)),
    ver: versions[0] as typeof versions[number],
    lastSent: null as string | null,
    opsMonth: "",
    opsSeen: new Set<string>(),
    errVer: "",
    errSeen: new Set<string>(),
    offline: 0,
    queue: [] as { day: string; ver: typeof versions[number]; uses: Omit<Message["uses"][number], "fresh">[]; errors: { in: string; kind: Message["errors"][number]["kind"]; at: string[]; times: 1; idx: number }[] }[],
  }));

  const closedRepeats: string[] = [];
  for (let d = 0; d < 85; d++) {
    const dayNow = shiftDay("2026-12-01", d);
    clock = Date.parse(dayNow + "T12:00:00Z");
    const batch: string[] = [];
    for (const dev of devices) {
      if (d < 65 && rng() < 0.65) {
        const makeAct = (ver: typeof versions[number]) => {
          const uses: Omit<Message["uses"][number], "fresh">[] = [];
          for (const op of ops.slice(0, 3)) {
            if (rng() >= 0.4) continue;
            for (const who of ["agent", "itself", "person"] as const) {
              if (rng() >= 0.45) continue;
              const ms: [0 | 1 | 2 | 3 | 4 | 5, 0 | 1 | 2 | 3 | 4 | 5, 0 | 1 | 2 | 3 | 4 | 5, 0 | 1 | 2 | 3 | 4 | 5] = [1, rng() < 0.3 ? 2 : 0, 0, rng() < 0.2 ? 1 : 0];
              const bad: Record<string, 1> = rng() < 0.2 ? { [reasons[Math.floor(rng() * reasons.length)]!]: 1 } : {};
              uses.push({ op, who, ms, bad });
            }
          }
          uses.sort((a, b) => (a.op + " " + a.who) < (b.op + " " + b.who) ? -1 : 1);
          const errors: { in: string; kind: Message["errors"][number]["kind"]; at: string[]; times: 1; idx: number }[] = [];
          const count = ver.extra ? 3 : 2;
          for (let e = 0; e < count; e++) {
            if (rng() >= 0.14) continue;
            const kind = (["TypeError", "RangeError", "ReferenceError"] as const)[e]!;
            errors.push({ in: "task", kind, at: [2 + ver.shift + e + ":1"], times: 1, idx: e });
          }
          errors.sort((a, b) => [a.in, a.kind, ...a.at].join(" ") < [b.in, b.kind, ...b.at].join(" ") ? -1 : 1);
          return { uses, errors };
        };
        dev.queue.push({ day: dayNow, ver: dev.ver, ...makeAct(dev.ver) });
        const avail = versions.filter(v => v.releaseDay <= dayNow).at(-1)!;
        if (dev.ver.version !== avail.version && rng() < 0.3) {
          dev.ver = avail;
          dev.queue.push({ day: dayNow, ver: dev.ver, ...makeAct(dev.ver) });
        }
      }
      if (d === 10 && dev.id === 0) dev.offline = 18;
      if (dev.offline === 0 && rng() < 0.05) dev.offline = 1 + Math.floor(rng() * 14);
      if (dev.offline > 0) { dev.offline--; continue; }

      for (const item of dev.queue.splice(0)) {
        if (diffDays(item.day, dayNow) > 14) continue;
        const month = item.day.slice(0, 7);
        const first = {
          day: dev.lastSent === null || item.day > dev.lastSent,
          week: dev.lastSent === null || weekStart(item.day) > weekStart(dev.lastSent),
          month: dev.lastSent === null || month > dev.lastSent.slice(0, 7),
        };
        if (month > dev.opsMonth) { dev.opsMonth = month; dev.opsSeen.clear(); }
        if (dev.errVer !== item.ver.version) { dev.errVer = item.ver.version; dev.errSeen.clear(); }
        const message: Message = {
          v: 1,
          id: randomBytes(16).toString("hex"),
          day: item.day,
          version: item.ver.version,
          app: dev.app,
          system: dev.system,
          workspace: dev.workspace,
          carrier: dev.carrier,
          notes: dev.notes,
          first,
          uses: item.uses.map(u => ({ ...u, fresh: month === dev.opsMonth && !dev.opsSeen.has(u.op) })),
          errors: item.errors.map(e => ({ in: e.in, kind: e.kind, at: e.at, times: e.times, fresh: !dev.errSeen.has(e.in + " " + e.kind + " " + e.at[0]) })),
        };
        if (dev.lastSent === null || item.day > dev.lastSent) dev.lastSent = item.day;
        for (const u of message.uses) if (month === dev.opsMonth) dev.opsSeen.add(u.op);
        for (const e of message.errors) dev.errSeen.add(e.in + " " + e.kind + " " + e.at[0]);

        addSet(monthDev, month, dev.id);
        addSet(dayDev, item.day, dev.id);
        inc(dayMsgs, item.day);
        addSet(weekDev, weekStart(item.day), dev.id);
        for (const u of message.uses) {
          addSet(opMonthDev, month + "|" + u.op, dev.id);
          inc(opMonthBy, month + "|" + u.op + "|" + u.who);
          const calls = opMonthCalls.get(month + "|" + u.op) ?? [0, 0, 0, 0];
          for (let i = 0; i < 4; i++) calls[i]! += floors.count[u.ms[i]!];
          opMonthCalls.set(month + "|" + u.op, calls);
        }
        for (const e of item.errors) {
          const label = errLabels[e.idx]!;
          addSet(errVerDev, message.version + "|" + label, dev.id);
          inc(errMonthMsg, month + "|" + message.version + "|" + label);
        }
        const body = JSON.stringify(message);
        batch.push(body);
        if (rng() < 0.15) batch.push(body);
        if (item.day === "2026-12-01" && closedRepeats.length < 2) closedRepeats.push(body);
      }
    }
    for (const ans of await Promise.all(batch.map(b => store.take(b)))) strictEqual(ans.status, 204);
    if (d % 7 === 0 || d === 84) await store.refresh();
  }

  deepStrictEqual(await readdir(join(place.folder, "raw")), []);
  for (const body of closedRepeats) {
    const again = await store.take(body);
    strictEqual(again.status, 400);
  }
  deepStrictEqual(await readdir(join(place.folder, "raw")), []);

  const allBuilds = await store.builds();
  for (const month of ["2026-12", "2027-01", "2027-02"]) {
    const rep = await reportOf(month, store.sums(), allBuilds);
    strictEqual(rep.devices, monthDev.get(month)?.size ?? 0, month);
    for (const dayRow of rep.days) {
      strictEqual(dayRow.devices, dayDev.get(dayRow.day)?.size ?? 0, dayRow.day);
      strictEqual(dayRow.messages, dayMsgs.get(dayRow.day) ?? 0, dayRow.day);
    }
    for (const wk of rep.weeks) strictEqual(wk.devices, weekDev.get(wk.monday)?.size ?? 0, wk.monday);
    for (const opRow of rep.operations) {
      strictEqual(opRow.devices, opMonthDev.get(month + "|" + opRow.op)?.size ?? 0, month + " " + opRow.op);
      deepStrictEqual(opRow.calls, opMonthCalls.get(month + "|" + opRow.op), month + " calls " + opRow.op);
      for (const who of ["person", "agent", "itself"] as const) {
        strictEqual(opRow.by[who] ?? 0, opMonthBy.get(month + "|" + opRow.op + "|" + who) ?? 0, month + " " + opRow.op + " " + who);
      }
    }
    deepStrictEqual(rep.unused, ["unused.op"]);
    for (const eRow of rep.errors) {
      const label = eRow.source[0]!;
      strictEqual(eRow.messages, errMonthMsg.get(month + "|" + eRow.version + "|" + label) ?? 0);
      if (month === "2027-02") strictEqual(eRow.devices, errVerDev.get(eRow.version + "|" + label)?.size ?? 0);
      if (label.includes("errNew")) strictEqual(eRow.fresh, eRow.version === "0.1.0-dev.25");
      else strictEqual(eRow.fresh, false);
    }
  }
});

test("no canary in headers, query, path, duplicate JSON keys or refused fields leaks to disk, logs, responses, page or export, and the CSP hash matches inline CSS", { tags: ["telemetry.send"] }, async t => {
  const { port, place, log } = await world(t);
  const canary = "SECRET_CANARY_88412";
  const ip = "198.51.100.77";
  const headers = {
    "user-agent": canary,
    "x-forwarded-for": ip,
    "cf-connecting-ip": ip,
    referer: "https://example.invalid/" + canary,
    origin: "https://" + canary + ".invalid",
    cookie: "other=" + canary,
    authorization: "Bearer " + canary,
  };
  const full = good["a day with use and an error"]!;
  const dupKey = JSON.stringify({ ...full, id: newId() }).replace('"app":"1.16"', '"app":"' + canary + '","app":"1.16"');
  const bodies = [
    dupKey,
    JSON.stringify({ ...full, id: canary }),
    JSON.stringify({ ...full, version: canary }),
    JSON.stringify({ ...full, uses: [{ op: "task.create", who: "person", ms: [1, 0, 0, 0], bad: { [canary]: 1 }, fresh: true }] }),
    JSON.stringify({ ...full, errors: [{ in: canary, kind: "Error", at: [], times: 1, fresh: true }] }),
    canary + " ".repeat(70_000),
  ];
  const answers: string[] = [];
  for (const body of bodies) {
    const res = await send(port, body, headers);
    answers.push(res.body);
  }
  await ask(port, "GET", "/" + canary + "?q=" + canary, { headers });
  const { cookie } = await signIn(port);
  const pageRes = await ask(port, "GET", "/?lang=en&month=" + canary, { headers: { ...headers, cookie } });
  const exportRes = await ask(port, "GET", "/export?from=" + canary + "&to=" + canary, { headers: { ...headers, cookie } });
  strictEqual(pageRes.status, 200);
  strictEqual(exportRes.status, 200);
  strictEqual(pageRes.headers["access-control-allow-origin"], undefined);
  strictEqual(exportRes.headers["access-control-allow-origin"], undefined);

  const styleMatch = /<style>([\s\S]*?)<\/style>/.exec(pageRes.body);
  ok(styleMatch);
  const expectedHash = "'sha256-" + createHash("sha256").update(styleMatch[1]!).digest("base64") + "'";
  match(String(pageRes.headers["content-security-policy"]), new RegExp("style-src " + expectedHash.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));

  const surfaces = [log.join("\n"), answers.join("\n"), pageRes.body, exportRes.body];
  const files = (await readdir(place.folder, { recursive: true, withFileTypes: true })).filter(f => f.isFile());
  for (const file of files) surfaces.push(await readFile(join(file.parentPath, file.name), "utf8"));
  for (const text of surfaces) {
    strictEqual(text.includes(canary), false);
    strictEqual(text.includes(ip), false);
  }
});

test("disconnected sign-in guesses do not queue unbounded scrypt work or stall the maintainer", { tags: ["telemetry.send"] }, async t => {
  const { store } = await newStore(t, { now: () => at(today) });
  const phraseText = "correct horse battery staple lantern orbit";
  const phrase = await lock(phraseText);
  const server = serve({ store, phrase: async () => phrase, log: () => undefined, now: () => at(today) }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  const { port } = server.address() as { port: number };

  const fire = (): Promise<void> => new Promise(resolve => {
    const socket = connect(port, "127.0.0.1");
    socket.on("error", () => resolve());
    socket.on("connect", () => {
      const body = "phrase=one+two+three+four+five+six";
      socket.write("POST /sign-in HTTP/1.1\r\nHost: x\r\nContent-Length: " + body.length + "\r\n\r\n" + body);
      setTimeout(() => { socket.destroy(); resolve(); }, 15);
    });
  });
  await Promise.all(Array.from({ length: 30 }, fire));
  await new Promise(resolve => { setTimeout(resolve, 100); });

  const began = performance.now();
  const res = await ask(port, "POST", "/sign-in", { body: "phrase=" + encodeURIComponent(phraseText) });
  const elapsedMs = performance.now() - began;
  strictEqual(res.status, 303);
  inTime(elapsedMs, 2_000, "Signing in behind guesses that were given up");
});

test("a source map with a one-segment generated entry maps to unknown instead of breaking refresh", { tags: ["telemetry.send"] }, async t => {
  const { store } = await newStore(t, { now: () => at(today) });
  const oneSegmentMap = JSON.stringify({ version: 3, names: [], sources: ["../src/a.ts"], sourcesContent: ["throw new Error();"], mappings: ";A" });
  await store.addBuild(JSON.stringify(builds["0.1.0-dev.24"]), oneSegmentMap);
  const full = good["a day with use and an error"]!;
  const body = JSON.stringify({ ...full, id: newId(), errors: [{ in: "orbit", kind: "Error", at: ["2:1"], times: 1, fresh: true }] });
  strictEqual((await store.take(body)).status, 204);
  await store.refresh();
  const [sums] = await all(store.sums());
  strictEqual(Object.values(sums!.versions[full.version]!.errors)[0]!.source[0], "?");
});

test("a generated-only span and an empty line cannot inherit another segment's source", { tags: ["telemetry.send"] }, async t => {
  const { store } = await newStore(t, { now: () => at(today) });
  const full = good["a day with use and an error"]!;
  const mixed = { ...JSON.parse(map), sourcesContent: ["before\nafter"], mappings: ";AAAA,gC,CACA;" };
  await store.addBuild(JSON.stringify(builds[full.version]), JSON.stringify(mixed));
  const errors = [{ in: "orbit", kind: "Error", at: ["2:33", "2:34", "3:1"], times: 1, fresh: true }];
  strictEqual((await store.take(JSON.stringify({ ...full, id: newId(), errors }))).status, 204);
  await store.refresh();
  const [sums] = await all(store.sums());
  deepStrictEqual(Object.values(sums!.versions[full.version]!.errors)[0]!.source, ["?", "src/task.ts after", "?"]);
});

test("deleting the only version of a day removes the empty day so later normal days are not marked odd, and ignores prototype keys", { tags: ["telemetry.send"] }, async t => {
  const { store } = await newStore(t, { now: () => at("2027-01-15") });
  await store.addBuild(JSON.stringify({ version: "0.1.0-dev.25", operations: [], modules: [], reasons: [] } satisfies Build), map);
  const quiet = good["a day on which Orbit was only open"]!;
  for (let i = 1; i <= 8; i++) {
    for (let k = 0; k < 5; k++) {
      strictEqual((await store.take(JSON.stringify({ ...quiet, id: newId(), day: "2027-01-0" + i }))).status, 204);
    }
  }
  for (let k = 0; k < 5; k++) {
    strictEqual((await store.take(JSON.stringify({ ...quiet, id: newId(), day: "2027-01-09", version: "0.1.0-dev.25" }))).status, 204);
  }
  await store.refresh();
  deepStrictEqual(await store.delete({ version: "toString" }), []);
  await store.delete({ version: quiet.version });
  const report = await reportOf("2027-01", store.sums(), await store.builds());
  strictEqual(report.days.find(d => d.day === "2027-01-09")?.odd, false);
});
