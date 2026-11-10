'use strict';

// Requests through Obsidian's requestUrl, which is not subject to CORS and sends no browser cookies. The timeout ends
// the wait, not the request itself, which requestUrl cannot cancel.

const { requestUrl } = require('obsidian');

const TIMEOUT = 15e3;

async function request(url, headers) {
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), TIMEOUT); });
  try {
    return await Promise.race([requestUrl(headers ? { url, headers, throw: false } : { url, throw: false }), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function jsonOf(response) {
  try { return response.json; } catch (_) { return null; }
}

// Response headers with lower-case names, whatever the platform delivered.
function headersOf(response) {
  const headers = {};
  for (const [name, value] of Object.entries(response?.headers || {})) headers[name.toLowerCase()] = String(value);
  return headers;
}

module.exports = { TIMEOUT, request, jsonOf, headersOf };
