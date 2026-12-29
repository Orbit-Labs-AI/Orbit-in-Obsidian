import { deepStrictEqual, doesNotMatch, match, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { caps } from "../../../server/telemetry/server.ts";
import { lock } from "../../../server/telemetry/settings.ts";
import { ask, full, send, signIn, text, words, world } from "./http.ts";
import { map } from "./kit.ts";

test("without the pass phrase nobody sees a number, and a session ends by time, by signing out and by a new phrase", { tags: ["telemetry.send"] }, async t => {
  const { port, set } = await world(t);
  await send(port, JSON.stringify(full));
  const see = async (cookie = "", path = "/?lang=en&month=2027-01"): Promise<{ inside: boolean; status: number }> => {
    const { status, body } = await ask(port, "GET", path, { headers: { cookie } }), inside = body.includes("search.find");
    if (!inside) doesNotMatch(body, /0\.1\.0|2027|used Orbit|refused/);
    return { inside, status };
  };
  deepStrictEqual([await see(), await see("", "/export"), await see("__Host-pulse=" + "0".repeat(64))], [{ inside: false, status: 200 }, { inside: false, status: 403 }, { inside: false, status: 200 }]);
  for (const wrong of ["", "orbit", words + " x", words.toUpperCase()]) deepStrictEqual(await signIn(port, wrong), { status: 403, cookie: "" });

  const { status, cookie } = await signIn(port, "  " + words.replaceAll(" ", "  ")), key = cookie.split(";")[0]!;
  strictEqual(status, 303);
  match(cookie, /^__Host-pulse=[0-9a-f]{64}; Path=\/; Max-Age=43200; HttpOnly; Secure; SameSite=Strict$/);
  deepStrictEqual([await see(key), await see("a=b; " + key), await see(key, "/export")], Array(3).fill({ inside: true, status: 200 }));
  set.time += caps.session - 1;
  strictEqual((await see(key)).inside, true);
  set.time += 1;
  strictEqual((await see(key)).inside, false);

  const second = (await signIn(port)).cookie.split(";")[0]!, third = (await signIn(port)).cookie.split(";")[0]!;
  const cross = await ask(port, "POST", "/sign-out");
  deepStrictEqual([cross.status, cross.headers["set-cookie"]], [303, undefined]);
  const forged = await ask(port, "POST", "/sign-out", { headers: { cookie: "__Host-pulse=" + "0".repeat(64) } });
  deepStrictEqual([forged.status, forged.headers["set-cookie"]], [303, undefined]);
  strictEqual((await see(second)).inside, true);
  const out = await ask(port, "POST", "/sign-out", { headers: { cookie: second } });
  strictEqual(out.status, 303);
  match(out.headers["set-cookie"]?.[0] ?? "", /^__Host-pulse=; Path=\/; Max-Age=0; HttpOnly; Secure; SameSite=Strict$/);
  deepStrictEqual([(await see(second)).inside, (await see(third)).inside], [false, true]);
  set.phrase = await lock("six other words that nobody guesses");
  strictEqual((await see(third)).inside, false);
  set.phrase = undefined;
  strictEqual((await signIn(port)).status, 403);
});

test("many wrong attempts at once don't shut the maintainer out", { tags: ["telemetry.send"] }, async t => {
  const { port } = await world(t), wrong = Array.from({ length: 12 }, () => signIn(port, "wrong"));
  strictEqual((await signIn(port)).status, 303);
  ok((await Promise.all(wrong)).every(({ status }) => status === 403));
});

test("the page answers in both languages, shows nothing as markup, and allows no script", { tags: ["telemetry.send"] }, async t => {
  const { port, store } = await world(t), version = "0.1.0-dev.25", { cookie } = await signIn(port);
  const evil = JSON.stringify({ ...JSON.parse(map), sourcesContent: ["const x = new Map<string, Note>(); // <script>alert(1)</script> \"'&"] });
  await store.addBuild(JSON.stringify({ version, operations: ["search.find", "task.create", "task.never"], modules: ["task"], reasons: ["failed", "too-long"] }), evil);
  await send(port, JSON.stringify({ ...full, version, errors: [{ ...full.errors[0], at: ["2:1"] }] }));
  for (const forged of ["9.9.9", "9.9.9", "8.8.8-rc.1"]) await send(port, text({ version: forged }));
  for (const [lang, wanted] of [["zh", [/到目前为止有 1 台设备使用 Orbit/, /版本 9\.9\.9 在发送数据，但从未登记：1 天里有 2 次请求/, /<html lang="zh-CN">/]], ["en", [/1 device used Orbit in January 2027 so far/, /Version 8\.8\.8-rc\.1 sends, but was never announced: 1 request on 1 day/, /<html lang="en">/]]] as const) {
    const { body, headers } = await ask(port, "GET", "/?lang=" + lang, { headers: { cookie } });
    for (const one of [...wanted, /search\.find/, /too-long 1/, /<li>task\.never<\/li>/, /<span class="file">src\/task\.ts<\/span> const x = new Map&lt;string, Note&gt;\(\); \/\/ &lt;script&gt;alert\(1\)&lt;\/script&gt; &quot;&#39;&amp;/]) match(body, one);
    doesNotMatch(body, /<script|javascript:|\son\w+=|\sstyle=|undefined|NaN|\[object/);
    match(String(headers["content-security-policy"]), /^default-src 'none'; style-src 'sha256-[\w+/=]+'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'$/);
    strictEqual(headers["cache-control"], "no-store");
  }
});

test("a month that doesn't exist shows this one, and a month without data says so", { tags: ["telemetry.send"] }, async t => {
  const { port } = await world(t), { cookie } = await signIn(port), title = async (month: string): Promise<string | undefined> =>
    /<h1>(.*?)<\/h1>/.exec((await ask(port, "GET", "/?lang=en&month=" + month, { headers: { cookie } })).body)?.[1];
  await send(port, text({ first: { day: true, week: true, month: true } }));
  const now = "1 device used Orbit in January 2027 so far";
  deepStrictEqual([await title("2027-13"), await title("x"), await title("2027-01"), await title("2026-11")], [now, now, now, "No usage data for November 2026"]);
});

test("the page shows the last sums at once and says from when they are, also when new ones take long or fail", { tags: ["telemetry.send"] }, async t => {
  const { port, store, log, set } = await world(t), { cookie } = await signIn(port), see = async (lang = "en"): Promise<string> => (await ask(port, "GET", "/?lang=" + lang, { headers: { cookie } })).body;
  await send(port, text({ first: { day: true, week: true, month: true } }));
  const current = await see();
  match(current, /1 device used Orbit/);
  match(current, /Sums of 2 January 2027, 12:00 UTC\./);
  doesNotMatch(current, /being made/);

  await send(port, text({ first: { day: true, week: true, month: true } }));
  set.time += 3_600_000;
  const made = store.refresh.bind(store);
  let go = (): void => undefined;
  const slow = new Promise<void>(resolve => { go = resolve; });
  store.refresh = () => slow.then(made);
  const began = performance.now(), old = await see();
  ok(performance.now() - began < 1_500);
  match(old, /1 device used Orbit/);
  match(old, /Sums of 2 January 2027, 12:00 UTC\. New ones are being made/);
  match(await see("zh"), /汇总时间：2027年1月2日 12:00（UTC）。正在计算新的汇总/);
  go();
  store.refresh = made;
  match(await see(), /2 devices used Orbit[^]*Sums of 2 January 2027, 13:00 UTC\./);

  store.refresh = async () => { throw new TypeError("Salary"); };
  match(await see(), /2 devices used Orbit[^]*Sums could not be made anew[^]*13:00 UTC/);
  ok(log.some(line => line.startsWith("failed TypeError")) && !log.join().includes("Salary"));
});

test("versions that somebody invents fill neither the memory nor the page", { tags: ["telemetry.send"] }, async t => {
  const { port, set } = await world(t), { cookie } = await signIn(port);
  for (let i = 0; i < 60; i++) { set.time += 100; await send(port, text({ version: "7.7." + i })); }
  for (let i = 0; i < 3; i++) await send(port, text({ version: "8.8.8" }));
  const { body } = await ask(port, "GET", "/?lang=en", { headers: { cookie } });
  strictEqual(body.match(/Version 7\.7\./g)?.length, 5);
  match(body, /Requests of further unknown versions: 58/);
  doesNotMatch(body, /8\.8\.8/);
});
