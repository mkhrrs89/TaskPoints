# V2 authority handoff — read-only V1 writer matrix

Updated: 2026-10-28 · V2 branch only · **NOT APPROVED FOR CUTOVER**

## Purpose and scope

This audit identifies eight **known, currently unfenced** V1 writer families and
44 **source-evidence anchors** across eight V1 runtime files. An anchor can be a
writer, fallback, lifecycle callback, journal compaction step or shared entry
point; **44 does not mean 44 independent or exhaustive writers**. The
classification is checked by
`tests/state_runtime_v2_writer_handoff_matrix_contract.test.js`, run in the
focused V2 contract CI stage. The preexisting broader sink scanner is retained.

A passing static scan cannot establish writer coverage: dynamic aliases,
indirect helpers, new page bundles, service workers, another window running
**older code**, browser process termination and external extensions are outside
its proof. Existing WAL wrapping and the isolated IndexedDB preview fence
**do not** fence every V1 path. `inspectAuthorityCutoverBarriers()` must keep
`all_legacy_writers_not_fenced`, `allLegacyWritersFenced:false`, and
`canPromote:false` until a separately verified production protocol exists.

## Known writer families (all remain unfenced)

| Runtime owner | Concrete live paths | Present V1 durability/recovery rule | Handoff prerequisite |
| --- | --- | --- | --- |
| **Core snapshot and Habit journal** — `scoring_core.js` | `safeReplaceTaskPointsStorage()` synchronous replacement; `writePendingHabitDelta()` primary journal plus separate event sidecar; `clearCompactedHabitDeltas()`; startup/idle Habit compaction; deferred `runPendingInteractiveRecompress()` on `pagehide`/visibility | Existing direct `setItem`, durable pre-paint Habit tap, verified journal cleanup, byte-identity check on deferred re-encoding | Preserve synchronous tap durability; include every journal and sidecar; transactional generation rejection; safely drain/abort background work |
| **Home** — `index.html` | `save()` and last-ditch/cached save; `resetAll()`; direct `tp_projects_v1` and Today view; Habit tap journal/fallback; Task completion journal; pending Habit compaction | Foreground journaling precedes paint; fallback and reset are independent paths | Prevent stale Home state and fallback resurrection; fence Task/Habit journals, direct keys, reset, and maintenance together |
| **Game/player editor** — `game.html` | `saveState()` via `TaskPointsCore.saveAppState`/`mergeAndSaveState`; scheduled matchup and roster changes; YOU/NPC rival and color edits; separate gallery columns, group-active, and sort preferences | Existing synchronous V1 snapshot save path and independent UI preference keys | Include game page and direct keys in writer admission, generation fencing, freshness checks and rollback; a Home-only fence is insufficient |
| **Today** — `today.html` | `saveApp()` snapshot and `saveTodayStore()` direct `TODAY_STORE_KEY` | Direct Today view can change independently of core snapshot | Preserve view data and current-day ordering across cross-tab migration |
| **Settings/import/reset** — `settings.html` | `saveValidatedSnapshot()` full import, direct `tp_projects_v1` import, reset/removal, manual compressed raw replacement and rollback, notes authority flags | User-confirmed destructive replacement and manual rescue/rollback | Independent rollback checkpoint, user-confirmation/recovery semantics, generation rotation, no bypass via direct-key import |
| **Notes** — `notes.html` | Direct `NOTES_STORAGE_KEY`; `saveAppState` or `writeTaskPointsStoredState()` fallback; notes authoritative/dirty flags | Notes are dual-stored, and dirty/authority markers control reconciliation | Treat content and flags as one logical unit; no silent loss of newer notes or dirty intent |
| **Emergency recovery** — `emergency_recovery.html` | Recovery hold and V2-mode-off flags, `safeReplaceTaskPointsStorage()`, phase journal quarantine/removal, Habit journal reset, verification | Recovery can intentionally replace the entire V1 source and keep hold active | Preserve emergency access and independent off-device rollback; never block rescue solely because V2 fence DB is unavailable |
| **Task journal/idle compaction** — `task_mutation_journal.js` | `journalMutation()` sync journal write and `journalTaskUpdates()` for one or all overdue Home tasks; `scheduleCompaction()` / `runWhenQuiet()` deferred work; `saveStateSnapshotWithTaskJournal()` wrapping; verified cleanup | Sync journal precedes UI feedback; read overlay and deferred compaction protect pending Task changes | Must cover journal+overlay, completion updates and deletes, generation checks, quiet/idle failures, and compaction retry |

## Main sync writer coverage expansion (October 28)

The October 28 Main sync brought player-rival and other Game page changes
into V2. The preexisting seven-family audit did not explicitly name
`game.html`, despite its `saveState()` calls and three independently stored
preference keys. The audit now pins six Game anchors and reports an eighth
**unfenced** V1 writer family. This is read-only evidence, **not** a Game
writer fence, a player-data migration or permission for V2 cutover.
Paused Game tabs and old deployed code remain unfenced. The cutover report
must still keep `canPromote:false` and `allLegacyWritersFenced:false`.

## Task-journal handoff preflight: explicit read-only blocker

The V2-only `inspectAuthorityCutoverBarriers()` now reads
`taskpoints_pending_task_mutations_v1` **twice**, surrounding the asynchronous
peer probe and full-origin storage inventory. It reports
`taskJournal.reason` as `absent`, `empty`, `pending`, or `malformed`,
and reports separate Task, completion-upsert, and completion-delete counts.
Any pending record adds `task_mutation_journal_pending`; malformed rows or
schema add `task_mutation_journal_malformed`. Denied reads continue to refuse
the entire inspection. `checks.taskJournalEmpty` is true only for an absent
or structurally valid empty journal; it **does not** grant a cutover.

The raw journal bytes are compared in the observation window, but are not
returned to callers. A Tab A/Tab B regression uses the actual synchronous
`TaskPointsCore.journalTaskMutation()` write during the peer probe; the
inspection must reject its stale preflight and leave the journal intact.
Another test confirms malformed journal evidence is not silently normalized
into an empty handoff. These tests never flush, compact, delete, restore, or
migrate Task journal records.

**Still unsafe for authority:** A read-only check is not transactional
admission. An old tab can write immediately after the second read, and a
Task journal can change and change back between reads. This preflight must
remain diagnostic until all synchronous Task entry points and deferred
compaction participate in a verified generation-fenced protocol, without
weakening the current durable-before-paint experience.

## Real Task journal compaction and stale-tab rehearsal

The next V2-only browser safety cases exercise the **existing production V1
Task journal implementation**, without changing its code or admitting writers
to the preview fencing protocol:

- A real `journalTaskMutation()` persists a Task patch plus a completion
  upsert. A real `flushPendingTaskMutations()` then writes the canonical
  snapshot, verifies both rows, and removes the covered journal records.
  The read-only cutover inspector reports an empty/absent Task journal, but
  still reports `canPromote:false`.
- An injected `QuotaExceededError` on the real `taskpoints_v1` replacement
  must cause compaction to fail safely, retaining the pending Task journal and
  the previous snapshot bytes. The inspector must continue showing its
  `task_mutation_journal_pending` blocker.
- In a two-tab rehearsal, a newer Task edit is journaled and compacted by
  one tab, then an older tab tries to save its stale Task state. The existing
  newer-persisted-Task-row protection must prevent reverting that row, while
  the still-unfenced old tab keeps the authority gate closed.

The cutover inspector therefore also reports
`checks.taskJournalCompactionHandoffValidated:false` and the independent
hard blocker `task_journal_compaction_handoff_not_validated`, **including
when the Task journal is empty after verified compaction**. A drain does not
constitute proof that an old tab or idle callback cannot write again.
Cross-tab browser tests are not equivalent to killing an installed iOS PWA.
This incremental audit changes no V1 save timing, journals, recovery
procedures, or writable storage.

## Task completion replay and cleanup interleavings (V2 safety regressions)

The V2 browser suite now exercises the existing **synchronous V1** Task journal's
completion-delete overlay against a stale full-state save. An older tab
captures an entry, a second tab writes a durable `completionDeleteId`, and
the first attempts a stale `saveStateSnapshot()`. The journal wrapper must
apply the delete before persistence so an old completion cannot resurrect
while the delete is pending. The cutover inspector still refuses promotion.

A separate controlled reentrant interruption tests **the cleanup boundary**:
the first completion upsert is saved to the V1 snapshot, then an updated
same-ID completion arrives before the journal clears verified entries.
`clearVerifiedSnapshot()` must retain the newer row rather than deleting
it based solely on ID. A subsequent explicit flush must persist the new
completion exactly once, with the final journal empty. This models a
mutation interleaving during one JS call stack; it **does not simulate a
simultaneously executing process or guarantee cross-tab atomicity**.

Both regressions exercise real V1 journal functions inside disposable
localhost browser fixtures, without switching V2 primary storage or
changing TaskPoints' live save code. Unfenced paused legacy tabs,
destructive imports, after-compaction stale deletes, physical Safari/PWA
lifecycle and independent rollback are still blockers.

## V2-branch Task completion tombstone protection (October 28)

An expanded synthetic browser regression exposed a real edge in the V1
snapshot writer: an **explicit pending Task completion deletion** could leave
the candidate `completions` array empty, and the protective
`preserveStickyFieldsBeforeSave()` logic would mistakenly replace it
with previously stored nonempty completions. A stale full-state save could
therefore resurrect the journaled deletion.

The V2 branch now passes a narrowly scoped
`pendingTaskCompletionDeleteIds` option **only when the existing V1 Task
journal actually holds deletion IDs**. The core's ordinary sticky-array guard
honors those specific tombstones while merging other, newly persisted
completion records from another tab. It never sets
`allowDestructiveOverwrite:true` or blanket
`replaceCompletions:true` to work around the issue, because either would
risk deleting unrelated history. Without actual Task tombstones, the normal
nonempty-completions protection is unchanged.

Browser regressions verify three separate outcomes: a pending delete beats
an old snapshot even when it is the **last remaining completion**; an
unrelated newer completion from another tab survives alongside the
tombstone; and an ordinary full-state save **without** Task tombstones
cannot wipe a nonempty completion array. The interrupted cleanup tests
still cover same-ID upserts and idempotent retry.

These are limited **V2-branch safeguards**, not Main changes and not
proof of complete multi-tab authority fencing. After compaction drains,
an old tab that never participated can still write a stale completion;
the cutover diagnostic continues reporting
`task_journal_compaction_handoff_not_validated`, and V1 remains primary.

