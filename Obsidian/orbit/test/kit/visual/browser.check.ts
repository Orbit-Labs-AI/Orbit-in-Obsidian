import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { Readable, Writable } from "node:stream";

import { CASE_CSS, CASES } from "./cases.ts";
import type { Finding } from "./inspect.ts";

interface CdpMessage {
  id?: number;
  result?: Record<string, unknown>;
  error?: { message: string };
}

const CHROME_PATHS = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
];

const CHROME_FLAGS = [
  "--headless=new",
  "--remote-debugging-pipe",
  "--no-first-run",
  "--no-default-browser-check",
  "--disable-extensions",
  "--disable-background-networking",
  "--disable-component-update",
  "--mute-audio",
  "--disable-popup-blocking",
];

const SERVED_MODULES = new Set(["/inspect.ts", "/dom.ts", "/reach.ts", "/clips.ts", "/cases.ts"]);

function findChrome(): string | null {
  if (process.env.ORBIT_CHROME_PATH !== undefined) {
    const explicit = process.env.ORBIT_CHROME_PATH.trim();
    return explicit && existsSync(explicit) ? explicit : null;
  }
  for (const candidate of CHROME_PATHS) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

const FIXTURE_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; font-family: sans-serif; font-size: 14px; line-height: 1.4; }
  body { margin: 0; padding: 12px; background: #fff; color: #111; }
  .surface { width: 360px; position: relative; border: 1px solid #ccc; padding: 12px; margin-bottom: 24px; }
  .row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 8px; }
  .btn { min-width: 28px; height: 28px; padding: 0 10px; border: 1px solid #999; background: #f5f5f5; }
  .icon-btn { position: relative; width: 28px; height: 28px; padding: 0; border: 1px solid #999; background: #f5f5f5; }
  .unfold-words { position: absolute; left: 100%; top: 0; width: 120px; height: 28px; opacity: 0; pointer-events: none; }
  .inline-link { display: inline; font-size: 14px; }
  .check-label { display: inline-flex; align-items: center; gap: 6px; min-height: 28px; padding: 0 4px; }
  .expected-table { width: 100%; overflow-x: auto; overflow-y: hidden; border: 1px solid #ddd; }
  .expected-table-inner { width: 520px; height: 32px; display: flex; align-items: center; gap: 16px; }
  .trunc { width: 110px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .trunc-inner { display: block; width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hard-clip { width: 90px; overflow: hidden; white-space: nowrap; }
  .clip-bar { width: 110px; height: 32px; overflow: hidden; display: flex; gap: 8px; }
  .clip-bar button { flex: none; width: 80px; height: 28px; }
  .overlap-box { position: relative; height: 40px; }
  .ov-a { position: absolute; left: 0; top: 4px; width: 90px; height: 28px; }
  .ov-b { position: absolute; left: 60px; top: 4px; width: 90px; height: 28px; }
  .txt-box { position: relative; height: 28px; }
  .txt-a { position: absolute; left: 0; top: 2px; }
  .txt-b { position: absolute; left: 32px; top: 2px; }
  .occlude-box { position: relative; height: 48px; }
  .occluded-btn { position: absolute; left: 8px; top: 8px; width: 96px; height: 28px; }
  .trapped-pane { width: 180px; height: 48px; overflow: hidden; margin-top: 8px; }
  .trapped-list { width: 180px; height: 120px; overflow-y: auto; }
  .trapped-row { height: 28px; line-height: 28px; }
  .stuck-panel { position: absolute; left: 0; top: 0; width: 140px; height: 44px; background: rgba(200,200,200,0.95); }
  .dialog-body { width: 200px; height: 48px; overflow: auto; border: 1px solid #ccc; }
  .dialog-wide { width: 340px; height: 24px; }
  .blocked-scroll { width: 200px; height: 40px; overflow-x: auto; pointer-events: none; border: 1px solid #ccc; }
  .spill-card { width: 220px; padding: 8px; border: 1px solid #999; margin-top: 8px; }
  .spill-btn { width: 260px; height: 28px; }
  .root-spill-btn { width: 390px; height: 28px; }
  .tiny-btn { width: 16px; height: 16px; padding: 0; }
  .modal-stage { position: relative; height: 80px; }
  .modal-bg-btn { position: absolute; left: 20px; top: 20px; width: 80px; height: 28px; }
  .modal-cover { position: absolute; inset: 0; background: rgba(0,0,0,0.2); }
  .modal-dialog { position: absolute; left: 10px; top: 10px; width: 180px; height: 60px; background: #fff; border: 1px solid #333; padding: 8px; }
  .menu-stage { position: relative; height: 90px; margin-top: 8px; }
  .open-menu { position: absolute; left: 0; top: 0; width: 180px; height: 80px; background: #fff; border: 1px solid #888; z-index: 5; }
  .open-menu [role="menuitem"] { height: 28px; padding: 4px 8px; }
  .sticky-stage { height: 80px; overflow-y: auto; border: 1px solid #ddd; margin-top: 8px; }
  .sticky-head { position: sticky; top: 0; height: 28px; background: #eee; z-index: 2; }
  .sticky-row { height: 24px; }
  .glow-card { position: relative; width: 200px; height: 52px; overflow: hidden; border: 1px solid #bbb; padding: 8px; margin-top: 8px; }
  .glow-shape { position: absolute; right: -40px; bottom: -40px; width: 90px; height: 90px; border-radius: 50%; background: #def; }
  .glow-pseudo::after { content: ""; position: absolute; right: -40px; bottom: -40px; width: 90px; height: 90px; background: #def; }
  .glow-cut-text { white-space: nowrap; }
  .scale-wrap { height: 100px; margin-top: 8px; }
  .scaled-ok { transform: scale(1.5); transform-origin: 0 0; width: 200px; height: 56px; overflow: hidden; border: 1px solid #888; padding: 4px; }
  .scaled-bad { transform: scale(0.5); transform-origin: 0 0; width: 200px; height: 56px; overflow: hidden; border: 1px solid #888; }
  .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
</style>
</head>
<body>
  <section id="healthy" class="surface">
    <div class="row">
      <button class="btn" type="button">Save</button>
      <button class="btn" type="button">Cancel</button>
      <button class="icon-btn" type="button"><span>+</span><span class="unfold-words">Add item label</span></button>
      <label class="check-label"><input type="checkbox"><span>Sync</span></label>
    </div>
    <p class="prose" style="margin:0 0 8px">See <a class="inline-link" href="#details">Details</a> for layout guidance.</p>
    <div class="expected-table" data-orbit-expected-overflow="x">
      <div class="expected-table-inner"><span>Column A</span><span>Column B</span><span>Column C</span><span>Column D</span></div>
    </div>
    <div class="row">
      <div class="trunc" title="Complete task title shown in native tooltip">Complete task title shown in native tooltip</div>
      <button class="btn" style="width:120px" type="button" title="Complete task title revealed by parent button"><span class="trunc-inner">Complete task title revealed by parent button</span></button>
      <div title="Complete task title revealed by parent container"><div class="trunc">Complete task title revealed by parent container</div></div>
      <div class="trunc tree-cell">Complete task title revealed by host hint</div>
      <input type="text" style="width:120px;height:28px" value="Editable input value that scrolls with cursor keys">
    </div>
    <div class="glow-card"><span>Fits well</span><i aria-hidden="true" class="glow-shape"></i></div>
    <div class="glow-card glow-pseudo"><span>Fits well with pseudo glow</span></div>
    <div class="scale-wrap">
      <div class="scaled-ok"><button class="btn" style="width:180px" type="button">Fits scaled</button></div>
    </div>
    <div class="menu-stage">
      <p style="margin:0">Paragraph under open menu</p>
      <button class="btn" type="button">Under</button>
      <div class="open-menu" role="menu">
        <div role="menuitem" tabindex="0">Rename</div>
        <div role="menuitem" tabindex="0">Archive</div>
      </div>
    </div>
    <div id="sticky-scroller" class="sticky-stage">
      <div class="sticky-head">Sticky heading</div>
      <div class="sticky-row">Row number 0</div>
      <div class="sticky-row">Row number 1</div>
      <div class="sticky-row">Row number 2</div>
      <div class="sticky-row">Row number 3</div>
      <div class="sticky-row">Row number 4</div>
      <div class="sticky-row">Row number 5</div>
    </div>
    <button class="tiny-btn" hidden type="button">x</button>
    <button class="tiny-btn" style="display:none" type="button">x</button>
    <button class="tiny-btn" style="visibility:hidden" type="button">x</button>
    <span class="sr-only">Screen reader helper</span>
    <div class="modal-stage">
      <button class="modal-bg-btn" type="button">Behind</button>
      <div class="modal-cover"></div>
      <div class="modal-dialog" role="dialog" aria-modal="true">
        <button class="btn" type="button">Confirm</button>
      </div>
    </div>
  </section>

  <section id="failing" class="surface">
    <div class="overlap-box">
      <button class="ov-a" type="button">Due date</button>
      <button class="ov-b" type="button">Assignee</button>
    </div>
    <div class="txt-box">
      <span class="txt-a">architecture</span>
      <span class="txt-b">Orbit Kernel</span>
    </div>
    <div class="occlude-box">
      <button class="occluded-btn orbit-occluded-btn" type="button">Row action</button>
      <div class="stuck-panel"></div>
    </div>
    <div class="trapped-pane">
      <div class="trapped-list">
        <div class="trapped-row">Row 1</div>
        <div class="trapped-row">Row 2</div>
        <div class="trapped-row">Row 3</div>
        <div class="trapped-row">Row 4</div>
        <div class="trapped-row orbit-trapped-last">Last list row unreachable</div>
      </div>
    </div>
    <div class="dialog-body">
      <div class="dialog-wide">Unexpected horizontal overflow inside dialog</div>
    </div>
    <div class="blocked-scroll orbit-blocked-scroll" data-orbit-expected-overflow="x">
      <div class="dialog-wide">Unreachable scroll with pointer-events none</div>
    </div>
    <div class="hard-clip" data-orbit-expected-overflow="x">PrivateVaultNote2027 chopped hard without scroll</div>
    <div class="glow-card orbit-glow-cut"><span class="glow-cut-text">Text that really overflows its decorative container box beyond right edge</span><i aria-hidden="true" class="glow-shape"></i></div>
    <div class="trunc orbit-no-reveal" id="/Users/alice/Private.md" data-path="/Users/alice/Private.md">PrivateVaultNote2027 truncated without any reveal</div>
    <div class="trunc orbit-unrelated-title" title="Open">Quarterly planning notes truncated with unrelated title</div>
    <span id="short-hint" hidden>Press Enter</span>
    <div class="trunc orbit-unrelated-desc" aria-describedby="short-hint">Quarterly planning notes truncated with unrelated description</div>
    <div class="trunc orbit-unrelated-expanded" aria-expanded="false">Quarterly planning notes truncated with aria expanded false</div>
    <div class="clip-bar">
      <button type="button">First</button>
      <button class="cut-btn" type="button">Actions</button>
    </div>
    <div class="scaled-bad"><button class="btn orbit-scaled-cut" style="width:300px;height:50px" type="button">Clipped scaled</button></div>
    <div class="spill-card">
      <button class="spill-btn orbit-card-burst" type="button">Bursts painted card</button>
    </div>
    <button class="root-spill-btn" type="button">Spills entire surface</button>
    <input class="clip-ph" type="text" style="width:90px;height:28px;padding:0 8px" placeholder="Very long placeholder that does not fit">
    <div class="diary-of-alice-smith">
      <button id="Salary-Alice-Smith-2027" role="AliceSecret" class="tiny-btn" type="button">x</button>
    </div>
  </section>
</body>
</html>`;

const CASES_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<style>${CASE_CSS}</style>
</head>
<body>
<main id="stage"></main>
</body>
</html>`;

function startFixtureServer(): Promise<{ readonly server: Server; readonly baseUrl: string }> {
  const dir = import.meta.dirname;
  return new Promise((done, fail) => {
    const server = createServer((req, res) => {
      const path = (req.url ?? "/").split("?")[0] ?? "/";
      if (path === "/fixture.html") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(FIXTURE_HTML);
        return;
      }
      if (path === "/cases.html") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(CASES_HTML);
        return;
      }
      if (SERVED_MODULES.has(path)) {
        const raw = readFileSync(resolve(dir, path.slice(1)), "utf8");
        const js = stripTypeScriptTypes(raw, { mode: "strip" });
        res.writeHead(200, { "content-type": "application/javascript; charset=utf-8" });
        res.end(js);
        return;
      }
      res.writeHead(404);
      res.end("not found");
    });
    server.on("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") return fail(new Error("failed to bind fixture server"));
      done({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function connectPipe(chrome: ChildProcess) {
  const to = chrome.stdio[3] as Writable;
  const from = chrome.stdio[4] as Readable;
  const pending = new Map<number, { done(v: Record<string, unknown>): void; fail(e: Error): void; method: string }>();
  let buf = Buffer.alloc(0);
  let seq = 0;

  from.on("data", (chunk: Buffer) => {
    buf = Buffer.concat([buf, chunk]);
    for (let end = buf.indexOf(0); end >= 0; end = buf.indexOf(0)) {
      const msg = JSON.parse(buf.subarray(0, end).toString("utf8")) as CdpMessage;
      buf = buf.subarray(end + 1);
      if (msg.id !== undefined) {
        const req = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) req?.fail(new Error(`${req.method}: ${msg.error.message}`));
        else req?.done(msg.result ?? {});
      }
    }
  });

  chrome.on("exit", () => {
    for (const req of pending.values()) req.fail(new Error("Chrome exited unexpectedly"));
    pending.clear();
  });

  const send = (sessionId: string | undefined, method: string, params: Record<string, unknown> = {}) =>
    new Promise<Record<string, unknown>>((done, fail) => {
      const id = ++seq;
      pending.set(id, { done, fail, method });
      const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
      to.write(`${JSON.stringify(payload)}\0`);
    });

  return { send };
}

async function runBrowserCheck(): Promise<void> {
  const chromePath = findChrome();
  if (!chromePath) {
    console.error("visual geometry browser check cannot run: Chrome/Chromium binary not found (set ORBIT_CHROME_PATH)");
    process.exitCode = 2;
    return;
  }

  const shotDir = process.argv[2];
  if (shotDir) mkdirSync(shotDir, { recursive: true });

  const { server, baseUrl } = await startFixtureServer();
  const profile = mkdtempSync(join(tmpdir(), "orbit-visual-geom-"));
  const chrome = spawn(chromePath, [...CHROME_FLAGS, `--user-data-dir=${profile}`, "about:blank"], {
    stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"],
  });
  const pid = chrome.pid;

  try {
    const { send } = connectPipe(chrome);
    const { targetId } = await send(undefined, "Target.createTarget", { url: "about:blank" }) as { targetId: string };
    const { sessionId } = await send(undefined, "Target.attachToTarget", { targetId, flatten: true }) as { sessionId: string };
    await send(sessionId, "Page.enable");
    await send(sessionId, "Runtime.enable");
    await send(sessionId, "Emulation.setDeviceMetricsOverride", {
      width: 480,
      height: 1600,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await send(sessionId, "Page.navigate", { url: `${baseUrl}/fixture.html` });

    const waitReady = async (expr: string) => {
      for (let i = 0; i < 40; i += 1) {
        const res = await send(sessionId, "Runtime.evaluate", { expression: expr, returnByValue: true }) as { result?: { value?: boolean } };
        if (res.result?.value) return;
        await new Promise(r => setTimeout(r, 50));
      }
      throw new Error("fixture page did not become ready");
    };
    await waitReady("document.readyState === 'complete' && Boolean(document.getElementById('healthy'))");

    const evalRes = await send(sessionId, "Runtime.evaluate", {
      awaitPromise: true,
      returnByValue: true,
      expression: `(async () => {
        const { inspect } = await import("/inspect.ts");
        const scroller = document.getElementById("sticky-scroller");
        if (scroller) scroller.scrollTop = 40;
        const healthy = inspect(document.getElementById("healthy"), {
          mode: "desktop",
          fullTextOf: el => el.matches(".tree-cell") ? el.textContent : null,
        });
        const failing = inspect(document.getElementById("failing"), { mode: "desktop" });
        const touchHealthy = inspect(document.getElementById("healthy"), { mode: "touch", checks: ["small-target"] });

        const frame = document.createElement("iframe");
        frame.style.cssText = "width:300px;height:200px;border:0";
        document.body.append(frame);
        frame.contentDocument.open();
        frame.contentDocument.write('<!doctype html><style>*{box-sizing:border-box;font:14px sans-serif}body{margin:0}</style><div class="orbit-abs-spill" style="position:absolute;left:0;top:0;width:540px;height:20px">wide</div>');
        frame.contentDocument.close();
        const absDocFindings = inspect(frame.contentDocument, { mode: "desktop" });
        frame.remove();

        const pop = window.open("about:blank", "orbit-popout", "width=360,height=480");
        let popoutResult = null;
        if (pop) {
          pop.document.open();
          pop.document.write(\`<!doctype html><html><head><style>
            * { box-sizing: border-box; font-family: sans-serif; font-size: 14px; }
            body { margin: 0; padding: 8px; }
            .pop-ok { width: 320px; display: flex; gap: 8px; }
            .pop-ok button { height: 28px; min-width: 60px; }
            .pop-bad { width: 160px; padding: 4px; border: 1px solid #999; }
            .pop-bad .tiny { width: 16px; height: 16px; padding: 0; }
            .pop-bad .wide { width: 260px; height: 28px; }
          </style></head><body>
            <div id="pop-ok" class="pop-ok"><button type="button">OK</button><button type="button">Close</button></div>
            <div id="pop-bad" class="pop-bad"><button class="tiny" type="button">x</button><button class="wide" type="button">Spills popout</button></div>
          </body></html>\`);
          pop.document.close();
          const distinctDoc = pop.document !== document && pop.document.defaultView !== window;
          const okFindings = inspect(pop.document.getElementById("pop-ok"), { mode: "desktop" });
          const badFindings = inspect(pop.document.getElementById("pop-bad"), { mode: "desktop" });
          const docFindings = inspect(pop.document, { mode: "desktop" });
          pop.close();
          popoutResult = { distinctDoc, okFindings, badFindings, docFindings };
        }
        return { healthy, failing, touchHealthy, absDocFindings, popoutResult };
      })()`,
    }) as {
      result?: {
        value?: {
          healthy: Finding[];
          failing: Finding[];
          touchHealthy: Finding[];
          absDocFindings: Finding[];
          popoutResult: { distinctDoc: boolean; okFindings: Finding[]; badFindings: Finding[]; docFindings: Finding[] } | null;
        };
      };
      exceptionDetails?: { text?: string; exception?: { description?: string } };
    };

    if (evalRes.exceptionDetails) {
      throw new Error(evalRes.exceptionDetails.exception?.description ?? evalRes.exceptionDetails.text ?? "browser eval failed");
    }
    const data = evalRes.result?.value;
    assert.ok(data, "expected browser evaluation payload");
    assert.deepEqual(data.healthy, []);

    const failCodes = new Set(data.failing.map(f => f.code));
    for (const code of [
      "control-overlap", "text-overlap", "control-occluded",
      "root-horizontal-spill", "element-horizontal-spill", "container-horizontal-spill",
      "text-clipped", "element-clipped", "truncated-without-reveal", "placeholder-clipped", "target-too-small",
    ] as const) {
      assert.ok(failCodes.has(code), `expected failing fixture to include ${code}`);
    }

    const hasFailure = (code: Finding["code"], token: string) =>
      data.failing.some(f => f.code === code && f.target.selector.includes(token));
    assert.equal(hasFailure("control-occluded", "orbit-occluded-btn"), true);
    assert.equal(hasFailure("text-clipped", "orbit-trapped-last"), true);
    assert.equal(hasFailure("container-horizontal-spill", "orbit-blocked-scroll"), true);
    assert.equal(hasFailure("text-clipped", "orbit-glow-cut"), true);
    assert.equal(hasFailure("truncated-without-reveal", "orbit-no-reveal"), true);
    assert.equal(hasFailure("truncated-without-reveal", "orbit-unrelated-title"), true);
    assert.equal(hasFailure("truncated-without-reveal", "orbit-unrelated-desc"), true);
    assert.equal(hasFailure("truncated-without-reveal", "orbit-unrelated-expanded"), true);
    assert.equal(hasFailure("element-clipped", "orbit-scaled-cut"), true);
    assert.equal(hasFailure("element-horizontal-spill", "orbit-card-burst"), true);

    const serialized = JSON.stringify(data.failing);
    for (const secret of ["PrivateVaultNote2027", "/Users/alice", "Private.md", "Salary", "Alice", "alice", "Smith", "diary", "Secret"]) {
      assert.equal(serialized.includes(secret), false, `leaked ${secret}`);
    }

    assert.ok(data.touchHealthy.length > 0 && data.touchHealthy.every(f => f.code === "target-too-small"));
    assert.ok(data.absDocFindings.some(f => f.code === "root-horizontal-spill"));
    assert.ok(data.absDocFindings.some(f => f.code === "element-horizontal-spill" && f.target.selector.includes("orbit-abs-spill")));
    assert.ok(data.popoutResult && data.popoutResult.distinctDoc);
    assert.deepEqual(data.popoutResult.okFindings, []);
    const popCodes = new Set(data.popoutResult.badFindings.map(f => f.code));
    assert.ok(popCodes.has("target-too-small"));
    assert.ok(popCodes.has("root-horizontal-spill") || popCodes.has("element-horizontal-spill"));
    assert.ok(data.popoutResult.docFindings.some(f => f.code === "target-too-small"));

    await send(sessionId, "Emulation.setDeviceMetricsOverride", {
      width: 800,
      height: 1600,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await send(sessionId, "Page.navigate", { url: `${baseUrl}/cases.html` });
    await waitReady("document.readyState === 'complete' && Boolean(document.getElementById('stage'))");

    const mismatches: string[] = [];
    for (let i = 0; i < CASES.length; i += 1) {
      const entry = CASES[i]!;
      const caseRes = await send(sessionId, "Runtime.evaluate", {
        awaitPromise: true,
        returnByValue: true,
        expression: `(async () => {
          const { inspect } = await import("/inspect.ts");
          const { CASES } = await import("/cases.ts");
          const entry = CASES[${i}];
          const stage = document.getElementById("stage");
          stage.innerHTML = "";
          const section = document.createElement("section");
          section.innerHTML = entry.html;
          stage.append(section);
          const findings = inspect(section, {
            checks: ["unreachable-clipping"],
            mode: "desktop",
            ...(entry.options ?? {}),
          });
          return findings.map(f => f.code).sort();
        })()`,
      }) as { result?: { value?: string[] }; exceptionDetails?: { text?: string; exception?: { description?: string } } };
      if (caseRes.exceptionDetails) {
        throw new Error(`case ${entry.name}: ${caseRes.exceptionDetails.exception?.description ?? caseRes.exceptionDetails.text}`);
      }
      const got = caseRes.result?.value ?? [];
      const expected = [...entry.expect].sort();
      if (JSON.stringify(got) !== JSON.stringify(expected)) {
        mismatches.push(`${entry.name} (${entry.basis}): expected ${JSON.stringify(expected)}, got ${JSON.stringify(got)}`);
      }
      if (shotDir && entry.basis === "css") {
        const snap = await send(sessionId, "Page.captureScreenshot", {
          format: "png",
          clip: { x: 0, y: 0, width: 440, height: 140, scale: 1 },
        }) as { data?: string };
        if (snap.data) writeFileSync(join(shotDir, `${String(i).padStart(2, "0")}-${entry.name}.png`), Buffer.from(snap.data, "base64"));
      }
    }
    assert.deepEqual(mismatches, [], `reach case mismatches:\n${mismatches.join("\n")}`);

    console.log(`visual geometry browser check passed: healthy=0, failing=${data.failing.length} (${failCodes.size} codes), cases=${CASES.length}/${CASES.length}, absDoc=${data.absDocFindings.length}, popout=ok`);
  } finally {
    if (pid) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
      }
    }
    await new Promise<void>(done => server.close(() => done()));
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

await runBrowserCheck();
