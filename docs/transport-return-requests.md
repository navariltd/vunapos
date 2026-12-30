# POS return requests — implementation progress

Return requests coordinate a physical customer/depot return through the installed
Vuna Transport application. They are distinct from VunaPOS's existing immediate
invoice return/credit-note action. Creating or submitting a request must not
implicitly refund money or post a stock movement.

## Stage 1: capability gates and source preview

Implemented:

- POS Profile controls `vunapos_allow_customer_return_requests` and
  `vunapos_allow_depot_return_requests`, both defaulting to off.
- Bootstrap `return_requests` capabilities gated by site installation, profile
  settings and the current user's Return Request read/create permissions.
- `vunapos.api.return_requests.capabilities` and `.preview`, using the existing
  response envelope and authorized profile resolution.
- Customer source restricted to a submitted, non-return VunaPOS Sales Invoice
  belonging to the current profile/company. Transport resolves its linked
  Delivery Notes where needed; the POS does not invent stock provenance.
- Depot source restricted to a submitted incoming Stock Entry into the profile's
  enabled company warehouse, excluding Add-to-Transit vouchers.
- Item loading delegates to Transport's `populate_source_items`; live return
  balances, UOM conversion, batch/serial identity and existing reservations stay
  authoritative there. The result is an unsaved preview, not a reservation.
- Direct POS Invoice sources return an explicit unsupported message. They are
  never silently mapped to Sales Invoices.

The settings are registered through the existing `after_migrate` custom-field
setup. No roles are granted and no profile is automatically enabled. The optional
app is not imported during bootstrap or when it is absent from the current site.

## Backend and web implementation

- Draft creation and editing reconstruct eligible source rows through Transport,
  validate quantities/reasons and serial selections, retain authoritative UOMs,
  and enforce source/profile provenance and document permissions.
- New saves use a user/profile-scoped idempotency key. An identical retry returns
  the saved request; a different payload with the same key is rejected. Existing
  drafts require the current modified timestamp.
- Request lists and details are scoped to the original invoice/receipt and POS
  Profile. List access currently requires the same read/create capability as the
  editor; read-only request roles are not exposed through this integration yet.
- Workflow actions are obtained from Frappe, checked again before execution, and
  followed by a document reload. A separate Submit action is available only when
  no workflow controls submission and the user has submit permission.
- Web/PWA entry points exist in Sales Invoice, received-stock and eligible
  submitted Stock Entry details. A shared editor supports quantities, reasons,
  return warehouse, delivery method and customer pickup addresses.
- Editing reloads live availability without losing saved quantities, reasons or
  pickup addresses. It refuses to silently drop a saved item that is no longer
  eligible. Saving returns to request details rather than submitting it.
- Shared LinkCombobox, buttons, dialogs, workflow menu and semantic theme tokens
  are reused. Actions are disabled offline and while requests are processing.

### Stock-style item selection

- Request return opens the source-bound catalogue/cart, using the existing stock
  workspace on web and selling/receiving catalogue, drawer and cart primitives on
  native. No general inventory items or selling prices are exposed.
- Each eligible source line remains distinct, including repeated item codes and
  batches. Search and scanning are restricted to the returned source data: item
  codes/serials, not arbitrary catalogue barcode lookup.
- Quantities cannot exceed the supplied availability. Source UOMs are retained;
  serial selections must match the requested stock-unit equivalent. The server
  still revalidates availability on Save.
- Confirm items commits the temporary selection to the parent request editor;
  it does not save or submit. Cancel discards only unconfirmed selection edits.
  Reopening restores the confirmed quantities and serials without losing reasons,
  warehouse, delivery method or pickup addresses.
- The editor shows a compact stock-style item summary plus logistics fields and
  Save. Saved request details use stock sections, status and permitted actions.
  Web now uses a focused full-screen document view instead of a confirmation form.

### Verification

- 25 focused Python tests pass, covering capabilities, source restrictions,
  authoritative item data, serials, duplicate retries, stale edits and workflows.
- 27 targeted web tests pass across return selection/editor, receipt workspace,
  request selection, stock document UI and invoice details. These include distinct
  source rows, selection cancellation, serial matching and preserving revisions.
- Targeted ESLint, TypeScript build checks and Python Ruff checks pass.
- Local Transport smoke tests create customer/depot drafts, retry saves, read
  details/list results, edit a depot draft and reject stale edits. Test records
  are rolled back; no request is submitted and no stock/refund is posted.
