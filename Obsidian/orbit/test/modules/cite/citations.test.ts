import test from "node:test";
import assert from "node:assert/strict";
import { askRegisters, citeRules, citeStyles, type ReferenceFacts } from "../../../src/contracts/cite.ts";
import { adopt, append, bibliography, entry, labels, pickLabel, read, same, styleAt, type Work } from "../../../src/modules/cite/text.ts";
import { lookup, question, zotero } from "../../../src/modules/cite/ask.ts";
import { parseFile, serialize } from "../../../src/modules/cite/files.ts";
import { positions } from "../../../src/modules/cite/note.ts";
import { problems } from "../../../src/modules/cite/rules.ts";
import type { NoteChange } from "../../../src/contracts/docmodel.ts";

const book: ReferenceFacts = { kind: "article", title: "Deep dives", authors: [{ family: "Tyack", given: "Peter" }], issued: "2024", doi: "10.1000/182", container: "Sea", volume: "12" };
const work: Work = { ...book, label: "tyack2024deep", made: labels(book) };
const index = new Map([[work.label, work]]);
const apply = (text: string, changes: readonly NoteChange[]) => [...changes].sort((a,b) => b.from-a.from).reduce((s,e)=>s.slice(0,e.from)+e.insert+s.slice(e.to),text);

test("cite.set keeps block IDs and the syntax around the cursor intact", { tags: ["cite.set"] }, () => {
  const cite = (marked: string) => {
    const text = marked.replace("¦", ""), note = read(text);
    const at = marked.indexOf("¦");
    const where = positions(note, { from: 0, to: text.length }, undefined, undefined, at < 0 ? undefined : at);
    return apply(text, append(note, [work], "plain", "", where));
  };
  for (const [before, expected] of [
    ["First\\¦\nNext", "First¦\\\nNext"],
    ["First\\\\¦\nNext", "First\\\\¦\nNext"],
    ["Work: ¦", "Work: ¦"],
    ["Work: ¦ ^abc", "Work: ¦ ^abc"],
    ["Work:¦ ^abc", "Work:¦ ^abc"],
    ["Work: ¦^abc", "Work:¦ ^abc"],
    ["one  ¦\ntwo", "one¦  \ntwo"],
    ["one  ¦\r\ntwo", "one¦  \r\ntwo"],
    ["one ¦\ntwo", "one ¦\ntwo"],
    ["one  ¦\n\ntwo", "one  ¦\n\ntwo"],
    ["> one  ¦\n> two", "> one¦  \n> two"],
    ["# Work: ¦", "# Work: ¦"],
    ["# Title ¦ ###", "# Title ¦ ###"],
    ["> [!note] Work: ¦", "> [!note] Work: ¦"],
    ["The tide turns. ^bank", "The tide turns.¦ ^bank"],
    ["The tide turns. ^ba¦nk\n\nMore", "The tide turns.¦ ^bank\n\nMore"],
    ["¦# Title ###", "# Title¦ ###"],
    ["¦- [ ] one ^a1\n- two", "- [ ] one¦ ^a1\n- two"],
    ["¦> First\n> Second", "> First¦\n> Second"],
    ["¦| a | b |\n| - | - |\n| c | d |", "| a¦ | b |\n| - | - |\n| c | d |"],
    ["See #ti¦de here", "See #tide¦ here"],
    ["See [^ba¦nk] here", "See [^bank]¦ here"],
    ["See [Tide](https://exa¦mple.org) here", "See [Tide](https://example.org)¦ here"],
    ["See [[Ti¦de]] here", "See [[Tide]]¦ here"],
    ["See <https://example.org¦> now", "See <https://example.org>¦ now"],
    ["See <https://ex¦ample.org> now", "See <https://example.org>¦ now"],
    ["¦[Tide\nmore](https://example.org)", "[Tide\nmore](https://example.org)¦"],
    ["¦> [Tide\n> more](https://example.org)", "> [Tide\n> more](https://example.org)¦"],
    ["¦Text^[inline\nnote] end", "Text^[inline\nnote]¦ end"],
    ["*¦*bold**", "**¦bold**"],
    ["**bold*¦*", "**bold**¦"],
    ["~¦~no~~", "~~¦no~~"],
    ["=¦=hi==", "==¦hi=="],
    ["See \\¦[not link] here", "See \\[¦not link] here"],
  ] as const) assert.ok(cite(before).startsWith(expected.replace("¦", "[^" + work.label + "]")), before);
  for (const text of ["---\nkey: ¦value\n---", "```\nco¦de\n```", "A `co¦de`", "Read <code>wo¦rds</code>", "Text <span cla¦ss=\"note\">name</span>", "A $x¦+1$", "A %%no¦te%%", "[^a]: fo¦otnote", "  ^abc¦"]) {
    assert.throws(() => cite(text), { code: "here" }, text);
  }
  assert.throws(() => positions(read("A **bold** B"), { from: 0, to: 12 }, undefined, "**bo"), { code: "here" });
  assert.throws(() => positions(read("See \\[not link] here"), { from: 0, to: 21 }, undefined, "[not"), { code: "here" });
});

