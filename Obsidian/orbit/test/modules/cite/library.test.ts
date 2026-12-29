import test from "node:test";
import assert from "node:assert/strict";
import { citations, positions } from "../../../src/modules/cite/note.ts";
import { read, type Work } from "../../../src/modules/cite/text.ts";
import { corrections, find, identity, locations, readForCite } from "../../../src/modules/cite/records.ts";
import { pasteText, signs } from "../../../src/modules/cite/interact.ts";

const item = {label:"li2024",title:"星空",authors:[{family:"李"}],kind:"book",issued:"2024"} as const;
const index=new Map([[item.label,item]]);
test("cite.library: deterministic keys never cross privacy scopes", { tags: ["cite.library"] },()=>{
  assert.equal(identity(item,false),identity({...item,title:"星 空"},false));
  assert.notEqual(identity(item,false),identity(item,true));
});
test("cite.correct: changing authors clears confirmation, pagination does not", { tags: ["cite.correct"] },()=>{
  assert.equal(corrections(item,{authors:[{family:"王"}]}).confirmed,null);
  assert.equal(corrections(item,{pages:"7"}).confirmed,undefined);
});
test("cite.where-cited: renamed notes show up once, private notes never enter shared counts", { tags: ["cite.where-cited"] },async()=>{
  let allowed=true,reads=0;
  const source={get:(path:string)=>({path,changed:1,bytes:1,folder:false}),read:async()=>{reads++;allowed=false;return "[^hidden]";}};
  const check=()=>readForCite(source,"changed.md",()=>allowed?"shared":"unknown");
  assert.equal(await check(),undefined);
  assert.equal(await check(),undefined);
  assert.equal(reads,1);
  const seen=new Map([["private.md",new Map([[item.label,2]])],["renamed.md",new Map([[item.label,1]])]]);
  assert.deepEqual(locations(seen,item,path=>path==="renamed.md"),[{path:"renamed.md",times:1}]);
});
test("cite.find: Pinyin finds a work offline, stale selection never deletes text", { tags: ["cite.find"] },()=>{
  assert.equal(find([item],"xingkong")[0]?.label,item.label);
  assert.throws(()=>positions(read("A A"),{from:0,to:3},undefined,"A"));
});
test("cite.paste: only identifiers and BibTeX are offered, without changing the pasted text", { tags: ["cite.paste"] },()=>{
  assert.equal(pasteText("https://doi.org/10.1000/182"),true);
  assert.equal(pasteText("@book{a,title={Water}}"),true);
  assert.equal(pasteText("Some text I copied"),false);
});
test("cite.on-screen: warn of a retraction and skip code", { tags: ["cite.on-screen"] },()=>{
  const marks=signs("[^li2024] `[^li2024]`",new Map<string,Work>([[item.label,{...item,notice:"retracted"}]]),"en");
  assert.equal(marks.length,1);
  assert.equal(marks[0]?.tone,"warn");
});
test("cite.in-files: separate bibliography order and visible footnote number; ordinary notes stay ordinary", { tags: ["cite.in-files"] },()=>{
  const note=read("[^1] [^li2024] [^li2024]\n\n[^1]: ordinary");
  assert.deepEqual(citations(note,index).map(c=>[c.number,c.shown,c.times]),[[1,2,2]]);
});