- Optional custom fields are registered locally. Neither profile switch has been
  enabled and no user permissions have been granted automatically.

## Native clients

- VunaPOS Mobile and VMS Sales now have the same request entry points in submitted
  Sales Invoice details, submitted Stock Entry details and receipt details.
- Both use the same backend capability/source gates, preview, save, details/list
  and workflow APIs. The profile settings do not grant permissions.
- Shared native Link pickers accept an optional scoped search loader. Existing
  checkout searches are unchanged; Transport options use the return endpoint.
- Native forms use the shared keyboard-aware scroll container and document
  sections, statuses and Actions menu, with safe-area-aware modal presentation.
- Draft editing retains per-item reasons and the modified token. A failed save
  retains the same request key for retries. Repeated taps are blocked while
  processing, and workflow failures reload authoritative status without replaying
  the transition automatically.
- Both clients retain their existing branding and semantic theme tokens; VMS
  Sales remains blue. No package, server, release or authentication settings changed.
- 92 targeted tests pass in each native repository for the stock-flow refinement,
  covering return selection/models/forms, invoice/receipt screens, stock launcher,
  stock workspace and cart drawer. Earlier scoped link and checkout field tests
  also passed during initial implementation.
  Both native TypeScript and targeted ESLint checks pass.
- Both production Android JavaScript/Hermes exports pass with one Metro worker.
  This verifies bundling, not a Gradle APK build or physical-device installation.

## Request history and mapped stock drafts

The dedicated **Return Requests** navigation workspace shows all statuses
by default. The shared Filters popover/sheet provides only Draft, Submitted and
Cancelled status choices. Clear removes the status filter; Apply commits it.
It retains server-side request/customer/source search and incremental
20-record loading. Requests remain scoped to their originating POS Profile and
the user's existing Return Request permissions and enabled return contexts.
The source-document return lists remain available too.

**New return request** selects an enabled customer/depot context and searches
eligible source documents using Transport's existing availability checks. Selecting
one source opens the shared catalogue/cart, then the unsaved request editor.
Confirming items does not save or submit. The existing single-source request model
and permission-controlled submission remain unchanged. Navigation availability is
independent of Stock navigation and follows the return capabilities.

Workspace validation: 34 backend unit tests; 21 targeted tests per native app;
native typecheck/lint. Read-only source/preview checks on the local test site passed
without saving transactions. Fixture-backed browser checks passed at desktop,
tablet and phone widths in both themes, including horizontal overflow checks.

For eligible submitted **depot** requests, **Create stock entry** invokes the
same Transport creator used by Desk. It saves draft(s), never submits them.
Transport continues to enforce approval, pickup/custody, remaining quantities
and existing-draft safeguards. Customer requests do not get this action: their
receiving document is a Sales Return, not an interchangeable Stock Entry.

Linked readable Stock Entries show Draft/Submitted status. Where the existing
stock profile/warehouse scope allows, open them in the stock details screen and
use its existing submission/workflow actions. Create material transfer opens the
existing Stock Entry editor when one accessible draft exists. Multiple drafts
remain listed for explicit selection. No separate return-transfer form is used.
Mapped saves update existing row identities rather than rebuilding rows, retaining
Transport links, UOMs, routing, tracking and valuation. Untracked quantities and
existing editable header fields can change, subject to authoritative save validation.
Tracked quantities remain locked to preserve their approved batches/serials.
The stock creation profile switch and stock permissions remain required.

Latest checks: 43 web tests, 43 targeted tests per native app, backend unit tests,
web production build, native TypeScript and targeted lint. These are not a live
approval/pickup/stock-posting acceptance test. No APK was installed.

## Remaining verification (unchanged)

1. Live-session and physical-device visual checks (browser fixture checks passed).
   No Android device was attached during native implementation validation.
2. End-to-end submission/approval tests, restricted real-user sessions and partial
   return logistics. Mocked workflow tests do not replace these checks.
3. POS Invoice sources remain explicitly unsupported by Transport; do not enable
   them without a compatible authoritative source mapping.

The POS must delegate all approval/submission behavior to existing Transport and
Frappe validations. Pickup, inspection, stock posting, credit and refund execution
remain separate operations; do not add a parallel return state machine.
