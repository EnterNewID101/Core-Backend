import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { WorkspaceStore, WorkshopError, validatePack } from "./store.js";
import C from "./web/content.js";

const assets = new Map([["/","index.html"],["/index.html","index.html"],["/dashboard.css","dashboard.css"],
  ["/dashboard.js","dashboard.js"],["/arena.css","arena.css"],["/content.js","content.js"],
  ["/designer.js","designer.js"],["/engine.js","engine.js"]]);
const mime = { html:"text/html; charset=utf-8", css:"text/css; charset=utf-8", js:"text/javascript; charset=utf-8" };
const bad = (status,message) => { throw new WorkshopError(status,message); };
const limit = 160 * 1024;
export function isLocal(req) {
  const h = req.headers;
  if (!["127.0.0.1","::1","::ffff:127.0.0.1"].includes(req.socket.remoteAddress)) return false;
  if (!/^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/i.test(h.host ?? "")) return false;
  if (Object.keys(h).some(k => k === "forwarded" || k.startsWith("x-forwarded-") || k === "x-real-ip")) return false;
  if (h["sec-fetch-site"] && !["same-origin","none"].includes(h["sec-fetch-site"])) return false;
  const scheme = req.socket.encrypted ? "https" : "http";
  return !h.origin || h.origin === scheme + "://" + h.host;
}
function body(req) {
  if (req.headers["x-enhanced-client"] !== "1" || !/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"] ?? ""))
    bad(415,"A workshop JSON request is required.");
  if (Number(req.headers["content-length"]) > limit) { req.resume(); bad(413,"Request exceeds 160 KiB."); }
  return new Promise((resolve,reject) => {
    let chunks = [], length = 0, ended = false;
    req.on("data", chunk => {
      if (ended) return;
      length += chunk.length;
      if (length > limit) { ended=true; chunks=[]; reject(new WorkshopError(413,"Request exceeds 160 KiB.")); }
      else chunks.push(chunk);
    });
    req.on("end", () => {
      if (ended) return;
      try {
        const result = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (!result || typeof result !== "object" || Array.isArray(result)) throw Error();
        resolve(result);
      } catch { reject(new WorkshopError(400,"Invalid JSON object.")); }
    });
    req.on("error",reject);
    req.on("aborted",() => reject(new WorkshopError(400,"Request aborted.")));
  });
}
export function createEnhancedHandler({dataDir,version="unknown",commit="unknown",logger=()=>{}}) {
  const store = new WorkspaceStore(dataDir), samples=[], events=[];
  // Keep only bounded, non-sensitive process and workshop counters.
  let requests=0, errors=0;
  const log = (action,p) => {
    const event={at:new Date().toISOString(),action,id:p.id,revision:p.revision};
    events.unshift(event); if (events.length>50) events.pop();
    try { logger(action+" "+p.id+" revision "+p.revision); } catch { /* logging must not invalidate a saved revision */ }
  };
  return async function enhanced(req,res) {
    const start=performance.now();
    const route=(req.url??"").split("?")[0];
    const api=route.startsWith("/api/");
    const send=(status,value,type="application/json; charset=utf-8")=>{
      res.statusCode=status;res.setHeader("Content-Type",type);
      res.end(type.startsWith("application/json")?JSON.stringify(value):value);
    };
    res.setHeader("Cache-Control","no-store");
    res.setHeader("X-Content-Type-Options","nosniff");
    res.setHeader("Referrer-Policy","no-referrer");
    res.setHeader("Content-Security-Policy","default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    try {
      if (!isLocal(req)) bad(403,"Workshop is available on the backend PC only.");
      const method=req.method;
      if (method==="GET" && assets.has(route)) {
        const file=assets.get(route); return send(200,readFileSync(new URL("./web/"+file,import.meta.url)),mime[file.split(".").pop()]);
      }
      if (method==="GET" && route==="/api/health") {
        const {profiles,invalid}=store.list(), sorted=[...samples].sort((a,b)=>a-b);
        return send(200,{name:"Core-Enhanced",apiVersion:1,contentVersion:"1.4",version,commit,uptimeSeconds:Math.floor(process.uptime()),
          memoryRssMiB:Math.round(process.memoryUsage().rss/1048576),requests,errors,profiles:profiles.length,invalid,
          meanMs:Math.round(samples.reduce((a,b)=>a+b,0)/(samples.length||1)),p95Ms:Math.round(sorted[Math.max(0,Math.ceil(sorted.length*.95)-1)]??0),events});
      }
      if (method==="GET" && route==="/api/example") return send(200,C.creativeDefaults());
      if (method==="GET" && route==="/api/profiles") return send(200,store.list());
      if (method==="POST" && route==="/api/validate") return send(200,validatePack((await body(req)).pack));
      if (method==="POST" && route==="/api/profiles") {
        const p=store.create((await body(req)).pack); log("created",p); return send(201,p);
      }
      const match=/^\/api\/profiles\/([0-9a-f-]+)(\/restore)?$/.exec(route);
      if (match) {
        if (method==="GET" && !match[2]) return send(200,store.get(match[1]));
        if (method==="PUT" && !match[2] || method==="POST" && match[2]) {
          const b=await body(req);
          if (match[2] && !Number.isSafeInteger(b.restoreRevision)) bad(400,"Select a backup revision.");
          const p=store.update(match[1],b.revision,b.pack,match[2]?b.restoreRevision:undefined);
          log(match[2]?"restored":"saved",p); return send(200,p);
        }
      }
      bad(404,"Workshop route not found.");
    } catch (error) {
      if (!res.headersSent) send(error instanceof WorkshopError?error.status:500,{error:error instanceof WorkshopError?error.message:"Workshop request failed."});
    } finally {
      if (api) {
        requests++; if(res.statusCode>=400) errors++;
        samples.push(performance.now()-start); if(samples.length>100) samples.shift();
      }
    }
  };
}
