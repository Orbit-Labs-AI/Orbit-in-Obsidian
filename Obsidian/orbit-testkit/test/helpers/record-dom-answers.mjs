#!/usr/bin/env node
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { DOM_PROGRAMS } from "./dom-programs.mjs";

export const ANSWERS_FILE = path.join(import.meta.dirname, "dom-answers.json");
export const STYLE_NAMES_FILE = path.join(import.meta.dirname, "../../dom/style-names.json");
const STYLE_NAMES = "JSON.stringify((() => { const names = []; for (const name in document.body.style) if (typeof document.body.style[name] === 'string' && !['cssText'].includes(name) && !/^(webkit|Webkit)/.test(name)) names.push(name); return [...names.filter(name => !name.includes('-')), 'webkitLineClamp', 'webkitBoxOrient', 'webkitUserSelect', 'webkitMaskImage', 'webkitAppRegion', 'webkitFontSmoothing'].sort(); })())";
const BROWSER = process.env.ORBIT_BROWSER || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const FLAGS = ["--headless=new", "--remote-debugging-pipe", "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-background-networking", "--disable-component-update", "--disable-sync", "--use-mock-keychain", "--window-size=1024,768", "--force-prefers-no-reduced-motion"];
const PROGRAM_LIMIT_MS = 15_000;
const KEYS = Object.freeze({
  Enter: { code: "Enter", number: 13, text: "\r", commands: ["insertNewline"] },
  Tab: { code: "Tab", number: 9 },
  Backspace: { code: "Backspace", number: 8, commands: ["deleteBackward"] },
  End: { code: "End", number: 35, commands: ["moveToEndOfLine"] },
  Escape: { code: "Escape", number: 27 },
  " ": { code: "Space", number: 32, text: " " },
});

const PAGE = String.raw`
const answers = new Map();
let serial = 0;
const ask = (action, ...args) => new Promise(resolve => { serial += 1; answers.set(serial, resolve); globalThis.__act(JSON.stringify({ id: serial, action, args })); });
globalThis.__answer = (id, value) => { answers.get(id)(value); answers.delete(id); };
const place = selector => { const box = document.querySelector(selector).getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; };
const user = {
  click: (selector, options = {}) => ask("click", place(selector), options),
  pressAndRelease: (from, to) => { const box = document.querySelector(to).getBoundingClientRect(); return ask("pressAndRelease", place(from), { x: box.right - 3, y: box.bottom - 3 }); },
  press: (key, options = {}) => ask("press", key, options),
  type: text => ask("type", text),
  compose: (steps, text) => ask("compose", steps, text),
  hover: selector => ask("hover", place(selector)),
  drag: (from, to) => ask("drag", place(from), place(to)),
  frame: () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 0)))),
};
const lines = [];
const log = Object.assign(line => { lines.push(String(line)); }, { lines });
const thrown = work => { try { work(); return "no error"; } catch (error) { return error.name; } };
const world = { document, window, user, log, thrown };
`;

