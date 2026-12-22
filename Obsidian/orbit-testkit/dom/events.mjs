const STATE = Symbol("orbit.testkit.event");
export const LISTENERS = Symbol("orbit.testkit.listeners");
export const EVENT_PARENT = Symbol("orbit.testkit.eventParent");
export const ACTIVATION = Symbol("orbit.testkit.activation");
export const PHASES = Object.freeze({ NONE: 0, CAPTURING_PHASE: 1, AT_TARGET: 2, BUBBLING_PHASE: 3 });
const MODIFIERS = Object.freeze({ Shift: "shiftKey", Control: "ctrlKey", Alt: "altKey", Meta: "metaKey" });
const KEY_STATE = Object.freeze({ ctrlKey: false, shiftKey: false, altKey: false, metaKey: false });

const coerced = (value, fallback) => {
  if (typeof fallback === "number") return Number(value) || 0;
  if (typeof fallback === "boolean") return Boolean(value);
  return typeof fallback === "string" ? String(value) : value;
};

export const stateOf = event => event?.[STATE];

export function createEventClasses(now) {
  class Event {
    constructor(type, init = {}) {
      if (arguments.length === 0) throw new TypeError("Failed to construct 'Event': 1 argument required, but only 0 present.");
      const { bubbles = false, cancelable = false, composed = false } = init ?? {};
      Object.defineProperty(this, STATE, {
        value: { type: String(type), bubbles: Boolean(bubbles), cancelable: Boolean(cancelable), composed: Boolean(composed), at: now(), trusted: false, target: null, currentTarget: null, phase: 0, path: [], stopped: false, stoppedNow: false, canceled: false, passive: false, dispatching: false, init: {} },
      });
    }
    get type() { return this[STATE].type; }
    get bubbles() { return this[STATE].bubbles; }
    get cancelable() { return this[STATE].cancelable; }
    get composed() { return this[STATE].composed; }
    get timeStamp() { return this[STATE].at; }
    get isTrusted() { return this[STATE].trusted; }
    get target() { return this[STATE].target; }
    get srcElement() { return this[STATE].target; }
    get currentTarget() { return this[STATE].currentTarget; }
    get eventPhase() { return this[STATE].phase; }
    get defaultPrevented() { return this[STATE].canceled; }
    get returnValue() { return !this[STATE].canceled; }
    set returnValue(value) { if (!value) this.preventDefault(); }
    get cancelBubble() { return this[STATE].stopped; }
    set cancelBubble(value) { if (value) this.stopPropagation(); }
    composedPath() { return this[STATE].dispatching ? [...this[STATE].path] : []; }
    preventDefault() { if (this[STATE].cancelable && !this[STATE].passive) this[STATE].canceled = true; }
    stopPropagation() { this[STATE].stopped = true; }
    stopImmediatePropagation() { Object.assign(this[STATE], { stopped: true, stoppedNow: true }); }
    initEvent(type, bubbles = false, cancelable = false) { Object.assign(this[STATE], { type: String(type), bubbles: Boolean(bubbles), cancelable: Boolean(cancelable) }); }
  }
  Object.assign(Event, PHASES);
  Object.assign(Event.prototype, PHASES);

  const define = (name, Parent, defaults, members = {}) => {
    const Class = { [name]: class extends Parent {
      constructor(type, init = {}) {
        super(type, init);
        for (const [key, fallback] of Object.entries(defaults)) this[STATE].init[key] = init?.[key] === undefined ? fallback : coerced(init[key], fallback);
      }
    } }[name];
    for (const key of Object.keys(defaults)) Object.defineProperty(Class.prototype, key, { get() { return this[STATE].init[key]; }, enumerable: true, configurable: true });
    Object.defineProperties(Class.prototype, Object.getOwnPropertyDescriptors(members));
    return Class;
  };
  const withModifiers = { getModifierState(key) { return Boolean(this[MODIFIERS[key]]); } };
  const UIEvent = define("UIEvent", Event, { view: null, detail: 0 });
  const MouseEvent = define("MouseEvent", UIEvent, { screenX: 0, screenY: 0, clientX: 0, clientY: 0, button: 0, buttons: 0, movementX: 0, movementY: 0, offsetX: 0, offsetY: 0, relatedTarget: null, ...KEY_STATE }, {
    ...withModifiers,
    get pageX() { return this.clientX; },
    get pageY() { return this.clientY; },
    get x() { return this.clientX; },
    get y() { return this.clientY; },
  });
  return {
    Event,
    CustomEvent: define("CustomEvent", Event, { detail: null }),
    UIEvent,
    MouseEvent,
    PointerEvent: define("PointerEvent", MouseEvent, { pointerId: 0, width: 1, height: 1, pressure: 0, tiltX: 0, tiltY: 0, pointerType: "", isPrimary: false }, { getCoalescedEvents() { return [this]; } }),
    WheelEvent: define("WheelEvent", MouseEvent, { deltaX: 0, deltaY: 0, deltaZ: 0, deltaMode: 0 }),
    DragEvent: define("DragEvent", MouseEvent, { dataTransfer: null }),
    KeyboardEvent: define("KeyboardEvent", UIEvent, { key: "", code: "", location: 0, repeat: false, isComposing: false, keyCode: 0, charCode: 0, ...KEY_STATE }, { ...withModifiers, get which() { return this.keyCode; } }),
    InputEvent: define("InputEvent", UIEvent, { data: null, inputType: "", isComposing: false, dataTransfer: null }),
    CompositionEvent: define("CompositionEvent", UIEvent, { data: "" }),
    FocusEvent: define("FocusEvent", UIEvent, { relatedTarget: null }),
    ClipboardEvent: define("ClipboardEvent", Event, { clipboardData: null }),
    SubmitEvent: define("SubmitEvent", Event, { submitter: null }),
    ErrorEvent: define("ErrorEvent", Event, { message: "", filename: "", lineno: 0, colno: 0, error: undefined }),
    PromiseRejectionEvent: define("PromiseRejectionEvent", Event, { promise: null, reason: undefined }),
    MessageEvent: define("MessageEvent", Event, { data: null, origin: "", source: null }),
    StorageEvent: define("StorageEvent", Event, { key: null, oldValue: null, newValue: null, url: "", storageArea: null }),
    AnimationEvent: define("AnimationEvent", Event, { animationName: "", elapsedTime: 0, pseudoElement: "" }),
    TransitionEvent: define("TransitionEvent", Event, { propertyName: "", elapsedTime: 0, pseudoElement: "" }),
    ToggleEvent: define("ToggleEvent", Event, { oldState: "", newState: "" }),
    MediaQueryListEvent: define("MediaQueryListEvent", Event, { media: "", matches: false }),
  };
}

