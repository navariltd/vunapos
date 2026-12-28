# UI feedback conventions and audit

Reviewed 2026-12-16: VunaPOS web/PWA and vunapos_mobile.

## Convention

| Situation | Presentation |
| --- | --- |
| Completed action, informational acknowledgement | Existing auto-dismiss toast; include document reference where useful |
| Ordinary request failure | Error toast; preserve entered data and existing retry/idempotency rules |
| Missing/invalid input | Inline, close to the input; clear when corrected or explicitly dismissed |
| Destructive, irreversible or consequential decision | Existing confirmation dialog with Cancel and an explicit action |
| Pending/uncertain gateway outcome, failed invoice posting, stock/permission blocker | Persistent contextual status with the existing recovery actions; never replace with only a disappearing toast |
| Loading, offline, empty list, unavailable data | Contextual state, not repeated toasts on every render |

Do not show a toast and a permanent duplicate banner for the same ordinary action. Payment verification and document submission remain distinct.

## Applied

- Web `PaymentsPage`: receive/reconcile success uses `uiFeedbackStore`; request errors use its error toast. Validation/load errors remain contextual; validation errors can be dismissed. Gateway status/error presentation remains unchanged.
- Native `PosPaymentsScreen`: existing receive/reconcile success and error toasts retained; duplicate ordinary request-error banners removed. Validation and gateway status retained.
- Web `ShiftCashActions`: successful cash drops and bank deposits use the same toast store, replacing permanent acknowledgement text. Confirmation and validation retained.

## Other candidates identified (not blanket-converted)

| Location | Finding / next review |
| --- | --- |
| Web `KitchenNotes` | Persistent saved-note acknowledgement; suitable for toast, but preserve queued/not-queued distinction |
| Web `StockReceiptDetails` | Receipt result includes next-workflow guidance; split acknowledgement from persistent workflow status before converting |
| Web `StockEntryForm` | Message state is validation/save failure, not success; keep contextual validation and review failure feedback separately |
| Native `FoodExceptions` | Success, validation and uncertain outcomes share one message; separate semantics before changing presentation |
| Native `PosInvoiceReturnScreen`, `PosInvoicePaymentSheet` | Result panels contain document/action context; not interchangeable with a toast without checking retained actions |
| Native forgot-password / barcode scanner | Instructions and scan errors are contextual, not transaction-success banners |
| Stock/restaurant native `Alert.alert` calls | Sampled calls confirm submission, receipt, discard or cancellation; retain confirmation semantics |

This is a source audit, not an assertion that every message and role-specific screen has been visually reviewed.

## Customer history density

- Existing customer-details API defaults to 20 invoices and 20 payments and caps each requested limit at 100. Neither client requests unlimited history.
- Both clients initially display five rows per section, with Show more in increments of five and Show fewer. This reveals only the fetched recent records, not full-history pagination.
- No nested scroll areas or financial/API changes introduced.
