import { AsyncLocalStorage } from 'node:async_hooks';
import { setMaxListeners } from 'node:events';

export class Aborted extends Error {
  constructor(message = 'The scenario was stopped.') {
    super(message);
    this.name = 'Aborted';
  }
}

const scopes = new AsyncLocalStorage();

export function createScope(label = '') {
  const controller = new AbortController();
  setMaxListeners(Infinity, controller.signal);
  const scope = {
    label,
    signal: controller.signal,
    get stopped() { return controller.signal.aborted; },
    run: fn => scopes.run(scope, fn),
    stop(reason) {
      if (controller.signal.aborted) return;
      controller.abort(reason instanceof Error ? reason : new Aborted(reason ? String(reason) : undefined));
    },
  };
  return scope;
}

export function currentScope() {
  return scopes.getStore() || null;
}

export function stopReason(scope) {
  const message = scope?.signal.reason?.message || (scope?.label ? `The scenario ${scope.label} was stopped.` : 'The scenario was stopped.');
  return new Aborted(message);
}

export function assertActive() {
  const scope = scopes.getStore();
  if (scope?.stopped) throw stopReason(scope);
}

export function whileActive(promise) {
  const scope = scopes.getStore();
  if (!scope) return promise;
  if (scope.stopped) return Promise.reject(stopReason(scope));
  return new Promise((resolve, reject) => {
    const stop = () => reject(stopReason(scope));
    scope.signal.addEventListener('abort', stop, { once: true });
    promise.then(value => { scope.signal.removeEventListener('abort', stop); resolve(value); },
      error => { scope.signal.removeEventListener('abort', stop); reject(error); });
  });
}

export function scopedSleep(ms) {
  const scope = scopes.getStore();
  if (scope?.stopped) return Promise.reject(stopReason(scope));
  return new Promise((resolve, reject) => {
    const stop = () => { clearTimeout(timer); reject(stopReason(scope)); };
    const timer = setTimeout(() => { scope?.signal.removeEventListener('abort', stop); resolve(); }, ms);
    scope?.signal.addEventListener('abort', stop, { once: true });
  });
}