function openPipe(child) {
  const [, , , input, output] = child.stdio;
  const waiting = new Map();
  const listeners = new Set();
  let serial = 0;
  let buffered = "";
  output.setEncoding("utf8");
  output.on("data", chunk => {
    buffered += chunk;
    for (let end = buffered.indexOf("\0"); end >= 0; end = buffered.indexOf("\0")) {
      const message = JSON.parse(buffered.slice(0, end));
      buffered = buffered.slice(end + 1);
      if (message.id) {
        const { resolve, reject } = waiting.get(message.id);
        waiting.delete(message.id);
        if (message.error) reject(new Error(message.error.message));
        else resolve(message.result);
      } else for (const listener of [...listeners]) listener(message);
    }
  });
  const send = (method, params = {}, sessionId = undefined) => new Promise((resolve, reject) => {
    serial += 1;
    waiting.set(serial, { resolve, reject });
    input.write(JSON.stringify({ id: serial, method, params, ...(sessionId ? { sessionId } : {}) }) + "\0");
  });
  return { send, on: listener => { listeners.add(listener); return () => listeners.delete(listener); } };
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function driverOf(send, on) {
  const mouse = (type, { x, y }, extra = {}) => send("Input.dispatchMouseEvent", { type, x, y, ...extra });
  const names = ["left", "middle", "right"];
  const press = async (key, { shift = false } = {}) => {
    const known = KEYS[key] ?? { code: "Key" + key.toUpperCase(), number: key.toUpperCase().charCodeAt(0), text: key };
    const event = { key, code: known.code, windowsVirtualKeyCode: known.number, modifiers: shift ? 8 : 0 };
    await send("Input.dispatchKeyEvent", { type: known.text ? "keyDown" : "rawKeyDown", ...event, ...(known.text ? { text: known.text, unmodifiedText: known.text } : {}), ...(known.commands ? { commands: known.commands } : {}) });
    await send("Input.dispatchKeyEvent", { type: "keyUp", ...event });
  };
  return {
    async click(at, { button = 0, count = 1 }) {
      await mouse("mouseMoved", at);
      for (let turn = 1; turn <= count; turn += 1) {
        await mouse("mousePressed", at, { button: names[button], buttons: [1, 4, 2][button], clickCount: turn });
        await mouse("mouseReleased", at, { button: names[button], buttons: 0, clickCount: turn });
      }
    },
    async pressAndRelease(from, to) {
      await mouse("mouseMoved", from);
      await mouse("mousePressed", from, { button: "left", buttons: 1, clickCount: 1 });
      await mouse("mouseMoved", to, { button: "left", buttons: 1 });
      await mouse("mouseReleased", to, { button: "left", buttons: 0, clickCount: 1 });
    },
    press,
    async type(text) { for (const key of text) await press(key); },
    async compose(steps, text) {
      for (const step of steps) await send("Input.imeSetComposition", { text: step, selectionStart: step.length, selectionEnd: step.length });
      await send("Input.insertText", { text });
    },
    hover: at => mouse("mouseMoved", at),
    async drag(from, to) {
      await send("Input.setInterceptDrags", { enabled: true });
      const offered = new Promise(resolve => { const off = on(message => { if (message.method === "Input.dragIntercepted") { off(); resolve(message.params.data); } }); });
      await mouse("mouseMoved", from);
      await mouse("mousePressed", from, { button: "left", buttons: 1, clickCount: 1 });
      await mouse("mouseMoved", { x: from.x + 12, y: from.y + 1 }, { button: "left", buttons: 1 });
      const data = await offered;
      const drag = (type, { x, y }) => send("Input.dispatchDragEvent", { type, x, y, data });
      await drag("dragEnter", from); await drag("dragOver", from);
      await drag("dragEnter", to); await drag("dragOver", to); await drag("dragOver", to);
      await drag("drop", to);
      await mouse("mouseReleased", to, { button: "left", buttons: 0, clickCount: 1 });
      await send("Input.setInterceptDrags", { enabled: false });
    },
  };
}

async function record() {
  const home = mkdtempSync(path.join(os.tmpdir(), "orbit-dom-"));
  const child = spawn(BROWSER, [...FLAGS, "--user-data-dir=" + path.join(home, "profile"), "about:blank"], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"], env: { ...process.env, HOME: home } });
  const ended = new Promise(resolve => child.once("exit", resolve));
  try {
    const { send, on } = openPipe(child);
    const { product } = await send("Browser.getVersion");
    const answers = {};
    let styleNames = [];
    for (const [index, [name, run]] of Object.entries(DOM_PROGRAMS).entries()) {
      const page = path.join(home, "page-" + index + ".html");
      writeFileSync(page, "<!doctype html><html><head><meta charset=utf-8></head><body></body></html>");
      const { targetId } = await send("Target.createTarget", { url: pathToFileURL(page).href, newWindow: true, width: 1024, height: 768 });
      const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
      const inPage = (method, params) => send(method, params, sessionId);
      const mine = listener => on(message => { if (message.sessionId === sessionId) listener(message); });
      await inPage("Page.enable"); await inPage("Runtime.enable");
      await inPage("Page.bringToFront"); await inPage("Emulation.setFocusEmulationEnabled", { enabled: true });
      for (let turn = 0; turn < 100; turn += 1) { const { result } = await inPage("Runtime.evaluate", { expression: "document.readyState + location.protocol" }); if (result.value === "completefile:") break; await wait(20); }
      await inPage("Runtime.addBinding", { name: "__act" });
      const driver = driverOf(inPage, mine);
      const off = mine(message => {
        if (message.method !== "Runtime.bindingCalled") return;
        const { id, action, args } = JSON.parse(message.params.payload);
        void driver[action](...args).then(() => wait(30)).then(() => inPage("Runtime.evaluate", { expression: "__answer(" + id + ")" }));
      });
      const late = wait(PROGRAM_LIMIT_MS).then(() => ({ exceptionDetails: { text: "too slow" } }));
      const { result, exceptionDetails } = await Promise.race([late, inPage("Runtime.evaluate", { expression: "(async () => {" + PAGE + "; return JSON.stringify(await (" + run + ")(world)); })()", awaitPromise: true, returnByValue: true })]);
      off();
      if (exceptionDetails) throw new Error(name + ": " + (exceptionDetails.exception?.description ?? exceptionDetails.text));
      answers[name] = JSON.parse(result.value);
      if (!styleNames.length) styleNames = JSON.parse((await inPage("Runtime.evaluate", { expression: STYLE_NAMES, returnByValue: true })).result.value);
      await send("Target.closeTarget", { targetId });
    }
    await send("Browser.close").catch(() => {});
    return { styleNames, recorded: { browser: product, answers } };
  } finally {
    if (child.exitCode === null) child.kill("SIGKILL");
    await ended;
    rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

const { styleNames, recorded } = await record();
writeFileSync(ANSWERS_FILE, JSON.stringify(recorded, null, 1) + "\n");
writeFileSync(STYLE_NAMES_FILE, JSON.stringify(styleNames) + "\n");
process.stdout.write(recorded.browser + ": " + Object.keys(recorded.answers).length + " programs answered\n");
process.exit(0);
