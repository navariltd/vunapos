# Form validation audit — consolidated 22 December 2026

Scope: web/PWA, VunaPOS native and VMS Sales native. This is a source audit and
consolidated implementation pass, not an assertion of complete device validation.
Existing permission, offline, processing, payment-attempt and uncertain-save
locks must remain in force. Backend validation remains authoritative.

## Consolidated outcome

The identified local form-feedback gaps are implemented. There is no further
planned sequence of small validation passes. The dated entries below are a
history of the rollout; their “next” notes are superseded by this summary.

- Restaurant food exceptions, remake/rejection/waste, preparation stops and
  cancellation/correction reasons now expose local field feedback before an
  action is sent. Existing quantity limits, outcome requirements, saved command
  recovery, approval tokens and server rejection behavior remain authoritative.
- Web action dialogs reuse `useActionValidation` for inline messages, accessible
  error associations and first-invalid reveal/focus. Native food/stop validators
  now attach field identifiers to their existing local errors; their conditions,
  messages and payloads remain unchanged.
- Checkout gateway phone fields and native restaurant gateway amounts/references
  now expose local feedback. Native restaurant checkout reuses the existing
  `PosCheckoutFieldsCard.invalidFieldname` behavior for configured requirements.
- Web print review exposes a missing reason before retry/confirmation. Native
  line pricing reuses its existing local error with an error border and focus.
- Additional web inspection definitions now identify missing/duplicate parameter
  names, invalid min/max limits and missing acceptance values using the existing
  backend input rules. Formula evaluation and acceptance results remain on the
  server. Native currently adds selected manual parameters, not equivalent custom
  formula/range-editing controls; no unsupported native editor was introduced.
- Semantic web error tokens and native Paper/theme error roles are reused. No
  palette/branding changes, new dependencies or backend/API changes.

### Final checks and honest limits

- Web: full suite **955 tests / 159 files passed**; TypeScript passed.
- VunaPOS native: full suite **1,304 tests / 188 suites passed**; TypeScript
  passed, with additional focused checks after the final checkout-field test.
- VMS native: full suite **1,344 tests / 192 suites passed**; TypeScript passed.
- Targeted production-file lint passed except the pre-existing KitchenPrinting
  effect warning promoted to an error; its unchanged HEAD version fails the same
  rule. Web import-rule gate and all three repositories' diff whitespace checks
  passed.
- Full web lint still reports **6 errors / 2 warnings** in HeaderModeSelector,
  SearchSelect, AddressFields, configurationRealtime test, KitchenPrinting,
  SessionScreen and StockTrackingPicker. These existing unrelated findings were
  not concealed or suppressed by this rollout.
- Unknown server errors do not reliably carry field identifiers. Network,
  permission, concurrency, configuration and uncertain-payment errors therefore
  remain form-level messages. No human-message parsing or invented client-side
  financial/formula rules were introduced.
- Device/emulator, light/dark visual, hardware focus, screen-reader and keyboard
  acceptance remain explicitly deferred under **DEF-034**. Automated checks are
  not visual sign-off. No real payment, stock movement or kitchen action was
  executed by these mocked tests.
- Implementation is checkpointed in conventional commits across all three
  repositories. No builds, installations or pushes were performed for this pass.

### Components changed in the consolidated pass

- Web shared helper: `components/ui/useActionValidation.tsx`.
- Web restaurant: `RemakeItems`, `RecordWaste`, `RejectPreparedItems`,
  `StopPreparation`, `KitchenActions`, `KitchenPrinting`.
- Web checkout/inspection: `CheckoutDialog`, `QualityInspectionDialog`,
  `InspectionReadingsTable`, `InspectionParameterCell`, `inspectionValidation`.
- Both native clients: `FoodExceptions`, `PreparationStop`,
  `KitchenTicketActions`, `LinePricing`, `VisitGateway`, `BillSheet`,
  `VisitBillOptions`, `PosCheckoutScreen`; local validation metadata in
  `fieldValidation`, `foodException` and `preparationStop`.
- Tests: new web exception-dialog interaction coverage; expanded checkout
  gateway/inspection-definition tests; native food/stop/checkout-field tests.
  The older receipt test now asserts the intended persistent inline error and
  blocked confirmation instead of expecting the removed toast.
- Existing shared confirmation dialogs, Paper inputs/HelperText,
  `PosCheckoutFieldsCard`, gateway frames and semantic error tokens are reused.

## Standard

### Checkout usability follow-up — 2 January 2027

The checkout phase closes remaining client-side feedback gaps in the shared web
checkout and both native checkout implementations: valid date styling, required
date/reference feedback, attachment error borders, visible attachment-action
focus, and first-invalid native scrolling using `useValidationScroll`.
Required configured fields remain editable, and correction removes their inline
feedback. Missing shipping-address guidance respects profile-hidden controls.
This is a targeted follow-up, not another app-wide validation rollout. Existing
server errors without field identifiers remain form-level messages; device visual
acceptance is still tracked separately. See `checkout-usability-phases.md` Phase 5.

