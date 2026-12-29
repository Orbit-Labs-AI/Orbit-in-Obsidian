import { guardProcess } from "../../orbit-testkit/process-guard.mjs";

guardProcess({ stillMs: Number(process.env.ORBIT_TEST_STILL_MS) || 75_000 });
