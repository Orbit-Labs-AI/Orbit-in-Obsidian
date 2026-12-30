// Puts the windows of each plate on a transparent ground: node test/pictures/compose.mjs TAKEN OUT [zh|en] [plate…]
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { crc32, deflateSync } from "node:zlib";
import { Cdp } from "../../../orbit-collab-core/e2e/host.mjs";
import { place, plates, WIDTH, windowsOf } from "./plates.ts";

const SCALE = 2, CORNER = 12, LIMIT = 400 * 1024, given = process.argv.slice(4), taken = resolve(process.argv[2]), out = resolve(process.argv[3]);
const languages = ["zh", "en"].filter(one => !given.some(two => two === "zh" || two === "en") || given.includes(one));
const names = given.filter(one => one !== "zh" && one !== "en"), chosen = names.length ? names : Object.keys(plates);

const page = (windows, height) => `<!doctype html><meta charset="utf-8"><style>
  html, body { margin: 0; background: transparent; }
  body { position: relative; width: ${WIDTH}px; height: ${height}px; overflow: hidden; }
  img { position: absolute; display: block; border-radius: ${CORNER}px; box-shadow: 0 0 0 1px rgb(24 28 26 / .13), 0 2px 5px rgb(24 28 26 / .07), 0 6px 16px rgb(24 28 26 / .09); }
</style>${windows.map(({ x, y, width, height, data }) => `<img src="data:image/png;base64,${data}" style="left:${x}px;top:${y}px;width:${width}px;height:${height}px">`).join("")}`;

/** Runs in the page: the picture with at most 256 colours. An interface has few of its own; the rest are the soft edges of its letters. Large areas keep their exact colour. */
const toPalette = async data => {
  const image = await createImageBitmap(await (await fetch("data:image/png;base64," + data)).blob()), { width, height } = image, on = new OffscreenCanvas(width, height).getContext("2d");
  on.drawImage(image, 0, 0);
  const all = new Uint32Array(on.getImageData(0, 0, width, height).data.buffer), count = new Map();
  for (const one of all) count.set(one, (count.get(one) ?? 0) + 1);
  const colours = [...count.keys()], points = colours.map(one => { const alpha = one >>> 24; return [(one & 255) * alpha / 255, (one >>> 8 & 255) * alpha / 255, (one >>> 16 & 255) * alpha / 255, alpha]; }), weight = colours.map(one => Math.sqrt(count.get(one)));
  const describe = members => {
    let heavy = 0, axis = 0, spread = -1;
    for (const at of members) heavy += weight[at];
    for (let one = 0; one < 4; one += 1) { let low = 256, high = -1; for (const at of members) { low = Math.min(low, points[at][one]); high = Math.max(high, points[at][one]); } if (high - low > spread) { spread = high - low; axis = one; } }
    return { members, axis, spread, urgent: spread * heavy ** 0.35 };
  };
  let boxes = [describe(colours.map((_, at) => at))];
  while (boxes.length < 256) {
    const next = boxes.reduce((a, b) => b.urgent > a.urgent ? b : a);
    if (next.spread <= 0) break;
    let sum = 0, heavy = 0;
    for (const at of next.members) { sum += points[at][next.axis] * weight[at]; heavy += weight[at]; }
    const middle = sum / heavy, low = next.members.filter(at => points[at][next.axis] <= middle), high = next.members.filter(at => points[at][next.axis] > middle);
    boxes = boxes.filter(one => one !== next).concat(low.length && high.length ? [describe(low), describe(high)] : [{ ...next, spread: 0, urgent: 0 }]);
  }
  const mean = members => { const sum = [0, 0, 0, 0]; let heavy = 0; for (const at of members) { heavy += weight[at]; for (let one = 0; one < 4; one += 1) sum[one] += points[at][one] * weight[at]; } return sum.map(one => one / heavy); };
  let groups = boxes.map(one => one.members), centres = groups.map(mean);
  for (let turn = 0; turn < 6; turn += 1) {
    const next = centres.map(() => []);
    for (const [at, [r, g, b, a]] of points.entries()) { let best = 0, least = Infinity; for (let one = 0; one < centres.length; one += 1) { const c = centres[one], far = (r - c[0]) ** 2 + (g - c[1]) ** 2 + (b - c[2]) ** 2 + (a - c[3]) ** 2; if (far < least) { least = far; best = one; } } next[best].push(at); }
    groups = next.filter(one => one.length);
    centres = groups.map(mean);
  }
  const index = new Map(), palette = [];
  let off = 0;
  for (const [number, members] of groups.entries()) {
    const main = members.reduce((a, b) => count.get(colours[b]) > count.get(colours[a]) ? b : a), total = members.reduce((sum, at) => sum + count.get(colours[at]), 0), [r, g, b, a] = centres[number];
    const chosen = count.get(colours[main]) * 2 > total ? [colours[main] & 255, colours[main] >>> 8 & 255, colours[main] >>> 16 & 255, colours[main] >>> 24] : [...[r, g, b].map(one => Math.min(255, Math.round(a ? one * 255 / a : 0))), Math.round(a)];
    palette.push(chosen);
    for (const at of members) { index.set(colours[at], number); if (colours[at] >>> 24 === 255) for (let one = 0; one < 3; one += 1) off = Math.max(off, Math.abs((colours[at] >>> 8 * one & 255) - chosen[one])); }
  }
  const bytes = Uint8Array.from(all, one => index.get(one));
  let text = "";
  for (let at = 0; at < bytes.length; at += 32768) text += String.fromCharCode(...bytes.subarray(at, at + 32768));
  return { width, height, palette, off, colours: colours.length, rows: btoa(text) };
};

