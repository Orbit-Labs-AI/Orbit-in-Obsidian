"use strict";
const vm = require("node:vm");

const HOST_NAMES = Object.freeze([
  "AbortController", "AbortSignal", "Blob", "BroadcastChannel", "Buffer", "ByteLengthQueuingStrategy", "CompressionStream", "CountQueuingStrategy", "CryptoKey", "DOMException", "DecompressionStream", "Event", "EventTarget", "File", "FormData", "Headers", "MessageChannel", "MessageEvent", "MessagePort",
  "ReadableStream", "Request", "Response", "SubtleCrypto", "TextDecoder", "TextDecoderStream", "TextEncoder", "TextEncoderStream", "TransformStream", "URL", "URLPattern", "URLSearchParams", "WebSocket", "WritableStream", "atob", "btoa", "clearImmediate", "clearInterval", "clearTimeout", "console", "crypto",
  "fetch", "performance", "process", "queueMicrotask", "setImmediate", "setInterval", "setTimeout", "structuredClone",
]);

const STANDARD_GLOBALS = Object.freeze([...new Set([...vm.runInNewContext("Object.getOwnPropertyNames(globalThis)"), ...HOST_NAMES])].filter(name => name !== "globalThis"));

module.exports = { STANDARD_GLOBALS };
