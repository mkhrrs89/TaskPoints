# Isolated M07 Gold display review

Base: `43d2c1d833c231fe1c325c3e5dae1966e0d99471`. This review branch is deliberately separate from PR #1005's working branch. It adds only optional synthetic tests, no application changes and no changes to the existing lifecycle runner. It must not be merged into Main or the V2 base.

## Scope

- Real Gold Ledger circulation and wallet cards: an initialized retired wallet, exact tenths, a manual credit, preservation of original rows, and restart.
- Actual Standings and Rankings scope tabs: historical winner-margin display, ranking order and Gold labels should be invariant under an unrelated manual wallet credit, including after restart. This is intentionally not an assertion that historic Gold equals current wallet balance.
- Standings expected values are independently calculated from the fixture's recorded 50–40 game. Rankings compares visible rows before and after, preserving its existing historical wrappers and scope rules rather than prescribing new formulas.

The launcher composes a disposable sibling of the original test runner; it uses the checked-in loopback fixture and real application scripts. It runs only cases named `M07 review`. Run from a checkout with Playwright and Chromium:

```sh
node experiments/v2-home-plus-one-day/run-gold-display-review.cjs
```

Set `BOUNDARY_CHROMIUM_PATH` if Chromium is not installed at the existing fixture's default. The review workflow runs only on the review branch and has read-only repository permission. Do not import real data, use production storage, or mark M07 Verified from these tests.

## Handoff

Unreviewed test additions until CI/browser execution succeeds. Work/Codex should continue on its existing branch without merging this review branch. After it resumes, cherry-pick or adapt only the test files if useful; the workflow is disposable and need not be integrated. If a test fails, inspect its fixture and actual page behavior; do not weaken assertions or change gameplay to make it pass. This package does not address automatic settlement, detached Gold mutation evidence, emergency repair recovery, old-client fencing, or real-device qualification.

## Additional isolated implementation

The review now includes a narrowly scoped Gold Ledger read-failure correction. An owned ledger that cannot be verified invalidates its cached state and all displayed transaction totals; changing filters cannot repaint unverified rows. A successful verified read restores the display and preserves filter selections. A superseded failed request cannot clear a newer verified result. Ordinary V1 behavior is unchanged. No Gold writes, calculations, or settlement logic are changed. Three targeted Node tests execute the actual extracted page functions and model read refusal, out-of-order completion, and malformed proof. The separate Chromium display cases still need a successful run.
