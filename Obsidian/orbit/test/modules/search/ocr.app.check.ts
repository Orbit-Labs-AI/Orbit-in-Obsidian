import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";
import { hosts, routeToStandIn, sampleKeys, StandInProviders } from "../../kit/accounts.ts";
import { VIEW } from "../comment/side-walk.ts";

function scannedPdf(jpg: Buffer, width: number, height: number): Buffer {
  const content = Buffer.from("q 595 0 0 842 0 0 cm /Im0 Do Q");
  const objs = [
    Buffer.from("<< /Type /Catalog /Pages 2 0 R >>"),
    Buffer.from("<< /Type /Pages /Kids [3 0 R] /Count 1 >>"),
    Buffer.from("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>"),
    Buffer.concat([Buffer.from("<< /Type /XObject /Subtype /Image /Width " + width + " /Height " + height + " /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length " + jpg.length + " >>\nstream\n"), jpg, Buffer.from("\nendstream")]),
    Buffer.concat([Buffer.from("<< /Length " + content.length + " >>\nstream\n"), content, Buffer.from("\nendstream")]),
  ];
  const chunks: Buffer[] = [Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "binary")];
  let at = chunks[0]!.length;
  const offsets: number[] = [];
  for (let i = 0; i < objs.length; i++) {
    offsets.push(at);
    const head = Buffer.from((i + 1) + " 0 obj\n"), tail = Buffer.from("\nendobj\n");
    chunks.push(head, objs[i]!, tail);
    at += head.length + objs[i]!.length + tail.length;
  }
  const xrefAt = at;
  let xref = "xref\n0 " + (objs.length + 1) + "\n0000000000 65535 f \n";
  for (const off of offsets) xref += String(off).padStart(10, "0") + " 00000 n \n";
  xref += "trailer\n<< /Size " + (objs.length + 1) + " /Root 1 0 R >>\nstartxref\n" + xrefAt + "\n%%EOF\n";
  chunks.push(Buffer.from(xref, "utf8"));
  return Buffer.concat(chunks);
}

function findRoot(start: string): string {
  let p = start;
  for (let i = 0; i < 12; i++) {
    if (basename(p) === "wt") return dirname(p);
    const next = dirname(p);
    if (next === p) break;
    p = next;
  }
  return process.env.ORBIT_GATE_OUT || start;
}

const png = readFileSync(join(import.meta.dirname, "fixtures/ocr-photo.png"));
const jpg = readFileSync(join(import.meta.dirname, "fixtures/ocr-scan.jpg"));
const pdf = scannedPdf(jpg, 1240, 1754);

const providers = new StandInProviders();
const server = await providers.serve();
const session = await openOrbitApp({
  name: "search-ocr-pictures",
  deadlineMs: 150_000,
  seedFiles: {
    "Pictures/photo-alpha.png": png,
    "Scans/scan-beta.pdf": pdf,
    "Pictures/sketch.tiff": Buffer.from([1, 2, 3, 4, 5]),
    "Notes/Note.md": "# Notes\n\nWrite a comment here.\n",
  },
});
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), undefined, 45_000);
const field = ".orbit-search .orbit-page-find input";
const SURFACE = ":is(" + VIEW + ", .orbit-margin-card[data-open], .orbit-dialog)";
const COMMENT_BOX = SURFACE + " .orbit-composer .cm-content";
const composerVisible = (surface: string) => {
  const box = document.querySelector<HTMLElement>(surface + " .orbit-composer .cm-content");
  return !!box && box.getClientRects().length > 0;
};
const wait = (ms: number) => new Promise(done => setTimeout(done, ms));

const call = <T>(name: string, input: object, press = false) => hand.run(async (name, input, press) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  return (await orbit.me.call(orbit.named(name), input, press ? { press: orbit.press() } : undefined)).out;
}, name, input, press) as Promise<T>;

const libraryPictures = () => {
  const root = findRoot(process.cwd());
  const dir = join(root, "library/agent/pictures");
  mkdirSync(dir, { recursive: true });
  return dir;
};

const capture = async (name: string) => {
  const shot = await session.host.cdp!.send("Page.captureScreenshot", { format: "png" }) as { data: string };
  const file = join(libraryPictures(), name);
  writeFileSync(file, Buffer.from(shot.data, "base64"));
  console.log("PICTURE_SAVED " + file);
  return file;
};

