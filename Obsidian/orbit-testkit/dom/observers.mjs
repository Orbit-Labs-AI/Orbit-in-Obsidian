import { inside } from "./nodes.mjs";

const MAX_ROUNDS = 20;

export function createObserverClasses(realm) {
  const mutations = new Set();
  const resizes = new Set();
  const intersections = new Set();
  const needCallback = (callback, name) => { if (typeof callback !== "function") throw new TypeError("Failed to construct '" + name + "': parameter 1 is not of type 'Function'."); };
  const needElement = (target, name) => { if (target?.nodeType !== 1) throw new TypeError("Failed to execute 'observe' on '" + name + "': parameter 1 is not of type 'Element'."); };
  const call = (callback, ...args) => { try { callback(...args); } catch (error) { realm.report(error, realm.window); } };

  class MutationObserver {
    constructor(callback) {
      needCallback(callback, "MutationObserver");
      Object.assign(this, { callback, watched: new Map(), records: [], planned: false });
    }
    observe(target, options = {}) {
      if (typeof target?.nodeType !== "number") throw new TypeError("Failed to execute 'observe' on 'MutationObserver': parameter 1 is not of type 'Node'.");
      const wanted = { subtree: Boolean(options.subtree), childList: Boolean(options.childList), attributes: options.attributes ?? (options.attributeFilter !== undefined || options.attributeOldValue !== undefined), attributeFilter: options.attributeFilter ?? null, attributeOldValue: Boolean(options.attributeOldValue), characterData: options.characterData ?? options.characterDataOldValue !== undefined, characterDataOldValue: Boolean(options.characterDataOldValue) };
      if (!wanted.childList && !wanted.attributes && !wanted.characterData) throw new TypeError("Failed to execute 'observe' on 'MutationObserver': The options object must set at least one of 'attributes', 'characterData', or 'childList' to true.");
      this.watched.set(target, wanted);
      mutations.add(this);
    }
    takeRecords() { return this.records.splice(0); }
    disconnect() {
      this.watched.clear();
      this.records = [];
      mutations.delete(this);
    }
  }
  const tell = (node, record) => {
    if (!mutations.size || !record) return;
    for (const observer of mutations) {
      let seen = null;
      for (const [target, wanted] of observer.watched) {
        if (!wanted[record.type] || (target !== node && !(wanted.subtree && target.contains(node)))) continue;
        if (record.type === "attributes" && wanted.attributeFilter && !wanted.attributeFilter.includes(record.attributeName)) continue;
        const keepsOld = record.type === "attributes" ? wanted.attributeOldValue : record.type === "characterData" && wanted.characterDataOldValue;
        seen = { type: record.type, target: node, attributeName: record.attributeName ?? null, attributeNamespace: null, oldValue: keepsOld || seen?.oldValue ? record.oldValue ?? null : null, addedNodes: record.addedNodes ?? [], removedNodes: record.removedNodes ?? [], previousSibling: record.previousSibling ?? null, nextSibling: record.nextSibling ?? null };
      }
      if (!seen) continue;
      observer.records.push(seen);
      if (observer.planned) continue;
      observer.planned = true;
      queueMicrotask(() => {
        observer.planned = false;
        const records = observer.takeRecords();
        if (records.length && mutations.has(observer)) call(observer.callback, records, observer);
      });
    }
  };

  class ResizeObserver {
    constructor(callback) {
      needCallback(callback, "ResizeObserver");
      Object.assign(this, { callback, watched: new Map() });
    }
    observe(target) {
      needElement(target, "ResizeObserver");
      if (!this.watched.has(target)) this.watched.set(target, { width: 0, height: 0 });
      resizes.add(this);
      realm.wantFrame();
    }
    unobserve(target) {
      this.watched.delete(target);
      if (!this.watched.size) resizes.delete(this);
    }
    disconnect() {
      this.watched.clear();
      resizes.delete(this);
    }
  }
  const contentBox = target => {
    const { width, height } = realm.layout.quietRect(target);
    if (!realm.layout.isShown(target)) return { width: 0, height: 0 };
    const side = name => Number.parseFloat(realm.layout.styleOf(target, name)) || 0;
    return { width: Math.max(0, width - side("padding-left") - side("padding-right") - side("border-left-width") - side("border-right-width")), height: Math.max(0, height - side("padding-top") - side("padding-bottom") - side("border-top-width") - side("border-bottom-width")) };
  };
  const tellSizes = () => {
    for (let round = 0; round < MAX_ROUNDS; round += 1) {
      const due = [...resizes].flatMap(observer => {
        const entries = [...observer.watched].flatMap(([target, last]) => {
          const box = contentBox(target);
          if (box.width === last.width && box.height === last.height) return [];
          Object.assign(last, box);
          const size = [{ inlineSize: box.width, blockSize: box.height }];
          return [{ target, contentRect: { ...box, x: 0, y: 0, top: 0, left: 0, right: box.width, bottom: box.height }, contentBoxSize: size, borderBoxSize: size }];
        });
        return entries.length ? [[observer, entries]] : [];
      });
      if (!due.length) return;
      for (const [observer, entries] of due) call(observer.callback, entries, observer);
    }
    realm.report(new Error("ResizeObserver loop completed with undelivered notifications."), realm.window);
  };

  class IntersectionObserver {
    constructor(callback, { root = null, rootMargin = "0px", threshold = 0 } = {}) {
      needCallback(callback, "IntersectionObserver");
      Object.assign(this, { callback, root, rootMargin, thresholds: [threshold].flat().sort((left, right) => left - right), watched: new Map() });
    }
    observe(target) {
      needElement(target, "IntersectionObserver");
      if (!this.watched.has(target)) this.watched.set(target, null);
      intersections.add(this);
      realm.wantFrame();
    }
    unobserve(target) {
      this.watched.delete(target);
      if (!this.watched.size) intersections.delete(this);
    }
    disconnect() {
      this.watched.clear();
      intersections.delete(this);
    }
    takeRecords() { return []; }
  }
  const visiblePart = (observer, target) => {
    const own = realm.layout.quietRect(target);
    const none = { shown: false, ratio: 0, own };
    if (!realm.layout.isShown(target) || (observer.root && !observer.root.contains(target))) return none;
    const margins = String(observer.rootMargin).trim().split(/\s+/).map(part => Number.parseFloat(part) || 0);
    const [top, right = top, bottom = top, left = right] = margins;
    const base = observer.root ? realm.layout.quietRect(observer.root) : { left: 0, top: 0, right: realm.viewport.width, bottom: realm.viewport.height };
    let seen = { left: own.left, top: own.top, right: own.right, bottom: own.bottom };
    const clip = box => { seen = { left: Math.max(seen.left, box.left), top: Math.max(seen.top, box.top), right: Math.min(seen.right, box.right), bottom: Math.min(seen.bottom, box.bottom) }; };
    for (let at = target.parentElement; at && at !== observer.root; at = at.parentElement) if (realm.layout.styleOf(at, "overflow-y") !== "visible") clip(realm.layout.quietRect(at));
    clip({ left: base.left - left, top: base.top - top, right: base.right + right, bottom: base.bottom + bottom });
    if (seen.right < seen.left || seen.bottom < seen.top) return none;
    const area = own.width * own.height;
    return { shown: true, ratio: area ? (seen.right - seen.left) * (seen.bottom - seen.top) / area : 1, own };
  };
  const tellViews = () => {
    for (const observer of [...intersections]) {
      const entries = [...observer.watched].flatMap(([target, last]) => {
        const { shown, ratio, own } = visiblePart(observer, target);
        const step = shown ? observer.thresholds.findLastIndex(threshold => ratio >= threshold) : -1;
        if (last && last.shown === shown && last.step === step) return [];
        observer.watched.set(target, { shown, step });
        return [{ target, isIntersecting: shown, intersectionRatio: ratio, boundingClientRect: own, intersectionRect: own, rootBounds: null, time: realm.clock.monotonic() }];
      });
      if (entries.length) realm.later(() => { if (intersections.has(observer)) call(observer.callback, entries.filter(entry => observer.watched.has(entry.target)), observer); });
    }
  };

  return {
    classes: { MutationObserver, ResizeObserver, IntersectionObserver },
    tell,
    tellSizes,
    tellViews,
    watches: () => resizes.size + intersections.size > 0,
    list: () => [...mutations, ...resizes, ...intersections].map(observer => ({ kind: observer.constructor.name, targets: [...observer.watched.keys()] })),
    disconnectAll() {
      for (const observer of [...mutations, ...resizes, ...intersections]) observer.disconnect();
    },
    inside,
  };
}
