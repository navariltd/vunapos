# Checkout preview performance

## Current safeguards and instrumentation

Web and native checkout reuse an identical, successful in-memory cart preview
while the opening gate has verified the current session, without a 15-second
expiry. Reuse applies only to
opening checkout, not final submission or explicit refreshes. Context changes,
errors, disconnects and draft restoration invalidate reuse or force validation.

The preview service emits `Server-Timing` response metrics in milliseconds:

| Metric suffix (prefix: `pos_preview_`) | Work measured |
| --- | --- |
| `context` | Document type, permissions, profile, customer and document defaults |
| `session_customer` | Customer eligibility and open-session validation |
| `stock_eligibility` | Cart item and stock eligibility checks |
| `items_pricing_tracking` | Item details, prices, UOM and batch/serial allocations |
| `totals` | ERPNext defaults, pricing context and financial recalculation |
| `loyalty` | Loyalty redemption |
| `serialize` | Response DTO |
| `total` | Complete preview service call |

Metrics contain no document identifiers, customer data or payment details, and
do not create persistent timing logs. Failed stages are measured without hiding
the validation exception. Existing Server-Timing metrics are retained. The
response payload and final submission validation are unchanged.

In browser developer tools, inspect the `preview_invoice` response header and
compare it with the request's full duration. The service total excludes HTTP
authentication/setup, network transit, proxy queues and client rendering.
An eligible cache hit should produce no additional preview request on checkout.

## Local diagnostic baseline

Measured on 2026-12-28 against `ci-vunapos.localhost`, using an existing open test
profile and repeated lines of the same non-stock test item. No business invoice
or payment was saved or submitted; diagnostic database transactions were rolled
back. These are diagnostic samples, not a production benchmark.

Each sample initialized a fresh Frappe request context and database connection.
The table reports medians of three samples after one initial sample per cart
size, with a warm Python process and shared server caches.

| Lines | Total | Item pricing/tracking | Totals/defaults |
| --- | ---: | ---: | ---: |
| 1 | 82.77 ms | 19.16 ms | 18.11 ms |
| 10 | 98.19 ms | 35.49 ms | 40.07 ms |
| 30 | 201.85 ms | 82.51 ms | 93.91 ms |

An earlier first invocation took 2.41 seconds. This included first-use process
and cache work and is not evidence that every checkout takes that long.
Per-stage medians need not sum to the median total.

Profiling the 30-line case showed 60 ERPNext item-detail resolutions: 30 while
appending items and 30 during `set_missing_values` in recalculation. This is a
candidate for investigation, not proof the second pass is unnecessary. It can
populate required fields and affect pricing/taxes. Any optimization must retain
preview/draft parity, customer and price-list overrides, quantity pricing rules,
discounts, taxes, UOM, and batch/serial validation.

The web checkout receives payment modes from its existing profile props; opening
the dialog does not itself refetch payment-mode configuration.

## Repeated batch-line optimization

Automatic batch allocation now reads available batches once per item/warehouse
within `_append_cart_items`, rather than once per repeated cart line. Its existing
reservation accumulator still deducts each line's stock-UOM quantity. Manual
allocations and serial allocation are unchanged. The snapshot is discarded when
the function returns; the next preview or draft calculation fetches stock again.
Final checkout validation remains unchanged.

A real-stock integration test with five lines of one batch-tracked item confirms
one lookup rather than five, allocation across two batches without reuse of
consumed quantities, and another lookup on the next preview. Unit tests cover
distinct items, exhausted quantities and changed stock on subsequent calls.
This reduces redundant work for repeated batch lines; no end-to-end latency
improvement has been measured yet, and single-line/distinct-item carts should
not be claimed to improve from this change.

## Meru Dairy before/after check (2026-12-28)

Tested `meru-dairy.localhost` with its existing Ruiru Depot profile, default
customer and Administrator opening session. No enabled batch-tracked items exist
on this site, so the batch optimization cannot accelerate its current catalogue.