- Mark required fields before submission; do not turn untouched fields red.
- After an attempted action, use semantic danger borders and concise inline text.
- Associate errors with controls for assistive technology.
- Focus/reveal the first actionable error without clearing entered values.
- Remove corrected errors. Do not mislabel network/permission failures as input errors.
- Keep confirmation dialogs for consequential actions; use toasts for general
  outcomes, not as a replacement for persistent actionable field errors.

## Findings and implementation coverage

| Area | Evidence | Current coverage / next work |
| --- | --- | --- |
| Web native form controls | StockEntryForm and AddressFields rely on HTML required/type constraints | Added reusable ValidatedField around stock metadata/warehouse and address text/select controls: existing constraints, inline message, danger border, aria association, reveal ancestor details. Browser retains invalid-field focus. |
| Web custom selectors | SearchSelect had search-fetch error only, not selection validation | Added separate validationError API. CustomerAddresses now marks required editable links and focuses the first missing link on attempted save. Remaining selectors were reviewed in context: optional filters/searches and already initialized choices do not gain artificial required rules. |
| Native shared inputs | OutlinedInput had focus styling but no required/error contract | Added optional required marker, error border/text, accessibility hint and focus ref. Opt-in; existing consumers are not automatically validated. |
| Native customer creation | CustomerCreateSheet disabled Save for empty name | Save now identifies missing name inline and focuses input, without calling creation API. Both native clients updated. Processing lock preserved. |
| Native stock requests | StockLauncher throws a general date error | Same existing date-format check now also highlights and focuses Required by after attempted save in both clients. Calendar validity remains server-owned. |
| Native sign-in | SignInScreen already uses TextInput error and HelperText | Existing implementation retained. Full hardware focus-order audit outstanding. |
| Web customer creation | CustomerCreateFields uses noValidate and existing duplicate/phone checks | Missing name/type now have inline semantic errors and first-invalid focus after Save. Save remains processing/configuration-locked; duplicate suggestions and Create anyway semantics are unchanged. Phone feedback remains existing; server-only errors still use the form alert. |
| Native addresses | CustomerAddressBook has dynamic required labels and a general save error | Both clients now show per-field required feedback, text/picker error states, keyboard-aware scrolling and first-invalid reveal (text fields also focus). Corrections clear errors; read-only fields remain excluded. Conflict/network errors remain general and entered values survive. |
| Payments / checkout | Payment workspace uses generic notices, gateway errors and eligibility-disabled actions | Receive Payment now marks invalid/missing amounts and required ordinary-payment references/dates inline on attempted submission across web and both native apps; input focus and correction feedback are supported. Customer/invoice availability, offline, processing and gateway verification locks remain in force. Web checkout configured required fields now have inline errors, accessible associations and scroll/focus guidance; native checkout already provides required-field errors/focus and expanded details. Gateway local-input gaps are covered in the consolidated pass; server errors without field identity remain form-level. |
| Cash operations | Cash drop and bank deposit used disabled actions/general validation errors | Web now reveals required amount/receiver/PIN or deposit selection/reference errors on an attempted action and focuses the first invalid control. Both native apps map existing cash-drop validation to field errors and focus; deposit shows selection and slip-reference errors without opening confirmation or sending a request. Correcting fields clears feedback. Offline, processing, confirmation and original-attempt recovery remain intact. Automated tests cover invalid-input rejection and uncertain-deposit retry. Physical-device checks remain pending. |
| Stock entries and receiving | Some failures are section-level (items, tracking, warehouses) | Stock item-section messages cover missing rows, quantities and batch/serial allocation; web scrolls/focuses the affected section action. Native stock serialization errors carry section/item identity without changing rules; warehouse controls show local errors. Native editor now measures and scrolls to the invalid warehouse/item section. Receipt confirmation shows row-level errors, expands the first affected tracking section and scrolls to it; web also focuses the quantity control. Corrections clear inline errors. Immediate over-allocation rejection remains unchanged. Automated coverage passes; physical-device acceptance remains pending. |
| Quality inspection | Web/native use preview and save errors; native saves through save_inspection | Second pass adds positive sample-size and required non-manual reading/observation feedback on attempted save, focus and clearing after correction across all clients. Manual readings remain optional; result calculations stay server-owned. Additional web parameter definitions now have local name/range/acceptance-value feedback; formula results and server-only constraints remain authoritative. |
| Shift opening/closing | Existing amount parsers, zero defaults and closing blockers | Web opening/closing now mark invalid payment-mode amounts, associate inline errors and scroll/focus the first invalid field. Both native clients reuse ShiftBalance error/focus feedback in retail and restaurant opening/closing screens. Existing parsers, blank/zero semantics, expected balances, confirmations and blocking states are unchanged. Automated retail coverage passes; restaurant shift integration is type/lint checked, with device acceptance deferred. |
| Restaurant session forms | Conditional guest/customer/table requirements and operational locks | Reviewed active visit/order context: missing required tables already open selection; guest controls preserve non-negative/zero behavior and optional customer/default handling. No new required fields added. Placed-item cancellation now marks invalid quantity rows and missing reasons across web and both native apps; reason focus happens before approval/submission. Pending cancellation recovery and manager PIN rules remain intact. Remaining food/stop/correction/print reason dialogs are covered by the consolidated pass; visual acceptance remains deferred. |