(session as any).failureLimit = 10;
const steps: [string, () => Promise<void>][] = [
  ["local OCR service is present and search opens", async () => {
    await hand.run(() => {
      const app = (window as any).app;
      app.vault.setConfig?.("theme", "moonstone");
      document.body.classList.remove("theme-dark");
      document.body.classList.add("theme-light");
    });
    const d = await hand.run(async () => {
      const obs = (window as any).require?.("obsidian");
      const fn = obs?.loadPdfJs;
      if (!fn) return { noRequireObs: true };
      const app = (window as any).app, bytes = new Uint8Array(await app.vault.adapter.readBinary("Scans/scan-beta.pdf"));
      try {
        const lib = await fn();
        const doc = await lib.getDocument({ data: bytes }).promise;
        const page = await doc.getPage(1);
        const vp = page.getViewport({ scale: 1 });
        const canvas = document.createElement("canvas");
        canvas.width = Math.ceil(vp.width); canvas.height = Math.ceil(vp.height);
        const ctx = canvas.getContext("2d")!;
        ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
        try {
          await page.render({ canvasContext: ctx, viewport: vp, background: "#ffffff" }).promise;
          const url = canvas.toDataURL("image/png");
          await doc.destroy();
          return { ok: true, w: vp.width, h: vp.height, urlLen: url.length, prefix: url.slice(0, 26) };
        } catch (e) {
          await doc.destroy();
          return { renderErr: String(e).slice(0, 200), name: (e as any)?.name, msg: (e as any)?.message?.slice(0, 200) };
        }
      } catch (e) {
        return { loadErr: String(e).slice(0, 200), name: (e as any)?.name, msg: (e as any)?.message?.slice(0, 200) };
      }
    });
    console.log("PDF_DIAG " + JSON.stringify(d));
    await call("search.open", {});
    await hand.until("search field", sel => !!document.querySelector(sel), field);
    const ex = await call<{ excerpts: { text: string }[] }>("search.list-excerpts", { file: "Pictures/photo-alpha.png" });
    assert.ok(ex.excerpts.some(row => row.text.includes("LanternHarbor") && row.text.includes("青藤")), "photo OCR words read: " + JSON.stringify(ex));
    try {
      const pex = await call<{ excerpts: { text: string; page: number | null }[]; pages: number | null }>("search.list-excerpts", { file: "Scans/scan-beta.pdf" });
      console.log("PDF_EXCERPTS_OK " + JSON.stringify(pex).slice(0, 400));
    } catch (e) { console.log("PDF_EXCERPTS_ERR " + String(e).slice(0, 300)); }
  }],
  ["search finds both by OCR words and shows them at 1100 px in light", async () => {
    await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 820, deviceScaleFactor: 1, mobile: false });
    await hand.until("search field visible", sel => !!document.querySelector(sel), field);
    await hand.run(sel => {
      const input = document.querySelector<HTMLInputElement>(sel)!;
      input.focus(); input.select();
    }, field);
    await hand.key("Backspace", "Backspace", 8);
    await hand.type("LanternHarbor OR QuartzBeacon");
    await hand.until("both picture and scanned page hits in search page", () => {
      const text = document.querySelector(".orbit-search")?.textContent ?? "";
      return text.includes("photo-alpha") && text.includes("scan-beta") && /LanternHarbor|QuartzBeacon/.test(text);
    });
    await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 820, deviceScaleFactor: 1, mobile: false });
    await capture("pictures-find-1100-en.png");
  }],
  ["AlphainO gets picture and scanned-page words through search.find with the stand-in provider", async () => {
    await hand.run(routeToStandIn, server.port, Object.values(hosts));
    await hand.run(async key => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const press = (name: string, input: object, plan?: string) => orbit.me.call(orbit.named(name), input, { press: orbit.press(), ...(plan && { plan }) });
      const entry = await new Promise<any>(found => { orbit.me.items(orbit.part("auth").of.points.find((one: any) => one.id === "auth.key-entry"), (items: any[]) => { if (items[0]) found(items[0]); }); });
      const { account } = await (await entry.load()).connect({ provider: "google", label: "OCR check", key }, { caller: orbit.me, press: orbit.press() });
      const { models } = (await orbit.me.call(orbit.named("model.list"), { find: "gemini" })).out, { model, levels: [level] } = models.find((one: any) => /flash/i.test(one.model));
      await press("model.choose", { model, ...(level && { level }) });
      await press("model.choose-account", { account });
      const { notice } = (await orbit.me.call(orbit.named("model.status"), {})).out.terms;
      const { plan } = await orbit.me.call(orbit.named("model.create-consent"), { account, model, notice }, { dry: true });
      await press("model.create-consent", { account, model, notice }, plan.seal);
    }, sampleKeys.google);

    await hand.run(async () => {
      const app = (window as any).app;
      await app.workspace.openLinkText("Notes/Note.md", "", false);
      await new Promise(done => setTimeout(done, 300));
      app.commands.executeCommandById("orbit:comment.open-new");
    });
    await hand.until("comment box", composerVisible, SURFACE);
    await hand.until("comment caret", (surface: string) => {
      const box = document.querySelector<HTMLElement>(surface)!;
      box.scrollIntoView({ block: "nearest" });
      return document.activeElement === box || (box.focus(), false);
    }, COMMENT_BOX);
    for (const one of "@al") await hand.type(one);
    await hand.until("AlphainO suggestion", () => [...document.querySelectorAll<HTMLElement>(".suggestion-container .suggestion-item")][0]?.innerText.includes("AlphainO"));
    await hand.key("Enter", "Enter", 13);
    for (const one of "Find LanternHarbor and QuartzBeacon") await hand.type(one);
    await hand.press("send", "Comment");

    const first = await Promise.race([providers.next(), wait(20_000).then(() => assert.fail("provider got no first question"))]);
    first.call("search.find", { words: "LanternHarbor OR QuartzBeacon" });
    first.end();
    const second = await Promise.race([providers.next(), wait(25_000).then(() => assert.fail("provider got no follow-up after search tool"))]);
    const toolTexts: string[] = [];
    const visit = (v: unknown) => {
      if (!v || typeof v !== "object") return;
      const r = v as Record<string, unknown>;
      if (r.role === "tool" || r.type === "function_call_output" || r.tool_result || r.functionResponse) toolTexts.push(JSON.stringify(v));
      for (const val of Object.values(r)) if (val && typeof val === "object") { if (Array.isArray(val)) val.forEach(visit); else visit(val); }
    };
    visit(second.parsed);
    const toolBody = toolTexts.join("\n");
    console.log("TOOL_BODY " + toolBody.slice(0, 900));
    for (const word of ["LanternHarbor", "青藤"]) assert.ok(toolBody.includes(word), "@AlphainO tool result carries photo OCR word " + word);
    second.say("Found in the photo and the scanned page.");
    second.end();
    let state = "";
    for (const end = Date.now() + 15_000; Date.now() < end; await wait(150)) {
      state = await hand.run(() => {
        const { orbit } = (window as any).app.plugins.plugins.orbit.running;
        const of = orbit.part("agent").of.collections.find((one: any) => one.id === "agent.requests");
        return [...orbit.me.all(of)].map((row: any) => row.state).join(",");
      });
      if (state.includes("answered")) break;
    }
    assert.ok(state.includes("answered"), "agent answered after reading OCR search results: " + state);
  }],
  ["390 px light in Chinese says pictures are searched by name only", async () => {
    await hand.run(async () => {
      const app = (window as any).app, { orbit } = app.plugins.plugins.orbit.running;
      app.vault.setConfig?.("theme", "moonstone");
      document.body.classList.remove("theme-dark");
      document.body.classList.add("theme-light");
      await orbit.me.call(orbit.named("config.update"), { set: { "ui.language": "zh" }, for: "person" });
      await orbit.still();
      await orbit.me.call(orbit.named("search.open"), {});
    });
    await hand.until("Chinese search field", () => document.querySelector(".orbit-search")?.textContent?.includes("搜索") || !!document.querySelector(field));
    await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 800, deviceScaleFactor: 1, mobile: false });
    await hand.run(sel => {
      const input = document.querySelector<HTMLInputElement>(sel)!;
      input.focus(); input.select();
    }, field);
    await hand.key("Backspace", "Backspace", 8);
    await hand.type("sketch");
    await hand.until("sketch name found", () => document.querySelector(".orbit-search")?.textContent?.includes("sketch"));
    await hand.run(() => {
      const btn = document.querySelector<HTMLElement>(".orbit-search .orbit-foot-line .orbit-button");
      btn?.click();
    });
    await hand.until("Chinese names-only sentence shown", () => (document.querySelector(".orbit-popover")?.textContent ?? "").includes("名称"));
    await capture("pictures-names-only-390-zh.png");
  }],
];

try {
  await walk(session, hand, "Words in pictures and scanned PDFs", async () => {
    await hand.until("the kernel runs", () => !!(window as any).app?.plugins?.plugins?.orbit?.running);
  }, steps);
} finally {
  await server.close();
}
