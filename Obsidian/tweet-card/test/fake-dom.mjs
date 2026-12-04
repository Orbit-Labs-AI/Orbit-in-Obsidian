import { FakeElement as KitElement, FakeObserver, createFakeWindow, installDomGlobals } from "../../orbit-core/test/kit/dom-stub.mjs";

export { FakeObserver };

export class FakeElement extends KitElement {
  constructor(tag = "div", ownerDocument = null) {
    super(tag, ownerDocument);
    this.listeners = this.listenerRecords;
  }
}

export function fakeWindow() {
  const win = createFakeWindow();
  win.document.listeners = win.document.listenerRecords;
  const baseCreate = win.document.createElement.bind(win.document);
  win.document.createElement = tag => {
    const el = baseCreate(tag);
    el.listeners = el.listenerRecords;
    return el;
  };
  win.document.createElementNS = (_ns, tag) => win.document.createElement(tag);
  return win;
}

export function installGlobals(win = fakeWindow()) {
  return installDomGlobals(win);
}
