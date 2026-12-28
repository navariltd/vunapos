# Stock forms refinement

Uses the `vunapos-ui` Quiet Professional conventions. This continues the stock list, catalogue and document-details work without replacing stock calculations, APIs, permissions or receipt recovery.

## Stages

- [x] Implement focused receiving workspace on web and Android.
- [x] Web phone/tablet/desktop fixture checks in light and dark themes.
- [ ] Native on-device receiving visual review, keyboard and rotation checks.
- [ ] Quality Inspection form, template picker and responsive readings.
- [ ] Inspection Actions dropdown and ordinary-transition interaction parity.
- [ ] Remaining request/entry fields, tracking selectors and confirmations.
- [ ] End-to-end cross-platform acceptance of the completed forms family.

## Receiving implementation — 2026-12-17

Web `ReceiveStockDialog.tsx` uses the existing `OutlinedField` and Button components. Mobile fills the viewport with safe-area padding; desktop retains a centered workspace. Flat item rows show remaining/accepted/left quantities, with expandable batch/serial allocations and errors kept visible. Back/dismiss is in the header; the primary footer action is full width on phones. Collapsed allocation controls are excluded from the keyboard focus trap.

Android `ReceiveStockForm.tsx` reuses `StockItems`, `StockFooter`, `KeyboardAwareFormScroll`, outlined Paper inputs and the selling semantic palette. `TransferScreen.tsx` opens this focused form instead of showing editable quantities within transfer details. Parent-owned quantities survive Back and reopening. Android Back returns to details rather than leaving the stock screen. Existing submission confirmation, journal persistence and uncertain-response replay remain in the parent handler. Recovery bypasses editing and retries the original command.

No receiving calculations or write APIs changed. Existing defaults remain platform-specific: web preselects remaining quantities; native starts empty. Native tracked quantities are entered per allocation; web also retains its aggregate accepted-quantity input. These existing interaction differences remain for follow-up review, not hidden as complete parity.

## Validation

### Transfer catalogue and accepted cart — latest web iteration