test("cite.look-up: offline until this device opts in, never turn a path or pasted paragraph into a question", { tags: ["cite.look-up"] }, () => {
  assert.deepEqual([askRegisters.for, askRegisters.normal], ["device", false]);
  for (const bad of ["Private/my file.md", "[[Journal]]", "See 10.1000/182 for details. More.", "line\nline", "https://example.org/path", "file:private", "a\\b", "10.1000/182?note=secret"]) assert.equal(question(bad), null);
  assert.equal(question("https://doi.org/10.1000/182")?.value,"10.1000/182");
});

test("cite.styles: four styles, stable labels and the closest folder", { tags: ["cite.styles"] }, () => {
  assert.equal(pickLabel(book,new Set()),work.label);
  assert.equal(pickLabel(book,new Set([work.label])),work.label+"a");
  assert.equal(styleAt("a/b/p.md", "plain", { a: "apa", "a/b": "ieee" }), "ieee");
  for (const language of ["zh","en"]) {
    const sample = language === "zh" ? { ...book, title: "潜水", authors: [{family:"何",given:"江"}], language } : book;
    const styles = Object.keys(citeStyles).map(k => entry(sample,k as keyof typeof citeStyles));
    assert.equal(new Set(styles).size,4);
    assert.match(styles[1]!,language==="zh"?/何江.*潜水\[J\]/:/TYACK P.*Deep dives\[J\]/);
  }
});

test("cite.set: unsaved text stays, each citation adds a mark, one ordinary entry", { tags: ["cite.set"] }, () => {
  const s = "Unsaved\r\n\r\nText";
  const once = apply(s,append(read(s),[work],"plain","", {from:s.length,to:s.length}));
  const twice = apply(once,append(read(once),[work],"plain","", {from:s.length,to:s.length}));
  assert.equal(read(twice).marks.length,2);
  assert.equal(read(twice).entries.size,1);
  assert.ok(twice.startsWith(s+"[^tyack2024deep][^tyack2024deep]\r\n"));
});

test("cite.bibliography: leave code, ordinary footnotes, continuations and hand edits intact", { tags: ["cite.bibliography"] }, () => {
  const start = "`[^fake]` [^1] [^tyack2024deep]\n\n[^1]: side note\n\n## Books\n\n[^tyack2024deep]: ";
  const tail = " remark\n    and more";
  const s = start+entry(work,"plain")+tail;
  const result = bibliography(read(s),index,"apa","");
  assert.equal(apply(s,result.changes),start+entry(work,"apa")+tail);
  assert.deepEqual(bibliography(read(start+"my words"),index,"apa","").left,[work.label]);
});

test("cite.order: a managed entry above the bibliography heading moves below it and clears the order finding", { tags: ["cite.rules", "cite.bibliography"] }, () => {
  const line = "[^tyack2024deep]: "+entry(work,"plain");
  const s = "# Intro\n\nBody[^tyack2024deep].\n\n"+line+"\n\n## References\n";
  const finding = problems(read(s),index,"plain","References").find(x=>x.rule==="cite.order");
  const repair = finding?.repairs?.find(r=>"changes" in r);
  assert.ok(repair && "changes" in repair);
  assert.ok(repair.changes.length > 0);
  const out = apply(s,repair.changes);
  assert.equal(out,"# Intro\n\nBody[^tyack2024deep].\n\n## References\n\n"+line);
  assert.deepEqual(problems(read(out),index,"plain","References").filter(x=>x.rule==="cite.order"),[]);
});

