"use strict";

const DELAYS = [2000, 10000, 60000];

function storeRetry(run) {
  let timer = null, attempts = 0;
  return {
    schedule() {
      if (timer !== null) return false;
      const wait = DELAYS[Math.min(attempts++, DELAYS.length - 1)];
      timer = setTimeout(() => { timer = null; void run(); }, wait);
      timer?.unref?.();
      return attempts === 1;
    },
    reset() {
      clearTimeout(timer);
      timer = null;
      attempts = 0;
    },
  };
}

module.exports = { storeRetry };
