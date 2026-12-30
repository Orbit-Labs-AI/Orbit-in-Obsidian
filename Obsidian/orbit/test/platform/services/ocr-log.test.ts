import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { settingsTab } from "../../../src/contracts/config.ts";
import { incidentDays, logsModule } from "../../../src/contracts/logs.ts";
import { storeModule, storeInspection, type StoreInspection } from "../../../src/contracts/store.ts";
import { ocr, type Ocr } from "../../../src/contracts/services.ts";
import { contract, implement, offer, Refusal, type Context, type Health, type Module, type Setup, files } from "../../../src/kernel/index.ts";
import { createDesktopOcr } from "../../../src/platform/desktop/ocr.ts";
import { searchFiles } from "../../../src/modules/search/files.ts";
import { MemoryFiles } from "../../kit/services/files.ts";
import { Device, World } from "../../kit/world/world.ts";

const harnessContract = contract({ id: "ocrlogtest", name: { en: "OCR log test", zh: "OCR 日志测试" }, uses: [ocr, files, settingsTab] });
const logsMod: Module = { of: logsModule, load: () => import("../../../src/modules/logs/index.ts") };
const storeMod: Module = { of: storeModule, load: () => import("../../../src/modules/store/index.ts") };

test("a real kernel records search.ocr damaged incidents in logs without paths or words and no kernel refusals", async (t: TestContext) => {
  const world = new World(3);
  const healthy: Health = { aside: [], missing: [], held: [], unwritten: 0 };
  const inspection: StoreInspection = {
    health: async () => healthy, logStats: () => ({ files: 1, totalBytes: 10, largestBytes: 10, limitBytes: 1_000, carrierKind: "none" }),
    collections: () => [], legacyFolders: async () => [], readReadme: async () => undefined, writeReadme: async () => undefined,
  };
  let realContext: Context | undefined;
  let orbitRef: { report(where: string, error: unknown): void } | undefined;
  let filesLife: AbortController | undefined;
  const harnessMod: Module = {
    of: harnessContract,
    load: async () => ({ default: implement(harnessContract, context => { realContext = context; return {}; }) }),
  };
  class Desk extends Device {
    override setup(): Setup {
      const base = super.setup();
      filesLife = new AbortController();
      const memFiles = new MemoryFiles({ clock: this.clock, emit: () => undefined, signal: filesLife.signal });
      memFiles.seed("Shared/SecretPhoto.png", new Uint8Array([1, 2, 3]));
      const desktopOcr = createDesktopOcr({
        processes: {
          async run() { throw new Error("no run"); },
          open() {
            return { ended: Promise.resolve(1), out: (async function* () {})(), async write() {}, async closeInput() {} };
          },
        },
        binary: "/usr/bin/osascript", platform: "darwin", exists: async () => true,
        command: image => ({ program: "osascript", files: { "input.png": image }, args: [] }),
        report: error => orbitRef?.report("search.ocr", error),
      });
      return {
        ...base,
        services: [...base.services ?? [], offer(files, memFiles.service), offer(storeInspection, inspection), offer<Ocr>(ocr, desktopOcr), offer(settingsTab, { device: { form: "computer" } } as never)],
      };
    }
  }
  const device = new Desk(world, [logsMod, storeMod, harnessMod], "me");
  const orbit = await device.open();
  orbitRef = orbit;
  t.after(async () => { filesLife?.abort(); await device.close(); });
  await world.finish(orbit.part("logs").start());
  await world.finish(orbit.part("store").start());
  await world.finish(orbit.part("ocrlogtest").start());
  assert.ok(realContext);
  const ctx = realContext!;
  const found = searchFiles(ctx, { closed: () => false });
  await assert.rejects(found.listExcerpts({ file: "Shared/SecretPhoto.png" }, ctx.signal), (e: unknown) => e instanceof Refusal);
  for (let turn = 0; turn < 6; turn++) { await world.run(); await new Promise(resolve => setImmediate(resolve)); }

  const entries = [...orbit.me.all(incidentDays)].flatMap(day => Object.values(day.entries));
  const mine = entries.filter(one => one.where === "search.ocr");
  assert.ok(mine.length >= 1, "an incident with where=search.ocr was recorded: " + JSON.stringify(entries.map(e => [e.where, e.code])));
  assert.ok(mine.every(one => one.code === "damaged" && one.private === true));
  assert.ok(!entries.some(one => one.code === "not-allowed" && one.where === "orbit"), "no bogus kernel not-allowed refusals from logging");
  const serialized = JSON.stringify(entries);
  assert.ok(!serialized.includes("SecretPhoto") && !serialized.includes("Shared/"), "incident holds no file path");
});
