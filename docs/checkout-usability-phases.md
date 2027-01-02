# Checkout usability improvements

This plan covers active implementation phases and recorded follow-ups. Explicitly
postponed work is also tracked in [deferred work](deferred-work.md). Apply changes
to web/PWA, VunaPOS Android and VMS Sales Android where applicable.

## Phase 1 — Sale-type policy and creation feedback

Implemented; awaiting live review:

- Optional POS Profile **Lock Default Sale Type** setting, disabled by default.
- Applies when credit sales are allowed; locks checkout to the configured cash/credit default.
- Enforced at checkout on the server as well as in all three clients.
- Preserve manager-approved restaurant walkout authorization.
- Remove checkout workflow banners and show concise creation feedback.
- Keep queued submission and failed workflow-action warnings distinct from successful creation.

Deployment requires the usual backend migration to create the new custom field,
followed by refreshed profile configuration and updated clients.

## Phase 2 — Clear restored drafts safely

Implemented; awaiting live review. The existing Clear cart confirmation is unchanged;
no additional confirmation or deletion dialog is introduced.

- Delete saved Sales Invoice, POS Invoice and Sales Order drafts rather than saving empty documents.
- Clean up a saved source even when the cart has no remaining items.
- Preserve read/write access, assigned-profile restrictions, workflow edit rules, queue locks and manager PIN checks.
- Clear may bypass Delete permission only for the cashier's own POS-marked draft sale invoice
  (Sales Invoice or POS Invoice). Other documents, including Sales Orders, require normal Delete permission.
- Block drafts with checkout or gateway payment activity, and retain Frappe's normal link checks.
- Roll back failed deletion and retain the cart on rejection.
- Refresh held/history caches without treating a successful deletion as failed if refresh fails.
- Preserve the empty response shape for older clients; the server does not save that empty object.

## Phase 3 — Full-screen Android link selection

Implemented in both Android codebases; physical-device review pending.

- Shared `SearchSelectionScreen` and `SearchSelectionRow` provide a full-screen
  surface, back navigation, pinned search, safe areas and keyboard-aware scrolling.
- Customer selection reuses the existing permission/profile-scoped search and
  customer creation hooks, including server-normalized phone matching and retry states.
- Cart shipping-address search no longer clears the selected address while typing.
  Selection or an explicit Clear action is required to change it.
- Checkout Link fields and address-form Link pickers reuse the same screen while
  retaining their existing search loaders, filters and validation boundaries.
- Closing or cancelling retains parent form/cart state. A customer creation that
  finishes after cancellation must not select that customer into the sale.
- Tests cover selection, cancellation, native Back, long/scrolled results, explicit
  clearing, loading/error/retry, permissions, retained values and light/dark tokens.
- No backend API or web/PWA presentation changes. No APK built or installed for this
  phase yet; actual keyboard, safe-area and touch behaviour need device review.

## Phase 4 — Unified Sales Orders list

Implemented across web/PWA and both Android codebases; live/device review pending.

- One Sales Orders tab replaces separate submitted and draft order tabs.
- Status filters include Draft, Submitted and Cancelled, while retaining existing
  ERPNext business-status, date, customer, search, shift and payment-mode filters.
- The read-only history endpoint adds `document_type="All Orders"`. Legacy `Order`
  and `Draft Order` requests keep their original document-state scopes.
- Use one permission-aware, consistently ordered query for the combined list and
  incremental loading; document-state filters remain database-paged. Existing
  fallback handling for business-status/payment-mode filters is unchanged.
- Old Draft Orders navigation restores into Sales Orders with the Draft filter.
  Re-selecting the active tab does not clear its filters or loading position.
- New cache identities prevent reuse of old submitted-only results. Document
  details retain their existing state/permission-based edit and checkout actions.
- Financial summaries remain server-authoritative and exclude unsubmitted drafts;
  the order summary is labelled Submitted total and hidden for the Draft filter.
- Tests cover mixed states, status filtering, navigation migration, lazy loading,
  legacy API compatibility, permission denial, scope restrictions and real draft reads.
- Deploy the updated backend before updated APKs: the new combined query mode must
  exist on their business server. No APK build/install or device sign-off yet.

## Phase 5 — Visible field validation

Implemented across web/PWA and both Android codebases; device review pending.

- Reused the earlier form-validation audit and existing controls instead of
  repeating an app-wide rollout. This pass closes specific checkout gaps.
- Valid credit due dates no longer appear red. Missing/past due and delivery
  dates show inline errors after a completion attempt and clear when corrected.
- Missing bank references get error borders and inline feedback. Completion can
  reveal missing editable fields without allowing invalid submission.
- Required configured fields, including links and attachments, retain visible
  feedback. Android marks all missing configured requirements after an attempt.
- Web focuses the visible attachment action, not its hidden file input. Native
  checkout reuses content-relative validation scrolling for configured fields,
  dates and references, alongside existing keyboard-aware form scrolling.
- Missing-address feedback remains actionable even when profile configuration
  intentionally hides address selection; it does not expose a hidden selector.
- Preserve pending upload, server-preview, duplicate submission, payment verification,
  permissions and backend validation. Existing form values remain intact.
- Focused checkout/attachment/scroll tests, typechecks and changed-component lint
  cover this pass. Actual APK keyboard/scroll and responsive visual acceptance
  remain part of the existing device review, not claimed complete here.
- Server errors without field identifiers remain form-level messages; this does
  not infer field associations by parsing arbitrary human error text.

## Phase 6 — Dismiss search keyboard after adding an item

Implemented across web/PWA and both Android codebases; device review pending. See
[DEF-037](deferred-work.md#def-037--dismiss-the-search-keyboard-after-successful-item-selection).

- On mobile web/PWA and both Android apps, dismiss the search keyboard after an
  item is successfully added so the floating cart button and updated count are visible.
- Keep the keyboard open when adding fails; preserve the search query and results.
- Opening variant, UOM, batch or serial selection must not count as a successful
  addition. Respect any input that the next selection step requires.
- Reuse the shared catalogue behaviour where applicable without changing desktop
  keyboard shortcuts or stealing focus from another field during an asynchronous add.
- Verify successful and rejected additions, repeated additions, selection dialogs,
  scrolling and cart-count visibility with the keyboard open across the mobile clients.

Implementation reuses one guarded search-dismissal helper per platform in retail,
restaurant and stock catalogue flows. Web limits automatic blur to touch-pointer
contexts; desktop focus and shortcuts are preserved. Native dismissal requires
the original search field to remain focused, with the keyboard visible when the
add started. Restaurant callbacks run only when the validated edit commits, not
when an edit is rejected or superseded. Existing search queries and selection
rules are unchanged.

Focused tests cover acceptance/rejection, repeated additions, variant and bundle
steps, focus changes during asynchronous updates, stock selection and desktop
shortcuts. Typechecks pass for all clients. Native targeted lint passes; web lint
still reports the pre-existing `set-state-in-effect` finding in `SessionScreen`.
No APK installation or physical keyboard/safe-area/cart-button visual sign-off is
claimed. This completes implementation of the six planned phases; the existing
live/device acceptance work remains outstanding, not a new implementation phase.