## Writer ordering and race classes to solve

1. **Immediate user action:** Task and Habit taps must remain durable before
   visual acknowledgement. Converting a journal `setItem` into an awaited
   IndexedDB write without redesign would break current synchronous semantics.
2. **Deferred maintenance:** A compaction/recompression callback may have
   captured earlier state and can awaken after another tab, restore, or
   generation change. Snapshot byte identity helps but cannot establish a
   cross-store atomic boundary with journals, sidecars or direct keys.
3. **Destructive replacement:** Main reset, Settings full import/raw rescue,
   and emergency restore use different entry points and authority flags.
   They cannot be treated as ordinary V2 mutations or omitted from rollback.
4. **Split-key writes:** Notes flags/content, Projects, Today view, Task
   journal, Habit primary journal, independent Habit sidecars and the main
   snapshot can be durable at different instants. A green snapshot-only
   parity check is insufficient.
5. **Old or unresponsive tabs:** The preview Web Lock and IDB epoch only stop
   willing participants. A suspended tab from an older deployment can
   resume and write V1 without ever consulting those protocols.

## Proposed production integration order — NOT an authorization

1. Inventory/assign owners for **every** V1 write entry point, including
   indirect aliases, nonpilot keys, startup/idle callbacks and recovery.
   Maintain full read-only source evidence and compare Main before each sync.
2. Design a same-generation transactional record that includes the *actual*
   authoritative mutation and a durable idempotent acknowledgement. Preserve
   the current user-facing synchronous durability guarantee or provide an
   explicitly proven equivalent before changing any live save behavior.
3. Implement explicit writer admission/fencing across **all** participating
   paths, with controlled drain, conservative refusal on unknown state,
   generation change, paused old tabs and interrupted background tasks.
   Evidence from only responsive current-version tabs must not clear the
   unfenced-old-tab blocker.
4. Prove restore-before/restore-after crashes, complete Task/Habit journal
   replay, Notes/Projects/Today consistency, blocked and failed IndexedDB,
   storage quota behavior, and independent **off-device** rollback.
5. Validate on physical iPhone Safari and installed PWA through suspend,
   kill, offline, multi-tab, restore and retry. Only then separately review
   whether a limited collection cutover is possible.

## CI policy

The source-evidence matrix requires that each known anchor still exists,
has one of the eight documented owners, and names an admission/rollback
requirement. It also requires the runtime's cutover report to stay
non-promotable and explicitly list every family. It intentionally does
**not** grant writer-fenced status, enumerate all dynamic writes, or require
rewriting existing V1 functions. If a Main sync moves or adds a write path,
update this matrix only after reviewing the new behavior; **never delete a
live writer, a safeguard, or its test just to satisfy the audit**.

No files from production `main` are modified by this document or test.

## Latest preview-only writer marker and old-tab safety evidence (October 29)

The isolated IndexedDB writer-marker rehearsal now checks an additional
invariant when a caller inspects or retries the **last committed marker**:
if the aggregate control record still names that marker but its individual
row has disappeared, the result is `fence_writer_marker_missing`, never
`preview_writer_marker_absent` or a second successful write. The control
writer count and any surviving evidence remain untouched. This avoids a
false "never committed" conclusion after marker loss. It remains a
preview protocol, **not** production mutation durability. It does not
perform exhaustive integrity scanning of earlier marker history.

A new Chromium/WebKit regression also freezes the preview IDB writer epoch,
then makes a real same-origin `taskpoints_v1` snapshot write from a
nonparticipating legacy-only page with **no V2 runtime installed**.
Cooperating preview writer attempts remain denied, while the legacy write
survives reload; the cutover report continues to block promotion. The
browser harness explicitly waits for cross-tab storage visibility rather
than treating the legacy tab's completed `setItem()` as an immediate
synchronization barrier. This demonstrates that the IDB rehearsal is not
protection against existing/paused V1 tabs.

No existing TaskPoints feature, V1 writer, backup or recovery mechanism
has been removed or switched to V2 primary authority.

## Nonpilot direct-storage writer proof after a preview freeze (October 29)

A browser regression now uses an old-tab fixture without any V2 runtime
installed to write five separate existing-family V1 keys *after* a preview
IndexedDB fence is frozen: Notes content, Notes dirty/authoritative flags,
Projects data and Today view data. It waits for other-tab visibility in
WebKit, verifies an experimental cooperating writer remains frozen, verifies
the V1 snapshot is unchanged, and checks that the independent values
survive reload with `legacy_only` authority. The cutover inspector
must continue refusing promotion.

These writes are intentional evidence of **missing production fencing**,
not a test of actual Notes or Today UI event handlers, and not a migration
of these keys to V2. No old writer has been disabled or re-routed.

## Atomic preview writer-marker inventory check before freeze (October 29)

A new preview-only `rehearsePreviewDurableWriterFence('audit')` action
reads every synthetic writer marker within one IndexedDB read-only
transaction. It compares the exact count against the durable control
counter, validates each marker ID, generation, epoch and optional SHA-256
fingerprint, and confirms the control's last-written marker still exists.
Any absent older marker, stray record, contradictory counter, or malformed
marker refuses with `fence_writer_inventory_inconsistent`. The audit is
read-only, returns no mutation payload, never repairs or removes evidence,
and cannot grant V2 authority.

Experimental `freeze` now runs this same inventory validation inside
its own readwrite transaction **before** advancing the preview epoch.
Cooperating marker writes serialize against that transaction. Chromium and
WebKit regressions remove an earlier marker while keeping the latest marker
and counter intact, and separately corrupt an older fingerprint without
changing the count. Both must block freeze and remain nonpromotable; the
older missing-marker case also persists through reload. Existing 'read',
writer, and marker inspection behavior remains available.

This validates only the isolated synthetic IndexedDB preview records.
It does **not** fence old V1 tabs, prevent localStorage writes, protect a
real TaskPoints mutation or establish a production-safe cutover.

## Preview synthetic payload + durable acknowledgement (October 29)

The isolated IndexedDB writer rehearsal now optionally accepts a small,
strictly validated `syntheticMutation` with a collection, entity ID,
`put`/`delete` operation and optional JSON value. Only the five fixture
collection names (Habits, Tasks, Notes, Projects and Today) are permitted.
Canonical JSON is SHA-256 hashed before opening the IndexedDB transaction,
so no asynchronous crypto operation can let a readwrite transaction expire.
A caller-supplied mismatching fingerprint is rejected before any writes.

The existing preview writer places that canonical payload *inside the
immutable writer-marker record*, in the very same IndexedDB transaction as
its idempotency marker and aggregate writer counter. A retry must present
the identical payload and derived hash, or fail closed without changing
the writer count. Read-only inspection with the expected payload verifies
identity after a reload. The full inventory audit validates the canonical
payload shape and fingerprint format before allowing a preview freeze.

Synthetic tests use two browser tabs, typed payload replacement, wrong hash,
reload and the existing read-only audit. Marker-only preview writers and
all real V1 entry points retain their previous behavior. This establishes
an experimental atomic **payload + acknowledgement** building block only:
it neither writes a real TaskPoints mutation nor replaces sync V1 journaling,
and does not prove the absence of noncooperating old tabs or allow promotion.

### Synthetic payload transaction rollback and evidence tampering

Additional Chromium/WebKit regressions now force an IDB
`QuotaExceededError` on the aggregate writer count **after** the typed
synthetic marker/payload put has been queued. The transaction must abort
both puts, leave no acknowledged payload, then allow a clean, idempotent
retry with the same synthetic identity. Reload verifies that the later
successful mutation remains inspectable without touching V1 storage.

Another regression corrupts the stored synthetic JSON while leaving
the writer count intact. The typed marker inspector and full inventory
audit must refuse that record, and the preview freeze must stay
uncommitted with the forensic evidence preserved. SHA-256 proof for
original caller-supplied bytes is enforced by typed inspection; the
preview inventory scan verifies canonical stored JSON shape and hash
*format*, not a cryptographic recomputation for every historical row.
This limitation is documented rather than treated as a production gate.

## Atomic materialized preview entity writes (October 29)

The isolated test-only writer prototype now stores **three** record classes
atomically in its *existing* IndexedDB control store: the canonical synthetic
entity's newest put/delete operation, an immutable writer marker containing
the mutation identity, and the epoch/counter acknowledgement. No database
schema upgrade, production V1 write, or application mutation routing changed.
Deletes are explicit tombstone rows, not destructive removals.

A new preview `inspect_entity` read-only action requires a collection
(Habits, Tasks, Notes, Projects or Today) and entity ID and first scans the
entire isolated marker/entity inventory in a single readonly transaction.
The audit compares every entity against its **highest-sequence** committed
marker and verifies generation, marker identity, epoch, digest and canonical
payload equality. Missing materialized rows, unexpected orphan entities,
and marker/entity disagreement fail closed. A replaced entity can be
observed through its latest materialized row while earlier immutable
markers remain available as historical evidence.

Synthetic writers perform the same inventory verification inside their
single readwrite transaction *before* adding the next entity, marker and
counter; thus a cooperating writer cannot modify already-corrupted
preview evidence. Typed marker inspection and replay require this audit
as well. No promises are made about legacy tabs or the actual V2 mirror
collections, and no V1 saving semantics change.

### Materialized entity browser regressions

Chromium and WebKit now exercise real isolated preview entity data: a
two-tab sequence of Task put, correction, and explicit delete tombstone;
two simultaneous Notes edits with deterministic IndexedDB serial ordering
and idempotent retries; and an induced missing Projects materialized row
while the immutable marker remains intact. Audit, read-only inspection,
typed replay, freeze, and reload each verify the intended state. In the
missing-row case, preview replay and freeze must refuse to repair the
ambiguous record. All application V1 bytes remain untouched.

## Bounded synthetic multi-record logical actions (October 30)

The isolated, test-only IndexedDB preview writer now accepts
`syntheticMutations`: 1–8 **different entity targets** in one logical
action. It rejects duplicate targets, invalid records, oversized batches
and conflicting single/batch payloads before any write. A canonical
SHA-256 digest binds the entire ordered batch outside the transaction.

In one IndexedDB readwrite transaction the prototype materializes every
entity, saves one immutable full-batch intent, and increments the writer
counter **once**. The existing marker-only and single-entity callers are
retained. The inventory audit recomputes the latest materialized record
from each historical single or batch intent; any missing/changed entity
blocks inspection, replay and freeze. Typed batch replay must match every
record, not just a marker ID. Synthetic completions are permitted to
rehearse the multi-record Task + completion use case.