## Verification

### Payment handover and order rejection — 22 December 2026

- Web SessionBill and both native VisitGateway implementations now mark a
  missing handover reason inline and focus the affected input before requesting
  handover. Corrections clear feedback. Processing locks, receipt context,
  permissions, shift/stale-state guards and existing recovery remain intact.
- Native handover errors/focus target the selected receipt when multiple receipt
  rows are present. Existing reason-value state is unchanged.
- Web QR rejection and kiosk cancellation now show required-reason feedback
  before sending a request or opening manager approval. Existing confirmation
  dialogs and manager-token requirements remain in place; this does not add
  guest-order workflows to the native app.
- Eight web tests pass (including correction, missing-reason rejection and
  kiosk manager-approval gating). Four gateway tests pass in each native client,
  covering handover context, stale-bill blocking and original-payment recovery.
  All three clients pass type checks and targeted production-file lint.
- Web handover itself was source/type/lint checked, not interactively exercised.
  Device acceptance remains deferred under DEF-034.
- Next: preparation-stop, waste/remake and print-job review field feedback.

### Walkout confirmation follow-up — 22 December 2026

- Web and both native apps now identify a missing walkout reason inline after
  confirmation is attempted, focus the reason field and clear corrected feedback.
  Web retains its existing 500-character constraint; native retains maxLength.
- Confirmation and submission remain separate from validation. Missing reasons
  do not reach the recording API. Existing balance, gateway, permissions, shift
  and in-flight restrictions are retained.
- Native validation-attempt state is separate from submission-attempt state:
  an empty-field attempt does not lock editing; an uncertain submitted request
  still locks its original reason and retries the same reviewed payload.
- Focused coverage: 5 web tests and 9 tests per native client, including
  existing pending-payment eligibility, credit/split checkout and the new
  empty-reason/correction and uncertain-result retry checks. Type checks and
  targeted lint also run; no device visual sign-off.
- Remaining restaurant forms identified by source inspection: QR/kiosk rejection,
  payment handover, preparation stop, waste/remake and print-job review reasons.
  These are not yet claimed complete. Device acceptance remains DEF-034.

### Manager approval follow-up — 22 December 2026

- Shared web manager approval marks the existing 4–6 digit PIN constraint inline
  and focuses the field. Both native restaurant approval sheets now identify an
  empty PIN inline rather than silently disabling Approve.
- Correcting the value clears local feedback; server verification failures stay
  separate. Existing per-client validation and server approval contracts remain
  unchanged. No new native PIN format rule was introduced.
- Immediate in-flight guards prevent repeated verification; native fields and
  dismissal are locked while verification/approval is processing.
- Focused automated tests cover missing PIN rejection without verification,
  correction, and native approval profile/action/token forwarding. Other
  restaurant operational dialogs and deferred device acceptance remain open.

### Receive gateway follow-up — 22 December 2026

- Web Receive gateway now identifies invalid/missing amounts, missing STK phone
  numbers and missing direct C2B references inline, with first-invalid focus.
- Both native Receive gateways now identify missing STK phone numbers and invalid
  amounts using the existing checks, without sending a request. Correcting input
  removes the field feedback. Pending/verified locks remain unchanged.
- Native C2B search retains its existing minimum query length and selection
  eligibility rules; no new phone-format rules or payment retry behavior added.
- Native gateway hooks currently expose server errors as message strings, without
  field identifiers. They remain gateway-level errors; no parsing of human
  messages to guess field associations or payment outcomes.
- Broader checkout gateway field coverage and structured server-error mapping
  remain follow-up work, not claimed complete by this pass.
- Emulator/device visual acceptance is explicitly deferred in DEF-034.

Automated tests cover field error appearance, correction, retained values,
required customer rejection without API calls, and existing stock/address flows.
Record actual command results in the task handoff. Light/dark, keyboard,
screen-reader and device visual acceptance remain outstanding.

### Stock completion pass

- Reused native keyboard-aware scroll surfaces with an optional cart scroll ref;
  selling carts retain their existing defaults.
- Added native scroll-target measurement tests and receipt correction tests in
  both applications. Receipt confirmation still only updates local selection;
  Save remains a separate action and submission safeguards are unchanged.
- Added web receipt expansion/focus/correction regression coverage.
- ADB reports no connected device; no APK installation or physical-device visual
  sign-off is claimed for this pass.
