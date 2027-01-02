# Deferred work

Central tracker for VunaPOS work explicitly postponed for a later iteration.
Deferring an item does not mean it has been implemented or scheduled.

## DEF-031 — Refine stock transaction details and creation screens

- **Status:** Implemented, validation in progress — transaction details resumed by user request on 2026-12-17; shared creation/editing workspace implemented
- **Recorded:** 2026-12-17
- **Area:** Stock / web, PWA and Android
- **Reason:** Originally separated from the five Stock Transactions lists. The user has now authorized the details redesign independently of lists and creation forms.
- **Current behavior:** Request, transfer, receipt and stock-entry details now share responsive document conventions and workflow menus on web and Android. See `docs/stock-details-refinement.md` for implementation, verification and outstanding device checks. Shared catalogue/cart creation remains independent; see `docs/stock-item-workspace.md`.
- **Intended outcome:** Review these screens separately against the Quiet Professional document and form patterns.
- **Completion checks:** Preserve permissions, workflow actions, batch/serial allocations, warehouse direction, receipts and submission safeguards; review desktop, tablet and phone layouts in both themes. Original deferral: `c02c121`. Shared editor implementation: web `6123125`, native `d240ec3`; backend catalogue support: `032a72f`. Details and receiving implementation: web `a6e6762`, native `c05b39f`, backend `8383a2c`. CS50C portrait walkthrough completed with existing records in light/dark mode; native tablet and exhaustive role/state coverage remain pending. Details are no longer deferred.

## Tracking rules

- Record future deferrals here when agreed with the user, including bugs,
  features, UX improvements and technical follow-ups.
- Give each item a stable ID, date, current behavior, intended outcome and checks
  needed before completion. Note unresolved decisions rather than assuming them.
- Link related specifications instead of duplicating entire feature plans.
- Keep completed entries and mark them completed with the relevant commit/PR.

## DEF-034 — Emulator and device acceptance for validation feedback

- **Status:** Deferred by user, 2026-12-22.
- **Area:** Web/PWA, VunaPOS Android and VMS Sales Android form validation.
- **Current behavior:** Inline validation work is being checked with automated
  tests and type/lint checks; current changes have not received device visual
  acceptance. See [validation audit](form-validation-audit.md).
- **Reason:** Continue implementation now; start the emulator and review visual
  and device behavior later.
- **Intended outcome:** Verify readable errors, first-invalid focus/scroll,
  keyboard avoidance, correction feedback and retained values across clients.
- **Completion checks:** Review light/dark themes, small screens, font scaling,
  accessibility announcements and keyboard-open layouts; check payment locks
  and unchanged transaction safeguards. Record emulator/device evidence and
  relevant commits before marking complete. Related tablet/rotation work is
  tracked separately in DEF-033.

## DEF-001 — Separate kitchen preparation duties from manager access

- **Status:** Deferred
- **Recorded:** 2026-11-05
- **Area:** Restaurant / KDS permissions
- **Reason:** Revisit after the current restaurant implementation and testing.

### Current behavior

Accept, Start preparing and Mark ready are available to VunaPOS Kitchen Users,
VunaPOS Restaurant Managers and System Managers. A manager can therefore perform
preparation actions without being explicitly assigned kitchen duties.

### Intended outcome

- Require explicit **VunaPOS Kitchen User** assignment for preparation actions.
- Managers who operate the kitchen should receive that role in addition to their
  management role; management access alone should not grant preparation duties.
- Keep waiter progress visibility and Mark served behavior unchanged.
- Preserve Restaurant, Branch and Kitchen Station permission restrictions.
- Keep cancellation/manager approval policy separate from preparation permissions.
- Retain the explicit POS Profile-controlled cashier completion during billing
  as a separate scoped permission; it must not grant general KDS preparation actions.

### Decision to resolve

Define Administrator's emergency/superuser behavior explicitly. Frappe can resolve
Administrator to all roles, so checking the effective Kitchen User role alone may
not distinguish explicit kitchen assignment from superuser access.

### Completion checks

- Enforce the policy in server commands as well as visible KDS controls.
- Test kitchen staff, managers with/without kitchen assignment, waiters, cashiers
  and the agreed Administrator behavior.