This is not a production writer handoff, real V1 journal replacement,
or an authorization to activate V2 storage. All eight unfenced V1 writer
families and independent rollback requirements remain unchanged.

### Detached validated payload before asynchronous hashing

A browser regression exercises a subtle race in both single-record and
multi-record preview calls: the caller changes the original JavaScript
payload object *after* invoking the writer but while its SHA-256 digest
is pending. The validated canonical object is now parsed into a detached
snapshot **before** the digest awaits. The eventual materialized entity
rows, marker contents and digest all represent the same pre-mutation
intent, and a retry using that original intent remains idempotent.
This also avoids an otherwise permanently inconsistent preview ledger.
No live V1 storage flow is affected.

### Historical marker ordering fix (October 30)

Both Chromium and WebKit identified a real preview-recovery bug:
IndexedDB `getAll()` returns records sorted by their *string keys*, but
the inventory audit originally assumed marker enumeration was in commit
order. After a correction, a newer marker could sort alphabetically before
an older one, yielding a false `fence_writer_inventory_inconsistent`
without actual corruption. The audit now reconstructs each current
materialized entity using the **highest committed synthetic sequence**,
independently of marker ID order. It also refuses duplicate sequence
numbers across different immutable synthetic writer markers; legitimate
batch entities share one marker/sequence. Existing historical markers and
tombstones remain untouched. The existing browser correction and
simultaneous-writer scenarios provide real-engine coverage of this edge.


### Historical payload digest preflight (November 1)

The isolated preview writer's inventory scan previously checked that
historical synthetic mutation JSON was canonical, that its SHA-256
fingerprint *looked* valid, and that the latest materialized row matched
the marker's JSON. It did not recompute SHA-256 for **every** historical
payload. A structurally valid rewrite of both an old marker and its
materialized row, without updating their fingerprint, could therefore
escape the structural check.

All preview audit, typed inspection, writer/replay and freeze operations
now first capture a short read-only IndexedDB snapshot of historical
synthetic marker payloads. The snapshot is hashed via WebCrypto **after
the transaction has completed**, never while a transaction is active.
The subsequent inventory scan compares those exact marker bytes and
recomputed digests within the same IndexedDB transaction used for its
normal operation. A concurrent synthetic writer, revision of existing
payload evidence, missing fingerprint or mismatched digest makes the
scan refuse rather than assuming the preflight is still current. If a
cooperating writer *adds* a marker between the snapshot and transaction,
the preview rehashes the full inventory and retries at most three times
(four total attempts). It never accepts an unverified digest, and a
substitution at an unchanged counter is not retryable. Exhausted retries
refuse without changing the state. The freeze decision still shares its
final audit and fence update in one readwrite transaction.

Real-browser regression coverage rewrites a valid-looking historical
Task payload *and* its materialized row while retaining the original
fingerprint. Audit, inspection, replay and freeze must all refuse;
reload must retain the tampered evidence without repairing it, and the
real V1 storage must be unchanged. Ordinary clean records still pass
the audit. Existing structural checks and the earlier reverse-lexical
sequence regression remain in place.

This is **accidental-corruption consistency checking**, not a secure
authentication mechanism: a malicious actor able to rewrite all
IndexedDB records could also recompute an unkeyed SHA-256 hash. It
does not fence old V1 tabs, make the synthetic rehearsal a production
writer, or authorize V2 cutover. The extra scans are confined to the
isolated dark-preview rehearsal; they are not a proposed foreground
production mutation path.


### Full-ledger marker inspection (November 1)

The read-only `inspect_marker` recovery probe previously enforced the full
inventory and historical digest check **only** when the caller supplied a
typed synthetic mutation. A marker-only query (or a query for an absent
marker) could claim `present`/`absent` even though another older marker had
disappeared, or an older typed intent had been altered. The separate
`audit` and `freeze` paths still refused, but the direct inspection result
could mislead callers trying to resolve an uncertain commit.

All `inspect_marker` outcomes that would otherwise be `present` or
`absent` now pass the same complete historical inventory and SHA-256
verification used for freeze. Successful lookups explicitly report
`inventoryVerified:true` and `historicalPayloadDigestsVerified:true`.
Missing-last-marker and malformed-control refusals remain their existing
fail-closed results. A structurally valid latest marker cannot hide
missing or cryptographically inconsistent earlier evidence, whether the
caller supplies a typed payload, a marker-only fingerprint, or no payload.

The Chromium/WebKit regression first verifies an ordinary marker-only
lookup, then corrupts a previous typed marker's persisted hash without
altering the latest marker. Lookups for the latest, the corrupted marker,
and a never-committed marker must all refuse with
`fence_writer_inventory_inconsistent`, including after reload. No
inspection writes repairs, clears evidence, changes V1, or grants authority.
This is a stricter diagnostic of the preview rehearsal, not production
fencing of older V1 tabs.

### Marker-only writer/retry inventory enforcement (November 1)

Although full-ledger audit was already enforced for typed synthetic writer
replays and commits, marker-only preview writers still bypassed that audit.
Because the durable counter advances for both marker types, a marker-only
writer could previously append an acknowledgement after an older typed
mutation had been corrupted, and a marker-only retry could report a
successful idempotent replay while the ledger was inconsistent.

**Both preview paths now require `inspectAllWriterMarkers()` before
acknowledging a new marker or an existing-marker retry.** The audit checks
the complete historical marker/entity inventory, and verifies stored
SHA-256 payload fingerprints through the already introduced bounded
two-pass digest proof. Inventory validation and any new writer-marker,
materialized entity and counter writes remain in one IndexedDB readwrite
transaction. No async hashing occurs inside a live transaction.

A Chromium/WebKit regression commits one typed synthetic note mutation and
one marker-only acknowledgement, confirms clean replay, corrupts the older
typed marker fingerprint, then confirms marker-only replay, a fresh
marker-only write, freeze and audit all fail closed. It also checks that
the writer count, last marker, V1 snapshot and legacy read authority are
unchanged and that refusal persists across reload.

The added scans are intentionally preview-only and are **not** an
endorsement of full-history scanning on the future production mutation
hot path. Nonparticipating old V1 tabs remain unfenced, and the authority
cutover must still refuse. No protection has been removed.

### Marker-only concurrency proof and preflight substitution guard (November 1)

The historical SHA-256 proof is obtained outside IndexedDB transactions.
A concurrent cooperating marker-only acknowledgement can therefore commit
after an audit's preflight snapshot but before its verification transaction.
Earlier bounded retry logic only recognized newly added **typed** markers;
a valid marker-only interleaving could incorrectly fail with
`fence_writer_inventory_inconsistent` despite an intact ledger.

The preflight now records the canonical bytes of **every** historical
marker, whether typed or marker-only. The verification transaction permits
a bounded digest refresh when new marker IDs increase the committed
counter consistently **and every older marker is still byte-identical**.
Adding marker-only and typed intents now follows the same retry path.
Removing or rewriting an existing marker, even alongside a new marker and
a counter increment, cannot be treated as a legitimate stale snapshot.
The final inventory check also requires all preflight marker IDs to remain
present and unchanged. New marker payloads are checked on the refreshed
preflight, never trusted based on the counter alone.

Browser regressions explicitly pause an older marker's WebCrypto digest
between the read-only and verification transactions. A second tab commits
a marker-only acknowledgement and the first write must safely retry,
preserving both markers. A separate fixture mutates a preexisting
marker-only fingerprint while incrementing the control and adding a new
marker; the paused operation must refuse rather than rehash the altered
history into an apparent success.

Marker-only fingerprints are still *caller assertions*, not independently
authenticated payload digests. These checks establish snapshot
consistency during preview operations; they do not prove that a
preexisting marker-only assertion could never have been tampered with.
This is diagnostic hardening, not a production migration or a fence
against nonparticipating V1 pages. The legacy storage remains primary.

### Preview marker commit-sequence evidence (November 1)

The preview control record already stores a writer count and the identifier
of its last writer. Earlier typed synthetic intents also store a
`syntheticSequence`, but marker-only acknowledgements historically stored
**no commit sequence**. Thus an otherwise intact marker inventory could
misleadingly accept a control record whose last-writer identifier had been
repointed to an older marker. The next recovery lookup could trust a false
latest-commit pointer.

New preview marker rows now include a durable `writerSequence` equal to
the incremented writer counter, alongside the existing typed
`syntheticSequence` when appropriate. The full inventory audit checks
positive, bounded, distinct known sequences, agreement between a typed
marker's two sequence fields, and that the control's last writer actually
owns the newest known sequence. Typed old-format markers remain verified
using their original `syntheticSequence`.

Older marker-only rows without `writerSequence` are retained as readable
legacy preview evidence. They are never silently backfilled or modified.
If a newer numbered marker exists, however, the control cannot point to
an earlier unsequenced marker and pass the audit. A history consisting
entirely of old unnumbered marker-only rows cannot be retroactively
proven to be in precise commit order; this remains an explicit limitation
rather than manufactured proof.

Chromium/WebKit tests first verify numbered typed and marker-only
acknowledgements, emulate one historical sequence-less marker, then
corrupt only the control's last-writer pointer while leaving the three
markers and writer count intact. Audit, inspection, replay, fresh writes
and freeze must refuse before mutation, including after reload. A second
regression refuses duplicated writer sequences. The original V1 snapshot
and legacy authority remain unchanged. This protocol remains synthetic
and preview-only: older V1 application tabs are not fenced or migrated.

### Dormant legacy-writer exclusion remains unproven (November 2)

The read-only authority-cutover report and preview peer handshake now
explicitly publish `silentLegacyWriterExclusionVerified:false` and
`productionWriterAdmissionComplete:false`. The cutover report also
publishes `legacyWriterQuietWindowProven:false` and keeps the hard
`silent_or_suspended_legacy_writers_not_excluded` blocker even if the
entire localStorage inventory is unchanged across two observations,
the Habit pilot is consistent, and every observed V2 peer responds.

These are deliberately negative safety facts, not an attempt to discover
or disable old tabs. A BroadcastChannel handshake can only enumerate
responding V2 participants; unresponsive, suspended and pre-V2 pages
remain invisible. The legacy V1 writers do not share a mandatory writer
admission lease. Passing a static writer evidence matrix or the isolated
IndexedDB preview fence cannot fill that gap.

