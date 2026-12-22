const immediate = globalThis.setImmediate;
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
