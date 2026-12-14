# TaskPoints Storage Hardening — Main progress tracker

Started December 12, 2026 (ET). Scope: main only; preserve every existing feature, legitimate import/restore/reset behavior, player images, and historical records. Keep IndexedDB Primary off for the production user during hardening. No destructive operations against real user data; use disposable fixtures. Avoid adding routine full-state decoding on every interaction.

## Incident evidence (user reports, not independently acquired device logs)
- December 12, evening: Home displayed empty data. Emergency recovery scan at 21:54 ET showed zero major records in current rollback mirror and legacy IndexedDB; no rolling backups, native/Phase 4 candidate, or pending Phase 5B/habit journal surfaced. Emergency scan itself selects Off, so this does not prove the pre-incident storage mode.
- Pre-Gold-repair snapshot: Dec 9, 10:36 ET, 33,427 major records. Safety Vault latest: Dec 12, 16:30 ET, populated. Verified secondary displayed zero records with verification timestamp 21:18 ET. This is a timestamp for verification, not proof of when the data first disappeared.
- User restored their approximately 17:50 ET manual ZIP and reported that record counts and storage health looked good. Preserve that original ZIP and a new post-recovery export.
- Recovery scanner now includes hash/count-checked vault slots (1f152a1); regression test (e1066f0) passes. Root trigger remains unknown. No inference of browser eviction, explicit reset, quota failure, or deployment regression without evidence.

## Phase 1 — source audit and reproduction
Status: initial source audit complete; original trigger and fault reproduction open. Reviewed Main e1066f08a1fc212d6090099114e77f5f19485913.

| ID | Confirmed source behavior | Risk / next investigation |
| --- | --- | --- |
| SH-01 | phase2_reset_hook.js:8–25 mirrors absence of authoritative key as reset; :324–337 deferred physical removal does not itself require explicit reset intent. | Missing or failed replacement may be conflated with a deliberate reset. Trace all removal/clear/reset callers and prove fault with fixtures. |
| SH-02 | phase4_storage_coordinator.js:437–465,493 writes reset tombstone and clears shadow stores when authoritative raw is null. Existing design docs explicitly treat missing key as reset. | Propagates absence into a destructive secondary operation. Must coordinate with Phase 2 and preserve actual confirmed Reset All. |
| SH-03 | phase2_reset_hook.js:227–258 suspiciousReplacement returns early if previous raw is missing, candidate is >= half its length, or prior major count <50. | No durable baseline for absent prior raw; size is not a semantic integrity check. Develop cheap cached count/hash baseline and validate exceptional transitions. |
| SH-04 | phase5b_deferred_mirror.js:138–169,173–222 verifies byte/hash/count equality and journal currency. It reads latest in promotion transaction but does not compare candidate record counts to latest before overwrite. | Empty candidate can replace healthy latest and native copy. Add fail-closed semantic checks inside promotion, preserve prior healthy snapshots, consider authorized reset separately. |
| SH-05 | storage_health_phase5c.js:67–110, verified_secondary_recovery.html: scan, consider exact matching bytes/counts as verified even at zero major records. storage_health_ui.js:105–107 already flags zero current major records as unhealthy. | Distinguish readable, matching, semantically healthy, and recoverable. Avoid claiming entire Storage Health UI was green: its base current-save check is already negative for zero records. |
| SH-06 | mobile_boot_gate.js:138–218 has runtime-ready/timeout recovery notice, not evidence of durable historical-baseline validation in the reveal gate itself. | Trace all boot and native fast-path sources before adding startup gate; protect writes before reveal, not just hide UI. |
| SH-07 | phase2_reset_hook.js:383–413 vault accepts >=30 major records and rotates on interval, independent of main mirror; scanner initially omitted vault. | Vault preserved data in incident. Audit severe partial-loss rotation, durable baseline and verified backup age. Do not bypass vault or rotate healthy copies on rejected writes. |