/** Runs in the page: the windows that don't stand in the finished plate as they were taken. Nothing is scaled, so they are equal pixel for pixel, but for the round corners and for colours that were brought together, which are `near` at most. */
const differing = async (plate, windows, near, corner) => {
  const read = async data => { const image = await createImageBitmap(await (await fetch("data:image/png;base64," + data)).blob()), { width, height } = image, on = new OffscreenCanvas(width, height).getContext("2d"); on.drawImage(image, 0, 0); return { width, height, all: on.getImageData(0, 0, width, height).data }; };
  const whole = await read(plate), wrong = [];
  for (const { name, x, y, width, height, data } of windows) {
    const taken = await read(data);
    let off = 0;
    if (taken.width !== width || taken.height !== height || x + width > whole.width || y + height > whole.height) off = width * height;
    else for (let row = 0; row < height; row += 1) for (let column = 0; column < width; column += 1) {
      if (Math.min(row, height - 1 - row) < corner && Math.min(column, width - 1 - column) < corner) continue;
      const a = (row * width + column) * 4, b = ((y + row) * whole.width + x + column) * 4;
      if (Math.abs(taken.all[a] - whole.all[b]) > near || Math.abs(taken.all[a + 1] - whole.all[b + 1]) > near || Math.abs(taken.all[a + 2] - whole.all[b + 2]) > near || whole.all[b + 3] !== 255) off += 1;
    }
    if (off) wrong.push(`${name} (${off} of ${width * height} pixels)`);
  }
  return wrong;
};

const chunk = (kind, body) => { const named = Buffer.concat([Buffer.from(kind, "latin1"), body]), out = Buffer.alloc(body.length + 12); out.writeUInt32BE(body.length, 0); named.copy(out, 4); out.writeUInt32BE(crc32(named), body.length + 8); return out; };
const encode = ({ width, height, palette, rows }) => {
  const head = Buffer.alloc(13), bytes = Buffer.from(rows, "base64"), lines = Buffer.alloc((width + 1) * height);
  head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head.set([8, 3, 0, 0, 0], 8);
  for (let y = 0; y < height; y += 1) bytes.copy(lines, y * (width + 1) + 1, y * width, (y + 1) * width);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("sRGB", Buffer.from([0])), chunk("PLTE", Buffer.from(palette.flatMap(one => one.slice(0, 3)))), chunk("tRNS", Buffer.from(palette.map(one => one[3]))), chunk("IDAT", deflateSync(lines, { level: 9, memLevel: 9 })), chunk("IEND", Buffer.alloc(0))]);
};