test("cite.adopt: keep hand-written words, replace both marks, leave lookalikes in code", { tags: ["cite.adopt"] }, () => {
  const s="[^n] [^n] `[^n]`\n\n[^n]: human words";
  const out=apply(s,adopt(read(s),"n",work,"plain","",false).changes);
  assert.match(out,/^\[\^tyack2024deep\] \[\^tyack2024deep\] `\[\^n\]`/);
  assert.ok(out.endsWith("human words"));
});

test("cite.same-work: identifiers agree despite case, a title is only a proposal", { tags: ["cite.same-work"] }, () => {
  assert.equal(same(book,{...book, doi:"https://doi.org/10.1000/182"}),"same");
  assert.equal(same(book,{...book, doi:"10.1000/183"}),"maybe");
});

test("cite.files: strings, nested braces, crossrefs, a damaged record, both round trips", { tags: ["cite.files"] }, () => {
  const data = parseFile('@string{pub="Co"}\n@bad{broken\n@book{b,title={Ocean},publisher=pub}\n@inbook{x,title={D{ee}p},crossref={b},custom={a b},author={Smith, Jo and Wu, A}}');
  assert.equal(data.errors.length,1);
  const x = data.rows[1]!;
  assert.deepEqual([x.title,x.publisher,x.authors.length],["Deep","Co",2]);
  for(const bib of [true,false]) assert.deepEqual(parseFile(serialize([x],bib)).rows[0],x);
});

test("cite.rules: all thirteen findings read actual footnotes, not code", { tags: ["cite.rules"] }, () => {
  const w = {...work,also:["2"], kind:"page" as const, authors:[], notice:"retracted" as const, published:"10.1000/193",unreachable:"2024-01-01" as const};
  const note="[^tyack2024deep] [^2] ^[words] [^missing]\n\n[^2]: test\n[^tyack2024deep]: "+entry(work,"plain")+"\n[^unused]: extra\n\n## More\n";
  assert.deepEqual(new Set(problems(read(note),new Map([[work.label,w],["2",w]]),"apa","").map(x=>x.rule)),new Set(citeRules.map(x=>x.id)));
});

test("cite.check-online: DOI fallback only after 404, markup removed, retraction visible", { tags: ["cite.check-online"] },async()=>{
  const urls:string[]=[];
  const results=await lookup("10.1000/182",async url=>{
    urls.push(url);
    return urls.length===1?{status:404,data:null}:{status:200,data:{type:"article-journal",title:"<i>Deep</i> dives",DOI:"10.1000/182","updated-by":[{type:"retraction",DOI:"10.1000/184"}]}};
  });
  assert.deepEqual(urls.map(u=>new URL(u).hostname),["api.crossref.org","api.datacite.org"]);
  assert.deepEqual([results[0]?.title,results[0]?.notice,results[0]?.sure],["Deep dives","retracted",true]);
});

test("cite.zotero: only local GET, no redirect, each failure rests thirty seconds", { tags: ["cite.zotero"] },async()=>{
  let clock=0;
  const requests:string[]=[];
  const search=zotero(()=>clock);
  for (const [status,state] of [[302,"stranger"],[403,"locked"],[0,"closed"]] as const) {
    const ask=()=>search("Deep dives",async request=>{
      requests.push(request.method+" "+request.url);
      if(!status) throw Error();
      return {status, headers:{},out:(async function*(){yield new Uint8Array();})()};
    });
    assert.equal((await ask()).state,state);
    const n=requests.length;
    clock+=29999;
    await ask();
    assert.equal(requests.length,n);
    clock++;
  }
  assert.deepEqual(requests,Array(3).fill("GET http://127.0.0.1:23119/api/users/0/items?q=Deep%20dives&include=data,csljson&limit=30"));
});
