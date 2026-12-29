import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { openChrome } from "../../ui/kit/chrome.ts";
import type { Screen } from "../../ui/kit/screen.ts";
import { serve } from "../../ui/kit/serve.ts";

describe("card.look dialog in Chrome", () => {
  let files: Awaited<ReturnType<typeof serve>>;
  let chrome: Awaited<ReturnType<typeof openChrome>>;

  before(async () => {
    [files, chrome] = await Promise.all([serve(), openChrome()]);
  });

  after(async () => {
    await chrome?.close();
    await files?.close();
  });

  async function openBlank(): Promise<Screen> {
    const screen = await chrome.page(`${files.url}/test/ui/gallery/index.html?bare`);
    await screen.size(760, 920);
    for (let turn = 0; turn < 100; turn += 1) {
      if (await screen.run(() => "orbit" in window).catch(() => false)) break;
      await new Promise(done => setTimeout(done, 40));
    }
    return screen;
  }

  test("sample card and open note update together via config rows, team locks hold, and solo hides team words", { tags: ["card.look", "card.team-settings"] }, async () => {
    const screen = await openBlank();
    try {
      const report = await screen.run(async (baseUrl: string) => {
        const orbit = (window as any).orbit;
        orbit.wear("orbit-light", "16");
        orbit.speak("en");

        const [cardContract, configContract, configRows, sampleMod, lookMod, drawMod, uiMod] = await Promise.all([
          import(`${baseUrl}/src/contracts/card.ts`),
          import(`${baseUrl}/src/contracts/config.ts`),
          import(`${baseUrl}/src/modules/config/rows.ts`),
          import(`${baseUrl}/src/modules/card/sample.ts`),
          import(`${baseUrl}/src/modules/card/look.ts`),
          import(`${baseUrl}/src/modules/card/draw/index.ts`),
          import(`${baseUrl}/src/ui/index.ts`),
        ]);

        const stored = new Map<string, { value: any; from: "person" | "device" | "team"; locked?: boolean }>();
        const watchers = new Set<() => void>();
        const notify = () => { for (const fn of watchers) fn(); };

        const makeStay = (workspace: any, lockedIds: ReadonlySet<string> = new Set()) => {
          const read = (of: any) => stored.has(of.id) ? stored.get(of.id)!.value : of.normal;
          const explain = (of: any) => {
            const entry = stored.get(of.id);
            const locked = lockedIds.has(of.id);
            if (entry) return { value: entry.value, from: entry.from, locked, wrote: locked ? { act: "a", at: Date.UTC(2026, 11, 20), device: "d", by: { kind: "person", id: "lin", name: "Lin" } } : null };
            return { value: of.normal, from: "normal", locked, wrote: null };
          };
          const settingsStayObj: any = {
            me: "ada",
            workspace,
            form: "computer",
            carrier: null,
            signal: new AbortController().signal,
            setting: read,
            explain,
            settings: (_of: any, fn: () => void) => { watchers.add(fn); return () => { watchers.delete(fn); }; },
            modules: () => () => {},
            parts: () => () => {},
            leaving() {},
            async update(id: string, value: any, scope: "person" | "device" | "team") {
              if (lockedIds.has(id)) return;
              if (value === null) stored.delete(id);
              else stored.set(id, { value, from: scope });
              notify();
            },
          };
          const renderer = {
            explain,
            draw: (of: any, opts?: any) => configRows.drawSettingRow(orbit.host, settingsStayObj, of, opts?.feature ?? of.name, undefined, opts?.onChanged),
          };
          return {
            me: "ada",
            workspace,
            signal: settingsStayObj.signal,
            setting: read,
            settings: settingsStayObj.settings,
            leaving() {},
            on: () => () => {},
            items(pt: any, show: (items: any[]) => void) {
              if (pt === configContract.settingRows) show([{ id: "config.setting-rows", module: "config", data: {}, code: renderer, load: async () => renderer }]);
              return () => {};
            },
            async call(_op: any, input: any) {
              if (input?.set) {
                for (const [id, val] of Object.entries(input.set)) {
                  await settingsStayObj.update(id, val, input.for);
                }
              }
              return { out: {} };
            },
          };
        };

        const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => setTimeout(resolve, 25)));

        const soloBox = document.body.appendChild(document.createElement("div"));
        const noteBox = document.body.appendChild(document.createElement("div"));
        const soloStay = makeStay({ kind: "solo" });

        const noteLook = uiMod.state(lookMod.cardLook(soloStay));
        soloStay.settings(lookMod.lookSettings, () => { noteLook.value = lookMod.cardLook(soloStay); });
        const noteMount = uiMod.mount(orbit.host, noteBox, () => drawMod.drawCard({
          ref: { id: "x:note", provider: "x", key: "note", url: "https://x.com/orbitlabs/status/2000" },
          face: {
            is: "card",
            data: {
              kind: "x", v: 2, id: "2000", url: "https://x.com/orbitlabs/status/2000", site: "X", title: "", description: "",
              picture: "", icon: "", author: "Note", date: "2026-12-29T09:30:00Z", lang: "en", created: "2026-12-29T09:30:00Z",
              user: { name: "Note", handle: "note", avatar: "", square: false, badge: "" },
              replyTo: ["orbitlabs"], segments: [{ text: "Open note card" }], note: false, sensitive: false,
              media: [], card: null, article: null, quote: null, communityNote: null, edited: false, latest: null, replies: 5, likes: 9,
            },
            isOld: false,
            isRenewing: false,
          },
          look: noteLook.value,
          on: "screen",
          ownWidth: null,
          picture: () => uiMod.state({ is: "loading" }),
          does: {},
        }));

        const endSolo = new AbortController();
        sampleMod.drawLookDialog({ el: soloBox, host: orbit.host, signal: endSolo.signal, input: {}, title() {}, close() {}, pressed: () => undefined } as any, soloStay as any);
        await frame();

        const soloText = soloBox.innerText;
        const hasTeamWordInSolo = /\b(team|maintainer|member)\b/i.test(soloText);
        const switchCount = soloBox.querySelectorAll('[role="switch"]').length;
        const nonSwitchRowCount = soloBox.querySelectorAll(".orbit-setting-row:not([data-small])").length;

        const countsSwitch = [...soloBox.querySelectorAll(".orbit-switch")].find(s => s.textContent?.includes("Counts of X posts"))?.querySelector<HTMLButtonElement>('[role="switch"]');
        const countsBeforeSample = Boolean(soloBox.querySelector(".orbit-card-stats"));
        const countsBeforeNote = Boolean(noteBox.querySelector(".orbit-card-stats"));
        countsSwitch?.click();
        await frame();
        const countsAfterSample = Boolean(soloBox.querySelector(".orbit-card-stats"));
        const countsAfterNote = Boolean(noteBox.querySelector(".orbit-card-stats"));

        await soloStay.call(null, { for: "device", set: { [cardContract.colorScheme.id]: "dark", [cardContract.cardWidth.id]: 620 } });
        await soloStay.call(null, { for: "person", set: { [cardContract.density.id]: "compact", [cardContract.align.id]: "center" } });
        await frame();

        const sampleAttrs = {
          scheme: soloBox.querySelector(".orbit-card-box")?.getAttribute("data-scheme"),
          density: soloBox.querySelector(".orbit-card-box")?.getAttribute("data-density"),
          align: soloBox.querySelector(".orbit-card-box")?.getAttribute("data-align"),
          width: (soloBox.querySelector(".orbit-card-box") as HTMLElement | null)?.style.getPropertyValue("--orbit-card-width"),
        };
        const noteAttrs = {
          scheme: noteBox.querySelector(".orbit-card-box")?.getAttribute("data-scheme"),
          density: noteBox.querySelector(".orbit-card-box")?.getAttribute("data-density"),
          align: noteBox.querySelector(".orbit-card-box")?.getAttribute("data-align"),
          width: (noteBox.querySelector(".orbit-card-box") as HTMLElement | null)?.style.getPropertyValue("--orbit-card-width"),
        };

        const resetBtn = [...soloBox.querySelectorAll("button")].find(b => b.textContent?.includes("Restore defaults"))!;
        resetBtn.click();
        await frame();
        const afterReset = {
          sampleScheme: soloBox.querySelector(".orbit-card-box")?.getAttribute("data-scheme"),
          noteScheme: noteBox.querySelector(".orbit-card-box")?.getAttribute("data-scheme"),
          countsRestored: Boolean(soloBox.querySelector(".orbit-card-stats")),
          resetDisabled: resetBtn.getAttribute("aria-disabled"),
        };

        endSolo.abort();
        noteMount.end();
        soloBox.remove();
        noteBox.remove();

        stored.clear();
        stored.set(cardContract.density.id, { value: "compact", from: "team", locked: true });
        stored.set(cardContract.align.id, { value: "center", from: "person" });
        const teamBox = document.body.appendChild(document.createElement("div"));
        const teamStay = makeStay({ kind: "team", name: "Research", role: "member" }, new Set([cardContract.density.id]));
        const endTeam = new AbortController();
        sampleMod.drawLookDialog({ el: teamBox, host: orbit.host, signal: endTeam.signal, input: {}, title() {}, close() {}, pressed: () => undefined } as any, teamStay as any);
        await frame();

        const teamResetBtn = [...teamBox.querySelectorAll("button")].find(b => b.textContent?.includes("Restore defaults"))!;
        teamResetBtn.click();
        await frame();
        const afterTeamReset = {
          lockedDensityKept: stored.get(cardContract.density.id)?.value,
          unlockedAlignCleared: !stored.has(cardContract.align.id),
          teamBoxScheme: teamBox.querySelector(".orbit-card-box")?.getAttribute("data-density"),
        };

        endTeam.abort();
        teamBox.remove();

        return {
          hasTeamWordInSolo,
          switchCount,
          nonSwitchRowCount,
          countsBeforeSample,
          countsBeforeNote,
          countsAfterSample,
          countsAfterNote,
          sampleAttrs,
          noteAttrs,
          afterReset,
          afterTeamReset,
        };
      }, files.url);

      assert.equal(report.hasTeamWordInSolo, false);
      assert.equal(report.nonSwitchRowCount, 7);
      assert.equal(report.switchCount, 8);
      assert.equal(report.countsBeforeSample, true);
      assert.equal(report.countsBeforeNote, true);
      assert.equal(report.countsAfterSample, false);
      assert.equal(report.countsAfterNote, false);
      assert.deepEqual(report.sampleAttrs, { scheme: "dark", density: "compact", align: "center", width: "620px" });
      assert.deepEqual(report.noteAttrs, { scheme: "dark", density: "compact", align: "center", width: "620px" });
      assert.deepEqual(report.afterReset, { sampleScheme: "auto", noteScheme: "auto", countsRestored: true, resetDisabled: "true" });
      assert.deepEqual(report.afterTeamReset, { lockedDensityKept: "compact", unlockedAlignCleared: true, teamBoxScheme: "compact" });
    } finally {
      await screen.close().catch(() => {});
    }
  });
});