- Removed the explanatory "Unsaved · Stock has not been received" line from both web and native receipt reviews. Save remains the primary action; errors, offline validation and draft-only persistence remain unchanged.
- Receipt review sizing correction: web desktop/tablet uses a centred, content-height panel capped at 768px with a scrollable body for long receipts; phones keep the full-height focused layout. Primary label is now **Save** on web and Android, retaining draft-only persistence and separate submission. Web 31 focused tests and native 20 receiving tests pass; web rebuilt and responsive review fixtures checked.
- Native catalogue/cart parity now implemented in `ReceiveStockForm`: shared Home product grid/list, search/scanner, floating cart, drawer, quantity stepper and cart footer. Outstanding transfer rows are preselected; duplicate codes retain separate source-row identities. Confirm items is local-only and opens the unsaved review; Save draft sends `save_draft:true`, then existing receipt details owns inspections/submission. Legacy journal retries preserve their original payload; new retries preserve the draft-only flag. Cancelled edits restore the confirmed snapshot. Transfer quantity badges do not open unrelated warehouse balance lookups.
- Native validation: 102 targeted stock/receipt/workflow/catalogue/cart tests passed, TypeScript passed, lint has no errors (existing ShiftForm warning). Connected phone screenshots reviewed in light/dark themes for catalogue, compact cart, expanded tracking and unsaved review. Verified excess quantity toast, removal/restoration and partial confirmation without saving/submitting live stock. Tablet/wide layouts covered by render tests, not a physical tablet. Scanner matches transferred item codes and serials; arbitrary barcode lookup remains unsupported here, as on web. Final release APK installed and left on the receiving catalogue with all remaining items selected; original light/system appearance restored.
- Native receiving limit parity: `ReceiveStockForm` now rejects over-limit quantity and batch/serial edits before updating parent state and uses the existing deduplicated toast. `receiptEditLimit` respects selected UOM conversion and stock precision. Native TypeScript and 78 stock/receipt/workflow tests passed; lint has no errors (existing ShiftForm array-type warning). Device-specific release APK built and installed. On connected POS device, transfer MAT-STE-2026-00557: entering 6 against 5 remaining was rejected; valid 5 was retained after another excess edit; reducing to 4 showed 1 left in transit. No receipt saved or submitted. This fixes validation behavior only; native still uses the previous receiving layout.
- Receipt over-limit edits are now rejected before changing quantity or allocations, using the existing timed feedback toast. Applies to stepper/direct entry (converted to stock UOM) and batch quantities. Existing mismatch/precision/server validations remain. The stock form audit also found that the separate outgoing batch picker permits invalid draft allocation input while preventing confirmation, and native receiving retains its previous inline-validation behavior; neither was changed in this web receiving fix. Material Requests and incoming/produced stock are not capped by warehouse availability.
- Receiving rows now reuse the actual selling `CartLineSummary`: identical title/code, expansion/removal controls, compact quantity stepper and adjacent UOM. Receipt transit/remaining quantities replace selling financials; batch/serial allocation controls are disclosed beneath the row, with errors visible. No changes to the selling component itself.
- This row correction passed TypeScript, targeted ESLint and 60 stock/selling tests. Responsive browser fixtures covered phone, tablet and desktop in both themes, including open phone/tablet carts; web assets rebuilt. Native remains unchanged in this review iteration.
- Web receiving now opens `StockItemWorkspace` using only the transfer's outstanding rows, all selected initially. Reuses Home grid/list, search, floating cart/drawer and fixed Confirm items footer. Cart edits retain receipt UOM and allocation validators; removed rows can be restored from the transfer catalogue.
- Confirm items opens an unsaved receipt overview without API writes. Edit items returns to the selection; cancelling that edit restores the confirmed snapshot. Save draft calls `end_transit(save_draft=true)` then opens existing receipt details for inspections/workflow/submission.
- Added optional draft-only backend mode with mode-aware retry fingerprint. Legacy callers keep their existing submission behavior. Integration test verifies zero destination stock until explicit completion and safe same-key retries.
- Shared product grid supports optional row identity for duplicate item codes. Transfer quantities suppress the warehouse-stock info lookup so the badge cannot imply unrelated warehouse availability. Selling defaults remain unchanged.
- Current implementation is web/PWA only. Android still uses the previous receiving form and has not been rebuilt for this catalogue flow. Catalogue images are absent when transfer details do not supply them. Scanning here matches transferred item codes/serials, not a general barcode lookup.

### Receiving desktop review correction

Latest review supersedes the table composition below: a 704px maximum-width cart-style dialog now uses flat item rows, receive/UOM controls, one Available/Remaining line and a full-width primary action. Bulk Accept all/Clear quantities are in the existing StockMenu overflow. Removed table headings, instructional banner and selected-count footer. Phone remains full-screen. Web-only review iteration; native parity awaits approval of this composition.

- Replaced the fixed-height desktop modal with a content-sized, maximum-height dialog; mobile remains full viewport.
- Grouped destination with the transfer reference, removed repeated desktop amount labels and the redundant full-selection footer line.
- Positioned quantity and UOM together and moved the batch disclosure beneath the item identity. Expanded allocations remain within the same item row, with errors forcing visibility.
- Rebuilt web assets and repeated stock tests plus representative light/dark responsive fixture checks. This correction is web-only; native was not changed or installed in this pass.

- Web stock tests, TypeScript and targeted ESLint passed.
- Native tests cover carton quantities, partial receipts, exact tracking identities, uncertain-response replay, explicit draft selection, returning to the receiving form and over-allocation rejection.
- Browser fixture renders at 390, 820 and 1440px, each in light/dark mode: no page overflow or runtime errors. Phone/light and desktop/dark screenshots visually reviewed.
- Android release built; no device connected via ADB during this stage, so no installation or native visual sign-off.
- No live receiving or stock submission performed. Quality Inspection and the other form stages above are not implemented yet.
