"use strict";
const $=id=>document.getElementById(id), C=globalThis.CircuitContent, E=globalThis.CircuitEngine;
const raw=$("pack");
let current=null, baseline="", active=null, busy=false;
const encode=p=>JSON.stringify(p,null,2);
const message=(s,error=false)=>{$("status").textContent=s;$("status").className=error?"error":"";};
async function api(route,method="GET",data) {
  const response=await fetch("/enhanced/api/"+route,{method,headers:data?{"Content-Type":"application/json","X-Enhanced-Client":"1"}:{},body:data?JSON.stringify(data):undefined});
  const result=await response.json(); if(!response.ok)throw Error(result.error??"Workshop request failed");return result;
}
function options(select,values,placeholder) {
  const old=select.value; select.replaceChildren();
  if(placeholder){const o=new Option(placeholder,"");select.append(o);}
  for(const [id,title] of values)select.append(new Option(title,id));
  if([...select.options].some(o=>o.value===old))select.value=old;
}
function selections() {
  $("save").disabled=!current||busy; $("restore").disabled=!current||!$("backups").value||busy;
  $("revision").textContent=current?"Revision "+current.revision+" · "+(raw.value===baseline?"saved":"unsaved edits"):"Unsaved draft";
}
function modes() {
  options($("mode"),active.modes.map(m=>[m.id,m.name]));
  const m=active.modes.find(m=>m.id===$("mode").value);
  options($("map"),active.maps.filter(p=>C.compatible(m,p)).map(p=>[p.id,p.name]));
}
function setDraft(pack,reset=true) {
  active=C.compile(pack);
  raw.value=encode(pack);if(reset)designer.reset(pack);
  modes();$("mods").replaceChildren();
  for(const mod of pack.mods){
    const label=document.createElement("label"), checkbox=document.createElement("input");
    checkbox.type="checkbox"; checkbox.checked=mod.enabled;
    checkbox.addEventListener("change",()=>{
      try{const p=C.parse(raw.value);p.mods.find(m=>m.id===mod.id).enabled=checkbox.checked;setDraft(p);message("Mod setting changed in draft.");}
      catch(e){checkbox.checked=!checkbox.checked;message(e.message,true);}
    });label.append(checkbox,document.createTextNode(mod.name));$("mods").append(label);
  }
  selections();
}
const designer=globalThis.CircuitDesigner.mount($("designer"),{
  read:()=>raw.value,write:text=>{raw.value=text;selections();},
  apply:()=>{setDraft(C.parse(raw.value));message("Design validated locally. Save to keep a revision.");},
  discard:()=>{if(confirm("Discard draft edits?"))setDraft(JSON.parse(baseline));}
});
function mayReplace(){return (current && raw.value===baseline)||!raw.value||confirm("Discard unsaved draft edits?");}
function show(p) {
  current=p; baseline=encode(p.pack);setDraft(p.pack);
  $("profiles").value=p.id;
  options($("backups"),p.backups.map(r=>[String(r.revision),"Revision "+r.revision+" · "+r.name]),"Choose backup");
  $("backups").value="";selections();
}
async function profiles(){const p=await api("profiles"); options($("profiles"),p.profiles.map(x=>[x.id,x.name+" · r"+x.revision]),"Choose profile");if(current)$("profiles").value=current.id;}
async function health(){const h=await api("health");$("health").textContent="Backend "+h.version+" · "+String(h.commit).slice(0,12)+" · "+h.uptimeSeconds+"s uptime · RSS "+h.memoryRssMiB+" MiB · "+h.profiles+" profiles · "+h.invalid+" invalid · "+h.requests+" requests / "+h.errors+" errors · p95 "+h.p95Ms+" ms";$("events").textContent=h.events.slice(0,5).map(e=>e.at+" "+e.action+" r"+e.revision).join("\n")||"No workshop changes this session.";}
function lock(value){busy=value;document.querySelector("main").inert=value;selections();}
function action(id,fn){$(id).addEventListener("click",async()=>{if(busy)return;lock(true);try{await fn();}catch(e){message(e.message,true);}finally{lock(false);}});}
action("refresh",health);
action("load",async()=>{const id=$("profiles").value;if(id&&mayReplace()){show(await api("profiles/"+id));message("Profile loaded.");}});
action("example",async()=>{if(!mayReplace())return;const p=await api("example");current=null;baseline=encode(p);setDraft(p);options($("backups"),[],"No backups");$("profiles").value="";selections();message("Example ready; save as a new profile.");});
action("create",async()=>{show(await api("profiles","POST",{pack:C.parse(raw.value)}));await profiles();await health();message("New profile saved.");});
action("save",async()=>{if(!current)return;show(await api("profiles/"+current.id,"PUT",{revision:current.revision,pack:C.parse(raw.value)}));await profiles();await health();message("New revision saved.");});
action("restore",async()=>{if(!current||!$("backups").value||!confirm("Restore this backup as a new revision? Unsaved changes will be discarded."))return;show(await api("profiles/"+current.id+"/restore","POST",{revision:current.revision,restoreRevision:Number($("backups").value)}));await profiles();await health();message("Backup restored as a new revision.");});
action("validate",async()=>{const pack=C.parse(raw.value), v=await api("validate","POST",{pack});setDraft(pack);message("Valid: "+v.items+" gadgets, "+v.pools+" pools, "+v.maps+" maps and "+v.modes+" modes.");});
action("export",()=>{const p=C.parse(raw.value),url=URL.createObjectURL(new Blob([encode(p)],{type:"application/json"})),a=document.createElement("a");a.href=url;a.download="signal-circuit-pack.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);});
action("simulate",()=>{const p=C.parse(raw.value);setDraft(p);const s=E.simulate(p,{mode:$("mode").value,map:$("map").value,count:8,seed:1,level:"adaptive",diagnostics:true});const r=E.report(s);$("preview").textContent=JSON.stringify({mode:r.mode,map:r.map,round:r.round,result:r.result,actors:r.actors.map(a=>({name:a.name,score:a.score,tags:a.tags,charge:a.charge}))},null,2);});
$("import").addEventListener("change",async()=>{try{if(busy)return;const f=$("import").files[0];if(!f||!mayReplace())return;lock(true);if(f.size>128*1024)throw Error("Pack exceeds 128 KiB.");const p=C.upgradeCreative(C.parse(await f.text()));current=null;baseline=encode(p);setDraft(p);options($("backups"),[],"No backups");$("profiles").value="";selections();message("Imported; save as a new profile.");}catch(e){message(e.message,true);}finally{$("import").value="";lock(false);}});
$("backups").addEventListener("change",selections);raw.addEventListener("input",selections);$("mode").addEventListener("change",()=>{if(active)modes();});
(async()=>{lock(true);try{const p=await api("example");baseline=encode(p);setDraft(p);await profiles();await health();}catch(e){message(e.message,true);}finally{lock(false);}})();
