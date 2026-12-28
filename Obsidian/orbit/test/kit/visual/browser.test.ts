import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { Readable, Writable } from "node:stream";
import { test } from "node:test";
import type { Finding } from "./inspect.ts";

interface CdpMessage {
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: { message: string };
}

const CHROME_PATHS = [
  process.env.CHROME_PATH,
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

function findChrome(): string | null {
  for (const candidate of CHROME_PATHS) {
    if (candidate && existsSync(candidate)) return candidate;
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
  .stuck-panel { position: absolute; left: 0; top: 0; width: 140px; height: 44px; background: rgba(200,200,200,0.95); }
  .dialog-body { width: 200px; height: 48px; overflow: auto; border: 1px solid #ccc; }
  .dialog-wide { width: 340px; height: 24px; }
  .blocked-scroll { width: 200px; height: 40px; overflow-x: auto; pointer-events: none; border: 1px solid #ccc; }
  .spill-card { width: 220px; padding: 8px; border: 1px solid #999; margin-top: 8px; }
  .spill-btn { width: 390px; height: 28px; }
  .tiny-btn { width: 16px; height: 16px; padding: 0; }
  .modal-stage { position: relative; height: 80px; }
  .modal-bg-btn { position: absolute; left: 20px; top: 20px; width: 80px; height: 28px; }
  .modal-cover { position: absolute; inset: 0; background: rgba(0,0,0,0.2); }
  .modal-dialog { position: absolute; left: 10px; top: 10px; width: 180px; height: 60px; background: #fff; border: 1px solid #333; padding: 8px; }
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
      <div class="trunc" aria-describedby="tip-full">Complete task title with aria description</div>
      <span id="tip-full" hidden>Complete task title with aria description</span>
      <div class="trunc tree-cell">Complete task title revealed by host hint</div>
      <input type="text" style="width:120px;height:28px" value="Editable input value that scrolls with cursor keys">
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
      <button class="occluded-btn" type="button">Row action</button>
      <div class="stuck-panel"></div>
    </div>
    <div class="dialog-body">
      <div class="dialog-wide">Unexpected horizontal overflow inside dialog</div>
    </div>
    <div class="blocked-scroll" data-orbit-expected-overflow="x">
      <div class="dialog-wide">Unreachable scroll with pointer-events none</div>
    </div>
    <div class="hard-clip" data-orbit-expected-overflow="x">PrivateVaultNote2027 chopped hard without scroll</div>
    <div class="trunc" id="/Users/alice/Private.md" data-path="/Users/alice/Private.md">PrivateVaultNote2027 truncated without any reveal</div>
    <div class="clip-bar">
      <button type="button">First</button>
      <button class="cut-btn" type="button">Actions</button>
    </div>
    <div class="spill-card">
      <button class="spill-btn" type="button">Open system notification preferences</button>
    </div>
    <input class="clip-ph" type="text" style="width:90px;height:28px;padding:0 8px" placeholder="Very long placeholder that does not fit">
    <button class="tiny-btn" type="button">x</button>
  </section>
</body>
</html>`;

function startFixtureServer(): Promise<{ readonly server: Server; readonly url: string }> {
  const dir = import.meta.dirname;
  return new Promise((done, fail) => {
    const server = createServer((req, res) => {
      const path = (req.url ?? "/").split("?")[0];
      if (path === "/fixture.html") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(FIXTURE_HTML);
        return;
      }
      if (path === "/inspect.ts" || path === "/dom.ts") {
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
      done({ server, url: `http://127.0.0.1:${addr.port}/fixture.html` });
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

test("controlled synthetic Chromium fixture verifies healthy, failing, narrow, hidden and detached popout layouts", async t => {
  const chromePath = findChrome();
  if (!chromePath) {
    t.skip("real Chrome binary not available");
    return;
  }

  const { server, url } = await startFixtureServer();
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
      height: 1200,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await send(sessionId, "Page.navigate", { url });

    const waitReady = async () => {
      for (let i = 0; i < 40; i += 1) {
        const res = await send(sessionId, "Runtime.evaluate", {
          expression: "document.readyState === 'complete' && Boolean(document.getElementById('healthy'))",
          returnByValue: true,
        }) as { result?: { value?: boolean } };
        if (res.result?.value) return;
        await new Promise(r => setTimeout(r, 50));
      }
      throw new Error("fixture page did not become ready");
    };
    await waitReady();

    const evalRes = await send(sessionId, "Runtime.evaluate", {
      awaitPromise: true,
      returnByValue: true,
      expression: `(async () => {
        const { inspect } = await import("/inspect.ts");
        const healthy = inspect(document.getElementById("healthy"), {
          mode: "desktop",
          canRevealText: ".tree-cell",
        });
        const failing = inspect(document.getElementById("failing"), {
          mode: "desktop",
        });
        const touchHealthy = inspect(document.getElementById("healthy"), {
          mode: "touch",
          checks: ["small-target"],
        });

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
        return { healthy, failing, touchHealthy, popoutResult };
      })()`,
    }) as {
      result?: {
        value?: {
          healthy: Finding[];
          failing: Finding[];
          touchHealthy: Finding[];
          popoutResult: {
            distinctDoc: boolean;
            okFindings: Finding[];
            badFindings: Finding[];
            docFindings: Finding[];
          } | null;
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
    assert.ok(failCodes.has("control-overlap"));
    assert.ok(failCodes.has("text-overlap"));
    assert.ok(failCodes.has("control-occluded"));
    assert.ok(failCodes.has("root-horizontal-spill"));
    assert.ok(failCodes.has("element-horizontal-spill"));
    assert.ok(failCodes.has("container-horizontal-spill"));
    assert.ok(failCodes.has("text-clipped"));
    assert.ok(failCodes.has("element-clipped"));
    assert.ok(failCodes.has("truncated-without-reveal"));
    assert.ok(failCodes.has("placeholder-clipped"));
    assert.ok(failCodes.has("target-too-small"));

    const blockedScrollerFound = data.failing.some(
      f => f.code === "container-horizontal-spill" && f.target.selector.includes("blocked-scroll"),
    );
    assert.equal(blockedScrollerFound, true);

    const serialized = JSON.stringify(data.failing);
    assert.equal(serialized.includes("PrivateVaultNote2027"), false);
    assert.equal(serialized.includes("/Users/alice"), false);
    assert.equal(serialized.includes("Private.md"), false);

    assert.ok(data.touchHealthy.length > 0);
    assert.ok(data.touchHealthy.every(f => f.code === "target-too-small"));

    assert.ok(data.popoutResult, "expected detached popout window in Chromium");
    assert.equal(data.popoutResult.distinctDoc, true);
    assert.deepEqual(data.popoutResult.okFindings, []);
    const popCodes = new Set(data.popoutResult.badFindings.map(f => f.code));
    assert.ok(popCodes.has("target-too-small"));
    assert.ok(popCodes.has("root-horizontal-spill") || popCodes.has("element-horizontal-spill"));
    assert.ok(data.popoutResult.docFindings.some(f => f.code === "target-too-small"));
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
});