A real Chromium/WebKit fixture opens a same-origin **legacy-only page**
with no V2 runtime loaded, obtains two unchanged full-origin cutover
audits and a preview peer observation, then resumes that old page to
write an actual `taskpoints_v1` snapshot and independent `tp_projects_v1`
data. The receiving V2 tab must observe both durable changes, keep V1
authority, continue reporting old-tab exclusion as unproven and preserve
the updated data after reload. No code is added to the live V1 writer
path; this test demonstrates why snapshot quiescence is not fencing.

This evidence does not simulate an actual iOS PWA process kill or prove
the safety of a future handoff. Production multi-context writer admission,
physical Safari lifecycle validation and off-device rollback remain
non-negotiable blockers. V2 stays preview-only.

### Full-origin exclusive-lock rehearsal inventory (November 2)

The preview-only `rehearseExclusiveWriterLease()` previously hashed
`captureLegacyNamespace()`, which intentionally includes just
`taskpoints_*` keys for its established recovery-checkpoint format.
That was insufficient for an exclusive handoff diagnostic: a paused
pre-V2 page can independently modify `tp_projects_v1`, Game preferences
or other same-origin keys without changing the Habit pilot or V2 revision.
The Web Lock does not exclude these noncooperating legacy writers.

The exclusive *rehearsal only* now hashes the complete sorted origin
`localStorage` inventory returned by the separate strict read-only
`captureReadOnlyFullStorageInventory()` helper, before acquiring the
exclusive Web Lock and while holding it. Following its awaited SHA-256
it synchronously rescans the full origin, detecting visible changes
during the digest window. The existing key-filtered recovery capture
and checkpoint format are deliberately unchanged. The actual V1 writes,
journals, compaction, rescue, and cutover policy are also unchanged.

Chromium/WebKit regressions open a page with **no V2 runtime** and write
the real independent `tp_projects_v1` key during (1) the initial hash
preflight and (2) the in-lock hash. The rehearsal must refuse either
interleaving, keep the original `taskpoints_v1` unchanged, and preserve
the independent Projects write under legacy-only authority.

Even this broader observation cannot exclude a dormant legacy writer
that wakes after the final check, or a value that changes and reverts
between observations. It is therefore **not** a production writer
admission fence and never sets `canPromote:true`. Production cutover
still requires an approved strategy for unfenced old tabs.

### Main Work Score fast-path admission boundary (November 2)

After the one-way Main -> V2 sync, Main's `work_entry_fast_path.js`
introduced an additional entry-point owner for Work, Sleep, Calories
and Mood completions. The fast path intercepts a synchronous Home
`save()` call, stores changed completion rows through the **V1 Task
mutation journal** (`core.journalTaskMutation`) and, when that fails or
cannot confirm a Work edit, can perform a **full snapshot fallback**
through `global.save` and a pending SCWM flush.

The original V2 writer evidence inventory recorded the journal sink
(`task_mutation_journal.js`) and Home save functions, but it did not
identify this new wrapper as a separate *admission entry point*.
Future cutover fencing of only the underlying journal function would
not by itself prove all Work and related editor fallback behavior has
correct generation, epoch, idempotency and multi-context semantics.

The V2-only reader/report now lists a ninth known unfenced writer family,
`work_entry_fast_path_and_editor_fallback`, with additional permanent
`work_entry_multirecord_admission_not_validated` blocker and explicit
`workEntryAtomicAdmissionVerified:false` and
`workEntryFallbackPathFenced:false` checks. This does not wrap, replace,
slow or change any real Work or SCWM save behavior. The source-evidence
contract pins real journal, fallback and flush paths. Chromium and WebKit
verify an actual **synthetic Work completion** persisted by the current
V1 Task journal, including verified compaction, reload and persistent
refusal to promote V2 after that journal becomes empty.

**Remaining proof obligation:** atomically capture the logical Work
action across all changed completion rows, and show that journal failure
fallback, direct legacy full saves, stale tabs, immediate-kill recovery
and post-restore generations cannot acknowledge a newer V2 commit from
an incomplete or replayed edit. Multiple per-row `journalRows` calls
are not themselves one IndexedDB transaction. Existing V1 journaling
and recovery safeguards remain authoritative, and nothing here changes
Main or allows a V2 cutover.

### Two-row Work-like logical mutation rehearsal (November 2)

A further Chromium/WebKit test takes two synthetic SCWM-style completion
changes (a Work Score plus a Sleep Score), records them under **one**
`syntheticMutations` marker in the isolated preview IndexedDB ledger,
and proves that a single immutable intent materializes both rows with
one durable sequence number. The same batch replay is idempotent; a
changed second row under the same marker is refused. Both rows survive
reload, and the read-only cutover report still blocks actual Work
writer promotion. This connects the existing generic atomic-batch
prototype to a concrete Main-origin workflow requirement without
routing live `work_entry_fast_path.js` through V2.

Passing this test is **not** proof of an atomic real Work action:
the live Work entry adapter still uses the V1 journal/fallback, with
possible multiple synchronous per-row journal appends. Real writer
admission, cross-tab fencing, immediate-kill replay, fallback/rollback
and off-device recovery remain required before cutover.

### V2-branch atomic V1 Work completion journal (November 2)

V2 now contains a **real implementation change**, in addition to the
synthetic preview batch rehearsal. `task_mutation_journal.js` exposes
`TaskPointsCore.journalTaskCompletionBatch(rows)` as an additive API
which validates a nonempty, bounded (up to 64), unique-ID completion
batch and folds every new row into one pending Task-journal record
**before exactly one synchronous localStorage `setItem`**. This keeps
the established V1 Task-journal storage schema, overlay, verified
compaction, retention of other pending rows and recovery protections.
The existing `journalTaskMutation` API remains supported unchanged.

`work_entry_fast_path.js` now uses that batch method when available;
for older hosts without it, its existing per-row adapter remains intact.
A failed batch goes directly to the preexisting confirmed full-save
fallback; it never performs a partial per-row retry after a quota or
validation failure. This avoids acknowledgements of only the first of
several changed Work/Sleep/Calories/Mood completion rows when the process
is interrupted between multiple synchronous journal calls. The batch
write itself is one synchronous storage operation, so a normal quota
failure preserves the prior journal bytes. Changed-row counter updates
occur only after a successful journal acknowledgement.

Unit and real-browser regressions cover one-write multi-row journaling,
duplicate/invalid input rejection, quota-denied batch preservation,
pending-row visibility after reload before compaction, verified
compaction to V1, fallback behavior and older host compatibility.

**This does not imply production V2 writer authority.** The batch is
still a V1 localStorage journal, not a V2 IndexedDB mutation. Other
tabs can still race read/modify/write of the Task journal because
they do not hold a mandatory same-origin writer admission lease.
Recovery/reset generation handling and the irreversible V2 cutover
remain explicitly blocked. `workEntryAtomicAdmissionVerified` and
`workEntryFallbackPathFenced` stay `false`, with the permanent
`work_entry_multirecord_admission_not_validated` blocker. Existing
journal, full save, rescue and emergency restore features are intact.


### Full-origin prewrite admission rehearsal for actual Task journal (November 2)

V2's explicit preview-only `exercisePreviewSerializedSnapshotLease()`
already offers in-lock freshness guards for the V1 snapshot, Task and Habit
journals, and Habit sidecars. None of these guards individually notices a
legacy-only tab directly writing `tp_projects_v1`, Today data, Notes or other
independent localStorage preferences.

The **additive** `assertPreviewFullOriginInventoryUnchanged(expectedSerialized)`
guard compares a caller's exact, sorted full-origin localStorage token with a
fresh synchronous inventory while its explicit exclusive Web Lock callback
is active. It fails closed if the callback is no longer active, the V2
generation changes, the expected token is missing, enumeration is denied,
or any observed key/value differs. The prior guards and their API remain
available without alteration.

Chromium/WebKit browser regressions now use a *real* V1 Task completion journal
mutation, not merely a synthetic IDB marker: a paused preview writer holds
the exclusive cooperative lock, an older legacy-only page changes
`tp_projects_v1` without changing `taskpoints_v1`, and the resumed writer
must reject its stale token **before** appending the Task journal row.
The independent Projects change remains intact. After refreshing the
source token, an explicit guarded callback can append a real, immediately
readable Task-journal row while preserving V1 authority. Regression
contracts pin the guard and its fail-closed outcomes.

This is **not** an application-wide production writer admission protocol:
the real Task journal does not automatically call the preview lease, and
a non-cooperating old tab is still free to write before or after the
last inventory check. The full-origin token can also encounter an ABA
change between observations. The new check does not move the Task journal
to IndexedDB or alter foreground save behavior. Accordingly
`productionWritersFenced:false`, `allLegacyWritersFenced:false`,
`canPromote:false` and the nine-family handoff blockers remain intact.


### Mandatory preview admission adapter for real Task completion batches (November 2)

The previous `exercisePreviewSerializedSnapshotLease()` guard is voluntary:
an explicit callback can choose to skip its prewrite guard. This is
inadequate as an admission boundary even for a participating writer.

V2 therefore adds `rehearsePreviewAdmittedTaskCompletionBatch(rows, token)`
as an **explicit localhost/branch-preview-only** entry point. It validates
and freezes an entire 1–64 row completion action before awaiting a lock.
It then acquires the same exclusive cooperative writer lock, checks the
dark mode/session epoch/reset generation, compares a supplied, exact
*full-origin* localStorage inventory, checks V1 Task journal writability,
and calls the existing **real, synchronous and atomic**
`TaskPointsCore.journalTaskCompletionBatch()` *itself*. No caller-provided
callback can omit the prewrite check. An immediate durable journal readback
must contain every exact changed row before the adapter returns
`confirmedDurable:true`. The original V1 snapshot is never directly
rewritten by this adapter.

Browser regression exercises an independent legacy-only tab writing
`tp_projects_v1` while another tab holds an earlier source token.
The stale action refuses without appending any journal row. After taking
a fresh token, a two-completion Work/Sleep-like action commits through
one synchronous journal `setItem`, and both rows are visible through
the existing V1 overlay. Reusing the already-consumed token refuses.
Duplicate/invalid completion batches are refused. A synthetic quota
failure must retain prior journal bytes and never falsely acknowledge
durability. The adapter distinguishes unconfirmed outcomes from durable
commit, including a possible postwrite failure.

