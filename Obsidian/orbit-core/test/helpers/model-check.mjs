import assert from "node:assert/strict";

export function defaultSeed(fallback = 0x5EED2026) {
  const raw = process.env.ORBIT_SEED;
  if (raw === undefined || raw === "") return fallback >>> 0;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed >>> 0 : fallback >>> 0;
}

export function createRng(seed = defaultSeed()) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min, max) => min + Math.floor(next() * (max - min + 1));
  const bool = (probability = 0.5) => next() < probability;
  const pick = list => list[Math.floor(next() * list.length)];
  const shuffle = list => {
    const out = [...list];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(next() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  };
  const weighted = entries => {
    const total = entries.reduce((sum, entry) => sum + entry[0], 0);
    let cursor = next() * total;
    for (const [weight, value] of entries) {
      cursor -= weight;
      if (cursor <= 0) return value;
    }
    return entries[entries.length - 1][1];
  };
  let uuidSeq = 1;
  const uuid = (namespace = 0) => {
    const serial = uuidSeq++;
    const head = (((seed ^ (namespace * 2654435761)) >>> 0) + serial).toString(16).padStart(8, "0").slice(-8);
    const tail = serial.toString(16).padStart(12, "0");
    return `${head}-0000-4000-8000-${tail}`;
  };
  return { seed: seed >>> 0, next, int, bool, pick, shuffle, weighted, uuid };
}

export async function shrinkSequence(commands, isFailing, maxAttempts = 80) {
  let best = [...commands];
  let attempts = 0;
  let chunkSize = Math.max(1, Math.floor(best.length / 2));
  while (chunkSize >= 1 && best.length > 1 && attempts < maxAttempts) {
    let reduced = false;
    for (let offset = 0; offset < best.length && attempts < maxAttempts; offset += chunkSize) {
      const candidate = [...best.slice(0, offset), ...best.slice(offset + chunkSize)];
      if (!candidate.length) continue;
      attempts++;
      if (await isFailing(candidate)) {
        best = candidate;
        reduced = true;
        break;
      }
    }
    if (!reduced) chunkSize = Math.floor(chunkSize / 2);
  }
  return best;
}

export async function forAll({ name = "property", trials = 100, seed = defaultSeed(), gen, check }) {
  for (let trial = 0; trial < trials; trial++) {
    const trialSeed = (seed + trial * 1013904223) >>> 0;
    const rng = createRng(trialSeed);
    const sample = gen(rng, trial);
    try {
      await check(sample, trial, trialSeed);
    } catch (error) {
      const detail = typeof sample === "object" ? JSON.stringify(sample).slice(0, 600) : String(sample).slice(0, 400);
      assert.fail(`[${name}] failed on trial ${trial} (ORBIT_SEED=${trialSeed}): ${error?.message || error}\nSample: ${detail}`);
    }
  }
}

export async function runStateMachine({
  name = "state-machine",
  trials = 40,
  steps = 30,
  seed = defaultSeed(),
  setup,
  generateCommand,
  execute,
  checkInvariant,
  cleanup = async () => {},
  shrink = true,
}) {
  const replay = async (trialSeed, commandList) => {
    const env = await setup(createRng(trialSeed));
    try {
      for (let index = 0; index < commandList.length; index++) {
        await execute(env, commandList[index], index);
        await checkInvariant(env, commandList[index], index);
      }
      return null;
    } catch (error) {
      return error;
    } finally {
      await cleanup(env);
    }
  };

  for (let trial = 0; trial < trials; trial++) {
    const trialSeed = (seed + trial * 2654435761) >>> 0;
    const rng = createRng(trialSeed);
    const env = await setup(createRng(trialSeed));
    const trace = [];
    let failure = null;
    try {
      for (let step = 0; step < steps; step++) {
        const command = generateCommand(rng, env, step);
        if (!command) continue;
        trace.push(command);
        await execute(env, command, step);
        await checkInvariant(env, command, step);
      }
    } catch (error) {
      failure = error;
    } finally {
      await cleanup(env);
    }
    if (failure) {
      let minimal = trace;
      if (shrink && trace.length > 1) {
        minimal = await shrinkSequence(trace, async candidate => (await replay(trialSeed, candidate)) !== null);
      }
      const shrunkError = minimal.length < trace.length ? (await replay(trialSeed, minimal)) || failure : failure;
      const traceSummary = minimal.map((cmd, idx) => `  #${idx}: ${JSON.stringify(cmd)}`).join("\n");
      assert.fail(`[${name}] failed on trial ${trial} (ORBIT_SEED=${trialSeed}, shrunk ${trace.length} -> ${minimal.length} ops):\n${shrunkError?.message || shrunkError}\nTrace:\n${traceSummary}`);
    }
  }
}
