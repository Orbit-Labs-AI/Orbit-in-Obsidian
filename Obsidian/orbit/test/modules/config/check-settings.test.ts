import assert from "node:assert/strict";
import { PAGES } from "../../../src/modules/config/pages.ts";
import { test } from "node:test";
import { FINDS } from "../../../src/modules/config/finds.ts";
import { allSettings } from "../../../scripts/settings/all.ts";
import { checkSettings, type RegisterSetting } from "../../../scripts/check-settings.ts";

const loadRegister = (): { data: RegisterSetting; num: number }[] =>
  allSettings().map((data, i) => ({ data: structuredClone(data), num: i + 1 }));
const loadFinds = (): any[] => structuredClone([...FINDS]);

test("the settings register passes every rule with zero errors", () => {
  const result = checkSettings();
  assert.deepEqual(result.errors, []);
  assert.equal(result.summary.settings, allSettings().length);
  assert.ok(result.summary.settings >= 77);
  assert.equal(result.summary.pages, PAGES.length);
  assert.ok(result.summary.pages >= 11);
  assert.ok(result.summary.sentences >= 380);
  assert.ok(result.summary.sentences >= result.summary.settings * 2);
});

test("only complete released or source keys may claim an old setting", () => {
  const register = loadRegister();
  const row = register.find(({ data }) => data.id === "notify.group-minutes")!;
  row.data = { ...row.data, replaces: [
    ...row.data.replaces,
    { edition: "personal", plugin: "orbit-notify", key: "inventedMinutes" },
    { edition: "team", plugin: "orbit-notify", key: "splitActive" },
  ] };
  const { errors } = checkSettings({ overrides: { register, declared: [], tested: new Set() } });
  assert.deepEqual(errors.filter(e => e.startsWith("GHOST")).map(e => e.split(": ").at(-1)).sort(), [
    "personal|orbit-notify|inventedMinutes", "team|orbit-notify|splitActive",
  ]);
});

test("ui-19: the device trust record is never offered as a single text setting", () => {
  assert.equal(loadRegister().some(({ data }) => data.id === "guard.trusted-key"), false);
});

test("a search word cannot name a team for someone working alone", () => {
  const register = loadRegister(), row = register.find(({ data }) => data.id === "split.default-move-scope")!;
  row.data = { ...row.data, words: [{ zh: "文件", en: "team files" }] };
  assert.ok(checkSettings({ overrides: { register, declared: [], tested: new Set() }, checkSources: false }).errors.some(e => e.includes("somebody who works alone")));
});

test("ten planted faults in the settings register are each caught", () => {
  const mutateRegister = (edit: (rows: { data: RegisterSetting; num: number }[]) => void) => {
    const rows = loadRegister();
    edit(rows);
    return checkSettings({ overrides: { register: rows, declared: [], tested: new Set() }, checkSources: false }).errors;
  };

  const f1 = mutateRegister(rows => {
    const lang = rows.find(r => r.data.id === "ui.language")!;
    const { en: _drop, ...rest } = lang.data.says;
    lang.data = { ...lang.data, says: rest };
  });
  assert.ok(f1.some(e => e.includes('no sentence for "en"')), String(f1));

  const f2 = mutateRegister(rows => {
    rows[0]!.data = { ...rows[0]!.data, page: "sync", group: "cards" };
  });
  assert.ok(f2.some(e => e.includes('no group "sync/cards"')), String(f2));

  const f3 = mutateRegister(rows => {
    rows[0]!.data = { ...rows[0]!.data, what: { zh: "保存在 data.json 中。", en: "Stored in data.json." } };
  });
  assert.ok(f3.some(e => e.includes("forbidden technical/internal word")), String(f3));

  const f4 = mutateRegister(rows => {
    rows[0]!.data = { ...rows[0]!.data, what: { zh: "给团队成员看。", en: "Shown to team members." } };
  });
  assert.ok(f4.some(e => e.includes("somebody who works alone")), String(f4));

  const f5 = mutateRegister(rows => {
    const dev = rows.find(r => r.data.for === "device")!;
    dev.data = {
      ...dev.data,
      says: Object.fromEntries(Object.entries(dev.data.says).map(([k, v]) => [k, {
        zh: v.zh.replaceAll("这台设备", "这里"),
        en: v.en.replace(/this device/gi, "here"),
      }])),
    };
  });
  assert.ok(f5.some(e => e.includes("holds on this device only")), String(f5));

  const f6 = mutateRegister(rows => {
    const row = rows.find(r => r.data.id === "card.fetch-online")!;
    row.data = {
      ...row.data,
      says: {
        ...row.data.says,
        on: { zh: "这台设备{会}自动{获取}网页信息。", en: "This device {loads} {cards} online." },
      },
    };
  });
  assert.ok(f6.some(e => e.includes("exactly one word is changed, found 2")), String(f6));

  const f7 = mutateRegister(rows => {
    const row = rows.find(r => r.data.id === "card.fetch-online")!;
    row.data = {
      ...row.data,
      says: {
        ...row.data.says,
        on: { zh: row.data.says.on!.zh, en: "On this device, link cards {Fetch online}." },
      },
    };
  });
  assert.ok(f7.some(e => e.includes("a capital within the sentence")), String(f7));

  const f8 = mutateRegister(rows => {
    const lang = rows.find(r => r.data.id === "ui.language")!;
    lang.data = { ...lang.data, for: "team" };
  });
  assert.ok(f8.some(e => e.includes('must never be for:"team"')), String(f8));

  const f9 = mutateRegister(rows => {
    const sample = rows.find(r => r.data.id === "ui.language")!.data;
    for (let i = 0; i < 6; i++) {
      rows.push({
        num: 900 + i,
        data: { ...sample, id: `ui.extra-${i}`, replaces: [] },
      });
    }
  });
  assert.ok(f9.some(e => e.includes("max 6 on surface")), String(f9));

  const finds = loadFinds();
  const complaint = finds.find(f => f.kind === "complaint" && f.causes?.some((c: any) => c.setting));
  const cause = complaint.causes.find((c: any) => c.setting);
  cause.is = ["not-a-real-value"];
  const f10 = checkSettings({ overrides: { finds }, checkSources: false }).errors;
  assert.ok(f10.some(e => e.includes("never is")), String(f10));

  const f11 = mutateRegister(rows => {
    const row = rows.find(r => r.data.id === "sync.method")!;
    const { optionWhen: _drop, ...rest } = row.data;
    row.data = rest;
  });
  assert.ok(f11.some(e => e.includes('device:"computer"')), String(f11));

  const f12 = mutateRegister(rows => {
    const row = rows.find(r => r.data.id === "ui.language")!;
    const { agent: _drop, ...rest } = row.data;
    row.data = rest;
  });
  assert.ok(f12.some(e => e.includes("invalid agent")), String(f12));
});