**Critical scope boundary:** This is still a *developer-only V1 journal
admission prototype*, not mandatory admission across TaskPoints. The
production Task, Work, SCWM, Habit, Notes, Today, Game, settings and
recovery writers remain unchanged and outside this protocol. A page
running old code does not honor the Web Lock; a mutation may occur
immediately after the inventory check. Therefore this work is a
concrete migration stepping stone, but does **not** satisfy the
production writer-fencing milestone or authorize V2 IndexedDB cutover.
`allLegacyWritersFenced:false`, `productionWritersFenced:false`,
`canPromote:false`, legacy read authority and the complete V1 fallback
and recovery system remain intact.


### Final synchronous prewrite freshness check — November 5

The explicit preview-host-only
`rehearsePreviewAdmittedTaskCompletionBatch()` now checks the **complete
localStorage inventory a second time**, after V1 Task journal writability
preflight and journal read, immediately before invoking the actual atomic V1
batch append. It also rechecks preview enablement, mode epoch and generation.
A detectable independent legacy edit made during the prewrite preparation is
refused with `full_origin_changed_after_writability_check`, without changing
the Task journal or deleting the separate legacy edit. If the source
inventory becomes unreadable, or the generation changes, it fails closed.

Added a source-order contract and a Chromium/WebKit regression that injects
an independent legacy Projects edit during the journal-writability step and
verifies the Task batch is not appended. This is a **narrower race window,
not an atomic cross-tab comparison-and-swap**: an older browser page can
still interleave at the last moment or write after an acknowledgement.
Production writer families, V1 journal functionality and all existing
backups are untouched. No writer authority is promoted, and the full
11-point writer-admission gate remains uncredited (readiness **67/100**).


### Pending-work retention and postwrite origin verification — November 5

The explicitly invoked preview-only Task batch admission adapter now performs
stronger **postwrite verification**. It checks that each requested completion
appears exactly once and is not simultaneously marked deleted, AND that all
previously pending unrelated Tasks, completion upserts and deletion markers
are still present and unchanged. Finding the newly submitted rows alone was
not enough to prove the older work had survived.

A separate final full-origin inventory check permits only the expected Task
journal change. If another key changes during the journal operation, the
adapter reports `full_origin_changed_during_journal_write` and an
**uncertain, potentially already committed** result; it never pretends
the journal action was rolled back. Unreadable postwrite inventory also
fails closed. No automatic repair or retry overwrites surviving data.

New browser regressions deliberately simulate a journal implementation that
drops a prior pending Task while keeping the newly appended completion, and a
legacy-only Projects write that slips into the journal call. Neither can
receive `confirmedDurable:true`. These checks are preview-only and do NOT
provide an atomic cross-tab fence or authorize production V2 cutover.
The existing V1 save/recovery path and Main remain untouched. **67/100**.


A further browser case injects **two rows sharing the new completion ID**
(one correct and one conflicting). Exact readback now requires **one and only
one row with that ID**, not merely one matching row among duplicates.
The adapter refuses clean success and keeps V1 authoritative. This is
still preview-only; no production writer has been moved or removed.


### Lossless JSON payload admission — November 6

The explicitly invoked, preview-only Task completion batch adapter now rejects
inputs that JSON serialization would silently change **before acquiring a lock
or saving**. This includes undefined/function/symbol/BigInt fields, nonfinite
numbers, sparse arrays, cycles, accessor properties, Date/toJSON transforms,
non-plain object prototypes, and excessive nesting. It only accepts ordinary,
bounded JSON data, then freezes that verified data before asynchronous work.

Chromium/WebKit regressions try 11 malformed payloads and confirm no mutation
of either the V1 journal or primary state, including no invocation of a caller
getter. A second browser regression mutates a valid caller object during
prewrite preparation and verifies the original immutable nested payload is
what gets durably appended. Unrecognized but JSON-safe fields remain intact.

This is additional safety within **one experimental adapter**, not universal
production writer admission, an authorized cutover, or a claim of physical
iOS durability. No original V1 save/recovery feature or Main file changed.
**Weighted readiness remains 67/100.**


### Strict preview preflight for existing pending V1 Task journal — November 6

The explicitly invoked V2 preview Task batch adapter now inspects the **raw,
preexisting** V1 Task journal before passing it to the normalizing V1 batch
writer. The V1 normalizer is deliberately permissive and may remove malformed
rows, duplicated IDs, bad deletion markers or unknown top-level fields. A
preview writer cannot truthfully promise lossless preservation if those rows
are silently normalized during its own append.

The new strict preflight refuses unrecognized or incomplete journal schemas,
malformed/duplicate Task and completion records, invalid deletion markers,
and unknown top-level metadata. It leaves all original journal bytes intact
rather than attempting a repair or stripping them. It does not weaken or
change the production V1 normalizer and does not block ordinary production
Task/Work saves. A real-browser regression injects five such cases, checks
that V2 refuses the append before writing, and verifies the source journal and
primary V1 snapshot are unchanged. Existing valid, canonical V1 journals
continue through the previous full-origin and postwrite checks.

This remains an opt-in, preview-host-only safety proof. It does not imply
universal writer admission, external backup verification or a V2 cutover.
Main remains untouched. Weighted readiness stays **67/100**.


### Main calorie skip parity after November 6 Main-to-V2 sync

Main added an intentional **Calories (Not tracked)** status. V2's
explicit, preview-only mixed completion audit and whole compatibility
audit now report `caloriesNotTrackedCount` for exact V1 records whose
`caloriesNotTracked` flag is true. This is a diagnostic field, NOT a
change to score calculation or V2 authority.

Two new Chromium/WebKit regression scenarios exercise the actual V1 Task
journal, V2 atomic batch receipt, IndexedDB readback, V1-compatible
export projection, reload, and a same-ID correction from skipped to
tracked. The tests require the skip's null calorie value, zero points,
and disabled logging bonus to survive exactly; a newer V1 correction
must appear in compatibility exports, while a stale V2 completion
must fail the independent ordering-parity check rather than silently
overwriting the source. Legacy writes, imports, Gold and backups remain
unchanged. This is not a completed writer-fencing gate. **67/100**.


### Read-only Gold transaction integrity audit — November 6

The V2-only API `inspectPreviewGoldTransactionIntegrity()` independently
checks the **semantic correctness** of already sealed Gold ledger records.
The prior exact equality audit proves V2 has an identical copy of the V1
ledger and receipts, but identical copies can still contain a missing theft
transfer or an incorrect running balance.

After independently proving Gold source/receipt parity, the new audit walks
the ordered ledger, checks finite one-decimal monetary amounts, per-player
running `balanceAfter` values, and the two opposite-signed `matchup_theft`
legs for each transfer ID. It returns bounded issue counts and samples, with
no automatic repair. Missing or tampered V2 receipts, a changed V1 snapshot,
and non-preview hosts fail closed. A missing transaction absent from BOTH
ledgers cannot be proven by this comparison.

Focused tests cover correct transfer pairs and balances across reload,
incomplete/unbalanced transfers, incorrect balance history, bad amounts,
stale V1 snapshots and tampered preview records. A Chromium/WebKit fixture
injects an incomplete transfer into synthetic V1 data and verifies the
audit finds it while both V1 and V2 are left untouched. This does NOT
grant Gold or V2 read/write authority, change the production economy, or
complete any uncredited migration gate. **67/100.**


### Detecting theft claims absent from both ledgers — November 6

The preview-only Gold integrity audit now cross-checks **recorded,
explicit-ID settled matchup outcomes** against verified Gold transactions.
It detects missing BOTH sides of a theft (which a running-balance test
alone cannot see), wrong transferred Gold amounts/recipient IDs, missing
match margin awards, contradictory repeated settled outcomes, and
inconsistent theft counterparties/direction metadata.

It searches only existing recorded outcome claims in the V1 snapshot;
claims without a stable matchup ID or valid winner/loser/amount are
flagged as unverifiable rather than silently counted healthy. The
scan is capped at 50,000 candidates. It cannot establish the
existence of an event that is missing from both the ledger AND all
recorded outcome sources. It never re-creates Gold, edits player totals,
changes V1, or promotes V2 authority.

Dedicated unit regressions exercise missing both legs, expected theft
and margin, wrong claimed amount, contradictory copies, and broken
counterparty IDs; a new Chromium/WebKit test confirms equal V1/V2
ledgers still fail the semantic integrity check when a settled
matchup records a missing theft. Readiness **67/100**.

## November 10 M01 Task Delete: V1 journal/fallback behavior witness

The [Task-delete M01 contract](../tests/state_runtime_v2_m01_task_delete_behavior_contract.test.js) exercises the installed `task_delete_fast_path.js` wrapper in a disposable VM. Two scenarios also load the **real** `task_mutation_journal.js`, rather than replacing the journal with a mock. The guard checks synchronous durability, replay into effective V1 reads, successful compaction, and quota failure fallback to the existing full V1 snapshot. Unconfirmed and unrelated saves still use the original path.

This is **one behavior-witnessed route out of 78 observed writer/delegation anchors**, not a certificate of complete V1 ownership or a usable V2 migration protocol. The manifest explicitly preserves `productionOwnerVerified:false`, `productionFenceVerified:false`, `cutoverPermission:false`. Pending unknown writers, separate Inbox/Habit/Flex journals, recovery, old paused tabs, and physical-device lifecycle checks remain blockers. No production runtime logic or Main branch was changed.

## November 10 M01 Inbox journal and cutover observer

The V1 Inbox fast-path module has two known storage writer routes: a synchronous pending-Inbox journal append, and verified cleanup after idle snapshot compaction. The [M01 Inbox behavior tests](../tests/state_runtime_v2_m01_inbox_journal_behavior_contract.test.js) exercise both through the actual production source, including journal quota rejection, malformed recovery evidence, skipped/failed/mismatched compaction, newly journaled changes during an older compaction, and maintenance deferral.

The V2-only `inspectAuthorityCutoverBarriers()` now has an independent **read-only** Inbox journal observer, two-pass before/after comparison, explicit pending/malformed blockers, and a permanent `inbox_journal_compaction_handoff_not_validated` blocker. It never deletes or replays journal contents and does not confuse an empty count inside a present record with an absent journal.

All this establishes **V1 behavior and conservative inspection only**: two additional known route witnesses, **three of 78 total**, but **zero certified production writer owners**. Dormant legacy-only tabs, the Inbox full-save fallback, independent Task/Habit/Flex journals, recovery and cross-tab generation fencing still prevent cutover. V1 and Main were not modified.

