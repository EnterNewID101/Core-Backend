import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import C from "./web/content.js";

export class WorkshopError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, message) => { throw new WorkshopError(status, message); };
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const limit = 128 * 1024;
const fileLimit = 6 * limit + 8192;
export function validatePack(pack) {
  try {
    if (Buffer.byteLength(JSON.stringify(pack)) > limit) fail(413, "Pack exceeds 128 KiB.");
    const value = C.compile(pack);
    return { schema: pack.schema, name: value.name, items: value.items.length, pools: value.pools.length,
      maps: value.maps.length, modes: value.modes.length, modOrder: value.modOrder };
  } catch (error) {
    if (error instanceof WorkshopError) throw error;
    // Schema errors may contain user-supplied keys, but are rendered as text, never HTML.
    fail(422, error instanceof Error ? error.message.slice(0, 200) : "Invalid pack.");
  }
}
const stat = p => { try { return fs.lstatSync(p); } catch (e) { if (e.code !== "ENOENT") throw e; return null; } };
const meta = p => ({ revision: p.revision, updatedAt: p.updatedAt, name: p.pack.name });
const exposed = p => ({ id: p.id, revision: p.revision, updatedAt: p.updatedAt, pack: p.pack, backups: p.history.map(meta) });
export class WorkspaceStore {
  constructor(dataDir) { this.dir = path.join(dataDir, "enhanced-workspaces"); }
  directory(create = false) {
    if (create) fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const s = stat(this.dir);
    if (s && (!s.isDirectory() || s.isSymbolicLink())) fail(500, "Workshop storage is unavailable.");
    return Boolean(s);
  }
  read(id) {
    if (!idPattern.test(id)) fail(404, "Profile not found.");
    if (!this.directory()) fail(404, "Profile not found.");
    const file = path.join(this.dir, id + ".json"), s = stat(file);
    if (!s) fail(404, "Profile not found.");
    try {
      if (!s.isFile() || s.isSymbolicLink() || s.size > fileLimit) throw Error();
      const p = JSON.parse(fs.readFileSync(file, "utf8"));
      const rev = r => Number.isSafeInteger(r.revision) && r.revision > 0 &&
        typeof r.updatedAt === "string" && Number.isFinite(Date.parse(r.updatedAt)) && validatePack(r.pack);
      if (p.id !== id || !rev(p) || !Array.isArray(p.history) || p.history.length > 5 ||
        p.history.some((r, i) => !rev(r) || r.revision !== p.revision - i - 1)) throw Error();
      return p;
    } catch { fail(500, "Profile is unreadable or invalid. Existing file was preserved."); }
  }
  list() {
    if (!this.directory()) return { profiles: [], invalid: 0 };
    const profiles = []; let invalid = 0;
    for (const file of fs.readdirSync(this.dir)) {
      if (!file.endsWith(".json") || !idPattern.test(file.slice(0,-5))) continue;
      try { const p = this.read(file.slice(0,-5)); profiles.push({ id: p.id, ...meta(p), backups: p.history.length }); }
      catch { invalid++; }
    }
    return { profiles: profiles.sort((a,b) => b.updatedAt.localeCompare(a.updatedAt)), invalid };
  }
  write(p) {
    this.directory(true);
    const file = path.join(this.dir,p.id+".json"), temp = path.join(this.dir,randomUUID()+".tmp");
    try {
      fs.writeFileSync(temp, JSON.stringify(p), { flag: "wx", mode: 0o600, flush: true });
      fs.renameSync(temp, file);
    } finally { if (stat(temp)) fs.unlinkSync(temp); }
    return exposed(p);
  }
  create(pack) {
    validatePack(pack);
    const { profiles, invalid } = this.list();
    if (profiles.length + invalid >= 32) fail(409, "Workshop has reached its 32-profile limit.");
    return this.write({ id: randomUUID(), revision: 1, updatedAt: new Date().toISOString(), pack, history: [] });
  }
  get(id) { return exposed(this.read(id)); }
  update(id, revision, pack, restoreRevision) {
    const p = this.read(id);
    if (revision !== p.revision) fail(409, "Profile has changed. Reload before saving.");
    if (restoreRevision !== undefined) {
      const backup = p.history.find(r => r.revision === restoreRevision);
      if (!backup) fail(404, "Backup not found.");
      pack = backup.pack;
    }
    validatePack(pack);
    if (!Number.isSafeInteger(p.revision + 1)) fail(409, "Revision limit reached.");
    return this.write({ id, revision: p.revision+1, updatedAt: new Date().toISOString(), pack,
      history: [{ revision: p.revision, updatedAt: p.updatedAt, pack: p.pack }, ...p.history].slice(0,5) });
  }
}
