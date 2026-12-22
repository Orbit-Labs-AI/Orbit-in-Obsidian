import { createHook } from "node:async_hooks";

const immediate = globalThis.setImmediate, time = globalThis.performance;
const { port1: inbox, port2: outbox } = new MessageChannel();
const waiting = [];

inbox.onmessage = () => {
  const go = waiting.shift();
  if (!waiting.length) inbox.unref();
  go();
};
inbox.unref();

const isImmediatePending = () => process.getActiveResourcesInfo().includes("Immediate");

export const nextTurn = () => new Promise(resolve => {
  if (isImmediatePending()) {
    immediate(resolve);
    return;
  }
  if (!waiting.length) inbox.ref();
  waiting.push(resolve);
  outbox.postMessage(null);
});

export const FILE_WORK_LIMIT_MS = 30_000;
const FILE_WORK = new Set(["FSREQCALLBACK", "FSREQPROMISE", "FILEHANDLECLOSEREQ"]);
const files = new Set();
createHook({
  trackPromises: false,
  init(id, type) { if (FILE_WORK.has(type)) files.add(id); },
  after(id) { files.delete(id); },
  destroy(id) { files.delete(id); },
}).enable();

export async function realFileWork() {
  if (!files.size) return false;
  const startedAt = time.now();
  while (files.size) {
    if (time.now() - startedAt > FILE_WORK_LIMIT_MS) throw new Error(`Real file operations did not end within ${FILE_WORK_LIMIT_MS} ms`);
    await new Promise(resolve => immediate(resolve));
  }
  return true;
}
