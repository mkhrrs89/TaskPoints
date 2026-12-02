# Isolated M07 Gold display review

Base: `43d2c1d833c231fe1c325c3e5dae1966e0d99471`. This review branch is deliberately separate from PR #1005's working branch. It adds only optional synthetic tests, no application changes and no changes to the existing lifecycle runner. It must not be merged into Main or the V2 base.

## Scope

- Real Gold Ledger circulation and wallet cards: an initialized retired wallet, exact tenths, a manual credit, preservation of original rows, and restart.
- Actual Standings scope tabs retain historical winner-margin totals. The existing Greed wrapper for Power Rankings uses current wallet Gold; that display and its 75/25 formula must retain the existing rules and react to a verified credit, including after restart.
- Standings expected values are independently calculated from the fixture's recorded 50–40 game. Rankings compares the visible wallet amount for the two seeded players before and after, without changing historical wrappers or ranking weights.

The launcher composes a disposable sibling of the original test runner; it uses the checked-in loopback fixture and real application scripts. It runs only cases named `M07 review`. Run from a checkout with Playwright and Chromium:

```sh
node experiments/v2-home-plus-one-day/run-gold-display-review.cjs
```

Set `BOUNDARY_CHROMIUM_PATH` if Chromium is not installed at the existing fixture's default. The review workflow runs only on the review branch and has read-only repository permission. Do not import real data, use production storage, or mark M07 Verified from these tests.

## Handoff

Unreviewed test additions until CI/browser execution succeeds. Work/Codex should continue on its existing branch without merging this review branch. After it resumes, cherry-pick or adapt only the test files if useful; the workflow is disposable and need not be integrated. If a test fails, inspect its fixture and actual page behavior; do not weaken assertions or change gameplay to make it pass. This package does not address automatic settlement, detached Gold mutation evidence, emergency repair recovery, old-client fencing, or real-device qualification.

## Additional isolated implementation

The review now includes a narrowly scoped Gold Ledger read-failure correction. An owned ledger that cannot be verified invalidates its cached state and all displayed transaction totals; changing filters cannot repaint unverified rows. A successful verified read restores the display and preserves filter selections. A superseded failed request cannot clear a newer verified result. Ordinary V1 behavior is unchanged. No Gold writes, calculations, or settlement logic are changed. Three targeted Node tests execute the actual extracted page functions and model read refusal, out-of-order completion, and malformed proof. The retired-wallet Chromium case passed on 42744afd; the initial historical-display test failed. Its expected invariance was incorrect for Power Rankings, because Greed uses wallet Gold there. The revised case checks the existing distinction. The exact failing assertion was not available from the first compact report.

## Verified Power Rankings projection

Power Rankings now reads the V2 Gold owner before rendering an owned profile, passes that wallet projection into the original ranking logic and refuses missing or racing proof. Its original V1 path and weighting remain. Cross-tab storage/recovery events request a fresh rendering, and superseded asynchronous renders may not replace a newer render. This is isolated review work only. Two source-function contracts check projection and refusal; a third real browser case checks read failure, scope navigation and recovery. CI must still qualify these additions. No change to Gold settlement, roster or migration authority.

## Isolated emergency Gold evidence review

The pre-core ownership guard already distinguishes V2 collection recovery from ordinary V1 emergency restore. The legacy authorization helper now respects that guard before hiding lock keys or installing its restore wrapper. The existing legacy restoration route remains unchanged for V1; the V2 restore refusal and sealed-checkpoint links remain intact. The Gold repair snapshot card shows its ledger row count and explains that the legacy copy can be downloaded but is not a sealed V2 checkpoint. Three focused Node contracts cover the held, unreadable and ordinary V1 guards; a real Chromium case runs Gold recalculation, downloads the original repair snapshot, verifies its rows, refuses a legacy restore and checks restart. This does NOT implement deliberate Gold restoration or certify access during every interrupted transition. Qualification is pending CI. No shared branch changes.

## Final YOU settlement qualification

Two added real Gold Ledger browser cases exercise the existing typed settlement writer, a verified 50–30 YOU result with one 2-Gold margin award, unchanged original ledger rows and exact restart parity, and a conflicting 49-point recorded score with verified 50-point Task evidence. The mismatch must not acquire a settlement key or alter the ledger. No settlement algorithm or Task scoring implementation is changed. Pending CI; qualification requires the actual cases to pass.

The first final-YOU test run (46785484235) passed five browser cases, including the mismatched-score refusal, and failed the intended successful payout because the planner refused the recorded score. Inspection shows the common fixture also supplies a 1.25-point pending reward on November 17. The revised tests move the game to November 16, independently assert the verified 50-point Task total, and retain the original exact payout and refusal assertions. This is a fixture correction, not a relaxation of the runtime guard. New CI must establish the actual result.

## Detached manual Gold admission (candidate)

CI 46796512869 passed the corrected six review browser cases. The next candidate stages manual adjustment evidence in a detached IndexedDB cursor before the existing protected snapshot save, verifies exact entry and Gold projection, and permits signed readmission only when the full appended history can be replayed from the archived ledger. Ordinary V1 and V2 paths are unchanged. Unsupported automatic settlement and unexplained edits still refuse admission. The new real UI case covers Add/Subtract/Set, restart and signed readmission. Quota/lost acknowledgement, unexplained edits and repeated handoffs still need dedicated tests. Do not integrate until CI and those boundary cases qualify.

The follow-up explicitly loads the existing manual Gold planner on the isolated rollback page (it is not part of the normal core bundle). An additional boundary test interrupts the protected V1 snapshot write, retries the exact staged request, interrupts the cursor acknowledgment, rejects a different request, then verifies that signed readmission finishes the same payout after restart. The deliberate refusal for unexplained ledger changes remains. Tests are pending.
