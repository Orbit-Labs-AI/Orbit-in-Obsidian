import assert from "node:assert/strict";

export const SEED_VARIABLE = "ORBIT_SEED";
export const FALLBACK_SEED = 0x5EED2026;
const TRIAL_STEP = 1013904223;
const SAMPLE_EXCERPT_CHARS = 600;
const SHRINK_ATTEMPTS = 80;

export function defaultSeed(fallback = FALLBACK_SEED) {
  const raw = process.env[SEED_VARIABLE];
  if (raw === undefined || raw === "") return fallback >>> 0;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed >>> 0 : fallback >>> 0;
}

export function seedOf(text) {
  let hash = 0x811C9DC5;
  for (const char of String(text)) hash = Math.imul(hash ^ char.codePointAt(0), 0x01000193) >>> 0;
  return hash;
}

export function createRandom(seed = defaultSeed()) {
  let state = seed >>> 0;
  let serial = 0;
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
    for (let index = out.length - 1; index > 0; index -= 1) {
      const other = Math.floor(next() * (index + 1));
      [out[index], out[other]] = [out[other], out[index]];
    }
    return out;
  };
  const weighted = entries => {
    const total = entries.reduce((sum, [weight]) => sum + weight, 0);
    let cursor = next() * total;
    for (const [weight, value] of entries) {
      cursor -= weight;
      if (cursor <= 0) return value;
    }
    return entries[entries.length - 1][1];
  };
  const uuid = (namespace = 0) => {
    serial += 1;
    const head = (((seed ^ (namespace * 2654435761)) >>> 0) + serial).toString(16).padStart(8, "0").slice(-8);
    return `${head}-0000-4000-8000-${serial.toString(16).padStart(12, "0")}`;
  };
  return { seed: seed >>> 0, next, int, bool, pick, shuffle, weighted, uuid };
}

export async function shrinkSequence(commands, isFailing, maxAttempts = SHRINK_ATTEMPTS) {
  let best = [...commands];
  let attempts = 0;
  let chunkSize = Math.max(1, Math.floor(best.length / 2));
  while (chunkSize >= 1 && best.length > 1 && attempts < maxAttempts) {
    let reduced = false;
    for (let offset = 0; offset < best.length && attempts < maxAttempts; offset += chunkSize) {
      const candidate = [...best.slice(0, offset), ...best.slice(offset + chunkSize)];
      if (!candidate.length) continue;
      attempts += 1;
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

const excerpt = sample => String(typeof sample === "object" ? JSON.stringify(sample) : sample).slice(0, SAMPLE_EXCERPT_CHARS);

export async function forAll({ name = "property", trials = 100, seed = defaultSeed(), gen, check }) {
  for (let trial = 0; trial < trials; trial += 1) {
    const trialSeed = (seed + trial * TRIAL_STEP) >>> 0;
    const sample = gen(createRandom(trialSeed), trial);
    try {
      await check(sample, trial, trialSeed);
    } catch (error) {
      assert.fail(`[${name}] failed on trial ${trial}; run it again with ${SEED_VARIABLE}=${trialSeed}: ${error?.message || error}\nSample: ${excerpt(sample)}`);
    }
  }
}

export async function runStateMachine({
  name = "state machine",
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
  const play = async (trialSeed, commandOf) => {
    const env = await setup(createRandom(trialSeed));
    const trace = [];
    try {
      for (let step = 0; ; step += 1) {
        const command = commandOf(step, env);
        if (command === undefined) return { trace, error: null };
        if (!command) continue;
        trace.push(command);
        await execute(env, command, step);
        await checkInvariant(env, command, step);
      }
    } catch (error) {
      return { trace, error };
    } finally {
      await cleanup(env);
    }
  };
  const replay = (trialSeed, commands) => play(trialSeed, step => commands[step]);

  for (let trial = 0; trial < trials; trial += 1) {
    const trialSeed = (seed + trial * 2654435761) >>> 0;
    const random = createRandom(trialSeed);
    const { trace, error: failure } = await play(trialSeed, (step, env) => (step < steps ? generateCommand(random, env, step) || null : undefined));
    if (!failure) continue;
    const minimal = shrink && trace.length > 1 ? await shrinkSequence(trace, async candidate => (await replay(trialSeed, candidate)).error !== null) : trace;
    const reported = minimal.length < trace.length ? (await replay(trialSeed, minimal)).error || failure : failure;
    const listing = minimal.map((command, index) => `  #${index}: ${JSON.stringify(command)}`).join("\n");
    assert.fail(`[${name}] failed on trial ${trial}; run it again with ${SEED_VARIABLE}=${trialSeed} (shrunk from ${trace.length} to ${minimal.length} commands): ${reported?.message || reported}\nCommands:\n${listing}`);
  }
}
