const immediate = globalThis.setImmediate, time = globalThis.performance;
const { port1: inbox, port2: outbox } = new MessageChannel();
const waiting = [];

inbox.onmessage = () => {
  const go = waiting.shift();
  if (!waiting.length) inbox.unref();
  go();
};
inbox.unref();

export const FILE_WORK_LIMIT_MS = 30_000;
const isActive = names => process.getActiveResourcesInfo().some(name => names.has(name));
const IMMEDIATE = new Set(["Immediate"]), FILE_WORK = new Set(["FSReqPromise", "FSReqCallback", "CloseReq"]);

export const nextTurn = () => new Promise(resolve => {
  if (isActive(IMMEDIATE)) {
    immediate(resolve);
    return;
  }
  if (!waiting.length) inbox.ref();
  waiting.push(resolve);
  outbox.postMessage(null);
});

export async function realFileWork() {
  if (!isActive(FILE_WORK)) return false;
  const startedAt = time.now();
  do {
    if (time.now() - startedAt > FILE_WORK_LIMIT_MS) throw new Error(`Real file operations did not end within ${FILE_WORK_LIMIT_MS} ms`);
    await new Promise(resolve => immediate(resolve));
  } while (isActive(FILE_WORK));
  return true;
}
