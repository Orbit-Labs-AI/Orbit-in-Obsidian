import { test } from "node:test";
import assert from "node:assert/strict";
import { vaultMediaFilter } from "../markdown/vault-media.js";

test("The vault media filter checks the adapter's current root and rejects paths outside it", () => {
  const filter = base => vaultMediaFilter({ vault: { adapter: { getResourcePath: name => base + name + "?1" } } });
  const base = "app://live/C:/Vault/", allowed = filter(base);
  assert.ok(allowed(base + "Notes/a%20b.png?123"));
  for (const path of ["../a.png", "x/./a.png", "%2e%2E/a.png", "a%2f../b.png", "..%5ca.png", "..\\a.png"]) assert.ok(!allowed(base + path), path);
  assert.ok(!allowed("app://live/C:/Vault2/a.png"));
  assert.ok(!filter("https://example.org/")("https://example.org/a.png"));
  assert.ok(!vaultMediaFilter({})(base + "a.png"));
});
