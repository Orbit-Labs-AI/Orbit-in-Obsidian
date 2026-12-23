import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { startCards } from "./helpers/cards.mjs";

const URL_A = "https://example.org/a";

describe("reading a page", () => {
  const loaded = async (t, reply) => {
    const kit = await startCards(t);
    kit.network.route("GET", URL_A, reply);
    return (await kit.plugin.store.resolve(URL_A)).card;
  };
  const html = { "content-type": "text/html" };

  it("takes titles whole: with apostrophes, brackets, names of tags and named characters", async t => {
    const page = `<!doctype html><head><!-- <title>Old</title> --><script>var a = "</head><title>No</title>"</script><title>Why &lt;body&gt; or </head > matters</title><meta content="Don't stop > go &mdash; it&rsquo;s fine" property="og:title"><meta name=description content='He said "yes"'></head><body><title>No</title>`;
    const card = await loaded(t, { headers: html, body: page });
    assert.equal(card.title, "Don't stop > go \u2014 it\u2019s fine");
    assert.equal(card.description, 'He said "yes"');
    assert.equal((await loaded(t, { headers: html, body: "<title>\n Why <body> margins\n matter </title><meta property='og:site_name' content=Docs>" })).title, "Why <body> margins matter");
  });

  it("reads Chinese pages in GBK and pages in UTF-16", async t => {
    const gbk = Buffer.concat([Buffer.from('<head><meta charset="gb2312"><title>'), Buffer.from([0xd6, 0xd0, 0xce, 0xc4]), Buffer.from("</title></head>")]);
    assert.equal((await loaded(t, { headers: html, body: gbk })).title, "\u4e2d\u6587");
    const named = Buffer.concat([Buffer.from("<head><title>"), Buffer.from([0xd6, 0xd0]), Buffer.from("</title></head>")]);
    assert.equal((await loaded(t, { headers: { "content-type": "text/html; charset=GBK" }, body: named })).title, "\u4e2d");
    const wide = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("<head><title>\u4e2d\u6587</title></head>", "utf16le")]);
    assert.equal((await loaded(t, { headers: html, body: wide })).title, "\u4e2d\u6587");
  });

  it("does not keep a page whose compression it cannot read", async t => {
    const kit = await startCards(t);
    kit.network.route("GET", URL_A, { headers: { ...html, "content-encoding": "zstd" }, body: Buffer.from([0x28, 0xb5, 0x2f, 0xfd]) });
    assert.equal((await kit.plugin.store.resolve(URL_A)).state, "error");
    assert.equal(kit.plugin.store.map.size, 0);
    kit.network.route("GET", URL_A, { headers: { ...html, "content-encoding": "none" }, body: "<title>Plain</title>" });
    await kit.clock.advance(61e3);
    assert.equal((await kit.plugin.store.resolve(URL_A)).card.title, "Plain");
  });
});
