# Checkout usability improvements

These are active implementation phases, not deferred work. Apply changes to web/PWA,
VunaPOS Android and VMS Sales Android where applicable.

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

Pending investigation and implementation. Check how restoring, editing, saving and
clearing a held draft interact. Clearing must not leave an empty invoice behind.
Delete only where existing permissions and lifecycle rules permit; protect documents
with payments, reservations, links or workflow obligations. Confirm destructive removal.

## Phase 3 — Full-screen Android link selection

Pending. Use one consistent searchable, scrollable selection experience for customer,
shipping address and other supported link fields. Preserve eligibility, search semantics,
keyboard behaviour and cancellation without changing the current selection.

## Phase 4 — Unified Sales Orders list

Pending. Combine draft and submitted orders, with status filters; preserve record
permissions, document-specific actions, incremental loading and navigation context.

## Phase 5 — Visible field validation

Pending. Audit web and Android submit/save paths for missing-field highlighting,
inline error text, accessibility announcements and revealing/focusing the first invalid
field. Keep server validation authoritative and preserve form values on failure.
