import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { createEnhancedHandler,isLocal } from "../src/enhanced/handler.js";
import { WorkspaceStore,validatePack } from "../src/enhanced/store.js";
import C from "../src/enhanced/web/content.js";
import E from "../src/enhanced/web/engine.js";

function setup(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),"core-workshop-"));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return dir;}
const example=()=>C.creativeDefaults();
test("example and old pack schemas validate; invalid dependencies reject",()=>{
  assert.equal(validatePack(example()).schema,3);assert.equal(validatePack(C.defaults()).schema,1);
  const p=example();p.mods[0].requires=["missing"];p.mods[0].enabled=true;assert.throws(()=>validatePack(p),{status:422});
  assert.throws(()=>validatePack({...p,extra:true}),{status:422});
});
test("revision conflict, backups, restore and restart persistence",t=>{
  const dir=setup(t),store=new WorkspaceStore(dir),p=store.create(example());
  assert.equal(p.revision,1);const pack=example();pack.name="New name";
  const v=store.update(p.id,1,pack);assert.equal(v.revision,2);assert.equal(v.backups[0].revision,1);
  assert.throws(()=>store.update(p.id,1,pack),{status:409});
  const recovered=new WorkspaceStore(dir).update(p.id,2,undefined,1);assert.equal(recovered.pack.name,p.pack.name);assert.equal(recovered.revision,3);
  assert.equal(new WorkspaceStore(dir).get(p.id).revision,3);
});
test("five backups and 32 profiles are bounded",t=>{
  const store=new WorkspaceStore(setup(t));let p=store.create(example());
  for(let i=0;i<7;i++)p=store.update(p.id,p.revision,p.pack);
  assert.equal(p.backups.length,5);assert.equal(p.backups.at(-1).revision,3);
  for(let i=1;i<32;i++)store.create(example());
  assert.throws(()=>store.create(example()),{status:409});
});
test("invalid files and symlinks fail closed; no traversal",t=>{
  const dir=setup(t),store=new WorkspaceStore(dir),p=store.create(example());
  assert.throws(()=>store.get("../foo"),{status:404});const f=path.join(store.dir,p.id+".json");fs.writeFileSync(f,"bad");
  assert.equal(store.list().invalid,1);assert.throws(()=>store.get(p.id),{status:500});
  assert.equal(fs.readFileSync(f,"utf8"),"bad");
  fs.unlinkSync(f);fs.symlinkSync(path.join(dir,"external"),f);
  assert.equal(store.list().invalid,1);assert.throws(()=>store.get(p.id),{status:500});
});
test("local host policy denies remote peers, forwarding and cross-origin",()=>{
  const req=(headers={},remoteAddress="127.0.0.1")=>({headers:{host:"127.0.0.1:3456",...headers},socket:{remoteAddress}});
  assert.equal(isLocal(req()),true);assert.equal(isLocal(req({},"::ffff:127.0.0.1")),true);
  assert.equal(isLocal(req({},"192.0.2.10")),false);assert.equal(isLocal(req({host:"evil.example"})),false);
  assert.equal(isLocal(req({"x-forwarded-for":"127.0.0.1"})),false);
  assert.equal(isLocal(req({origin:"http://evil.example"})),false);assert.equal(isLocal(req({"sec-fetch-site":"cross-site"})),false);
});
test("HTTP endpoint lifecycle, auth, content bounds, errors and metrics",async t=>{
  const dir=setup(t),logs=[],handler=createEnhancedHandler({dataDir:dir,version:"test",commit:"abc",logger:x=>logs.push(x)});
  const server=http.createServer(handler);await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base="http://127.0.0.1:"+server.address().port;
  const fetcher=(route,method="GET",body,headers={})=>fetch(base+route,{method,headers:{...(body?{"Content-Type":"application/json","X-Enhanced-Client":"1"}:{}),...headers},body:body===undefined?undefined:JSON.stringify(body)});
  assert.equal((await fetcher("/")).status,200);assert.match((await fetcher("/")).headers.get("content-security-policy"),/frame-ancestors 'none'/);
  assert.equal((await fetcher("/content.js")).status,200);assert.equal((await fetcher("/package.json")).status,404);
  assert.equal((await fetcher("/api/health","GET",undefined,{origin:"https://evil.example"})).status,403);
  const health=await (await fetcher("/api/health")).json();assert.equal(health.name,"Core-Enhanced");
  assert.equal((await fetcher("/api/profiles","POST",{pack:example()},{"X-Enhanced-Client":"0"})).status,415);
  assert.equal((await fetcher("/api/validate","POST",{pack:{name:"x".repeat(170000)}})).status,413);
  assert.equal((await fetcher("/api/validate","POST",{pack:{}})).status,422);
  assert.equal((await fetcher("/api/validate","POST",{pack:example()})).status,200);
  const created=await fetcher("/api/profiles","POST",{pack:example()});assert.equal(created.status,201);
  const p=await created.json(),route="/api/profiles/"+p.id;
  assert.equal((await fetcher(route)).status,200);
  assert.equal((await fetcher(route,"PUT",{revision:0,pack:example()})).status,409);
  assert.equal((await fetcher(route,"PUT",{revision:1,pack:example()})).status,200);
  assert.equal((await fetcher(route+"/restore","POST",{revision:2})).status,400);
  assert.equal((await fetcher(route+"/restore","POST",{revision:2,restoreRevision:1})).status,200);
  assert.equal((await (await fetcher("/api/profiles")).json()).profiles[0].revision,3);
  const h=await (await fetcher("/api/health")).json();assert.equal(h.events.length,3);assert.equal(logs.length,3);assert.ok(h.errors>=5);
});
test("local preview supports every compatible creative mode",()=>{
  const p=example();for(const mod of p.mods)mod.enabled=true;const c=C.compile(p);let count=0;
  for(const mode of c.modes)for(const map of c.maps)if(C.compatible(mode,map)){
    const s=E.simulate(p,{mode:mode.id,map:map.id,seed:1,count:8,level:"adaptive",diagnostics:true});assert.ok(s.result);count++;
  }
  assert.equal(count,36);
});
