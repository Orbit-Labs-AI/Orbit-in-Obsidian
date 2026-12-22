import crypto from "node:crypto";

export function countWork(owner, name, run, weigh = () => 1) {
  const original = owner[name];
  let total = 0;
  owner[name] = function (...args) {
    total += weigh(this, args);
    return original.apply(this, args);
  };
  try {
    if (typeof run()?.then === "function") throw new Error("Count work that ends before the call returns: other code would be counted too");
  } finally {
    owner[name] = original;
  }
  return total;
}

export function countingCrypto() {
  const hashed = [];
  const createHash = (...options) => {
    const hash = crypto.createHash(...options), update = hash.update.bind(hash);
    hash.update = (data, ...rest) => {
      hashed.push(data);
      update(data, ...rest);
      return hash;
    };
    return hash;
  };
  return { hashed, builtins: { crypto: { createHash } } };
}
