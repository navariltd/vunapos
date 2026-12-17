# Shift submission visibility and Desk recovery

## Behaviour

- Shift overview loads even when checkout submissions are Queued, Processing,
  Failed or Requires Review. Closing still requires the queue to be drained
  under the existing shift lock.
- Web/PWA and Android share a “Sales needing attention” presentation: invoice
  reference, queue status, server failure reason and permitted invoice navigation.
- Submitted totals remain available. Missing financial data is not presented as
  zero. A missing invoice array no longer crashes the desktop preview.
- Invoice details are disclosed only with invoice read permission. Restricted
  pending records still prevent closure without exposing their identity/errors.
- The preview returns at most 200 visible candidate records, with an explicit
  additional-records notice when needed. Refresh checks the authoritative state.

## Manager recovery in Desk

Open **VunaPOS Checkout**, select the failed checkout and use **Retry submission**.
Explain what was corrected before queueing the retry. Managers with access can
also follow **Review in Desk** from the web shift blocker. Android does not expose
Desk shortcuts.

Recovery requires existing Checkout read permission (currently System Manager),
plus Sales Invoice read, write and submit permissions. It only accepts a draft
VunaPOS Sales Invoice in Failed or Requires Review state. The original cashier
must remain enabled and assigned to the original open shift.

The action records the manager, correction reason and previous failure in the
invoice's comment history. It validates stock and queues the existing submission
worker in the original cashier context. It does not directly submit the invoice,
collect another payment, reset attempt history or change cashier/shift attribution.
An explicit reviewed retry may exceed the normal cashier retry limit; failure
returns to the existing review state. Invoice locking prevents duplicate retries.
Existing payment verification, idempotency and stock safeguards remain in force.

The manager's request session is restored even if validation or queueing fails.
Uncaught request errors retain Frappe's normal transaction rollback behaviour.

## Validation

- Backend: 29 mocked recovery/queue regression tests passed; no live payment was retried.
- Web: 927 Vitest tests passed, production build and desktop preview regression.
- Android: 1,266 Jest tests passed and TypeScript check passed, including shared blocker UI.
  ARMv7 release built and installed successfully on the connected CS50C device.
  The restaurant Shift overview loaded against the live site on that device.
- Browser: live restaurant preview and response-intercepted failure at desktop,
  tablet and phone widths, light/dark themes; no horizontal overflow and blocked
  closure verified. The intercepted invoice is not a real document.

Real financial retry/commit and closing an operational shift were deliberately
not exercised. Native tablet/rotation remains deferred under DEF-033, restaurant
Hold under DEF-028. KDS is unchanged.
