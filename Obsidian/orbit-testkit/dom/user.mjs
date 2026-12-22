import { inside } from "./nodes.mjs";

const CODES = { Enter: 13, Tab: 9, Backspace: 8, Delete: 46, Escape: 27, " ": 32, End: 35, Home: 36, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, PageUp: 33, PageDown: 34, Shift: 16, Control: 17, Alt: 18, Meta: 91 };
const COMPOSING = 229;
const FOCUSABLE = "a[href], button, input, select, textarea, summary, iframe, [tabindex], [contenteditable]";

export function createUser(dom) {
  const pointer = { window: null, x: 0, y: 0, over: [] };
  let entered = null;
  const realmOf = element => {
    const realm = dom.realmOf(element.ownerDocument.defaultView);
    if (!realm) throw new Error("A person cannot reach an element of a document that no window shows");
    return realm;
  };
  const modifiersOf = ({ mod = false, meta = false, ctrl = false, shift = false, alt = false } = {}) => ({ metaKey: meta || (mod && dom.platform === "darwin"), ctrlKey: ctrl || (mod && dom.platform !== "darwin"), shiftKey: shift, altKey: alt });
  const elementFrom = target => {
    const element = typeof target === "string" ? dom.activeWindow.document.querySelector(target) : target?.nodeType === 3 ? target.parentElement : target;
    if (!element?.nodeType) throw new Error("There is no element " + (typeof target === "string" ? target : "to act on"));
    return element;
  };
  const placeOf = (element, at) => {
    const { left, top, width, height } = realmOf(element).layout.quietRect(element);
    return at ?? { x: left + width / 2, y: top + height / 2 };
  };
  const reachable = (element, action) => {
    const realm = realmOf(element);
    const why = !element.isConnected ? "it is in no document" : !realm.layout.isShown(element) ? "it is not shown" : realm.layout.styleOf(element, "visibility") !== "visible" ? "it is invisible" : realm.layout.styleOf(element, "pointer-events") === "none" ? "it lets the pointer through" : null;
    for (let at = element; at && !why; at = at.parentElement) if (at.inert) throw new Error("A person cannot " + action + " " + String(describe(element)) + ": it is inert");
    if (why) throw new Error("A person cannot " + action + " " + describe(element) + ": " + why);
    return realm;
  };
  const describe = element => "<" + element.localName + (element.id ? "#" + element.id : "") + (typeof element.className === "string" && element.className ? "." + element.className.split(/\s+/).join(".") : "") + ">";
  const disabledAround = (realm, element) => { for (let at = element; at; at = at.parentElement) if (realm.controls.isDisabled(at)) return at; return null; };
  const pathOf = element => { const path = []; for (let at = element; at; at = at.parentElement) path.push(at); return path; };

  const mouse = (realm, element, type, extra = {}, Class = "MouseEvent") => realm.dispatch(element, new realm.events[Class](type, { bubbles: !/enter$|leave$/.test(type), cancelable: !/enter$|leave$/.test(type), composed: true, view: realm.window, clientX: pointer.x, clientY: pointer.y, screenX: pointer.x, screenY: pointer.y, ...extra }), true);
  const point = (realm, element, type, extra = {}) => mouse(realm, realm.pointerTarget(1) ?? element, type, { pointerId: 1, pointerType: "mouse", isPrimary: true, pressure: extra.buttons ? 0.5 : 0, ...extra }, "PointerEvent");

  function moveTo(element, at, extra = {}) {
    const realm = realmOf(element);
    Object.assign(pointer, placeOf(element, at));
    const before = pointer.window === realm ? pointer.over.filter(node => node.isConnected) : [];
    const path = pathOf(element);
    const [left, entering] = [before.filter(node => !path.includes(node)), path.filter(node => !before.includes(node))];
    const [from, to] = [before[0] ?? null, path[0] ?? null];
    inside(realm.document).hovered = element;
    if (from !== to) {
      for (const [prefix, send] of [["pointer", point], ["mouse", mouse]]) {
        if (from) send(realm, from, prefix + "out", { relatedTarget: to, ...extra });
        for (const node of left) send(realm, node, prefix + "leave", { relatedTarget: to, ...extra });
        if (to) send(realm, to, prefix + "over", { relatedTarget: from, ...extra });
        for (const node of [...entering].reverse()) send(realm, node, prefix + "enter", { relatedTarget: from, ...extra });
      }
    }
    Object.assign(pointer, { window: realm, over: path });
    point(realm, element, "pointermove", extra);
    mouse(realm, realm.pointerTarget(1) ?? element, "mousemove", extra);
    return realm;
  }

  const focusFrom = (realm, element) => {
    let at = element;
    while (at && !realm.canFocus(at)) at = at.parentElement;
    if (at) realm.focus(at, { preventScroll: true });
    else realm.focus(null, { from: realm.document.activeElement });
  };
  const collapseSelection = (realm, element) => {
    const { selection } = realm;
    if (!selection.rangeCount || selection.isCollapsed || element.closest("button, input, textarea, select") || realm.layout.styleOf(element, "user-select") === "none") return;
    selection.collapse(selection.focusNode, selection.focusOffset);
  };

  function pressDown(realm, element, { button, buttons, detail, modifiers }) {
    dom.pointerDown = true;
    const wantsMouse = point(realm, element, "pointerdown", { button, buttons, ...modifiers });
    if (disabledAround(realm, element)) return { wantsMouse, silent: true };
    const goesOn = !wantsMouse || mouse(realm, element, "mousedown", { button, buttons, detail, ...modifiers });
    if (goesOn && wantsMouse && element.isConnected) {
      focusFrom(realm, element);
      if (button === 0) collapseSelection(realm, element);
    }
    if (button === 2 && dom.platform !== "win32") mouse(realm, element, "contextmenu", { button, buttons, ...modifiers }, "PointerEvent");
    return { wantsMouse, silent: false };
  }
  function letGo(realm, element, { button, detail, modifiers, down }) {
    point(realm, element, "pointerup", { button, buttons: 0, ...modifiers });
    dom.pointerDown = false;
    if (!down.silent && down.wantsMouse) mouse(realm, element, "mouseup", { button, buttons: 0, detail, ...modifiers });
    realm.dropPointers();
    if (button === 2 && dom.platform === "win32" && !down.silent) mouse(realm, element, "contextmenu", { button, buttons: 0, ...modifiers }, "PointerEvent");
  }

  const user = {
    pointer,
    describe,
    hover(target, { at } = {}) {
      const element = elementFrom(target);
      reachable(element, "point at");
      moveTo(element, at);
    },
    moveAway() {
      const { window: realm, over } = pointer;
      if (!realm || !over.length) return;
      inside(realm.document).hovered = null;
      for (const [prefix, send] of [["pointer", point], ["mouse", mouse]]) {
        send(realm, over[0], prefix + "out");
        for (const node of over) send(realm, node, prefix + "leave");
      }
      pointer.over = [];
    },
    click(target, { button = 0, count = 1, at, ...keys } = {}) {
      const element = elementFrom(target);
      reachable(element, "click");
      const modifiers = modifiersOf(keys);
      const buttons = [1, 4, 2][button];
      dom.focusWindow(element.ownerDocument.defaultView);
      for (let detail = 1; detail <= count; detail += 1) {
        if (detail > 1 && !element.isConnected) return;
        const realm = moveTo(element, at, modifiers);
        const down = pressDown(realm, element, { button, buttons, detail, modifiers });
        const connected = element.isConnected;
        letGo(realm, connected ? element : realm.document.body, { button, detail, modifiers, down });
        if (down.silent || !connected || !element.isConnected) continue;
        if (button) mouse(realm, element, "auxclick", { button, detail, ...modifiers }, "PointerEvent");
        else mouse(realm, element, "click", { detail, pointerId: 1, pointerType: "mouse", isPrimary: true, ...modifiers }, "PointerEvent");
        if (!button && detail === 2 && element.isConnected) mouse(realm, element, "dblclick", { detail, ...modifiers });
      }
    },
    rightClick: (target, options = {}) => user.click(target, { ...options, button: 2 }),
    doubleClick: (target, options = {}) => user.click(target, { ...options, count: 2 }),
    pressAndRelease(from, to, { through = [], ...keys } = {}) {
      const [start, end] = [elementFrom(from), elementFrom(to)];
      reachable(start, "press on");
      const modifiers = modifiersOf(keys);
      const realm = moveTo(start, undefined, modifiers);
      const down = pressDown(realm, start, { button: 0, buttons: 1, detail: 1, modifiers });
      for (const at of through) moveTo(realm.document.elementFromPoint(at.x, at.y) ?? realm.document.body, at, { buttons: 1, ...modifiers });
      moveTo(end, undefined, { buttons: 1, ...modifiers });
      letGo(realm, end, { button: 0, detail: 1, modifiers, down });
      const common = pathOf(start).find(node => node.contains(end));
      if (!down.silent && common) mouse(realm, common, "click", { detail: 1, pointerId: 1, pointerType: "mouse", ...modifiers }, "PointerEvent");
    },
    drag(from, to, { at, over = 2 } = {}) {
      const [start, end] = [elementFrom(from), elementFrom(to)];
      const source = pathOf(start).find(node => node.draggable);
      if (!source) throw new Error("A person cannot drag " + describe(start) + ": neither it nor what holds it is draggable");
      const realm = moveTo(start);
      const transfer = new dom.DataTransfer();
      const down = pressDown(realm, start, { button: 0, buttons: 1, detail: 1, modifiers: modifiersOf() });
      const tell = (element, type, extra = {}) => { const event = new realm.events.DragEvent(type, { bubbles: true, cancelable: type !== "dragend" && type !== "dragleave", composed: true, view: realm.window, clientX: pointer.x, clientY: pointer.y, dataTransfer: transfer, ...extra }); realm.dispatch(element, event, true); return event; };
      const finish = dropped => {
        dom.pointerDown = false;
        realm.dropPointers();
        return dropped;
      };
      if (tell(source, "dragstart").defaultPrevented) {
        letGo(realm, start, { button: 0, detail: 1, modifiers: modifiersOf(), down });
        return finish(false);
      }
      point(realm, start, "pointercancel");
      tell(start, "dragenter");
      tell(start, "dragover");
      Object.assign(pointer, placeOf(end, at), { over: pathOf(end) });
      if (end !== start) {
        tell(end, "dragenter", { relatedTarget: start });
        tell(start, "dragleave", { relatedTarget: end });
      }
      let accepted = false;
      for (let turn = 0; turn < over; turn += 1) {
        tell(source, "drag");
        transfer.dropEffect = "none";
        accepted = tell(end, "dragover").defaultPrevented;
      }
      if (accepted) tell(end, "drop");
      else tell(end, "dragleave");
      if (!accepted) transfer.dropEffect = "none";
      if (source.isConnected) tell(source, "dragend");
      return finish(accepted);
    },
    dropFiles(target, files) {
      const element = elementFrom(target);
      const realm = reachable(element, "drop files on");
      const transfer = new dom.DataTransfer({ files });
      const tell = type => { const event = new realm.events.DragEvent(type, { bubbles: true, cancelable: true, composed: true, dataTransfer: transfer, clientX: pointer.x, clientY: pointer.y }); realm.dispatch(element, event, true); return event; };
      tell("dragenter");
      if (!tell("dragover").defaultPrevented) return false;
      tell("drop");
      return true;
    },
    scroll(target, top) {
      const element = elementFrom(target);
      const realm = reachable(element, "scroll");
      const before = element.scrollTop;
      realm.dispatch(element, new realm.events.WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: top - before }), true);
      element.scrollTop = top;
    },
    press(key, { times = 1, repeat = false, code, ...keys } = {}) {
      for (let turn = 0; turn < times; turn += 1) pressOnce(key, { ...modifiersOf(keys), repeat: repeat || turn > 0, code });
    },
    type(text, target = null) {
      if (target) {
        const element = elementFrom(target);
        user.click(element);
        if ("value" in element && element.hasCaret) element.setSelectionRange(element.value.length, element.value.length);
      }
      for (const char of text) pressOnce(char === "\n" ? "Enter" : char, modifiersOf());
    },
    compose(steps, text, { key = " " } = {}) {
      const realm = dom.realmOf(dom.activeWindow);
      const field = realm.document.activeElement;
      const base = caretOf(realm, field);
      if (!base) throw new Error("An input method needs a field with the focus, not " + describe(field));
      const keyboard = (type, name, isComposing) => realm.dispatch(field, new realm.events.KeyboardEvent(type, { bubbles: true, cancelable: true, composed: true, key: name, keyCode: COMPOSING, isComposing, view: realm.window }), true);
      const composed = (type, data) => realm.dispatch(field, new realm.events.CompositionEvent(type, { bubbles: true, cancelable: type === "compositionstart", composed: true, data }), true);
      let length = 0;
      const show = next => {
        composed("compositionupdate", next);
        tellInput(realm, field, "beforeinput", { data: next, inputType: "insertCompositionText", isComposing: true });
        base.replace(base.start, base.start + length, next);
        length = next.length;
        tellInput(realm, field, "input", { data: next, inputType: "insertCompositionText", isComposing: true });
      };
      steps.forEach((step, index) => {
        keyboard("keydown", step.at(-1) ?? "Process", index > 0);
        if (index === 0) composed("compositionstart", "");
        show(step);
        keyboard("keyup", step.at(-1) ?? "Process", true);
      });
      keyboard("keydown", key, true);
      show(text);
      composed("compositionend", text);
      keyboard("keyup", key, false);
      changedByHand(field);
    },
    paste(content, { target = null } = {}) {
      if (target) user.click(target);
      const realm = dom.realmOf(dom.activeWindow);
      const field = realm.document.activeElement;
      const data = typeof content === "string" ? { text: content } : content;
      const transfer = new dom.DataTransfer({ files: data.files ?? [] });
      if (data.text !== undefined) transfer.setData("text/plain", data.text);
      if (data.html !== undefined) transfer.setData("text/html", data.html);
      const goesOn = realm.dispatch(field, new realm.events.ClipboardEvent("paste", { bubbles: true, cancelable: true, composed: true, clipboardData: transfer }), true);
      if (goesOn && data.text !== undefined) insertText(realm, field, data.text, "insertFromPaste");
      return goesOn;
    },
    copy() {
      const realm = dom.realmOf(dom.activeWindow);
      const field = realm.document.activeElement;
      const transfer = new dom.DataTransfer();
      const goesOn = realm.dispatch(field, new realm.events.ClipboardEvent("copy", { bubbles: true, cancelable: true, composed: true, clipboardData: transfer }), true);
      const text = goesOn ? (field.hasCaret ? field.value.slice(field.selectionStart, field.selectionEnd) : String(realm.selection)) : transfer.getData("text/plain");
      if (text) dom.clipboard.text = text;
      return text;
    },
    choose(target, value) {
      const element = elementFrom(target);
      const realm = reachable(element, "choose in");
      if (realm.controls.isDisabled(element)) throw new Error("A person cannot choose in " + describe(element) + ": it is disabled");
      if (element.localName === "select") {
        const option = [...element.options].find(item => item.value === value || item.text === value);
        if (!option || option.disabled) throw new Error(describe(element) + " offers no " + JSON.stringify(value) + "; it offers " + [...element.options].map(item => JSON.stringify(item.text)).join(", "));
        user.click(element);
        if (option.selected) return;
        option.selected = true;
      } else {
        user.click(element);
        element.value = value;
      }
      realm.dispatch(element, new realm.events.Event("input", { bubbles: true, composed: true }), true);
      realm.dispatch(element, new realm.events.Event("change", { bubbles: true }), true);
      if (entered) entered.value = element.value;
    },
    leaveWindow() {
      if (dom.away) return;
      dom.away = true;
      const realm = dom.realmOf(dom.activeWindow);
      const { focused } = inside(realm.document);
      if (focused) realm.dispatch(focused, new realm.events.FocusEvent("blur", { relatedTarget: null }), true);
      realm.dispatch(realm.window, new realm.events.FocusEvent("blur"), true);
    },
    comeBack() {
      if (!dom.away) return;
      dom.away = false;
      const realm = dom.realmOf(dom.activeWindow);
      realm.dispatch(realm.window, new realm.events.FocusEvent("focus"), true);
      const { focused } = inside(realm.document);
      if (focused) realm.dispatch(focused, new realm.events.FocusEvent("focus", { relatedTarget: null }), true);
    },
    fieldEntered(element) { entered = element.hasCaret || element.localName === "input" ? { element, value: element.value, byHand: false } : null; },
    commitField(element) {
      if (entered?.element !== element) return;
      const { value, byHand } = entered;
      entered = null;
      if (byHand && element.value !== value) {
        const realm = realmOf(element);
        realm.dispatch(element, new realm.events.Event("change", { bubbles: true }), true);
      }
    },
  };

  const changedByHand = field => { if (entered?.element === field) entered.byHand = true; };
  const tellInput = (realm, field, type, init) => realm.dispatch(field, new realm.events.InputEvent(type, { bubbles: true, cancelable: type === "beforeinput" && !init.isComposing, composed: true, view: realm.window, data: null, ...init }), true);

  function caretOf(realm, field) {
    if (field.hasCaret || (field.localName === "input" && ["number", "email", "date", "time"].includes(field.type))) {
      if (field.readOnly || field.disabled) return null;
      const own = realm.controls.stateOf(field);
      return {
        start: own.start, end: own.end, text: field.value,
        replace(from, to, text) {
          const { value } = field;
          const next = value.slice(0, from) + text + value.slice(to);
          if (field.maxLength >= 0 && next.length > field.maxLength && text) return false;
          Object.assign(own, { value: next, dirty: true, start: from + text.length, end: from + text.length, direction: "none" });
          realm.changed(realm.document, field, null);
          return true;
        },
      };
    }
    if (!field.isContentEditable) return null;
    const { selection } = realm;
    if (!selection.rangeCount || !field.contains(selection.anchorNode)) selection.selectAllChildren(field);
    if (!selection.isCollapsed && selection.anchorNode === field) selection.collapseToEnd();
    const range = selection.getRangeAt(0);
    let node = range.startContainer;
    if (node.nodeType !== 3) {
      node = node.childNodes[range.startOffset - 1]?.nodeType === 3 ? node.childNodes[range.startOffset - 1] : node.insertBefore(realm.document.createTextNode(""), node.childNodes[range.startOffset] ?? null);
      selection.collapse(node, node.length);
    }
    const { anchorOffset, focusOffset } = selection;
    return {
      start: Math.min(anchorOffset, focusOffset), end: Math.max(anchorOffset, focusOffset), text: node.data,
      replace(from, to, text) {
        node.replaceData(from, to - from, text);
        selection.collapse(node, from + text.length);
        return true;
      },
    };
  }

  function edit(realm, field, inputType, data, change) {
    if (!caretOf(realm, field) && !field.readOnly) return false;
    if (!tellInput(realm, field, "beforeinput", { inputType, data })) return false;
    const now = caretOf(realm, field);
    if (!now || change(now) === false) return false;
    changedByHand(field);
    tellInput(realm, field, "input", { inputType, data });
    return true;
  }
  const insertText = (realm, field, text, inputType = "insertText") => edit(realm, field, inputType, inputType === "insertFromPaste" ? null : text, at => at.replace(at.start, at.end, field.localName === "input" ? text.replace(/[\r\n]/g, "") : text));

  const wordStart = (text, at) => at - (/(?:\w+|\W)\s*$/.exec(text.slice(0, at))?.[0].length ?? 0);
  function editKey(realm, field, key, event) {
    const at = caretOf(realm, field);
    if (!at) return false;
    const collapsed = at.start === at.end;
    if (key === "Backspace") {
      const from = collapsed ? (event.altKey || (event.ctrlKey && dom.platform !== "darwin") ? wordStart(at.text, at.start) : at.start - ([...at.text.slice(0, at.start)].at(-1)?.length ?? 0)) : at.start;
      return from === at.end ? true : edit(realm, field, "deleteContentBackward", null, now => now.replace(from, now.end, ""));
    }
    if (key === "Delete") {
      const to = collapsed ? at.end + ([...at.text.slice(at.end)][0]?.length ?? 0) : at.end;
      return to === at.start ? true : edit(realm, field, "deleteContentForward", null, now => now.replace(now.start, to, ""));
    }
    if (field.isContentEditable) return key === "Enter" ? edit(realm, field, event.shiftKey ? "insertLineBreak" : "insertParagraph", null, now => now.replace(now.start, now.end, "\n")) : false;
    const own = realm.controls.stateOf(field);
    const moves = { Home: 0, End: field.value.length, ArrowLeft: collapsed ? Math.max(0, own.start - 1) : own.start, ArrowRight: collapsed ? Math.min(field.value.length, own.end + 1) : own.end };
    if (field.localName === "textarea" && ["ArrowUp", "ArrowDown", "Home", "End"].includes(key)) {
      const lineStart = field.value.lastIndexOf("\n", own.start - 1) + 1;
      const lineEnd = field.value.indexOf("\n", own.end) < 0 ? field.value.length : field.value.indexOf("\n", own.end);
      const column = own.start - lineStart;
      const above = field.value.lastIndexOf("\n", lineStart - 2) + 1;
      Object.assign(moves, { Home: lineStart, End: lineEnd, ArrowUp: lineStart ? Math.min(above + column, lineStart - 1) : 0, ArrowDown: lineEnd === field.value.length ? lineEnd : Math.min(lineEnd + 1 + column, field.value.indexOf("\n", lineEnd + 1) < 0 ? field.value.length : field.value.indexOf("\n", lineEnd + 1)) });
    }
    if (!Object.hasOwn(moves, key)) return false;
    if (event.shiftKey) field.setSelectionRange(Math.min(own.start, moves[key]), Math.max(own.end, moves[key]));
    else field.setSelectionRange(moves[key], moves[key]);
    return true;
  }

  function tabOrder(realm) {
    const all = [...realm.document.querySelectorAll(FOCUSABLE)].filter(element => element.tabIndex >= 0 && realm.canFocus(element));
    const radios = new Set();
    const reachableByTab = all.filter(element => {
      if (element.localName !== "input" || element.type !== "radio" || !element.name) return true;
      const group = all.filter(other => other.type === "radio" && other.name === element.name);
      const stop = group.find(other => other.checked) ?? group[0];
      if (radios.has(element.name)) return false;
      if (stop !== element) return false;
      radios.add(element.name);
      return true;
    });
    const ordered = reachableByTab.map((element, index) => ({ element, index, order: element.tabIndex || Infinity }));
    return ordered.sort((left, right) => (left.order === right.order ? left.index - right.index : left.order - right.order)).map(({ element }) => element);
  }
  const moveFocus = (realm, backward) => {
    const order = tabOrder(realm);
    if (!order.length) return;
    const from = realm.document.activeElement;
    const index = order.indexOf(from);
    const next = index >= 0 ? order[(index + (backward ? -1 : 1) + order.length) % order.length] : backward ? order.findLast(element => from.compareDocumentPosition(element) & 2) ?? order.at(-1) : order.find(element => from.compareDocumentPosition(element) & 4) ?? order[0];
    realm.focus(next);
    if (next.hasCaret && next.localName === "input") next.select();
  };

  const clickByKey = (realm, element) => realm.dispatch(element, new realm.events.PointerEvent("click", { bubbles: true, cancelable: true, composed: true, view: realm.window, detail: 0, pointerId: -1 }), true);

  function pressOnce(key, { repeat = false, code, ...modifiers }) {
    const realm = dom.realmOf(dom.activeWindow);
    const target = realm.document.activeElement ?? realm.document.body;
    const printable = [...key].length === 1;
    const init = { bubbles: true, cancelable: true, composed: true, view: realm.window, key, code: code ?? (key === " " ? "Space" : /^[a-z]$/i.test(key) ? "Key" + key.toUpperCase() : /^\d$/.test(key) ? "Digit" + key : printable ? "" : key), keyCode: CODES[key] ?? (printable ? key.toUpperCase().charCodeAt(0) : 0), repeat, ...modifiers };
    const goesOn = realm.dispatch(target, new realm.events.KeyboardEvent("keydown", init), true);
    const field = realm.document.activeElement ?? realm.document.body;
    const command = modifiers.metaKey || modifiers.ctrlKey;
    let spaceClicks = null;
    if (goesOn) {
      const editable = Boolean(caretOf(realm, field)) || (field.hasCaret && field.readOnly);
      const isButton = field.localName === "button" || field.localName === "summary" || (field.localName === "input" && ["button", "submit", "reset"].includes(field.type));
      const isCheck = field.localName === "input" && ["checkbox", "radio"].includes(field.type);
      if (key === "Tab" && !command) moveFocus(realm, modifiers.shiftKey);
      else if (command && key.toLowerCase() === "a" && field.hasCaret) field.select();
      else if (command && key.toLowerCase() === "c") user.copy();
      else if (command && key.toLowerCase() === "v") user.paste(dom.clipboard.text);
      else if (key === "Enter" && !command && (isButton || (field.localName === "a" && field.hasAttribute("href")))) clickByKey(realm, field);
      else if (key === " " && (isButton || isCheck)) spaceClicks = field;
      else if (key === "Escape") for (const dialog of realm.document.querySelectorAll("dialog[open]")) { if (realm.dispatch(dialog, new realm.events.Event("cancel", { cancelable: true }), true)) dialog.close(); }
      else if (key === "Enter" && field.localName === "input" && !command) submitFrom(realm, field);
      else if (printable && !command && editable) { if (realm.dispatch(field, new realm.events.KeyboardEvent("keypress", { ...init, charCode: key.charCodeAt(0) }), true)) insertText(realm, field, key); } else if (key === "Enter" && field.localName === "textarea" && !command) edit(realm, field, "insertLineBreak", null, at => at.replace(at.start, at.end, "\n"));
      else if (editable) editKey(realm, field, key, modifiers);
    }
    const released = realm.document.activeElement ?? realm.document.body;
    realm.dispatch(released, new realm.events.KeyboardEvent("keyup", { ...init, repeat: false }), true);
    if (spaceClicks?.isConnected) clickByKey(realm, spaceClicks);
  }
  function submitFrom(realm, field) {
    if (entered?.element === field && entered.byHand && entered.value !== field.value) {
      entered.value = field.value;
      realm.dispatch(field, new realm.events.Event("change", { bubbles: true }), true);
    }
    const { form } = field;
    if (!form) return;
    const submitter = [...form.elements].find(element => element.type === "submit");
    if (submitter) {
      if (!realm.controls.isDisabled(submitter)) clickByKey(realm, submitter);
    } else if ([...form.elements].filter(element => element.hasCaret && element.localName === "input").length <= 1) form.requestSubmit();
  }
  return user;
}