### CI baseline
Compared filtered GitHub Actions failure names (not raw logs in conversation).
- Before recovery fix, 4084b40: Storage Data-Loss Guard full suite 1943 pass / 16 fail (run 48819059966); Greed Gold Economy 193 pass / 1 fail (run 48819059904).
- After recovery fix, e1066f0: full suite 1944 pass / 16 fail (run 49059174627); focused 193 pass / 1 fail (run 49059174594).
- All failure names identical before/after. New vault recovery regression passed. Not a green baseline. Existing failures include Home script version/boot, task creation journal, pending habit recovery, historical scoring and settings time-of-day. Treat storage-related failures as investigation evidence, not demonstrated cause. Require no additional failures and targeted green fault tests; work toward fully green baseline.

## Implementation sequence and gates
- [x] Immediate recovery: user reports successful manual restore; vault scanner gap addressed.
- [x] Phase 1A: targeted source audit, CI baseline, incident timeline and design risks.
- [ ] Phase 1B: enumerate all reset, remove, quota-replacement, import, boot and journal entry points; build deterministic repro of missing primary, empty secondary contamination and stale concurrent writes. Exact original initiating event may remain unknowable without contemporaneous device diagnostics.
- [ ] Phase 2A: secondary promotion must reject catastrophic loss relative to healthy latest or durable baseline atomically; preserve last healthy and candidate evidence; explicit new-install and confirmed reset policy. Tests: empty, severe partial, valid small deletion, import, reset, races, quota failure.
- [ ] Phase 2B: explicit one-shot reset authorization covering all reset surfaces; absent primary without confirmed reset becomes recovery incident, never shadow clear. Preserve journal and images; retain legitimate Reset All; document reset generation/tombstone semantics and migration.
- [ ] Phase 3: startup fail-closed barrier across Home and alternate write paths; protect actual persistence, recovery page and read-only diagnostic routes still reachable. Prevent stale tabs from bypassing recovery lock.
- [ ] Phase 4: truthful health reports and recovery UX; no 'healthy' or 'no recovery needed' when established history is missing. Display last healthy counts, timestamp, guard reason and mode. Respect new installs and explicit resets.
- [ ] Phase 5: adversarial tests (missing/empty, partial loss, interrupted writes, quota, IDB failure, stale tabs, corrupt backup, equal empty mirrors, restore/import, confirmed reset, journal replay, startup update); verify historical data and Gold integrity, compare baseline, target WebKit/iPhone.
- [ ] Phase 6: measure startup/save latency, storage overhead and real iPhone behavior without risking real records; use synthetic or copied data only. No per-click costly full scans; enforce semantic validation at durable commit boundaries.
- [ ] Phase 7: optional IndexedDB Primary requalification only after proof and user approval; Off remains default for this incident.

## Change discipline
Separate small commits and targeted regression tests. Check CI results, preserve existing features, no V2 changes, no live-data tests. Capture a compact incident diagnostic (reason, time, source, count deltas, mode, revision, hash, reset intent and journal status; no raw personal state). Do not claim root cause resolved until supported by reproduction or incident evidence. If a safety change requires removing a feature, obtain user approval first.

Next: Phase 1B with a focused entry-point map and reproducible tests, followed by Phase 2A once the safety contract is explicit.

## December 14 — consolidated storage, Gold and performance plan
Priority: storage safety first, then Gold metadata and transaction reconciliation, then cross-page consistency, then performance. The user's Dec 14 backup and performance trace are the evidence for this work; do not place personal backup contents in the repository.

