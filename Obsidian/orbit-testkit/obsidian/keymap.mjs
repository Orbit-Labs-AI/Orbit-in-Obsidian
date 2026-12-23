const HELD = Object.freeze([["Ctrl", "ctrlKey"], ["Meta", "metaKey"], ["Alt", "altKey"], ["Shift", "shiftKey"]]);
const MODIFIER_KEYS = new Set(["Control", "Alt", "Shift", "OS", "Meta"]);
const FOCUSABLE = ["a[href]", "button", "input", "select", "textarea", "[contenteditable]:not([contenteditable=\"false\"])", "[tabindex]"]
  .map(selector => selector + ":not([disabled]):not([tabindex=\"-1\"])").join(",");

export function focusFirst(root) {
  const first = [...root.querySelectorAll(FOCUSABLE)].find(element => element.namespaceURI.endsWith("svg") || element.isShown());
  first?.focus({ preventScroll: true });
  return first ?? null;
}

const matches = ({ modifiers, key }, pressed) => (modifiers === null || modifiers === pressed.modifiers)
  && (!key || key === pressed.vkey || key.toLowerCase() === pressed.key.toLowerCase());

export class Scope {
  constructor(parent) { Object.assign(this, { tabFocusContainerEl: null, win: null, keys: [], parent }); }
  register(modifiers, key, func) {
    const item = { scope: this, modifiers, key, func };
    this.keys.push(item);
    return item;
  }
  unregister(item) { if (this.keys.includes(item)) this.keys.splice(this.keys.indexOf(item), 1); }
  setTabFocusContainerEl(element) { this.tabFocusContainerEl = element; }
  handleKey(event, pressed) {
    for (const item of this.keys) {
      if (!matches(item, pressed)) continue;
      const answer = item.func(event, pressed);
      if (answer !== undefined || item.key !== null || item.modifiers !== null) return answer;
    }
    return this.parent?.handleKey(event, pressed);
  }
}

export function createKeymap(dom) {
  const mod = dom.platform === "darwin" ? "Meta" : "Ctrl";
  const compile = names => names.map(name => (name === "Mod" ? mod : name)).sort().join(",");
  const heldIn = event => compile(HELD.filter(([, flag]) => event[flag]).map(([name]) => name));
  const letterOf = code => (/^[A-Z0-9]$/.test(String.fromCharCode(code)) ? String.fromCharCode(code) : "Key" + code);

  class AppScope extends Scope {
    register(modifiers, key, func) { return super.register(modifiers ? compile(modifiers) : null, key, func); }
  }

  const rootScope = new AppScope();
  const stacks = new Map();
  const stackOf = win => {
    if (!stacks.has(win)) stacks.set(win, { scope: rootScope, prevScopes: [] });
    return stacks.get(win);
  };

  const onKeyEvent = event => {
    keymap.modifiers = heldIn(event);
    if (MODIFIER_KEYS.has(event.key)) return;
    const { scope } = stackOf(dom.activeWindow);
    if (scope.handleKey(event, { modifiers: keymap.modifiers, key: event.key, vkey: letterOf(event.keyCode) }) !== false) return;
    event.preventDefault();
    event.stopPropagation();
  };
  const onFocusIn = ({ target }) => {
    const { document } = dom.activeWindow;
    const stack = stackOf(dom.activeWindow);
    const { scope } = stack;
    const within = scope.tabFocusContainerEl;
    if (!within || target === document.body || within.contains(target)) return;
    dom.clock.setTimeout(() => {
      if (stack.scope === scope && !focusFirst(within)) document.activeElement?.blur();
    }, 0);
  };

  const registered = new Set();
  const keymap = {
    modifiers: "",
    getRootScope: () => rootScope,
    getWindowStack: stackOf,
    setWindowBaseScope(win, scope) { stackOf(win).scope = scope; },
    registerWindow(win) {
      win.addEventListener("keydown", onKeyEvent, true);
      win.addEventListener("focusin", onFocusIn);
      const release = () => {
        registered.delete(release);
        win.removeEventListener("keydown", onKeyEvent, true);
        win.removeEventListener("focusin", onFocusIn);
      };
      registered.add(release);
      return release;
    },
    pushScope(scope) {
      const stack = stackOf(dom.activeWindow);
      if (stack.scope === scope) return;
      stack.prevScopes.push(stack.scope);
      stack.scope = scope;
      scope.win = dom.activeWindow;
    },
    popScope(scope) {
      if (scope === rootScope || !scope.win) return;
      const stack = stackOf(scope.win);
      if (stack.scope === scope) stack.scope = stack.prevScopes.pop() ?? rootScope;
      else stack.prevScopes = stack.prevScopes.filter(other => other !== scope);
      scope.win = null;
    },
  };
  for (const win of dom.windows()) keymap.registerWindow(win);
  const forgetWindows = dom.onWindow(win => { keymap.registerWindow(win); });
  const isMod = event => event[mod === "Meta" ? "metaKey" : "ctrlKey"];

  return {
    keymap,
    Scope: AppScope,
    isModEvent: event => (!event ? false : event.button === 1 ? "tab" : !isMod(event) ? false : !event.altKey ? "tab" : event.shiftKey ? "window" : "split"),
    openScopes: () => [...stacks.values()].flatMap(({ scope, prevScopes }) => [...prevScopes, scope]).filter(scope => scope !== rootScope),
    dispose() {
      forgetWindows();
      for (const release of [...registered]) release();
    },
  };
}