const optionsOf = options => (typeof options === "object" && options !== null ? { capture: Boolean(options.capture), once: Boolean(options.once), passive: Boolean(options.passive), signal: options.signal ?? null } : { capture: Boolean(options), once: false, passive: false, signal: null });

export function createEventTarget({ report, failure }) {
  class EventTarget {
    addEventListener(type, listener, options) {
      if (listener === null || listener === undefined) return;
      if (typeof listener !== "function" && typeof listener !== "object") throw new TypeError("Failed to execute 'addEventListener' on 'EventTarget': parameter 2 is not of type 'Object'.");
      const wanted = optionsOf(options);
      if (wanted.signal?.aborted) return;
      if (!this[LISTENERS]) Object.defineProperty(this, LISTENERS, { value: new Map() });
      const list = this[LISTENERS].get(type) ?? [];
      if (list.some(entry => entry.listener === listener && entry.capture === wanted.capture)) return;
      const entry = { type: String(type), listener, ...wanted, removed: false };
      this[LISTENERS].set(entry.type, [...list, entry]);
      wanted.signal?.addEventListener("abort", () => removeEntry(this, entry), { once: true });
    }
    removeEventListener(type, listener, options) {
      const { capture } = optionsOf(options);
      const entry = this[LISTENERS]?.get(String(type))?.find(item => item.listener === listener && item.capture === capture);
      if (entry) removeEntry(this, entry);
    }
    dispatchEvent(event) {
      if (!stateOf(event)) throw new TypeError("Failed to execute 'dispatchEvent' on 'EventTarget': parameter 1 is not of type 'Event'.");
      return dispatch(this, event, false);
    }
  }

  function removeEntry(target, entry) {
    entry.removed = true;
    const left = (target[LISTENERS].get(entry.type) ?? []).filter(item => item !== entry);
    if (left.length) target[LISTENERS].set(entry.type, left);
    else target[LISTENERS].delete(entry.type);
  }

  function invoke(target, event, state, capture) {
    state.currentTarget = target;
    for (const entry of target[LISTENERS]?.get(state.type) ?? []) {
      if (entry.removed || entry.capture !== capture) continue;
      if (state.stoppedNow) return;
      if (entry.once) removeEntry(target, entry);
      state.passive = entry.passive;
      try {
        if (typeof entry.listener === "function") {
          const answer = entry.listener.call(target, event);
          if (entry.listener.cancelsOnFalse && answer === false) event.preventDefault();
        } else entry.listener.handleEvent(event);
      } catch (error) {
        report(error, target);
      } finally {
        state.passive = false;
      }
    }
  }

  function dispatch(target, event, trusted = true) {
    const state = stateOf(event);
    if (state.dispatching) throw failure("InvalidStateError", "Failed to execute 'dispatchEvent' on 'EventTarget': The event is already being dispatched.");
    const path = [target];
    for (let at = target[EVENT_PARENT]?.(state); at; at = at[EVENT_PARENT]?.(state)) path.push(at);
    Object.assign(state, { dispatching: true, trusted, target, path });
    const actor = state.type === "click" ? path.find((node, index) => (index === 0 || state.bubbles) && node[ACTIVATION]?.(event)) : null;
    const activation = actor?.[ACTIVATION](event) ?? null;
    const undo = activation?.before?.(event);
    for (let index = path.length - 1; index >= 0 && !state.stopped; index -= 1) {
      state.phase = index === 0 ? PHASES.AT_TARGET : PHASES.CAPTURING_PHASE;
      invoke(path[index], event, state, true);
    }
    for (let index = 0; index < path.length && !state.stopped; index += 1) {
      if (index > 0 && !state.bubbles) break;
      state.phase = index === 0 ? PHASES.AT_TARGET : PHASES.BUBBLING_PHASE;
      invoke(path[index], event, state, false);
    }
    Object.assign(state, { dispatching: false, phase: PHASES.NONE, currentTarget: null, path: [], stopped: false, stoppedNow: false });
    if (activation) {
      if (state.canceled) undo?.();
      else activation.after?.(event);
    }
    return !state.canceled;
  }

  return { EventTarget, dispatch };
}

export function onProperty(prototype, types) {
  const slots = new WeakMap();
  for (const type of types) {
    Object.defineProperty(prototype, "on" + type, {
      configurable: true,
      get() { return slots.get(this)?.get(type)?.handler ?? null; },
      set(handler) {
        if (!slots.has(this)) slots.set(this, new Map());
        const own = slots.get(this);
        const known = own.get(type);
        if (typeof handler !== "function") {
          if (known) this.removeEventListener(type, known.listener);
          own.delete(type);
          return;
        }
        if (known) {
          known.handler = handler;
          return;
        }
        const slot = { handler, listener: null };
        slot.listener = Object.assign(function (event) { return slot.handler.call(this, event); }, { cancelsOnFalse: true });
        own.set(type, slot);
        this.addEventListener(type, slot.listener);
      },
    });
  }
}

export const listenersOf = target => [...(target[LISTENERS]?.values() ?? [])].flat();
