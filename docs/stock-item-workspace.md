# Shared stock item workspace

Status: implemented; automated checks and representative live web/Android workflows
passed. Follow-ups and remaining coverage are recorded in
[live acceptance](stock-selling-acceptance-2026-12-17.md).
Updated: 2026-12-17. Scope: Material Request and Stock Entry creation/editing only.

## Workflow

- Each transaction section has **Add items**, opening a dedicated catalogue and cart.
- The selector copies only that section. Confirm items returns the selection to the
  editor; it does not save or submit. Cancel discards selector changes.
- Action placement follows the selling workspace: the top Back action cancels the
  selection, the top cart close control only dismisses the drawer (retaining its
  selection), and Confirm items is the sole bottom cart action. No duplicate Cancel
  button is placed below confirmation on web or native.
- Parent warehouses, dates, remarks, custom fields and draft revision remain intact.
- The selling cart is not used as a stock transaction store.
- Desktop uses a persistent cart; narrower widths use the existing drawer and cart
  action. Search, catalogue cards, stock information and grid/list presentation are
  reused from Home. Selling prices, taxes and customer/payment controls are omitted.
- Stock valuation and batch/serial allocation remain available in the selection
  cart. Existing save/submit validation remains authoritative.

## Shared components and changes

Web (`vunapos_spa/src`):

- `features/stock/StockItemWorkspace.tsx`: composed catalogue/cart screen and compact
  selected-item table/mobile rows.
- `features/stock/RequestItemSelector.tsx`: isolated request selection and barcode UOMs.
- `features/stock/RequestPage.tsx`, `StockEntryForm.tsx`: parent editor integration;
  entry selector retains valuation, tracking and applicable metadata controls.
- `features/pos/components/SellingWorkspace.tsx`, `CartLineSummary.tsx`: optional
  non-financial presentation; existing selling defaults retained.
- `ItemSearch.tsx`, `SellingShortcutHelp.tsx`: contextual shortcut descriptions.

Android (`/home/manu/projects/vunapos_mobile-shifts/src`):

- `features/stock/StockItemSelector.tsx`: temporary selector state, search/scanning,
  shared cards, drawer, responsive persistent cart and Confirm/Cancel.
- `StockLauncher.tsx`, `StockItemRow.tsx`, `model.ts`: editor sections, compact item
  rows and stock display metadata.
- `features/pos/components/QuantityStepper.tsx`: presentational quantity control,
  reused by `PosCartScreen.tsx` and stock rows. Transaction-specific validation and
  commit handlers remain in their owning workflows.
- `PosItemCard.tsx`, `PosItemListRow.tsx`, `PosSellingWorkspace.tsx`: optional
  non-financial catalogue presentation, retaining selling defaults.

Existing semantic surface, border, text, primary and error tokens are reused on both
platforms. No new dependencies, transaction stores or backend write contracts.

`vunapos/services/stock_entry_creation.py` adds image and selected-warehouse Bin
quantity to the existing permission-checked item lookup response. This does not alter
eligibility, warehouse authorization or valuation calculations.

## Purpose mapping and existing limits

| Purpose | Sections |
| --- | --- |
| Material Request | Requested items |
| Material Receipt | Incoming items |
| Material Issue | Outgoing items |
| Material Transfer | Items to transfer |
| Material Transfer for Manufacture | Existing backend does not expose an editable POS layout; Desk-managed |
| Manufacture | Consumed materials; Finished goods |
| Repack | Consumed items; Produced items |

Custom types continue to use their existing purpose/layout mapping. The current POS
backend permits one finished item for Manufacture and requires valuation for multiple
Repack outputs. No new BOM authoring or separate scrap/by-product section is added:
workflows unsupported by the existing editor remain unsupported/Desk-managed. Existing
catalogue eligibility and profile restrictions remain unchanged. Request and entry
selectors now fetch 60-item pages on demand as the user approaches the end of the
list. Existing API callers retain their default page sizes and array responses;
optional `start`/`page_length` parameters enable paging (server-capped at 60).
Search resets paging, not selected rows. Failed subsequent pages preserve loaded
items and expose Retry; overlapping requests and obsolete search responses are
ignored. Barcode lookup remains independent of the currently displayed page.

## Verification

- Web: 187 tests passed across stock and retail POS suites, including selector
  confirmation/cancellation, persistent/drawer composition, quantity Escape handling,
  preserved draft revision/metadata, batch allocation and selling regressions.
- Android: 124 tests passed across stock editor/contracts and retail cart/card/drawer
  suites. Includes section isolation, cancel/reopen, no write on confirmation,
  purpose labels and original selling-cart editing.
- Backend: all 83 `test_stock_operations` integration tests passed on
  `ci-vunapos.localhost`, including the new warehouse-balance/image test.
- Web production build, native TypeScript check, targeted ESLint and Python Ruff checks
  passed. Android release build passed. A separate QA APK was subsequently installed
  on the attached CS50C for real selling and stock transactions; the normal app was
  not replaced or cleared.

## Outstanding acceptance checks

Incremental catalogue follow-up: 58 targeted web tests, 29 native stock tests and
two backend integration tests passed, including 63 non-selling items across page
boundaries, deterministic ordering and barcode lookup beyond the first page.
Web build, native TypeScript, targeted client lint and Python Ruff checks passed.
Android release build also passed; this incremental-loading build is not installed.
An isolated browser component harness exercised actual scrolling with 63 fixture
items at 390px, 768px and 1440px widths: each requested offsets 0 and 60 only,
displayed all 63 and retained the selected item. Light phone/desktop and dark tablet
screenshots were reviewed. This is presentation/scroll evidence, not an additional
authenticated transaction test. Physical-device incremental scrolling remains
unchecked. Screenshot evidence is temporary under
`/tmp/vunapos-live-qa-tGEWlj/catalogue-pages-*.png`.

- Web selector screenshots captured at phone, tablet portrait/landscape and desktop
  widths in both themes; representative screenshots reviewed. Physical Android
  request cart reviewed in light mode. Native dark mode and tablet remain unchecked.
- On-device keyboard, hardware scanner, camera permission and rotation checks.
- Visual review of long names/UOMs, large quantities, tracked items and required custom
  fields on the connected POS device.
- Stock details/receipt detail redesign remains deferred under DEF-031. This change
  does not redesign those screens or add new BOM/scrap workflows.