Compared the committed pre-optimization `_append_cart_items` function against
the optimized function, with identical instrumentation and all other code held
constant. Each variant received one warm-up per scenario, followed by seven
samples with alternating execution order. Every sample used a fresh Frappe
request context/database connection and rolled back its transaction. Invoice
counts remained unchanged; no payment or invoice was submitted. Compared item
quantities, UOMs, rates, amounts, allocations and totals were identical.

| Preview cart | Before median | After median | Before range | After range |
| --- | ---: | ---: | ---: | ---: |
| One F60 line | 84.27 ms | 90.01 ms | 60.02–103.50 ms | 74.80–105.15 ms |
| Five F60 lines | 123.13 ms | 116.41 ms | 92.25–159.13 ms | 91.71–157.93 ms |
| Ten F60 lines | 158.12 ms | 167.36 ms | 138.76–184.91 ms | 128.23–257.69 ms |
| Two distinct items (F60, F66) | 69.03 ms | 72.11 ms | 59.63–107.72 ms | 63.38–91.91 ms |

Each line requested one Pcs. The attempted three-item scenario was rejected
because F68 had no stock; validation was not bypassed. The two-item scenario ran
in a subsequent process and should not be compared against other rows as a
scaling benchmark.

These small, variable local samples show no consistent improvement on Meru's
non-batch items. They measure the preview service only, not HTTP authentication,
network delay, client rendering, or final checkout submission. The next useful
measurement is the actual client request sequence around checkout opening.

## Remaining measurement limitations

- No production/network, device-rendering or checkout submission timings yet.
- Batch lookup reductions were verified with real-stock integration fixtures on
  the isolated CI site, not Meru's current catalogue.
- Repeated non-stock lines do not represent diverse retail carts or inventory
  contention. Measure distinct items, stock tracking and real pricing rules
  before choosing a backend optimization.
- Native clients already have recent-preview reuse; this instrumentation is in
  their shared backend and requires no APK-specific change.

## Client round trips and loading presentation

The native transport now reuses a CSRF token in memory for up to five minutes,
scoped to the exact company URL and session. Concurrent callers share the token
read; cancelling one caller does not cancel other callers or send its POST.
Sign-out, session changes, confirmed expiry and HTTP 403 denials invalidate the
token. Failed reads are not cached, and mutations are never automatically
replayed. Explicit session-verification requests remain fresh server reads.
Frappe still authenticates and validates CSRF on every protected POST.

Transport tests verify three consecutive form/JSON posts use one token GET plus
three POSTs, instead of three GET/POST pairs. This removes round trips, not
server-side transaction validation. Device/network latency savings have not yet
been measured.

Web and Android checkout now show their existing forms while an uncached preview
is pending, with provisional/estimated amount messaging. Payment allocation,
gateway initiation and final submission remain blocked until validation succeeds;
Back remains available subject to existing active-payment safeguards. The web
form stays mounted when validation completes. Android retains the form on an
initial preview failure, shows the error and keeps payment actions blocked.

## Unchanged-cart reuse (2026-12-28)

Opening checkout no longer repeats `preview_invoice` merely because the last
successful cart pricing request is older than 15 seconds. Exact cart inputs and
session context must still match. Customer, quantity, UOM, price list, profile,
configuration and session changes still require new pricing. Restored drafts,
failed pricing and unverified contexts do not opt into reuse. The snapshot is
memory-only; it is not a persistent or cross-user pricing cache.

Before starting STK or attaching C2B payments, retail checkout performs a fresh
preview, including applied loyalty points. A changed payable total (in currency
minor units), missing total or failed request prevents payment initiation. The
cashier reviews the updated total before trying again. Status polling and
cancellation do not reprice the cart. Repeated taps are guarded during refresh.
Existing final server pricing, stock validation, payment matching and submission
remain unchanged; no browser-supplied price is made authoritative.

Regression tests check that opening an unchanged cart after 15 seconds, five
minutes or one hour requires no additional web preview request. Native tests
cover an hour-old matching snapshot and an explicit payment refresh. Both clients
test context invalidation and gateway blocking on changed or unavailable totals.
This verifies one eliminated request when opening an aged, unchanged cart; it is
not an end-to-end latency benchmark. Live site/device timing and a new installed
APK have not been verified for this change.