/** Chrome may still be taking its new size when it is asked for the first picture; then the plate is torn into tiles. Two pictures that are equal show the page as it is. */
const settled = async cdp => {
  for (let turn = 0, last = ""; turn < 8; turn += 1) {
    await cdp.send("Runtime.evaluate", { expression: "new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))", awaitPromise: true });
    const { data } = await cdp.send("Page.captureScreenshot", { format: "png", optimizeForSpeed: false });
    if (data === last) return data;
    last = data;
  }
  throw new Error("the page never stands still");
};

const pixels = png => ({ width: png.readUInt32BE(16), height: png.readUInt32BE(20) });

const profile = await mkdtemp(join(tmpdir(), "orbit-plates-"));
const chrome = spawn("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", ["--headless=new", "--remote-debugging-port=0", "--user-data-dir=" + profile, "--no-first-run", "--hide-scrollbars", "about:blank"], { stdio: "ignore" });
const gone = new Promise(done => chrome.once("exit", done));
try {
  await mkdir(out, { recursive: true });
  let port;
  for (const end = Date.now() + 20_000; !port && Date.now() < end; await wait(80)) port = (await readFile(join(profile, "DevToolsActivePort"), "utf8").catch(() => "")).split("\n")[0];
  if (!port) throw new Error("Chrome did not start");
  const [target] = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).filter(one => one.type === "page"), cdp = await Cdp.connect(target.webSocketDebuggerUrl);
  await cdp.send("Page.enable");
  await cdp.send("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } });
  const evaluate = async (work, ...all) => {
    const { result, exceptionDetails } = await cdp.send("Runtime.evaluate", { expression: `(${work})(${all.map(one => JSON.stringify(one)).join(", ")})`, awaitPromise: true, returnByValue: true }, 60_000);
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  const compose = async (language, name, file) => {
    const panes = windowsOf(plates[name]), fileOf = window => join(taken, language, `${name}-${window}.png`), missing = panes.filter(one => !existsSync(fileOf(one.name)));
    if (missing.length) throw new Error("no picture of " + missing.map(one => one.name).join(", "));
    const pictures = new Map(await Promise.all(panes.map(async one => {
      const png = await readFile(fileOf(one.name)), { width, height } = pixels(png);
      if (width !== one.width * SCALE) throw new Error(`${one.name} is ${width} pixels wide and stands at ${one.width}`);
      return [one.name, { data: png.toString("base64"), height: height / SCALE }];
    })));
    const { height, windows } = place(plates[name], window => pictures.get(window).height), filled = windows.map(one => ({ ...one, ...pictures.get(one.name) }));
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: WIDTH, height, deviceScaleFactor: SCALE, mobile: false });
    const { frameTree } = await cdp.send("Page.getFrameTree");
    await cdp.send("Page.setDocumentContent", { frameId: frameTree.frame.id, html: page(filled, height) });
    await cdp.send("Runtime.evaluate", { expression: "Promise.all([...document.images].map(one => one.decode()))", awaitPromise: true });
    const drawn = await evaluate(toPalette, await settled(cdp)), { width, off, colours } = drawn, picture = encode(drawn);
    if (width !== WIDTH * SCALE || drawn.height !== height * SCALE) throw new Error(`it measures ${width} x ${drawn.height} pixels`);
    const wrong = await evaluate(differing, picture.toString("base64"), filled.map(one => ({ name: one.name, data: one.data, x: one.x * SCALE, y: one.y * SCALE, width: one.width * SCALE, height: one.height * SCALE })), off, CORNER * SCALE);
    if (wrong.length) throw new Error("these windows are not as they were taken: " + wrong.join(", "));
    await writeFile(file, picture);
    console.log(`${picture.length > LIMIT ? "!!" : "ok"} ${language} ${name}: ${width} x ${drawn.height}, ${Math.round(picture.length / 1024)} KB, ${colours} colours, off by ${off} of 255 at most`);
  };
  for (const language of languages) for (const name of chosen) {
    const file = join(out, `plate-${name}-${language}.png`);
    await rm(file, { force: true });
    try { await compose(language, name, file); }
    catch (error) { process.exitCode = 1; console.error(`RED ${language} ${name}: ${error instanceof Error ? error.message : String(error)}`); }
  }
  cdp.close();
} finally {
  chrome.kill();
  await gone;
  await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
