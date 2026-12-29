import assert from "node:assert/strict";
import { test } from "node:test";
import { Refusal } from "../../src/kernel/index.ts";
import { BORROWED, probeBorrowed, switchTheme } from "../../src/platform/borrowed.ts";

test("every borrowed Obsidian internal has bilingual missing words and is checked once", () => {
  assert.ok(BORROWED.length >= 6);
  const ids = new Set<string>();
  for (const entry of BORROWED) {
    assert.ok(!ids.has(entry.id), `duplicate borrowed id: ${entry.id}`);
    ids.add(entry.id);
    assert.ok(entry.missing.en.length > 10);
    assert.ok(entry.missing.zh.length > 5);
  }
  const desktopReport = probeBorrowed({}, { desktop: true });
  assert.equal(desktopReport.checked.length, BORROWED.length);
  assert.equal(desktopReport.available.length, 0);
  assert.equal(desktopReport.missing.length, BORROWED.length);

  const phoneReport = probeBorrowed({}, { desktop: false });
  assert.equal(phoneReport.checked.length, BORROWED.filter(entry => !entry.desktopOnly).length);
  assert.ok(!phoneReport.checked.includes("electronDialog"));
  assert.ok(!phoneReport.checked.includes("electronPrint"));
});

test("a throwing or missing borrowed internal costs only that feature and never crashes startup", async () => {
  const brokenApp = {
    get customCss(): never {
      throw new Error("internal removed");
    },
    vault: {
      getConfig(key: string) {
        return key === "baseFontSize" ? 18 : undefined;
      },
    },
    internalPlugins: { plugins: { sync: { enabled: true } } },
  };
  const report = probeBorrowed(brokenApp, { desktop: false });
  assert.equal(report.has("customCss"), false);
  assert.equal(report.has("vaultConfig"), true);
  assert.equal(report.has("syncPlugin"), true);
  assert.equal(report.get("vaultConfig")?.getConfig("baseFontSize"), 18);
  assert.equal(report.get("syncPlugin")?.enabled, true);

  await assert.rejects(
    switchTheme(report, "Orbit"),
    (error: unknown) => {
      assert.ok(error instanceof Refusal);
      assert.equal(error.code, "off");
      assert.match(error.says.en, /Settings -> Appearance/);
      assert.match(error.says.zh, /设置 → 外观/);
      return true;
    },
  );
});

test("a borrowed theme switch that fails when called is disabled without losing other features", async () => {
  let attempts = 0;
  const report = probeBorrowed({
    customCss: {
      theme: "",
      readThemes() { attempts++; throw new Error("incompatible version"); },
      setTheme() {},
      async loadTheme() {},
    },
    vault: { getConfig() { return 17; } },
  }, { desktop: false });
  for (const theme of ["light", "dark"]) {
    await assert.rejects(switchTheme(report, theme), { code: "off", says: report.explain("customCss") });
  }
  assert.equal(attempts, 1);
  assert.equal(report.has("customCss"), false);
  assert.ok(report.missing.includes("customCss"));
  assert.equal(report.get("vaultConfig")?.getConfig("baseFontSize"), 17);
});

test("customCss switches themes, and answers whether the window wears the one that was asked for", async () => {
  const calls: string[] = [];
  let read = async (name: string) => name;
  const report = probeBorrowed({
    customCss: {
      theme: "", loadedTheme: "",
      async readThemes() {
        calls.push("readThemes");
      },
      setTheme(name: string) {
        calls.push("setTheme:" + name);
        this.theme = name;
      },
      async loadTheme() {
        calls.push("loadTheme");
        this.loadedTheme = await read(this.theme);
      },
    },
  }, { desktop: false });
  assert.equal(await switchTheme(report, "Orbit"), true);
  assert.deepEqual(calls, ["readThemes", "setTheme:Orbit", "loadTheme"]);
  read = async () => "";
  assert.equal(await switchTheme(report, "Held back"), false);
  read = async () => { throw new Error("EIO: the disk cannot be read"); };
  assert.equal(await switchTheme(report, "Unreadable"), false);
  assert.equal(report.has("customCss"), true);
});
