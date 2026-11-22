'use strict';

const x = require('./providers/x').provider;
const github = require('./providers/github').provider;
const web = require('./providers/web').provider;

const PROVIDERS = [x, github, web];
const byId = new Map(PROVIDERS.map((provider) => [provider.id, provider]));

function resolve(url, titled) {
  for (const provider of titled ? PROVIDERS : [x]) {
    const key = provider.match(url);
    if (key) return { id: `${provider.id}:${key}`, provider, key, url };
  }
  return null;
}

function shortText(url) {
  for (const provider of [x, github]) {
    const key = provider.match(url);
    const text = key && provider.shortText(key, url);
    if (text) return text;
  }
  return web.shortText(null, url);
}

module.exports = { PROVIDERS, byId, resolve, shortText };
