export function createComponentClasses(clock) {
  class Events {
    constructor() { this._ = {}; }
    on(name, fn, ctx) {
      const ref = { e: this, name, fn, ctx };
      (this._[name] ??= []).push(ref);
      return ref;
    }
    off(name, fn) { this.#keep(name, ref => ref.fn !== fn); }
    offref(ref) { if (ref) this.#keep(ref.name, other => other !== ref); }
    #keep(name, wanted) {
      const left = (this._[name] ?? []).filter(wanted);
      if (left.length) this._[name] = left;
      else delete this._[name];
    }
    trigger(name, ...args) { for (const ref of [...(this._[name] ?? [])]) this.tryTrigger(ref, args); }
    tryTrigger(ref, args) {
      try {
        ref.fn.apply(ref.ctx, args);
      } catch (error) {
        clock.setTimeout(() => { throw error; }, 0);
      }
    }
  }

  class Component {
    constructor() { Object.assign(this, { _loaded: false, _events: [], _children: [] }); }
    load() {
      if (this._loaded) return undefined;
      this._loaded = true;
      const waits = [this.onload(), ...[...this._children].map(child => child.load())].filter(Boolean);
      return waits.length ? Promise.all(waits).then(() => undefined) : undefined;
    }
    onload() {}
    unload() {
      if (!this._loaded) return;
      this._loaded = false;
      while (this._children.length) this._children.pop().unload();
      while (this._events.length) this._events.pop()();
      this.onunload();
    }
    onunload() {}
    addChild(child) {
      this._children.push(child);
      if (this._loaded) child.load();
      return child;
    }
    removeChild(child) {
      const index = this._children.indexOf(child);
      if (index >= 0) {
        this._children.splice(index, 1);
        child.unload();
      }
      return child;
    }
    register(undo) { this._events.push(undo); }
    registerEvent(ref) { this.register(() => ref.e.offref(ref)); }
    registerDomEvent(target, type, listener, options) {
      target.addEventListener(type, listener, options);
      this.register(() => target.removeEventListener(type, listener, options));
    }
    registerScopeEvent(handler) { this.register(() => handler.scope.unregister(handler)); }
    registerInterval(id) {
      this.register(() => clock.clearInterval(id));
      return id;
    }
  }

  const debounce = (work, waitMs = 0, resetTimer = false) => {
    let timer = null;
    let self = null;
    let args = null;
    let notBefore = 0;
    const fire = () => {
      const [target, values] = [self, args];
      [self, args] = [null, null];
      return work.apply(target, values);
    };
    const elapsed = () => {
      if (notBefore) {
        const left = notBefore - clock.now();
        notBefore = 0;
        if (left > 0) {
          timer = clock.setTimeout(elapsed, left);
          return;
        }
      }
      timer = null;
      fire();
    };
    const debounced = function (...values) {
      [self, args] = [this, values];
      if (timer === null) timer = clock.setTimeout(elapsed, waitMs);
      else if (resetTimer) notBefore = clock.now() + waitMs;
      return debounced;
    };
    debounced.cancel = () => {
      if (timer !== null) clock.clearTimeout(timer);
      timer = null;
      return debounced;
    };
    debounced.run = () => {
      if (timer === null) return undefined;
      clock.clearTimeout(timer);
      timer = null;
      return fire();
    };
    return debounced;
  };

  return { Events, Component, debounce };
}