- Verify direct API calls cannot bypass the role or station restrictions.
- Update the [Kitchen setup guide](restaurant/phase-5-kitchen-display.md).

## DEF-002 — Keep customers created in Retail findable straight away

- **Status:** Completed (2026-11-16) on branch `feature/restraunt-create-customer`, in the
  customer creation commit; add its commit/PR link once committed.
- **Recorded:** 2026-11-16
- **Area:** Retail / customer search
- **Reason:** Restaurant customer creation shipped this improvement for Restaurant
  mode only; Retail behaviour stays unchanged for now.

### Current behavior

In Retail, a customer created from the POS is held only in the customer
selector's memory. Once the selector or cart remounts it is not in the local
customer store until the next delta sync, and the server's customer search cache
(30 seconds) is not cleared. Restaurant mode already does all three steps below
(`useCustomerCreate`, `invalidate_customer_search_cache`).

### Intended outcome

- Write a Retail-created customer to the local customer store and bump the
  runtime cache revision.
- Clear the server customer search cache after a Retail creation.
- Keep Retail's inline single-field create form unless separately agreed.

### Completion checks

- Create a customer in Retail, close and reopen the cart, and find it by name
  and mobile number before the next sync.
- Extend `test_restaurant_creation_clears_the_customer_search_cache`, which now
  asserts that Retail leaves the cache alone.

### Resolution

Retail now uses the same create sheet as Restaurant (`CustomerCreateSheet` and
`useCustomerCreate`), which writes the new customer to the local customer store
and bumps the runtime cache revision. The server clears the customer search
cache after every POS creation; the test is now
`test_creation_clears_the_customer_search_cache_in_both_modes`. Retail's inline
name-only form was replaced by the sheet at the user's request.

## DEF-003 — Take payment at the kiosk

- **Status:** Deferred
- **Recorded:** 2026-11-17
- **Area:** Restaurant / kiosk
- **Reason:** The kiosk only places orders; payment is taken by a cashier. Agreed
  with the user.

### Current behavior

A kiosk order is paid at the counter. With **Pay at the counter first** the order is
a draft Sales Order until a VunaPOS Cashier chooses **Confirm payment** on the
session screen and takes the payment: one request submits the order (sending it to
the kitchen) and bills the visit on the cashier's till, which needs Complete
Preparation on Billing. With **Bill at the end** it goes to the kitchen at once and
is billed when the guests leave. See the [kiosk setup notes](restaurant/kiosk-setup.md).

### Intended outcome

- Let the customer pay on the kiosk (for example M-Pesa or card) and, once paid,
  send the order to the kitchen without a cashier.

### Decision to resolve

Which till and shift own a payment taken on the kiosk, since the kiosk login has no
shift and cannot create invoices.

### Completion checks

- Payment failure, timeout and retry never place the order twice or lose a payment.
- Shift closing and reconciliation include kiosk payments.

## DEF-004 — Retail kiosks

- **Status:** Deferred
- **Recorded:** 2026-11-17
- **Area:** Retail / kiosk
- **Reason:** Kiosk Mode is a separate POS Profile switch so retail can follow, but
  this version is built and tested for Restaurant profiles only.

### Current behavior

Saving a POS Profile with Kiosk Mode and POS Mode Retail is refused. A kiosk login
on a Retail profile sees "This kiosk is not set up".

### Intended outcome

- A self-service retail screen (catalogue, cart, checkout) on a Retail profile with
  Kiosk Mode, reusing the kiosk role, the locked screen, idle reset and PIN exit.

### Completion checks

- Decide how retail kiosk orders are recorded (Sales Order to pay at the counter,
  or invoice with payment from DEF-003) and test stock, pricing and shift rules.

## DEF-005 — Expire abandoned kiosk orders automatically

- **Status:** Deferred
- **Recorded:** 2026-11-17
- **Area:** Restaurant / kiosk
- **Reason:** Abandoned orders are cancelled by hand in this version.

### Current behavior

