# Selling and shared stock workspace: live acceptance

Date: 2026-12-17. Result: representative live workflows passed; not exhaustive
production sign-off. No application code fixes made during this validation.

## Environment and isolation

- Site: `ci-vunapos.localhost`; dedicated `UI Stock QA 1712` profile, user,
  warehouses and items. These are real persisted documents, not mocked responses.
- Web: isolated Brave/Playwright session against the local Frappe application.
- Android: attached CS50C, separate `ke.co.navari.vunapos.stockqa` package built
  from the current source. The normal app, login and cart were left untouched.
- Cash only. No external gateway requests, printer or hardware scanner operations.
- UI submissions were followed by database checks of document status and balances.

## Completed live checks

| Workflow | Evidence and outcome |
| --- | --- |
| Web selling | Added item, changed quantity and UOM to Box (factor 6), held, resumed and checked out. `ACC-SINV-2026-00065`: submitted, KES 180, outstanding 0; 18 stock units deducted. |
| Android selling | Added item, incremented quantity, changed UOM to Box, allocated cash and completed checkout. `ACC-SINV-2026-00066`: submitted, KES 120, outstanding 0; 12 stock units deducted. |
| Web Material Request | Confirm/reopen restored quantity 2; editing to 7 then Cancel discarded the change. `MAT-MR-2026-00001` submitted, Pending. |
| Android Material Request | Shared catalogue → cart → Confirm items → Send transfer request. `MAT-MR-2026-00002` submitted, Pending. |
| Receipt draft editing | `MAT-STE-2026-00498`: saved quantity 5 with valuation, reopened same draft, changed to 6 and submitted successfully. |
| Web Repack | `MAT-STE-2026-00499`: consumed Milk and produced Pack; source/target directions preserved; submitted. |
| Web Issue | `MAT-STE-2026-00500`: submitted; stock deducted. |
| Web Transfer | `MAT-STE-2026-00501`: submitted; source deducted and target credited. |
| Web Manufacture | `MAT-STE-2026-00502`: submitted; consumed/finished sections preserved. |
| Web batch-tracked Issue | `MAT-STE-2026-00504`: batch allocated in selector and submitted. Batch fixture receipt `00503` was created through the server API, not the UI. |
| Android Repack | Cancel discarded an unconfirmed consumed selection; separate consumed/produced selectors retained their own items. `MAT-STE-2026-00505` saved and submitted. |
| Shift reconciliation | Both clients' sales appeared in `POS-OPE-2026-00272`, total KES 300. Closed through web UI: `POS-CLO-2026-00001`, submitted, KES 300. |

Final stock agreed with the tested movements: Store Milk 71, Store Pack 103,
Target Milk 1, tracked batch item 9. Submitted requests themselves did not move stock.

## Responsive and automated evidence

- Web selector exercised at 390×844, 768×1024, 1024×768 and 1440×1000 in
  light/dark themes. Selection survived resizing; Confirm remained within the
  viewport. Drawer and permanent desktop cart were exercised.
- Reviewed representative phone, tablet portrait/landscape and desktop screenshots,
  plus a settled physical Android request-cart screenshot. No clipping observed in
  those sampled states. The UI skill informed this screenshot-based review.
- Existing implementation checks: 187 web tests, 124 native tests, 83 backend stock
  integration tests passed (394 total). These were run before this live pass, not
  a second complete suite run. No source changes intervened.
- Web production build, native type/lint checks and Android release build passed
  during implementation; QA release also built and installed during this pass.
- Local screenshots and automation evidence: `/tmp/vunapos-live-qa-tGEWlj/`.
  Temporary evidence is not a durable repository artifact. Credentials are not
  included in this report.

## Findings requiring follow-up

1. **Refresh observation:** immediately after web checkout, catalogue stock badges
   and the Held count still showed pre-checkout values. The invoice and stock ledger
   were correct; a fresh page showed correct balances and Held 0. Reproduce under
   the regular realtime deployment before attributing this to the selector refactor.
2. **Visual inconsistency:** web stock-selector Cancel is filled green, while native
   uses a neutral action. It should follow the neutral secondary-action convention.
3. **Existing capability limit:** Material Transfer for Manufacture has no supported
   POS editor layout in the current backend. This is not a demonstrated regression;
   it remains Desk-managed. The workspace mapping documentation was corrected.

## Follow-up implementation (2026-12-17)

- Fixed the two UI findings above: stock refresh now notifies the visible balance
  watcher for affected codes in the same profile, without requiring a socket event
  or rebuilding catalogue metadata; successful checkout removes its source draft
  from the local held list. Selector Cancel now uses the neutral outline variant.
- Investigated the reported carton receipt issue. Backend and web already preserve
  dispatch UOM; native receiving previously submitted only `stock_uom`. Android now
  retains the dispatch UOM, offers stock-unit entry for partial quantities, validates
  both units and preserves batch/serial allocations in stock units. Unrepresentable
  remainders use stock UOM. Existing saved retry commands remain unchanged.
- Verification: 122 targeted web tests and 9 native receiving/inspection tests passed.
  Two backend integration tests passed, including a request for two cartons followed
  by two one-carton receipts (24 stock units per carton), plus stock-UOM partial
  receiving. Web production build, native TypeScript, targeted client lint and
  Python Ruff checks passed. Android release APK rebuilt successfully; not installed
  as part of this follow-up.
- These follow-ups have automated coverage; the earlier live/device walkthrough
  predates them. No fresh physical-device visual sign-off is claimed here.
- Native receiving UOM fix: `0e42bb5`; shared selectors and subsequent pagination/action
  alignment: web `6123125`, native `d240ec3`; backend support/tests: `032a72f`.

## Coverage limits

This pass does not establish full coverage of serial-number tracking, custom stock
entry types/BOMs, multi-output valuation, end-transit/partial receiving, returns,
credit/split payments, restricted roles, external gateway payments, long-cart stress,
offline recovery, native dark/tablet layouts, rotation or hardware scanner/camera.
Those require separate live scenarios; automated coverage is not a substitute for
claiming those scenarios were exercised on-device here.

The test shift was closed, QA user/profile disabled and the original batch-tracking
setting restored. Test records are retained for audit; no user transactions were
deleted. QA servers and USB forwarding were stopped, and the normal application
was returned to the foreground. The separate QA APK remains installed but stopped.
The ordinary release APK was rebuilt successfully without the QA package override.
