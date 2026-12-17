# Stock details refinement — 2026-12-17

Scope: Material Request, incoming transfer, receipt and manual Stock Entry details. Lists, creation forms, stock calculations and write APIs are unchanged. Uses the `vunapos-ui` Quiet Professional conventions.

## Implementation

- Web: `StockTransactionDetails.tsx`, `StockReceiptDetails.tsx`, `ManualStockEntries.tsx` use shared `StockDocumentUi.tsx`, `stockDocument.css` and `stockDetailsPresentation.ts`.
- Android: `StockDocumentScreen.tsx`, `TransferScreen.tsx` use shared `StockDocumentUi.tsx`; `receiveTransfer.ts` declares the existing read metadata consumed by the views.
- Reuses Button, confirmation dialogs, inspection workflow, Sheet, existing semantic palettes, status presentation and invoice-style flat sections. No new dependency.
- Permitted server transitions live in an orange Actions menu, not separate workflow cards. Standard Submit is suppressed when a workflow exists. Existing confirmations, revision checks, reloads and request locks remain.
- Header actions on wide screens; anchored action area on narrow screens. Web positions above the mobile navigation and beside the tablet rail. Native uses the existing focused route and safe-area container.
- Compact tables become structured mobile rows. Transfers combine sent units and stock equivalents; shared warehouse routes avoid repeating warehouses in each row.
- Entry grouping uses actual purpose and finished/scrap roles, including custom entry type names. Company, owner and workflow name move into Additional information.
- Refresh is in overflow; Open in Desk remains web-only. Request-linked transfers are now visible on Android subject to existing receive access.
- Receipt warnings and quality inspection actions remain visible. Multiple eligible drafts require explicit selection; none are automatically submitted/deleted. Unconfirmed receipt retry still replays the original command.

## Read response metadata

`stock_entry_creation.details()` now includes purpose, posting date/time, company, owner, stock quantity, legacy batch/serial fields and finished/scrap flags. These are read after field-level permission filtering. Existing keys and write contracts remain intact. Deploy backend and clients together for complete purpose grouping; older responses fall back to Items.

## Verification

- Web stock suite: 49 tests passed, including workflow-menu interaction and purpose/warehouse grouping.
- Native stock screen suites: 30 tests passed covering workflow transition/revision, editable draft handling, partial carton receipt, uncertain-receipt retry, inspection, explicit multi-draft selection and Android Back dismissal of the footer workflow menu.
- Backend: five integration tests passed for tracked entry creation/edit/submission across supported purposes, workflow permission/revision checks, explicit receipt transitions, inspection completion and draft receipt retry. Added assertions for details purpose, stock quantity and output roles.
- TypeScript and targeted ESLint checks on both clients; Ruff on modified Python files.
- Web production build and Android release build.
- Browser component harness: all four details views at 390px light, 820px dark and 1440px light; no horizontal overflow or runtime errors. Screenshot review checked warehouse routes, mobile item rows, workflow dropdown, inspection blocker and Repack groups. Corrected a green overflow treatment and locale-dependent dates found during review.

## Remaining validation

- Harness uses fixture responses, not authenticated live workflows. Full app navigation/footer placement, keyboard/menu focus and every permission/state combination still need live walkthroughs.
- Updated APK installed on the connected CS50C (720×1440) after the user unlocked it. Native phone portrait walkthrough covered Material Request `MAT-MR-2026-00249`, incoming transfers `MAT-STE-2026-00497` and `00519`, draft receipt `00512`, submitted receipt `00520`, and Repack `00537`, using the existing Administrator/Ruiru Depot session. No stock writes were performed.
- Verified carton/stock equivalents, consumed/produced grouping, batch identity, request-to-transfer navigation, inspection status visibility, multiple-draft selection, overflow, anchored actions, scrolling and additional information. Light and dark screenshots reviewed. Returning restored the stock list context.
- Device testing found the native footer workflow menu overlapping Android navigation. Replaced its narrow-screen placement with a safe-area-aware menu above the footer; verified placement and Android Back dismissal without leaving the document. Corrected inherited green secondary links. Opened and cancelled the workflow confirmation without submitting.
- Outstanding device issue: Android top status-bar icons remain dark against the dark theme on this CS50C, despite route-level status-bar appearance options. The final installed build confirms this remains unresolved; do not treat dark-mode system-bar contrast as passed.
- Native tablet, rotation, accessibility font scaling and restricted-role visual walkthroughs remain pending. No live workflow transition or stock submission was performed; transactional checks remain the automated/backend tests described above.
- Browser screenshots cover representative themes/widths, not every combination. No claim of exhaustive end-to-end acceptance.
- Existing Vite chunk-size/config and Gradle deprecation warnings remain outside scope.

No commits or pushes have been made for this details work yet. Unrelated printing edits were left untouched.

## Workflow interaction follow-up

- Ordinary request, stock entry and receipt transitions now execute immediately from Actions on both clients. Standalone non-workflow submission/receiving confirmations remain unchanged.
- Cancellation destination status is included as additive `next_docstatus` metadata; clients retain confirmation for cancellation and recognizable destructive/rejection labels, including compatibility with older responses. No permission or transition rules changed.
- Existing revision/review validation and reloads remain; manual web entries now also use an immediate ref lock to block repeated clicks.
- Follow-up checks: 50 web tests, 32 native tests, three backend workflow integration tests, TypeScript and targeted lint passed. Native tests explicitly verify immediate Send for approval and confirmation for a custom-named transition to cancelled status.
- This follow-up has not yet been rebuilt or installed on the device; the installed APK is the previous stock-details validation build.