A kiosk order nobody pays for stays **Awaiting payment** on Open Orders and keeps its
table until a cashier or manager cancels it from the session screen (reason and the
till's order-cancel PIN rule). Its Sales Order is a draft, so it reserves no stock and
creates no kitchen tickets; cancelling deletes the draft and records the reason, user
and time on the Restaurant Session.

### Intended outcome

- Cancel kiosk orders still awaiting payment after a configurable time, freeing
  their tables, with an audit reason such as "Not paid within 30 minutes".

### Completion checks

- Never cancel an order whose payment was confirmed or is being confirmed.
- Record the automatic cancellation like a manual one (cancelled by, reason).

## DEF-006 — Lock the kiosk device down

- **Status:** Deferred
- **Recorded:** 2026-11-17
- **Area:** Restaurant / kiosk / devices
- **Reason:** The app can only lock its own screen; the device must do the rest.

### Current behavior

The kiosk login has no Desk access and sees only the kiosk screen. Leaving it
through the app needs a manager PIN (long press on the restaurant name). The app
asks the browser for full screen, but a customer can still leave full screen,
switch apps or close the browser unless the device is locked down.

### Intended outcome

- Documented device setup: Android screen pinning or a kiosk launcher, iPad
  Guided Access, or Chrome/Edge started in kiosk mode on the kiosk URL.

### Completion checks

- On each supported device, a customer cannot reach another app, the address bar
  or the browser's settings without the device's own unlock.

## DEF-007 — Print the kiosk slip without a print dialog

- **Status:** Deferred
- **Recorded:** 2026-11-17
- **Area:** Restaurant / kiosk / printing
- **Reason:** Browsers show a print dialog unless the device is set up otherwise.

### Current behavior

After checkout the kiosk renders the **Kiosk Order Slip** print format and opens the
browser's print dialog, which the customer must confirm.

### Intended outcome

- The slip prints straight away on the kiosk's receipt printer, for example
  Chrome started with `--kiosk-printing`, or a print service/agent.

### Completion checks

- A failed or missing printer still shows the order number on screen.
- The slip layout fits 58 mm and 80 mm receipt paper.

## DEF-008 — Refund or return a paid kiosk order

- **Status:** Deferred
- **Recorded:** 2026-11-17
- **Area:** Restaurant / kiosk / returns
- **Reason:** Agreed with the user: this version only cancels orders nobody paid for.

### Current behavior

Confirming a kiosk payment submits the order and bills it at once, so a paid order
is a settled visit with a submitted invoice. The kiosk **Cancel order** action is
refused once the order is paid, and kitchen cancellation is refused for billed
orders. A paid order that the kitchen cannot make, or a customer who changes their
mind after paying, needs a manual invoice return in Desk.

### Intended outcome

- A cashier or manager action that refunds a paid kiosk order (all or some lines)
  through a Sales Invoice return, with the refund payment, reason and approval.
- Its kitchen tickets are cancelled and its table released.

### Decision to resolve

Whether stock already moved at billing (ingredients used, dish made) is returned to
stock or written off when the dish was never made.

### Completion checks

- The refund appears in the shift that pays it out and in closing reconciliation.
- A refunded order cannot be served or refunded again.

## DEF-009 — Expire pending QR orders

- **Status:** Deferred
- **Recorded:** 2026-11-20
- **Area:** Restaurant / QR table ordering
- **Reason:** Agreed with the user: QR table ordering v1 (branch
  `feature/restraunt-qr-ordering`) leaves a pending QR order until staff accept or
  reject it. Related to [DEF-005](#def-005--expire-abandoned-kiosk-orders-automatically).

### Current behavior

A QR order waits as a pending draft and holds its table until a waiter, cashier or
manager accepts or rejects it. A prank or forgotten order blocks the table until
then.

### Intended outcome

A pending QR order nobody accepts within a configured time is rejected
automatically: the draft is deleted, the reason recorded on the visit and the table
freed.

### Decision to resolve

The timeout, where it is set (POS Profile or Restaurant) and whether staff are
warned before expiry.

### Completion checks

- An order accepted while expiry runs is never removed (lock and status check).
- The expiry reason and time show on the visit, like a staff rejection.

## DEF-010 — Add rounds to a visit by scanning again

- **Status:** Deferred
- **Recorded:** 2026-11-20
- **Area:** Restaurant / QR table ordering
- **Reason:** Agreed with the user: in v1, items after acceptance are added by staff
  through the waiter flow.

### Current behavior

Scanning a table that has an active visit shows "This table already has an order.
Please ask a waiter to add items." and creates nothing.

### Intended outcome

Guests at a table with an accepted QR visit can send another round from their
phone, which staff accept like the first one.

### Decision to resolve

How a scan proves it belongs to the seated party and not someone who photographed
the code (see DEF-012), and whether visits opened by a waiter accept QR rounds.

### Completion checks

- Pending rounds never reach the kitchen or the bill before acceptance.
- Billing and Confirm payment ignore or refuse pending rounds.

## DEF-011 — Several visits or customers on one table

- **Status:** Deferred
- **Recorded:** 2026-11-20
- **Area:** Restaurant / sessions / QR table ordering
- **Reason:** Agreed with the user: v1 keeps one active visit per table.

### Current behavior

`lock_tables` lets one active visit hold a table, whatever the Restaurant's "Allow
Multiple Open Orders per Table" setting says. That setting only affects older
orders without a visit and the floor plan's table tap. A QR order only starts on a
free table.

### Intended outcome

Two parties at one table can have separate visits and bills, from QR or from a
waiter choosing to start a separate order on an occupied table.

### Completion checks

- Table status, Open Orders, transfer, join, Clear table and billing handle several
  visits on a table.
- The "Allow Multiple Open Orders per Table" setting governs visits as its label
  says.

## DEF-012 — Join codes for a QR visit

- **Status:** Deferred
- **Recorded:** 2026-11-20
- **Area:** Restaurant / QR table ordering
- **Reason:** Agreed with the user: not part of v1.

### Intended outcome

The first guest's phone shows a short code, and other guests at the table enter it
to order into the same visit. Depends on DEF-010.

### Completion checks

- Codes are rate limited against guessing and stop working when the visit closes.

## DEF-013 — Takeaway through QR ordering

- **Status:** Deferred
- **Recorded:** 2026-11-20
- **Area:** Restaurant / QR table ordering
- **Reason:** Agreed with the user: QR v1 is dine-in only.

### Intended outcome

A guest who scans a table code can switch to Takeaway (the kiosk flow already
keeps the cart when switching service type).

### Decision to resolve

How a takeaway order nobody is seated for is collected and paid, and how staff tell
it apart from a prank.

## DEF-014 — Pay on the phone for QR orders

- **Status:** Deferred
- **Recorded:** 2026-11-20
- **Area:** Restaurant / QR table ordering / payments
- **Reason:** Agreed with the user: QR orders are billed at the end through the
  waiter flow in v1. Related to [DEF-003](#def-003--take-payment-at-the-kiosk).

### Intended outcome

A guest pays the bill (or a pay-first order) from their phone, for example by
M-PESA, without a cashier.

### Completion checks

- The payment lands in a cashier shift for closing reconciliation.
- No customer or bill data is exposed to someone holding only the table code.

## DEF-015 — Several QR cards per A4 sheet

- **Status:** Deferred
- **Recorded:** 2026-11-20
- **Area:** Restaurant / QR table ordering / printing
- **Reason:** Agreed with the user: v1 prints one A6 card per page.

### Intended outcome

Print all of a floor's cards on A4 sheets, several cards per sheet with cut marks.

## DEF-016 — Regenerate QR codes in bulk

- **Status:** Deferred
- **Recorded:** 2026-11-20
- **Area:** Restaurant / QR table ordering
- **Reason:** Agreed with the user: v1 regenerates one table at a time.

### Intended outcome

A manager regenerates every table's code on a floor or branch in one confirmed
action (for example after codes leak), then prints the new cards.

### Completion checks

- Every old code stops working at once; tables without a token stay without one.

## DEF-017 — Separate item/menu caching from stock-balance refreshes

- **Status:** Deferred
- **Recorded:** 2026-11-22
- **Area:** Retail and Restaurant / catalogue performance / stock freshness
- **Reason:** User explicitly postponed this cache architecture and related menu
  loading improvements for a later iteration. No cache changes implemented.

### Current behavior

Retail keeps the catalogue in browser memory and refreshes the sold items' cached
quantities after a successful sale. Background catalogue syncs also refresh data.
On the server, the short-lived catalogue response cache bundles item information
and available stock. Stock/tracking hooks are configured to invalidate the whole
catalogue cache, rather than only the affected item/warehouse balance.

Restaurant menus reuse the server item-search cache, but assemble the menu again
on each menu request. The browser menu hook keys requests by table and hides the
previous result while loading the next one, including switches within one floor.

### Intended outcome

- Cache stable item/menu information independently of changing stock balances;
  retain it until relevant item, menu, modifier, pricing or configuration changes.
- Keep stock availability separately scoped to item and warehouse, refreshing or
  invalidating affected balances after sales, returns, receipts, transfers,
  manufacturing and reservation changes, including transactions made in Desk.
- Reuse valid browser menus across tables sharing the same menu context, without
  rebuilding stable menu information just because stock moved. Scope reuse to
  user/access context, POS Profile, floor, service type, customer and price list;
  account for branch restrictions and temporary restaurant availability rules.
- Refresh changing balances in the background while preserving authoritative
  server validation when placing orders or completing sales. Cached display data
  must not permit overselling or bypass QSR ingredient checks.

### Decisions to resolve

- Define cache keys, invalidation events, retention/fallback limits and whether
  the server stock layer needs its own cache or targeted live balance reads.
- Verify which native ERPNext stock/reservation paths actually fire document
  hooks; do not assume every direct database update triggers invalidation.
- Decide how to preload floor menus without weakening the existing requirement
  to select a table before adding dine-in items.

### Completion checks

- Measure cold/warm menu loading and table switching before and after changes;
  same-context warm switches should not blank or rebuild the menu unnecessarily.
- Stock movements refresh affected balances without rebuilding unchanged item
  metadata; stock is consistent across terminals and relevant warehouses.
- Cover reservations, batch/serial stock, Product Bundles and QSR ingredients.
- Item/menu/price edits and availability pauses or expiry refresh the right data.
- Switching user, profile, floor, service type, customer or price list cannot
  expose another context's items or reuse incorrect prices and restrictions.
- Test concurrent sales, missed realtime events, refresh failures and recovery;
  stale cache data cannot bypass server-side permissions or stock validation.

## DEF-018 — Verify catalogue list layout on small screens

- **Status:** Deferred to production testing
- **Recorded:** 2026-12-11
- **Current behavior:** Long item names wrap in list view. The build and component tests passed; phone and tablet layouts have not been visually verified.
- **Completion check:** On a phone and tablet, confirm a long name is fully readable without horizontal scrolling and that price, stock and the Add button remain visible without overlap.

## DEF-019 — Sign off mobile Phase 1 cashier flows on Android

- **Status:** Device testing deferred by user, 2026-12-13.
- **Current behavior:** Implementation and automated tests are complete. Ordinary retail clear and a tracked Repack draft were verified on Android; the protected clear and two restaurant billing paths were not.
- **Completion checks:** On a protected retail profile, verify rejection retains the cart and approval clears it. Once a restaurant POS Profile is available, test background posting and workflow approval separately; reopen each bill and verify its state and that final receipt actions are unavailable until submitted.

## DEF-020 — Verify redesigned mobile kitchen tickets on a physical Android phone

- **Status:** Phone walkthrough deferred by user, 2026-12-14.
- **Current behavior:** The mobile board uses a compact ticket header, separate service badge and centered start overlay. Visual sign-off on the user's phone is pending.
- **Completion checks:** Verify header legibility, long names, light/dark theme and overlay visibility. Start cooking, check off dishes, then switch to pickup and serve as a permitted user.

## DEF-021 — Revisit POS layouts from phone to tablet to desktop

- **Status:** Deferred by user, 2026-12-14, pending their design direction.
- **Current behavior:** The existing APK and web layouts remain in use; the immediate priority is cashier interaction speed.
- **Intended outcome and checks:** Review the user's phone and tablet designs first, then adapt for desktop. Walk through a real sale on each layout before implementation sign-off.

## DEF-022 — Profile duplicate customer outstanding reads in NL VMS

- **Status:** Deferred by user, 2026-12-15; outside VunaPOS and VunaPOS Mobile.
- **Current behavior:** The NL VMS Sales Order credit summary obtains outstanding invoices for balance and again for overdue calculations.
- **Completion check:** Profile a customer with a long invoice history before changing anything; verify identical balances and overdue results with partial payments and payment terms.

## DEF-023 — Repeat live POS peripheral acceptance

- **Status:** Deferred by user, 2026-12-15, until test hardware is connected.
- **Completion checks:** Scan a known product/UOM, print and inspect a customer receipt and kitchen ticket, and verify the cash drawer opens for the intended action. Software receipt generation is not a paper-print check.

## DEF-024 — Provide fixtures for common POS roles and permissions

- **Status:** Deferred by user, 2026-12-15; role matrix and rollout policy not yet agreed.
- **Current behavior:** Profile feature switches do not supply native permissions; Meru acceptance found cashier paths blocked by batch selection, address reads and accounting permissions.
- **Completion checks:** Verify each enabled cashier workflow under an ordinary test login and verify prohibited stock cancellation, finance approval and out-of-scope document access remain denied. Preserve site-specific restrictions during migration.

## DEF-025 — Revisit the opening shift summary

- **Status:** Deferred by user, 2026-12-15.
- **Current behavior:** Opening shift shows the profile and opening balances without a summary. Closing reconciliation retains its summary.
- **Intended outcome and checks:** Reintroduce a summary only if cashiers need it. Verify it leaves room for four to five payment methods and does not move the Start shift button when switching profiles.

## DEF-026 — Check mobile web shift sizing on the CS50C

- **Status:** In verification, 2026-12-15. Chrome on the CS50C reported a 360 × 592 CSS-pixel viewport at 1× zoom. Updated the shared phone frame and payment-list sizing; closing and keyboard checks remain pending.
- **Current behavior:** The cashier reports that both shift forms look zoomed in in the device browser.
- **Intended outcome and checks:** Measure the actual browser viewport and scale, then verify comfortable sizing, keyboard entry, and reachable actions on opening and closing without disabling user zoom.

## DEF-027 — Revisit retail cart rate editing presentation

- **Status:** Deferred by user, 2026-12-15; leave rate controls unchanged while introducing Duplicate line.
- **Current behavior:** Existing permitted rate editors remain in expanded cart details; the quantity × rate display remains informational.
- **Intended outcome:** Revisit whether permitted rate editing should move to the displayed unit rate. No decision to remove rate-editing capability or change profile permissions.
- **Completion checks:** Obtain approval for the interaction, preserve effective permissions and pricing audit/reset behavior, and validate keyboard/touch editing on web and APK.

## DEF-028 — Hold restaurant orders across authorized devices

- **Status:** Deferred by user, 2026-12-16; not implemented.
- **Reconfirmed:** 2026-12-17; user explicitly left Restaurant Hold for a later iteration.
- **Area:** Restaurant / web, PWA and native Android carts.
- **Current behavior:** Unplaced restaurant drafts are device-local. There is no
  cross-device Hold action. Existing kiosk/QR draft Sales Orders have separate
  approval/payment lifecycles and cannot be reused as freely editable held rounds.
- **Intended outcome:** Hold an unplaced order, return to the table to confirm
  details, then resume and amend it on any authorized device before explicitly
  choosing Place order. Preserve table/service type, customer, items, UOMs,
  modifiers and notes without sending tickets to the kitchen on Hold.
- **Decisions to resolve:** Server-side draft storage and lifecycle; access and
  ownership across users/profiles; table occupancy while held; expiry/discard
  policy; concurrent edit/claim behavior and offline failure handling.
- **Completion checks:** Verify web-to-APK and APK-to-web resume under effective
  permissions, no lost cart on failed hold/resume, stale-edit conflict protection,
  and retries without duplicate placement. Revalidate pricing, stock and tracking
  before placement. Holding must not submit a kitchen order or take payment;
  preserve existing kiosk/QR and active-visit safeguards.

## DEF-029 — Revisit restaurant service-type placement

- **Status:** Completed and committed, 2026-12-17.
- **Area:** Restaurant catalogue / cart, web/PWA and native Android.
- **Current behavior:** Service mode now uses the shared retail-style selector
  in the application header on web/PWA and Android. Guest editing moves to the
  order/session identity area, outside the cart. Implementation commits:
  [web ef11c5b](https://github.com/navariltd/vunapos/commit/ef11c5b) and
  [Android 076be1b](https://github.com/navariltd/vunapos_mobile/commit/076be1b)
  (local commits; links become available after push).
  See [implementation and validation](restaurant/ordering-controls-refinement-2026-12-17.md).
- **Intended outcome:** Choose a quieter, discoverable position for service type
  without changing service rules or the required table-selection flow.
- **Decision:** User selected the retail Invoice/Order selector position and
  interaction, preserving restaurant service restrictions and table selection.
- **Completion checks:** Verify phone/tablet/desktop layouts, dine-in table
  requirements, takeaway/delivery, existing visits with locked service type,
  permissions and draft preservation when changing context.

## DEF-030 — Resume restaurant UI refinement after retail

- **Status:** Resumed by user, 2026-12-17; Phase 1 implemented with representative validation, Phase 2 started.
- **Area:** Restaurant web/PWA and native Android interface.
- **Current behavior:** Live web/APK role walkthrough completed. Shared theme
  alignment is implemented in both clients; template price cues, duplicate web
  cart heading and waiter technical pricing metadata are also refined. Home
  density and remaining phases are not yet complete. See
  [restaurant UI audit and phased plan](restaurant/ui-refinement-audit-2026-12-17.md).
  Implementation commits: web `7c6db81`, `1e47e4d`; Android `aaa1561`,
  `322d639`, `9a44f17`, `eb5f24d`. Remaining phases are still in progress.
- **Intended outcome:** Resume restaurant-specific review after retail sign-off;
  retain waiter/cashier permissions and restaurant ordering workflows.
- **Completion checks:** Review both clients with the user before resuming;
  track cross-device Hold and service-type placement separately in DEF-028/029.

## DEF-032 — Investigate recurring VS Code crashes

- **Status:** Resumed by user, 2026-12-17; local mitigations applied, sustained stability verification pending.
- **Recorded:** 2026-12-17
- **Area:** Development environment / VS Code stability.
- **Current behavior:** Previous-boot systemd-oomd journal confirms VS Code
  process-group kills at 07:47:31, 12:38:36, 12:43:57 and 12:47:42 EAT on
  2026-12-17. The last two groups used 8.2G and 7.9G respectively. The final
  event reports sustained user-session memory pressure of 73.28%, exceeding
  the 50% limit for over 20 seconds with reclaim activity. This pressure value
  is not percentage of RAM used. Installed Code version: 1.149.0-1796167719.
  After reboot, the machine reports 14Gi RAM and approximately 10Gi used,
  with 4.7–5.2Gi swap used. Large live consumers include Pylance, Code,
  Frappe/esbuild/Vite watchers, Tailwind language service and Brave. These
  post-reboot observations do not establish which process caused the earlier
  peaks. Gradle permits parallel work with a 2Gi JVM heap; build workers and
  editor subprocesses require separate attribution before blaming one tool.
- **Reason:** Restaurant development paused at the user's request to investigate
  repeated editor exits. User subsequently authorized targeted mitigations:
  local Gradle settings cap workers at two, disable parallel projects, retain
  the 2Gi heap and expire idle daemons after one minute. A local Gradle init
  script caps Metro bundling workers at two for the mobile-shifts checkout.
  VS Code user settings disable Pylance indexing, limit diagnostics to open
  files and exclude generated/dependency directories from editor watching.
  Python auto-import discovery may be reduced; builds may be slower.
  OOM protection, extensions, services and application behavior are unchanged.
  See [local memory mitigations](development-memory-mitigations.md) for paths,
  rollback and validation. Sustained workload verification remains pending.
- **Intended outcome:** Identify the cause and apply a targeted, verified fix
  without losing workspace settings or unsaved work.
- **Completion checks:** Record VS Code version and crash timing; inspect editor,
  extension-host and system logs (including any OOM events); correlate resource
  use with builds/tests and file watchers; isolate extensions or GPU issues only
  when evidence supports it. Preserve settings and confirm sustained stability
  under the usual development workload. Do not assume builds or an extension
  caused the crashes without evidence.

## DEF-033 — Native tablet and rotation acceptance

- **Status:** Deferred by user, 2026-12-17; not fully validated.
- **Area:** Native Android responsive layouts, including restaurant workflows.
- **Current behavior:** Phone portrait and representative responsive web layouts
  have been reviewed; native tablet and orientation coverage is incomplete.
- **Reason:** User chose to revisit native tablet and rotation checks later.
- **Intended outcome:** Confirm usable layouts and retained transaction context
  across native tablet widths and portrait/landscape transitions.
- **Completion checks:** Verify scrolling, keyboard/safe areas, drawers, active
  drafts and payment safeguards during rotation, in both themes and with larger
  font scaling. Record device/emulator evidence before marking complete.

## DEF-036 — Validate upload-only Android release retries on the next update

- **Status:** Implementation committed, 2027-01-02, after a failed release;
  protected CI acceptance still awaits deployment of the updated workflow.
- **Area:** VunaPOS Android and VMS Sales release workflows.
- **Implementation:** [VunaPOS Android](https://github.com/navariltd/vunapos_mobile/commit/58802784ad3b5941e6850e8c6b3f9d3d4c532fea)
  and [VMS Sales](https://github.com/navariltd/vms_sales/commit/38f1e8cc8e24aa98d3e0326215992f3a464ad71a).
- **Current behavior:** Two-job build/upload separation is implemented locally;
  retained candidates, strict pipeline failure handling, bounded preflight retries
  and safe upload diagnostics are covered by script/transport tests and workflow
  syntax checks. The failing legacy run still used its original monolithic
  workflow; see [run 53248287170](https://github.com/navariltd/vunapos_mobile/actions/runs/53248287170).
  The original APK is retained there. No release or upload has been triggered by
  this implementation pass; cloud worker/proxy cause remains unconfirmed.
- **Reason:** User requested observing its effect during the next update rather
  than triggering a release now.
- **Intended outcome:** A failed Draft upload can be retried with the exact
  retained signed APK and version without rerunning the successful build.
- **Completion checks:** Confirm artifact retention before upload, protected
  environment approvals, upload-only rerun behavior, unchanged APK/hash/version,
  duplicate-upload safety and Draft creation on the shared release server.
  Record the workflow run links and implementation commits/PRs when validated.

## DEF-037 — Dismiss the search keyboard after successful item selection

- **Status:** Implementation completed, 2027-01-02; device acceptance pending.
- **Area:** Catalogue/search-to-cart interaction on mobile web/PWA, VunaPOS Android
  and VMS Sales Android.
- **Reason:** User requested adding this improvement to the remaining phases as
  work continues, rather than implementing it in the current draft-cleanup phase.
- **Current behavior:** Shared guarded helpers dismiss catalogue search after an
  accepted cart addition across web/PWA and both Android apps. Rejected additions,
  opening options and delayed updates after focus changes do not dismiss another
  field. Desktop shortcuts and existing queries are preserved. Focused tests pass;
  actual keyboard-open/cart-button visual acceptance remains pending.
- **Intended outcome:** Dismiss the keyboard after a successful addition, making
  the cart feedback visible without clearing the search or changing transaction rules.
- **Completion checks:** Verify successful, failed and repeated additions; variant,
  UOM and tracking selection; keyboard-open scrolling; preserved search results;
  visible cart feedback; and unchanged desktop shortcuts. Do not blur an unrelated
  input focused while an asynchronous add was running. See
  [Phase 6](checkout-usability-phases.md#phase-6--dismiss-search-keyboard-after-adding-an-item).
  Implementation commits: [VunaPOS Android](https://github.com/navariltd/vunapos_mobile/commit/1f0e121e064a5b69218c258f1812b549735109ff)
  and [VMS Sales](https://github.com/navariltd/vms_sales/commit/d8db7986757faf558fed9850240a37d3eef4d2b5).
  Web/PWA implementation and the phase plan are included in this Phase 6 commit.
  Retain this entry after device acceptance; automated checks are not device sign-off.