- [x] First narrow Phase 2A change: reject zero-major-record secondary candidates before any IndexedDB open/write; prevent stale empty verification diagnostics from qualifying as current. Commit bcf3de7.
- [x] Secondary Storage Health and recovery preview distinguish matching empty copies from healthy copies. Commits ba7043b, 156d90a. Empty diagnostic copies remain downloadable; the preview does not offer empty restoration.
- [x] Add three regression tests (9097d2b): healthy secondary/native preservation, fresh empty candidate rejection, matching empty health warning. Syntax checked; CI confirmation pending.
- [ ] Phase 2A remaining: protect against severe partial loss relative to durable baseline; coordinate explicit reset/import authorization; cover races and recovery hold. Do not treat this first fix as complete storage hardening.
- [ ] Finish original storage Phase 1B / 2B / 3: missing-key and reset pathways, fail-closed startup, Gold initialization guard, rolling backup health, exact initiating event investigation.
- [ ] Gold repair: independently compare current/previous backup, retain all original and newer valid transactions, restore original launch metadata and interest setting, reconstruct settled identities and exclusions; verify suspected duplicate historical champion awards and theft/adjustment calculations. Preview and verify a minimal, idempotent repair of current state; do not import older backup or blindly recalculate.
- [ ] Gold consistency: shared ledger balance index for Home, Standings, Rankings and Ledger; preserve 75/25 Power Rankings weighting, season scope and historical statistics separately. Verify all player balances across surfaces.
- [ ] Performance: eliminate redundant state cloning and repeated full-state reads, starting with Rankings and shared Critical Tasks Island; use revision-scoped indexes and maintain defensive copies where necessary. Batch integrity maintenance, reduce avoidable compression, optimize Audit without removing checks, keep read-only vs repair actions explicit.
- [ ] Full regression and iPhone trace validation. Dec 14 trace baseline: 55 stalls, 305 clone events, 25.3 seconds cumulative clone time; ordinary touch latency up to ~2.26 seconds. Treat timing targets as goals, not promises.
- [ ] IndexedDB Primary remains Off until separately approved and requalified.

No actual user records modified by this round. The narrow zero-record rule may flag a new empty installation or deliberate empty reset as having no useful recovery copy; it does not block primary saves or Reset All. Explicit reset semantics and nonempty partial-loss classification remain open. Keep the user's manual exports.

### December 14 — Phase 2A: severe partial-loss secondary promotion guard
- [x] Semantic count protection at the existing IndexedDB promotion transaction, not compressed byte size (f1bf27e). A baseline of at least 100 major records losing at least half and 50 records, or a populated major collection losing at least 75% (minimum baseline: 100 completions/matchups/gameHistory, 30 tasks/habits, 10 players, 3 seasonHistory), blocks promotion. These conservative thresholds are an initial catastrophic-loss policy, not proof of general record integrity.
- [x] Check latest within promotion transaction; fall back to native record if latest is missing/empty. Rejected candidates remain in the temporary candidate slot (may be superseded by another candidate); latest and native are unchanged. No automatic requeue on this rejection; diagnostics include before/after counts and reason. No extra parse or hash on ordinary promotion; native fallback read only when necessary.
- [x] Regression additions b6b18c9, 42a1d63: larger-byte corrupted candidate, collection loss while total grows, valid small deletions/recovery, native-only backup. Syntax and seven classifier cases plus five direct mocked promotion transaction cases passed (loss, ordinary deletion, native-only fallback, first backup, stale primary). Full repository CI not yet confirmed. Previous round CI runs 49333594220 and 49333594134 concluded failure; no failure-name comparison available this round (avoid raw logs), so do not assume all failures are pre-existing.
- [ ] Remaining: explicit durable reset/import baseline authorization and safety-vault rotation guard, Gold ledger and identity-specific losses, gradual/cumulative loss, primary absence/write gating and startup recovery, browser transaction/concurrency validation. A deliberate large primary import or reset is not blocked by this new secondary guard; its replacement of an older healthy backup is conservatively withheld pending the explicit baseline policy. Do not describe this change as stopping primary data loss or covering every partial corruption.
- [ ] Next: enumerate actual reset/removal call paths and implement scoped explicit reset authorization, then missing primary fail-closed behavior and Gold initialization protection. Gold repair and performance stages remain pending. Keep Main only, IndexedDB Primary Off, and all manual backup exports.

