import { inside } from "./nodes.mjs";

const TEXT = 3;
const COMMENT = 8;
const FILTER = Object.freeze({ FILTER_ACCEPT: 1, FILTER_REJECT: 2, FILTER_SKIP: 3, SHOW_ALL: 0xFFFFFFFF, SHOW_ELEMENT: 1, SHOW_TEXT: 4, SHOW_COMMENT: 128, SHOW_DOCUMENT: 256, SHOW_DOCUMENT_FRAGMENT: 1024 });
const UNSIGNED = 2 ** 32;

export function createRangeClasses(realm, { tools }) {
  const { failure } = realm;
  const { contains, rootOf, documentOf, comesBefore, eachBelow } = tools;
  const live = new Set();
  const isText = node => node.nodeType === TEXT || node.nodeType === COMMENT;
  const sizeOf = node => (isText(node) ? node.length : inside(node).kids.length);
  const indexOf = node => inside(inside(node).parent).kids.indexOf(node);
  const childWithin = (ancestor, node) => {
    let at = node;
    while (inside(at).parent !== ancestor) at = inside(at).parent;
    return at;
  };
  const compare = (node, offset, other, otherOffset) => {
    if (node === other) return Math.sign(offset - otherOffset);
    if (contains(node, other)) return indexOf(childWithin(node, other)) < offset ? 1 : -1;
    if (contains(other, node)) return indexOf(childWithin(other, node)) < otherOffset ? -1 : 1;
    return comesBefore(node, other) ? -1 : 1;
  };
  const checked = (node, offset) => {
    const at = ((Math.trunc(Number(offset)) || 0) % UNSIGNED + UNSIGNED) % UNSIGNED;
    if (at > sizeOf(node)) throw failure("IndexSizeError", "The offset " + at + " is larger than the node's length (" + sizeOf(node) + ").");
    return at;
  };
  const parentOf = node => {
    const { parent } = inside(node);
    if (!parent) throw failure("InvalidNodeTypeError", "The given Node has no parent.");
    return parent;
  };

  class Range {
    constructor(doc = realm.document) {
      this.place(doc, 0, doc, 0);
      live.add(new WeakRef(this));
    }
    place(startContainer, startOffset, endContainer, endOffset) {
      Object.defineProperty(this, "at", { value: { startContainer, startOffset, endContainer, endOffset }, configurable: true, enumerable: false, writable: true });
      realm.selectionMoved(this);
    }
    get startContainer() { return this.at.startContainer; }
    get startOffset() { return this.at.startOffset; }
    get endContainer() { return this.at.endContainer; }
    get endOffset() { return this.at.endOffset; }
    get collapsed() { return this.startContainer === this.endContainer && this.startOffset === this.endOffset; }
    get commonAncestorContainer() {
      let at = this.startContainer;
      while (!contains(at, this.endContainer)) at = inside(at).parent;
      return at;
    }
    setStart(node, offset) {
      const at = checked(node, offset);
      const keeps = rootOf(node) === rootOf(this.endContainer) && compare(node, at, this.endContainer, this.endOffset) <= 0;
      this.place(node, at, ...(keeps ? [this.endContainer, this.endOffset] : [node, at]));
    }
    setEnd(node, offset) {
      const at = checked(node, offset);
      const keeps = rootOf(node) === rootOf(this.startContainer) && compare(node, at, this.startContainer, this.startOffset) >= 0;
      this.place(...(keeps ? [this.startContainer, this.startOffset] : [node, at]), node, at);
    }
    setStartBefore(node) { this.setStart(parentOf(node), indexOf(node)); }
    setStartAfter(node) { this.setStart(parentOf(node), indexOf(node) + 1); }
    setEndBefore(node) { this.setEnd(parentOf(node), indexOf(node)); }
    setEndAfter(node) { this.setEnd(parentOf(node), indexOf(node) + 1); }
    selectNode(node) { this.place(parentOf(node), indexOf(node), inside(node).parent, indexOf(node) + 1); }
    selectNodeContents(node) { this.place(node, 0, node, sizeOf(node)); }
    collapse(toStart = false) {
      const [node, offset] = toStart ? [this.startContainer, this.startOffset] : [this.endContainer, this.endOffset];
      this.place(node, offset, node, offset);
    }
    cloneRange() {
      const copy = new Range(documentOf(this.startContainer));
      copy.place(this.startContainer, this.startOffset, this.endContainer, this.endOffset);
      return copy;
    }
    detach() {}
    comparePoint(node, offset) {
      if (compare(node, offset, this.startContainer, this.startOffset) < 0) return -1;
      return compare(node, offset, this.endContainer, this.endOffset) > 0 ? 1 : 0;
    }
    isPointInRange(node, offset) { return rootOf(node) === rootOf(this.startContainer) && this.comparePoint(node, offset) === 0; }
    intersectsNode(node) {
      if (rootOf(node) !== rootOf(this.startContainer)) return false;
      const { parent } = inside(node);
      if (!parent) return true;
      return compare(parent, indexOf(node), this.endContainer, this.endOffset) < 0 && compare(parent, indexOf(node) + 1, this.startContainer, this.startOffset) > 0;
    }
    compareBoundaryPoints(how, other) {
      const mine = how === 0 || how === 3 ? [this.startContainer, this.startOffset] : [this.endContainer, this.endOffset];
      const theirs = how === 0 || how === 1 ? [other.startContainer, other.startOffset] : [other.endContainer, other.endOffset];
      return compare(...mine, ...theirs);
    }
    toString() {
      const { startContainer: from, endContainer: to } = this;
      if (from === to && from.nodeType === TEXT) return from.data.slice(this.startOffset, this.endOffset);
      let text = from.nodeType === TEXT ? from.data.slice(this.startOffset) : "";
      for (const node of eachBelow(this.commonAncestorContainer)) {
        if (node.nodeType !== TEXT || node === from || node === to) continue;
        const { parent } = inside(node);
        if (compare(parent, indexOf(node), from, this.startOffset) >= 0 && compare(parent, indexOf(node) + 1, to, this.endOffset) <= 0) text += node.data;
      }
      return text + (to.nodeType === TEXT ? to.data.slice(0, this.endOffset) : "");
    }
    cloneContents() { return contentsOf(this, false); }
    extractContents() { return contentsOf(this, true); }
    deleteContents() { contentsOf(this, true); }
    insertNode(node) {
      const { startContainer, startOffset, collapsed } = this;
      let before = startContainer.nodeType === TEXT ? startContainer : inside(startContainer).kids[startOffset] ?? null;
      if (startContainer.nodeType === TEXT) before = startContainer.splitText(startOffset);
      const parent = before ? inside(before).parent : startContainer;
      const last = node.nodeType === 11 ? node.lastChild : node;
      parent.insertBefore(node, before);
      if (collapsed && last) this.setEnd(parent, indexOf(last) + 1);
    }
    surroundContents(wrapper) {
      const partly = node => node.nodeType !== TEXT && node !== this.commonAncestorContainer;
      if (this.startContainer !== this.endContainer && (partly(this.startContainer) || partly(this.endContainer) || inside(this.startContainer).parent !== inside(this.endContainer).parent)) throw failure("InvalidStateError", "The Range has partially selected a non-Text node.");
      const taken = this.extractContents();
      wrapper.replaceChildren();
      this.insertNode(wrapper);
      wrapper.appendChild(taken);
      this.selectNode(wrapper);
    }
    createContextualFragment(markup) {
      const holder = documentOf(this.startContainer).createElement("template");
      holder.innerHTML = markup;
      const fragment = documentOf(this.startContainer).createDocumentFragment();
      fragment.append(...holder.childNodes);
      return fragment;
    }
    getClientRects() { return realm.layout.rangeRects(this); }
    getBoundingClientRect() { return realm.layout.around(this.getClientRects()); }
  }
  Object.assign(Range, { START_TO_START: 0, START_TO_END: 1, END_TO_END: 2, END_TO_START: 3 });

  function contentsOf(range, take) {
    const { startContainer: from, startOffset, endContainer: to, endOffset } = range;
    const fragment = documentOf(from).createDocumentFragment();
    if (range.collapsed) return fragment;
    const part = (node, start, end) => {
      const copy = node.cloneNode(false);
      copy.data = node.data.slice(start, end);
      if (take) node.replaceData(start, end - start, "");
      return copy;
    };
    if (from === to && isText(from)) {
      fragment.append(part(from, startOffset, endOffset));
      return fragment;
    }
    const common = range.commonAncestorContainer;
    const first = contains(from, to) ? null : childWithin(common, from);
    const last = contains(to, from) ? null : childWithin(common, to);
    const whole = [...inside(common).kids].filter(kid => compare(common, indexOf(kid), from, startOffset) >= 0 && compare(common, indexOf(kid) + 1, to, endOffset) <= 0);
    const after = contains(from, to) ? [from, startOffset] : [common, indexOf(first) + 1];
    const half = (node, start, end) => {
      if (isText(node)) return part(node, start?.[1] ?? 0, end?.[1] ?? node.length);
      const copy = node.cloneNode(false);
      const inner = new Range(documentOf(node));
      inner.place(...(start ?? [node, 0]), ...(end ?? [node, sizeOf(node)]));
      copy.append(contentsOf(inner, take));
      return copy;
    };
    if (first) fragment.append(half(first, [from, startOffset], null));
    for (const kid of whole) fragment.append(take ? kid : kid.cloneNode(true));
    if (last) fragment.append(half(last, null, [to, endOffset]));
    if (take) range.place(...after, ...after);
    return fragment;
  }

  const eachLive = work => {
    for (const holder of [...live]) {
      const range = holder.deref();
      if (range) work(range);
      else live.delete(holder);
    }
  };
  const adjust = change => eachLive(range => {
    const start = change(range.startContainer, range.startOffset);
    const end = change(range.endContainer, range.endOffset);
    if (start || end) range.place(...(start ?? [range.startContainer, range.startOffset]), ...(end ?? [range.endContainer, range.endOffset]));
  });
  Object.assign(realm, {
    rangesBeforeRemoval: (node, parent, index) => { if (live.size) adjust((at, offset) => (contains(node, at) ? [parent, index] : at === parent && offset > index ? [parent, offset - 1] : null)); },
    rangesBeforeInsertion: (parent, index, count) => { if (live.size) adjust((at, offset) => (at === parent && offset > index ? [parent, offset + count] : null)); },
    rangesAfterText: (node, from, removed, added) => { if (live.size) adjust((at, offset) => (at !== node || offset <= from ? null : [node, offset <= from + removed ? from : offset + added - removed])); },
    rangesAfterSplit: (node, tail, from) => { if (live.size) adjust((at, offset) => (at === node && offset > from ? [tail, offset - from] : null)); },
  });

  class Selection {
    #range = null;
    #backward = false;
    #doc;
    constructor(doc) { this.#doc = doc; }
    #use(range, backward = false) {
      this.#range = range;
      this.#backward = backward;
      realm.selectionChanged();
    }
    holds(range) { return this.#range === range; }
    get rangeCount() { return this.#range ? 1 : 0; }
    get isCollapsed() { return this.#range?.collapsed ?? true; }
    get type() { return !this.#range ? "None" : this.#range.collapsed ? "Caret" : "Range"; }
    get direction() { return !this.#range || this.#range.collapsed ? "none" : this.#backward ? "backward" : "forward"; }
    get anchorNode() { return this.#range ? (this.#backward ? this.#range.endContainer : this.#range.startContainer) : null; }
    get anchorOffset() { return this.#range ? (this.#backward ? this.#range.endOffset : this.#range.startOffset) : 0; }
    get focusNode() { return this.#range ? (this.#backward ? this.#range.startContainer : this.#range.endContainer) : null; }
    get focusOffset() { return this.#range ? (this.#backward ? this.#range.startOffset : this.#range.endOffset) : 0; }
    getRangeAt(index) {
      if (!this.#range || index !== 0) throw failure("IndexSizeError", index + " is not a valid index.");
      return this.#range;
    }
    addRange(range) { if (!this.#range && rootOf(range.startContainer) === this.#doc) this.#use(range); }
    removeRange(range) {
      if (this.#range !== range) throw failure("NotFoundError", "The given range isn't in document.");
      this.#use(null);
    }
    removeAllRanges() { if (this.#range) this.#use(null); }
    empty() { this.removeAllRanges(); }
    collapse(node, offset = 0) {
      if (!node) {
        this.removeAllRanges();
        return;
      }
      const at = checked(node, offset);
      const range = new Range(this.#doc);
      range.place(node, at, node, at);
      this.#use(range);
    }
    setPosition(node, offset) { this.collapse(node, offset); }
    collapseToStart() { this.collapse(this.getRangeAt(0).startContainer, this.#range.startOffset); }
    collapseToEnd() { this.collapse(this.getRangeAt(0).endContainer, this.#range.endOffset); }
    setBaseAndExtent(anchor, anchorOffset, focus, focusOffset) {
      const [from, to] = [checked(anchor, anchorOffset), checked(focus, focusOffset)];
      const backward = compare(anchor, from, focus, to) > 0;
      const range = new Range(this.#doc);
      range.place(...(backward ? [focus, to, anchor, from] : [anchor, from, focus, to]));
      this.#use(range, backward);
    }
    extend(node, offset = 0) { this.setBaseAndExtent(this.anchorNode, this.anchorOffset, node, offset); }
    selectAllChildren(node) { this.setBaseAndExtent(node, 0, node, sizeOf(node)); }
    containsNode(node, partly = false) {
      const range = this.#range;
      const { parent } = inside(node);
      if (!range || !parent || rootOf(node) !== this.#doc) return false;
      const index = indexOf(node);
      if (compare(parent, index, range.startContainer, range.startOffset) >= 0 && compare(parent, index + 1, range.endContainer, range.endOffset) <= 0) return true;
      return range.intersectsNode(node) && (partly || node.nodeType === TEXT);
    }
    deleteFromDocument() { this.#range?.deleteContents(); }
    toString() { return this.#range?.toString() ?? ""; }
  }

  class TreeWalker {
    constructor(root, whatToShow, filter) {
      Object.assign(this, { root, whatToShow, filter, currentNode: root });
    }
    #answer(node) {
      if (!((this.whatToShow >>> (node.nodeType - 1)) & 1)) return FILTER.FILTER_SKIP;
      const test = typeof this.filter === "function" ? this.filter : this.filter?.acceptNode?.bind(this.filter);
      return test ? Number(test(node)) : FILTER.FILTER_ACCEPT;
    }
    #take(node) { this.currentNode = node; return node; }
    #child(first) {
      let node = first ? this.currentNode.firstChild : this.currentNode.lastChild;
      while (node) {
        const answer = this.#answer(node);
        if (answer === FILTER.FILTER_ACCEPT) return this.#take(node);
        const inner = answer === FILTER.FILTER_SKIP ? (first ? node.firstChild : node.lastChild) : null;
        if (inner) {
          node = inner;
          continue;
        }
        while (node) {
          const next = first ? node.nextSibling : node.previousSibling;
          if (next) {
            node = next;
            break;
          }
          node = node.parentNode;
          if (!node || node === this.root || node === this.currentNode) return null;
        }
      }
      return null;
    }
    #sibling(next) {
      let node = this.currentNode;
      if (node === this.root) return null;
      for (;;) {
        let sibling = next ? node.nextSibling : node.previousSibling;
        while (sibling) {
          node = sibling;
          const answer = this.#answer(node);
          if (answer === FILTER.FILTER_ACCEPT) return this.#take(node);
          sibling = answer === FILTER.FILTER_REJECT ? null : next ? node.firstChild : node.lastChild;
          sibling ??= next ? node.nextSibling : node.previousSibling;
        }
        node = node.parentNode;
        if (!node || node === this.root || this.#answer(node) === FILTER.FILTER_ACCEPT) return null;
      }
    }
    firstChild() { return this.#child(true); }
    lastChild() { return this.#child(false); }
    nextSibling() { return this.#sibling(true); }
    previousSibling() { return this.#sibling(false); }
    parentNode() {
      for (let node = this.currentNode; node && node !== this.root;) {
        node = node.parentNode;
        if (node && this.#answer(node) === FILTER.FILTER_ACCEPT) return this.#take(node);
      }
      return null;
    }
    nextNode() {
      let node = this.currentNode;
      let answer = FILTER.FILTER_ACCEPT;
      for (;;) {
        while (answer !== FILTER.FILTER_REJECT && node.firstChild) {
          node = node.firstChild;
          answer = this.#answer(node);
          if (answer === FILTER.FILTER_ACCEPT) return this.#take(node);
        }
        let next = null;
        for (let at = node; at && at !== this.root && !next; at = at.parentNode) next = at.nextSibling;
        if (!next) return null;
        node = next;
        answer = this.#answer(node);
        if (answer === FILTER.FILTER_ACCEPT) return this.#take(node);
      }
    }
    previousNode() {
      let node = this.currentNode;
      while (node !== this.root) {
        let sibling = node.previousSibling;
        while (sibling) {
          node = sibling;
          let answer = this.#answer(node);
          while (answer !== FILTER.FILTER_REJECT && node.lastChild) {
            node = node.lastChild;
            answer = this.#answer(node);
          }
          if (answer === FILTER.FILTER_ACCEPT) return this.#take(node);
          sibling = node.previousSibling;
        }
        if (node === this.root || !node.parentNode) return null;
        node = node.parentNode;
        if (this.#answer(node) === FILTER.FILTER_ACCEPT) return this.#take(node);
      }
      return null;
    }
  }
  return { Range, Selection, TreeWalker, NodeFilter: FILTER, liveRanges: () => { let count = 0; eachLive(() => { count += 1; }); return count; } };
}