## November 10 M01 Flex completions and ordering — two durable journals

Existing V1 Flex Actions use **two independent keys**, one for completion history and another for UI order. The [actual-module M01 tests](../tests/state_runtime_v2_m01_flex_journal_behavior_contract.test.js) verify that both replay into the effective state and compact after an actual saved V1 snapshot; skipped or rejected saves keep the pending records. They also cover a corrupt/locked order journal, a quota error followed by retry, and delayed-save rejection after another tab has already drained the journal.

V2's cutover inspection now makes **read-only two-pass observations** of both journals around peer checks and full-origin inventory capture. Present, malformed, changing or inaccessible evidence never authorizes promotion; `flex_journal_compaction_handoff_not_validated` remains a permanent blocker independent of snapshot parity.

**Scope:** Two additional behavior-witnessed routes, raising the total to **5/78**. **0/78** production writer handoffs are owner/fence verified. Paused old tabs, cross-tab atomic admission, independent backups and real Safari lifecycle validation remain unresolved. This modification is strictly on V2; V1 is authoritative and Main is untouched.

## November 10 M01 — three manually confirmed Habit repair writers

The [Habit UI save-path contract](../tests/state_runtime_v2_m01_habit_repair_writer_behavior_contract.test.js) executes the production code behind three destructive/manual repair panels. Each routes through a legacy V1 snapshot save with `replaceCompletions:true`, `allowDestructiveOverwrite:true` and `immediateWrite:true`. Source-level test scenarios enforce a fresh-backup confirmation, preservation of unrelated domain data, refusal/no accidental saves on stale source changes, and conservative failure handling.

The three newly witnessed routes are the ordinary audit ledger repair, completion-backed ledger repair, and result-preserving historical score reconciliation. These are **three separate existing entries** in the 78-route inventory; they do not add fabricated inventory denominator or certify V2 authority. Including them raises **V1 behavior rehearsal coverage to 8/78**, while **production owner/fence certification remains 0/78**. The V2 hard blockers for paused old tabs, import/reset, unverified off-device backup, and physical Safari remain intact. Main and live V1 runtime logic are unchanged.

## November 10 — four additional cross-domain production V1 writer rehearsals

[Scenario tests](../tests/state_runtime_v2_m01_four_cross_domain_writer_behavior_contract.test.js) exercise the actual modules for Gold manual ledger adjustment, Season 2 missed Play-In repair, background Season upset Inbox reconciliation and automatic Season-result integrity repair. These protect four different entrypoint classes—confirmed user transactions, historic start-up recovery, silent Inbox merges, and automatic repair on load. Tests cover rejection, idempotence, readback verification and preservation of unrelated fields.

M01 currently has **12 of 78** known routes with at least one behavior witness; **0 of 78** V2 production owners/fences are certified. Every new witness explicitly sets `productionOwnerVerified:false`, `productionFenceVerified:false`, and `cutoverPermission:false`. V1 continues to own all canonical writes, and neither Main nor any V1 production save behavior was modified.

## November 10 — five user-facing Badges, Trash and Ratings writer paths

The [M01 actual-page VM contract](../tests/state_runtime_v2_m01_badges_trash_ratings_writer_behavior_contract.test.js) runs production HTML inline scripts and verifies **two Badges paths** (protected save + raw fallback), **two Trash paths** (protected restore/delete + raw fallback) and **one Ratings path** (direct raw write). The behavioral tests check preservation of imported fields, proper confirmation/validation, direct write behavior and failed-save retention of the original bytes.

This adds **five specific writer-route witnesses**, bringing known-route rehearsal evidence to **17/78**. These are critical for eventual V2 design: protecting only `saveStateSnapshot` is insufficient, because the two legacy fallback writers and Ratings direct writer can bypass it. They require explicit generation admission or V1-compatible fencing before cutover. All five retain `productionOwnerVerified:false`, `productionFenceVerified:false`, `cutoverPermission:false`. **0/78 owners are production certified**; no Main or live V1 runtime files have been altered.

## November 11 — five Log, Skills and Bracket Builder V1 writer behaviors

The [production-script behavioral tests](../tests/state_runtime_v2_m01_log_skills_bracket_writer_behavior_contract.test.js) cover the two Log routes (protected snapshot and direct V1 fallback), two Skills routes (protected snapshot and direct V1 fallback), and the Bracket Builder's protected draft/official-save route. They prove historical deletion persistence, manual-skill add/remove and validation, user confirmation, blocked-writes staying unsaved, and no failed official-bracket navigation. These are **5 additional real source-anchored writer routes**; total existing-V1 behavior-test coverage is **22/78**, but V2 ownership certification is still **0/78**.

**New migration finding:** Log's cache loader projects a finite legacy field list before a whole-snapshot save; its projection currently excludes the Gold Ledger and unknown imported fields. This is a **losslessness blocker**, not a reason to remove Log, Gold or any other feature. A future migration must trace/save unrecognized fields or guard this writer before V2 promotion. Both page-level raw fallbacks also bypass a centrally wrapped snapshot writer. No production app code, V1 storage code, or Main branch was edited.

## November 11 — Archive, Schedule, ranked Season seeds, Season 3 rollover, restore lock and Game History repair

M01 behavior-tested six additional existing source-anchored writer routes using [page and Season code in synthetic V1 storage](../tests/state_runtime_v2_m01_archive_schedule_seed_rollover_behavior_contract.test.js) plus [the actual restore-lock guard and Game History repair panel](../tests/state_runtime_v2_m01_restore_lock_game_history_writer_behavior_contract.test.js).

The tests verify durable-intent protected save routing, data preservation on thrown/absent storage writes, idempotent automatic Season rollover, backup-confirmed and stale-preview-safe historical repairs, and recovery-lock ownership controls preventing one tab from removing another tab's lock. The tests deliberately preserve all V1 runtime behavior.

The behavior-rehearsal subtotal is **28/78** known writer paths, but production owner/fencing closure is still **0/78**. No V2 cutover permission, off-device backup verification, physical iPhone Safari proof or comprehensive nested source coverage was inferred. **Main was not edited or synced.**

## November 12 — Task journal source anchor strengthened without changing handoff status

The source audit now anchors the real synchronous Task journal writer to `storage.setItem(JOURNAL_KEY, expectedRaw)` rather than the old directly inlined serializer. `expectedRaw` is the exact serialized journal payload and `storage.getItem(JOURNAL_KEY)` must match it before the user action acknowledges persistence or schedules idle compaction. The unchanged explicit reset cleanup also verifies the key was actually removed. The pinned writer-family contract requires the new readback and refusal code and still reports this Task journal **unfenced from old tabs**. This strengthens V1 Task durability on the V2 branch, but it does not establish an atomic multi-context V2 writer, handoff, or cutover permission.

## November 12 — live Task journal peer-source comparison before synchronous commit

The real `task_mutation_journal.js` writer now takes the **exact previous raw journal value** from `readRecord()` into `writeRecord(record, true, current.raw)`, checks the current storage value just before the write, and refuses when the bytes changed or became unreadable. This prevents a *detectable* Tab B write between Tab A's read and synchronous Task save from being overwritten. The same source comparison protects `clearVerifiedSnapshot()` when idle compaction tries to remove already-persisted entries; an intervening peer edit remains in the durable journal for replay and later retry. Ordinary sequential same-tab Task edits continue unchanged.

The [source-evidence contract](../tests/state_runtime_v2_writer_handoff_matrix_contract.test.js) pins source comparison before setItem, and [real module tests](../tests/task_mutation_journal_contract.test.js) exercise two VM tabs sharing one localStorage, an unreadable source, a peer write during compaction cleanup and normal sequential edits. **The comparison is not atomic CAS** and cannot protect against an old tab writing immediately after the check; it is not evidence of complete V2 writer ownership, production fencing or cutover eligibility. V1 remains authoritative.

A further compaction guard requires `clearVerifiedSnapshot(snapshot) === true` after the main V1 snapshot readback, rather than assuming successful cleanup. If the journal becomes malformed before cleanup, compaction reports failure and preserves evidence. Passing snapshot verification is not permission to discard a still-unresolved journal. Five focused production-module cases cover this and the peer-source scenarios.

## November 12 — observed live Task edits in V2 preview are not a handoff

The synchronous production `journalTaskMutation()` completes its V1 write/readback before signaling the optional, dark-preview `queueObservedLegacyTaskJournal()`. When eligible, the preview task mirror waits for idle and then executes the same isolated V2 Task collection seed/reconcile and independent parity verification already guarded by full-origin and generation checks. A previously unseeded Task store may be initialized only if there are no unexplained Task rows or lifecycle marker, checked again inside the write transaction. Missing/invalid pending Task journal sources fail closed and raw evidence is preserved. The preview is disabled on the production host, does no foreground IndexedDB work, and cannot acknowledge a real Task action.

This is useful evidence that **real** user Task edits can reach the existing V2 Task schema, but the journal itself is still the V1 authority; paused legacy tabs, all fallback writers and reset/restore paths are not atomically fenced. Consequently `allLegacyWritersFenced:false`, `canPromote:false`, and the eight known unfenced writer families remain unchanged. No source inventory anchor is reclassified as a certified V2 owner.

The bridge notification excludes unrelated Work/SCWM completion batches, and automatic Task mirroring has bounded deep-idle retries rather than starting V2 work in the foreground or spinning indefinitely. These constraints are scoped exclusively to the preview-only observer.

## M02 Package 5A synthetic collection evidence

In the loopback experiment, the verified V2 receipt ledger owns supported Task
IDs and their linked completion records. Independent legacy records stay under
V1. Unsupported records remain held with their source evidence preserved. The
actual Task mutation controls use the shared owner across Home, Today, Week,
Archive, Trash, Log and overlapping metric editors. Game and persisted matchup
scoring use the same verified completion read.

Instrumented Task journal writes and shared snapshot replacement refuse writes
to reserved Tasks and rewards. Existing pending journal work replays into the
seal, and verified journal compaction can persist that same effective V1 shadow.
Verified Matchups writes preserve the collection shadow while committing the
matchup and related Game fields through the existing snapshot safeguards.
Home and Settings reset/import and the Settings backup merge refuse before
changing the owned collection. Detached rollback restores the latest verified
collection, keeps original journal and recovery evidence and retains both
permanent deletion and unresolved-record protections in the fresh profile.

