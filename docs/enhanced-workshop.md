# Enhanced workshop (API v1)

This opt-in local web page at `/enhanced/` on the existing backend's local HTTP listener manages original Signal Circuit content. It does not load PAKs, modify game files, game rules, account data or existing admin settings.

- Visual editor for gadgets, weighted loot pools, map grids and modes, plus validated JSON and declarative mod switches.
- Import/export JSON packs (schema 1–3 accepted; imported packs upgraded to schema 3 in the UI). Browser previews use the standalone engine.
- Save new profiles or revisions explicitly. Optimistic revision checks reject stale writes. Restore one of the last five prior revisions as a new revision.
- A maximum of 32 profile files are stored separately under the configured data folder's `enhanced-workspaces` directory. Only validated packs are saved, using an atomic same-directory replacement. The files are designed for one backend process per data folder; this is not multi-process locking or a full disaster-recovery backup. Export valuable packs separately. Stop the backend before manually copying the workshop folder for offline backup.
- Process uptime, RSS, workshop request counters, recent request latency and last 50 save/restore events. The existing backend log receives only UUID/revision/action for those changes; the panel is not a game server performance monitor.

The API rejects non-loopback connections, unrecognized Host values, forwarding headers, cross-site requests, and writes without the workshop's JSON header. Do not expose this route through a proxy (a proxy stripping forwarding headers can look local). Any untrusted process on the backend PC may access the workshop; it is not a separate user account system. It serves no external assets. Local origin protection is not a replacement for secure backend deployment.

Workshop assets are copied from CoreV2 Enhanced v1.4 (Signal Circuit); update those assets together and rerun tests when syncing the schema. `node --test tests/enhanced.test.mjs` runs isolated local tests on an ephemeral port. Full Express startup, a real browser and Windows integration must also be verified before release.
