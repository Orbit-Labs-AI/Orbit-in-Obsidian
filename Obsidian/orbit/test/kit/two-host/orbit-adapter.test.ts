import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createAdapter } from "./app.ts";
import type { Look, SyncSnapshot } from "./types.ts";

function orbitAdapter(vault = "/nonexistent/vault") {
  return createAdapter("orbit", {
    login: "maint",
    home: "/nonexistent/home",
    vault,
    userdata: "/nonexistent/userdata",
    logFile: "/nonexistent/log",
    log: () => {},
  });
}

const snapshot = (overrides: Partial<SyncSnapshot> = {}): SyncSnapshot => ({
  state: "settled",
  saysSynced: false,
  statusText: "",
  statusLabel: "",
  unpushed: 0,
  conflicts: 1,
  onlyLocal: false,
  dirty: false,
  dirtyFiles: [],
  ahead: 0,
  ...overrides,
});

test("orbit adapter returns the person name from the plan instead of the host's Me", async () => {
  const adapter = Object.assign(orbitAdapter(), {
    activeHost: () => ({ eval: async () => "Me" }),
  });
  assert.equal(await adapter.person(), "maint");
});

test("orbit syncSnapshot adds status.conflicts to held files", async () => {
  const adapter = Object.assign(orbitAdapter(), {
    orbitRequest: async (operation: string) => {
      if (operation === "sync.status") return { ok: true, value: { phase: "settled", waiting: 0, held: 1, conflicts: 2, asks: 3 } };
      if (operation === "sync.held") return { ok: true, value: { total: 1, files: [] } };
      return { ok: true, value: {} };
    },
    activeHost: () => ({ eval: async () => ({ text: "", label: "", tone: "" }) }),
  });
  const snap = await (adapter as unknown as { syncSnapshot(note: string): Promise<SyncSnapshot> }).syncSnapshot("note.md");
  assert.equal(snap.conflicts, 3);
  assert.equal(snap.unpushed, 0);
  assert.equal(snap.onlyLocal, false);
});

test("orbit pull stops once a conflict is listed with no local work left", async () => {
  let nowCalls = 0;
  const adapter = Object.assign(orbitAdapter(), {
    orbitRequest: async (operation: string) => {
      if (operation === "sync.now") nowCalls += 1;
      return { ok: true, value: {} };
    },
    syncSnapshot: async () => snapshot(),
  });
  await adapter.pull({ note: "产品与研发/协作测试/并发编辑.md", goal: {}, tries: 6, waitMs: 1 });
  assert.equal(nowCalls, 1);
});

test("orbit pull keeps polling while conflicting changes are still only local", async () => {
  let nowCalls = 0;
  let reads = 0;
  const adapter = Object.assign(orbitAdapter(), {
    orbitRequest: async (operation: string) => {
      if (operation === "sync.now") nowCalls += 1;
      return { ok: true, value: {} };
    },
    syncSnapshot: async () => {
      reads += 1;
      return reads < 3 ? snapshot({ onlyLocal: true, dirty: true }) : snapshot();
    },
  });
  await adapter.pull({ note: "产品与研发/协作测试/并发编辑.md", goal: {}, tries: 6, waitMs: 1 });
  assert.equal(nowCalls, 3);
});

test("orbit look reports raw disk noteSha256 and noteBytes", async () => {
  const dir = await mkdtemp(join(tmpdir(), "orbit-kit-look-"));
  try {
    await mkdir(join(dir, "产品与研发", "协作测试"), { recursive: true });
    const notePath = "产品与研发/协作测试/并发编辑.md";
    const body = "## 第一段\n\n春天的早晨。\n";
    await writeFile(join(dir, ...notePath.split("/")), body);
    const expected = createHash("sha256").update(await import("node:fs/promises").then(fs => fs.readFile(join(dir, ...notePath.split("/"))))).digest("hex");
    const adapter = Object.assign(orbitAdapter(dir), {
      syncSnapshot: async () => snapshot({ conflicts: 0, saysSynced: true, state: "settled" }),
      readOrbitComments: async () => ({ available: true, threads: 0, threadIds: [], comments: [], shownComments: [], commentThreads: [] }),
      readConflictEvidence: async () => ({ ok: true, total: 0 }),
      activeHost: () => ({ eval: async () => body }),
    });
    const look = await adapter.look(notePath);
    assert.equal(look.noteSha256, expected);
    assert.equal(look.noteBytes, Buffer.byteLength(body, "utf8"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