Package 5B still needs verified transitions for backup history merge, reset and
import, plus proof for verified-secondary restore, emergency/vault and manual
recovery, and any direct writer aliases that bypass the shared boundary. This
browser evidence leaves the old-client fence, existing iPhone Home Screen
handoff, and all production certification entries open. See the [Package 5
checklist](../experiments/v2-home-plus-one-day/FULL-HOME.md#package-5-acceptance-checklist).

## M02 Packages 5B and 5C synthetic recovery evidence

| Writer route | Demonstrated on loopback Chromium | Remaining qualification |
| --- | --- | --- |
| Settings Merge Backup | Independent Weight, VO2 Max and Reminder history merges with readback. An obsolete completion or malformed backup leaves the existing snapshot intact. | Intentional recovery of missing Task rewards requires verified identity and deletion history. ZIP, Notes and scoring-history merge remain held. |
| Home and Settings imports | JSON and ZIP full replacement are held before the app changes Tasks, Projects or image data. Export includes the latest V2 records. The detached checkpoint loader restores into fresh V1. | An in-place full import and readmission of unsupported detached edits remain open. |
| Home and Settings Reset All | The collection boundary holds both ordinary command paths and raw removal. | Verify an intentional reset with a new generation and retained recovery evidence across all storage domains. |
| Verified-secondary restore | The actual page holds its legacy replacement while V2 owns the source or a detached restore is incomplete. | Build a verified transition for a secondary recovery candidate carrying relevant V2 provenance. |
| Emergency/vault and rolling backups | The real Emergency restore control and the rolling-slot writer refuse older V1 candidates. Existing backup evidence is preserved. | Verify intentional emergency recovery, including journal replay and vault lineage, through a V2 recovery transaction. |
| Manual recovery | Verified source freeze, durable file retry, and same-checkpoint resume in a fresh disposable V1 profile. Readback keeps failed or incomplete destinations on hold. | Recovery directly into an existing V2 profile and recovery from older live copies remain open. |
| Direct snapshot and storage aliases | The checked shared V1 save retains its existing protections. Instrumented `setItem`, `removeItem` and `clear` refuse raw authority replacement. Re-encoding that decodes to the same state can still pass the existing safeguards. | Inventory the remaining aliases and sidecar writes. Browser named-property writes and already-open uninstrumented clients are outside this proof. |

These tests use synthetic storage. The physical iPhone handoff and old-client
qualification remain separate. Production certification remains unchanged.

### Authoritative synthetic transitions

| Writer route | Working transition | Remaining qualification |
| --- | --- | --- |
| Home and Settings import | Registered JSON and ZIP can restore a profile after detached readmission. Explicit historical recovery preserves newer Task receipts and compatible additive sidecar schemas across profile generations. A legacy JSON or stored ZIP can select a single matching sealed native archive after verifying state, aux data and any image bytes. | Unsupported newer Task effects, unsealed or ambiguous legacy files, incompatible schemas and full Task-history rewinds remain held. |
| Settings Merge Backup | The shared transition restores regular, Sleep, Mood, Work and Calories rewards with verified calendar and settings evidence. A registered archive can also prove that reattaching a missing original reward preserves the exact persisted Game, Matchup, Season and Gold history. | Recovery that would change settled results or payouts still needs a verified cross-domain adjustment plan. |
| Home and Settings Reset All | The full-profile transition retires Task identities and rewards and preserves its pre-reset checkpoint. After detached readmission the receipt retires the handoff and keeps its evidence in the original ledger and checkpoint. | Reset with unresolved held rows stays blocked. Uninstrumented writers still need qualification. |
| Verified secondary, Emergency Data Recovery, vault and rolling backups | Opted-in verified-secondary and vault writers enqueue registered companions after their successful writes. Emergency Data Recovery can review the sealed native sources. Manual sealing and synthetic rolling-format recovery also passed. | Normal rolling backup creation is held while the experimental Task owner is active. The automatic rolling callback still needs a supported owning writer and an end-to-end test. Unsealed or malformed copies remain held. |
| Direct storage aliases | Checked snapshot, localStorage and IndexedDB writers respect the hold and generation fence. Participating `deleteDatabase` and schema upgrades are refused. The Chromium named-property bypass left V2 rows intact and the next verified operation refused the detected shadow drift. | Old clients, cached methods and browser-native property assignments cannot all be fenced by page script. Production still requires controlled retirement of old editing sessions. |
| Detached V1 destination | Home and Week share durable Add Task evidence with the existing mutation recorder. A Task created and permanently deleted before earning a reward remains retired at readmission. New profiles also retain proof of actual Done, Log and metric actions. The source authorizes one exact archive, origin and destination identity. The two-origin browser test verified the successor, a source seal quota retry and a restart with the source still frozen. | Earlier V1 changes without adequate evidence, unresolved actions and ambiguous metric or deletion records remain held. A backup from a live or unavailable source still needs independently verified authority release. Physical iPhone storage and uninstrumented handoff remain open. |

These are synthetic Task-generation transitions. Production certification
remains unchanged.

## M03 synthetic Today collection writer handoff

This evidence applies to the disposable loopback fixture with both Task and
Today collection ownership selected. The production writer matrix and cutover
barriers above still apply.

| Route | Synthetic handoff |
| --- | --- |
| Today write-in Add and Enter, done/undone, and Remove | The actual Today list mutates the selected day in V2 with a revision and receipt. The input clears after verified readback. There is no standalone write-in text editor in V1. |
| Today Task Remove, Habit selection and removal, drag reorder, Clear Done | The same transaction preserves other days, unrendered ordering entries and unknown fields. Habit selection belongs to Today. A Habit checkmark still uses the existing Habit writer and scoring rules. |
| Today startup, refresh, reload and Task updates from Home, Today, Week, Archive, Trash and Log | Today displays confirmed Task rewards and replays shared reconciliation against verified Task and Today records. A V2 Task write and subsequent Today reconciliation are separate transactions. |
| Home flat Today cleanup and Settings Clear Today/Safe Storage Cleanup | The experiment routes through verified V2 Today reconciliation or an explicit V2 clear. Detached V1 uses the shared recovery lock for cooperating Today edits. |
| Full-profile JSON/ZIP, Reset All, native checkpoints, and detached export/re-admission | The existing package and transition carry Today rows and receipt lineage. Registered in-place recovery uses the same generation transition. The V1 destination receives the compatible Today key, including its absence when absent. Older packages without Today ownership evidence and contradictory records are held for review. |
| Direct legacy Today storage methods and older tabs | Participating Storage methods refuse changes while the Today owner is selected. A change to the frozen source is detected during verification. Browser-native assignment, old pages, and the physical iPhone handoff remain outside this guarantee. |

## M04 synthetic Projects writer handoff

The Projects page owns the separate `tp_projects_v1` list in V1. Its ordered
records carry IDs, names, categories, progress, notes, timestamps, ordered
subtasks, and any extra fields. No V1 code cascades a Project deletion into
Tasks or reward history.

| Route | Synthetic writer handoff |
| --- | --- |
| Projects Add, Edit, Save, and both Delete controls | Verified V2 transactions create, update, or retire Project IDs. A stale modal cannot update a changed or deleted Project. Identical names remain allowed. |
| Quick progress buttons, numeric progress input, inline Notes, and subtask controls | The same receipt and revision checks cover increments, direct values, note blur, and subtask add, check, rename, and remove. Reordering lines in the modal preserves the IDs and metadata of unchanged subtasks. |
| Project sort, search, and category filter | Display-only controls. The persisted Project array retains its order and the existing newest-first insertion rule. |
| Projects toolbar, Home, and Settings import/export | The real mobile Projects toolbar exports verified full-profile JSON and accepts its JSON import. The Settings ZIP picker restores the same Project records. Authorized restore and Reset All advance the same generation as Tasks and Today. Stale tabs cannot stage a recovery plan, and legacy storage methods cannot replace the selected V2 list. |
| Native backup and detached V1 | Native sealing carries Project rows and proof with the verified profile. The detached Projects page uses the existing rollback lock, and signed readmission admits supported edits, order, additions, and deletions. |
| Older code and direct browser storage aliases | The frozen source check holds on unexpected raw changes. A browser-native property setter or an uncooperative old tab remains beyond the participating writer guard. |

## M05 synthetic Notes writer handoff

General Notes is one ordered text value. The V1 sources are the compressed
snapshot's `notes` field, `taskpoints_notes_v1`, and its dirty and authority
flags. Mood Notes groups the note fields on completion records. It has no
independent text writer.

| Route | Synthetic writer handoff |
| --- | --- |
| Notes input, debounce, change, visibility and page close | Each input saves the latest draft for that editor. The existing V2 transaction and receipts verify the settled text before the page displays Saved. A quota failure that leaves the latest input only in memory is shown and requests a browser navigation warning. |
| Reload, abandoned drafts and competing tabs | Tabs use separate editor identities. The same receipt can be retried after restart. A stale draft stays available for explicit review instead of replacing another editor's acknowledged text. |
| Home and Settings snapshot saves and legacy Notes keys | Ordinary snapshot saves preserve the frozen Notes field. Participating direct cache and marker writers are held while V2 owns Notes. Deliberate full-profile transitions use the existing recovery lease. |
| Settings Notes Recovery and supported backup-history merges | Confirmed replace, append and supported JSON merge use verified Notes revisions. Independent history and Notes save separately, with partial results reported if the second save is refused. The recovery source remains available. |
| Notes toolbar, full-profile imports, rolling backup recovery and Reset All | Packages carry the verified Notes bundle alongside Tasks, Today and Projects. Pending drafts must be resolved before profile recovery or export. Restore and reset use the shared generation transition. |
| Detached V1, signed readmission and older clients | Detached V1 establishes both Notes flags before releasing the destination. Its editor writes the cache under the handoff lock, and readmission adopts it on verification. Old clients and browser-native storage aliases remain outside the participating writer guard. |

## M06 synthetic Game writer handoff

The disposable loopback profile admits Game preferences and the supported
roster and routes the listed Season operations through the shared verified
recovery transition. Remaining Game writers retain their existing guards
or require review in the synthetic Season mode.

| Route | Evidence and remaining work |
| --- | --- |
| Game sort, group-active switch and portrait or landscape gallery columns | All use the shared V2 sidecar transaction. The checked compatibility checkpoint preserves missing keys, exact strings and unknown Gallery fields. The ordinary V1 controls keep their existing isolated keys when opted out. |
| Preference startup, peer refresh, and raw aliases | The Players page reads verified V2 preferences on startup and refreshes from the receipt after commit. Participating raw set and remove calls are refused. Uninstrumented old clients and browser-native aliases still need the controlled handoff. |
| Profile JSON/ZIP, rolling backup, reset, rollback and signed readmission | The shared generation and checkpoint transaction carries preference and roster bundles. Signed readmission verifies supported V1 preference and rating edits and a roster deletion with evidence recorded at the real Delete control. Detached restore also carries the corrected Season tally and original Gold ledger with its adjustments. Remaining Season recovery and deletions without lineage stay open. |
| Game and Player Profile Add, Edit, Delete, active toggle, ratings, PID and Achievements badges | The roster sidecar admits the ordered players, YOU fields, badges, reserved PIDs and validated pending journal. Actual controls use shared profile transitions, and ordinary saves preserve the owned roster. Deletion retains the player's last name where needed by existing matchup records. |
| Player and YOU upload, clear and crop | The same shared transition stages and verifies bytes in `taskpoints/images` before a combined edit changes the player and photo reference. The actual clear control uses the verified photo action. Original image bytes remain in recovery after replacement or player deletion. |
| Home daily Season slate, Season Regenerate, Schedule and Tournament results | Home reuses the existing slate materializer with verified Task totals and NPC scores. The supported date commits both Game and Gold in one checked recovery plan, with Greed effects using payouts in the original order. Season's real confirmed regeneration preserves recorded scores, and Tournament rebuilds the series tally from recorded games. Schedule displays the verified pairing. A pending transition resumes across browser restart. |
| Players regular simulation, rolling schedule and drip plans | The synthetic-only control calls the existing Players simulator through the shared full-profile receipt. It verifies NPC result and payout identities and preserves its opening-wallet scoring, settlement order and subsequent wallet inputs. Same-day retry, competing tabs, quota, restart, signed readmission and a sealed rolling checkpoint are demonstrated. Ordinary Players startup stays read-only. |
| Season Finalize and archive | The real admin control binds the archive to the verified original Finals payout and the expected Season. Receipt quota and restart preserve one archive and ledger. An unpaid or ambiguous Finals is held. The original automatic Season 3 rollover is covered separately below. |
| Saved future Season schedule and Home startup | A verified forecast is generated through the original slate builder after eligible roster, bracket and Season changes. Schedule labels previews and Home confirms the actual slate only after the 5 AM cutoff. Confirmed fixtures and recorded history are preserved. Delayed startup can recover consecutive dates with recorded scores or resume an already sealed unplayed slate. Missing scores without a sealed plan and intervening dependent Gold stays held. |
| Automatic Season 3 rollover and recorded bracket advancement | The verified Home startup writer archives the paid prior Finals and locks the existing 60-player bracket. Tournament startup advances recorded Play-In and multi-game Finals results through the shared transition. Completed matchup payouts and the supported championship award share the receipt. Rollover and bracket transitions preserve prior results and players. |
| Season Re-sync, bracket slot repair and remaining Game and Audit writers | Re-sync shares the verified Tournament recorded-results route. The actual Assign control fills an empty, unplayed slot only from its one verified paid predecessor and rejects a stale bracket. Unverified Season 2 missed Play-In repair, manual seeds and rebuild, slot replacement or clearing, and manual series completion or clearing remain held. Audit report-time `season-repair-sync-results` and explicit `season-result-resync` still need qualified write paths. |
| Explicit historical score edits, settled results, recovery and Gold | The real Matchups edit supports verified NPC score edits and can apply the authoritative Task score to a supported paid YOU result. Repeated corrections require V2 lineage. Readback verifies the recorded result, applicable active series tally, original Gold transactions and prior adjustments. Decided-series reversals, advancement changes and ambiguous payouts remain held. |

## M07 synthetic Gold writer handoff

| Existing route and data | Synthetic evidence and remaining work |
| --- | --- |
| Greed economy bootstrap and save/load wrappers | Gold ledger and economy metadata (`taskpoints_v1.goldLedger` and `goldEconomy`) have a verified V2 owner. The Greed wrappers keep their V1 implementation with the flag disabled. When Gold is owned, ordinary writes preserve transactions and existing settled Game outcomes. Gold Ledger and Home use the shared typed settlement entry. Remaining automatic Game writers need qualification. |
| `opening_balance`, `matchup_margin`, and `matchup_theft` | Reuse Greed's initialization, winning margin, paired theft and per-player daily settlement rules. The typed planner verifies new recorded matches, refuses pre-existing unindexed payouts, and checks the authoritative final YOU score before crediting a YOU game. Browser evidence covers current-day NPC payouts, a supported final YOU payout and refusal of a conflicting recorded YOU score. The linked Home slate leaves current-day YOU unsettled. |
| `champion_bonus`, active-series corrections and Season progression | Existing champion award rules require one Finals series with matching recorded wins. Supported Tournament catch-up binds the recorded result and Gold entries to a shared receipt. A paid Finals can be archived manually or by automatic Season 3 rollover. Changed champions and bracket-dependent compensation after a settled outcome remain held. |
| Gold Ledger Add, Subtract and Set (`manual_adjustment`) | Existing amount, wallet, and confirmation rules. The receipt names the permanent transaction and its wallet balance. Exact retry preserves that identity. A fresh same-value adjustment remains a separate action. |
| Settings Gold Interest Rate and Home Yes or No (`season_interest`) | The saved rate is part of `goldEconomy`. Applied interest appends the existing per-wallet transactions and records the one-time decision. Skipping records the decision independently of wallet activity. |
| Matchups `matchup_adjustment` and Gold Ledger `gold_recalculation_adjustment` | Greed's historical correction and Main's replay planner use original transaction and result evidence. The native Gold repair backup is verified before recalculation stages. Audit Gold integrity and the Records theft view remain readers. Top-50 theft notifications update Inbox through their existing route. |
| Provisional YOU score and original settlement | Home, Gold Ledger, and recorded-series settlement verify the originating slate and use authoritative Task and completion totals after the local 5 AM cutoff. A pending Task journal, actual Done, corrected Log date, quota, restart, native restore and signed readmission are covered. A linked paid result stays visible until the actual Matchups control verifies an eligible correction and its net adjustment. |
| Deliberate Gold Ledger restoration from the native repair copy | The native hash and original recalculation receipt bind a restart-safe compensating adjustment. Matched later manual adjustments to unaffected wallets are preserved. A real subsequent Players payout with verified Greed inputs preserves the original ledger and refuses the now-dependent restore. Changes to affected wallets, ambiguous history and unbound older backups also require review. |
| Ledger wallet, running balance, circulation, Home wallet, Standings and rankings | V2 checks every saved `balanceAfter` against exact tenths. Gold Ledger and Home use the verified owner. A held or refused ledger clears its cached amounts so filters cannot repopulate them. Ledger circulation includes inactive and retired wallets. V1 historical margins and ranking Gold formulas remain available in their intended scopes. Full display and scope parity still needs browser qualification. |
| Settings/Home import, JSON/ZIP profile checkpoints, native slots, Reset All and Emergency Recovery | The registered JSON/ZIP and rolling-native paths carry the Gold rows and receipts. Reset All is a verified generation transition. Detached rollback preserves the ordered ledger. Signed readmission verifies an unchanged Gold ledger. Changed detached Gold, Gold-specific emergency restore and other matching native formats await route qualification. Old clients and native browser write aliases remain outside the production handoff proof. |

## M08 auxiliary writer inventory

| Existing route and data | Current evidence and next qualification |
| --- | --- |
| Home Habit and Vice ordering | Verified synthetic V2 owns `taskpoints_habit_order_overlay_v1`, `taskpoints_tag_group_order`, and `taskpoints_time_of_day_group_order` through a shared sidecar. Ordinary Habit editing and reward journals retain their V1 writers. The original overlay bytes remain recovery evidence. |
| Home Habit, Vice and Task display | The actual Habit and Vice sort selectors commit `taskpoints_habits_sort` and `taskpoints_vices_sort` through the same sidecar. These settings never change custom positions. Home's `tp_tasks_compact_view_v1` remains an unowned display preference. |
| Flex order, Habit reward settings, and visual customization | `taskpoints_pending_flex_order_v1` is an outstanding durable journal. Settings saves `habitTagColors`, `timeOfDayColors`, `timeOfDayGroups`, and Habit/Flex options in the primary snapshot. Preserve pending entries, old defaults and prior rewards when those routes are qualified. |
| Today page settings and Today-list storage | `taskpoints_today_view_v1` is already covered for supported M03 date rows, including selected Habits, write-ins and ordering. Today, Home, shared toolbar, and Settings import and reset reference the key. Picker visibility and other transient view state have no durable writer in the reviewed Today controls. New or unknown persisted fields retain their bytes and still need writer classification. |
| Players, Rankings, Standings and Season display preferences | Game owns player sort, active grouping and gallery size in the synthetic experiment. Rankings and Standings separately write their scope and automatic Season rollover markers. Ratings writes inactive visibility, and Season writes round collapse. Qualify each persistence and startup writer before transferring authority. |
| Settings Work Hours wage and withholding | `hourlyWage` and `takeHomeTaxPercent` live in `taskpoints_v1` under V1. The two existing Settings forms use a verified sidecar when selected, retaining zero and explicit clearing. Home's missed take-home estimate uses verified pay values. Ordinary snapshot saves keep the original compatibility fields, and detached V1 restore receives the current values. |
| Skills, application appearance and navigation | Skills level configuration and its legacy maximum/color keys are saved preferences. Continue inventory of startup defaults, import aliases, and toolbar appearance. `tp-nav-icon` and `tp-nav-emoji` appear as markup classes in the reviewed toolbar; the M01 name matches alone do not establish a storage writer. |
| Caches, session-only state and recovery configuration | Verify that `tpTodayScore`, computed Work Hours estimates, render caches and tab-only UI state can be regenerated. Keep operational switches such as `taskpoints_home_targeted_render_disabled_v1`, recovery modes, guard data, vault slots and pending journals under their existing protections. |

The initial inventory carries forward [M01's six preference route tests](../tests/state_runtime_v2_m01_auxiliary_preferences_behavior_contract.test.js)
and the [Habit order sidecar contract](../tests/state_runtime_v2_habit_order_sidecar_contract.test.js).
Whole-app inventory completeness and ownership of the remaining M08 routes are open.
