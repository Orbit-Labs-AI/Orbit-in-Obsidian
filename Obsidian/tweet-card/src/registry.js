'use strict';

// The card providers, in the order a link is offered to them: X posts, GitHub, then any other https page. A link
// that is a card only by the X rule (no "card" title) is offered to X alone.

const x = require('./providers/x').provider;
const github = require('./providers/github').provider;
const web = require('./providers/web').provider;

const PROVIDERS = [x, github, web];
const byId = new Map(PROVIDERS.map((provider) => [provider.id, provider]));

// { id: '<provider>:<key>', provider, key, url } for a card link, or null when no provider takes it (for example a
// "card" link to a local address, which stays a link).
function resolve(url, titled) {
  for (const provider of titled ? PROVIDERS : [x]) {
    const key = provider.match(url);
    if (key) return { id: `${provider.id}:${key}`, provider, key, url };
  }
  return null;
}

// The text a pasted link gets, from the URL alone: owner/repo#123, owner/repo@abc1234, owner/repo, X @handle, else
// the host and the last path segment.
function shortText(url) {
  for (const provider of [x, github]) {
    const key = provider.match(url);
    const text = key && provider.shortText(key, url);
    if (text) return text;
  }
  return web.shortText(null, url);
}

module.exports = { PROVIDERS, byId, resolve, shortText };
