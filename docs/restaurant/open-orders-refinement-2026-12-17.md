# Open Orders refinement — 17 December 2026

## Scope

Restaurant Open Orders presentation only, following the vunapos-ui Quiet
Professional conventions. No backend, payment, table-management, KDS or order
mutation logic changed. Existing polling, order eligibility, navigation and
clear-table safeguards remain in use.

## Implementation

- Flat divided rows replace boxed order cards and repeated table-number tiles.
- Wide layouts show Order / Table, Customer, Waiter, Opened / Elapsed and Status.
  Narrow layouts stack the same information without horizontal scrolling.
- Search and sorting stay above the scrolling list. Dates use dd/mm/yyyy with
  time; both clients use the same elapsed-duration terminology.
- Filters use draft state with Clear, Apply and dismissal without application.
  Floor, service type, My orders and supported Awaiting payment filters combine
  independently. The filter button shows the applied count.
- Web reuses Sales HistoryDialog for anchored desktop popovers/mobile sheets.
  Native reuses Sheet, MobileField, Paper controls and the application palette.
  Native service/floor choices expand within the scrollable sheet.
- Existing kitchen and payment status semantics remain distinct. No inferred
  financial totals or new operational statuses were added.
- Web retains its existing New order and Clear table actions. Native retains
  existing visit opening and the older-order fallback.
- Web keeps list offset alongside its existing in-memory search/filter state.
  Native retains its tab-local state when opening a visit and returning.

## Files

Web:

- vunapos_spa/src/features/restaurant/components/OrdersPage.tsx
- vunapos_spa/src/features/restaurant/stores/ordersFilterStore.ts
- vunapos_spa/src/features/restaurant/__tests__/ordersFilterStore.test.ts

Android repository:

- src/features/restaurant/screens/RestaurantOrdersScreen.tsx
- src/features/restaurant/logic/timeLabels.ts
- __tests__/restaurantOrdersScreen-test.tsx

## Validation

- Web production build and targeted ESLint: passed.
- Web restaurant tests: 56 suites, 383 tests passed.
- Native TypeScript: passed.
- Native complete suite: 180 suites, 1,264 tests passed before the final
  compact-filter presentation adjustment. Focused screen/filter tests rerun
  after that adjustment: 2 suites, 14 tests passed.
- Android armeabi-v7a release build: passed; final APK installed successfully on
  the attached CS50C device, package ke.co.navari.vunapos.
- Browser screenshots at 320x640, 390x844, 820x1180, 1180x820 and 1440x900,
  in light/dark themes: no document-level horizontal overflow or page errors.
- Browser checks: search, unmatched results, Clear, Apply, dismissal without
  application, active filter count, opening a visit and returning with the search
  retained.
- Physical device checks in light/dark: list, scrolling with toolbar retained,
  compact filter sheet, expanded options, combined My orders + floor selection,
  empty results, Clear/Apply, Android Back discarding filter drafts, search,
  opening an existing visit and returning with the search retained.
- No orders, payments or table-clear transactions were submitted during checks.
  Device returned to Open Orders in light mode with search/filters cleared.

Local screenshots are under /tmp/vunapos-restaurant-review-8aoOXv/open-orders-*.

## Limitations

- Installed-PWA-specific behavior was not separately tested; it uses the same
  responsive web bundle. Native tablet/landscape and accessibility font scaling
  still need physical/emulator visual review.
- Live data contained three Takeaway visits. Kitchen/payment combinations,
  filtering and missing timestamps also have automated coverage; not every
  operational state was recreated on the server.
- Existing native differences remain: older orders without a session direct the
  cashier to web POS; native summary data lacks web QR/source fields. Native
  does not gain a new-order or clear-table list action in this visual refinement.
- The unrelated updater offered version 1.0.0+395 at startup; it was dismissed,
  not installed. Existing unrelated working-tree changes were left untouched.

## Placed orders, bills and KOT follow-up

- Existing visits open on placed orders before exposing the catalogue. Add items
  opens the existing selection workspace; successful placement returns to orders.
  Native keeps unfinished items when switching views and handles Android Back.
- Native round sections use separators, compact status/actions and a visit menu
  for the existing manager-only waiter reassignment capability. Assignment still
  comes from the server; no new authorization or attribution rules were added.
- Web item-group popovers open at 320px independently of the compact trigger,
  capped to viewport width. The mobile searchable sheet is unchanged.
- Bill and kitchen-ticket views reuse existing sheets and semantic colours.
  Bills emphasize total and Checkout; supporting amounts and actions are quieter.
  Kitchen tickets retain instructions, status and operational controls, with
  expandable supporting information/history and visible failed activity.

Commits (local; not pushed by this task):

- Web: `5ce4337` Open Orders; `f90059c` placed-first navigation;
  `f294075` item-group width; `6f97bea` bill/KOT presentation.
- Android: `7b66391` Open Orders; `4564e11` placed-order overview;
  `ef7c0ac` bill/KOT presentation.

Latest validation:

- Web production build passed. Full suite: 924 passed, one failed in
  `desktop/Till.test.tsx` because ShiftOverview accesses an undefined collection's
  length. Those implementation/test files were not changed in this pass. This
  remains an unresolved test failure, not a clean full-suite result.
- Final focused web checks: eight tests passed, including independent dropdown
  sizing and retained KOT content/print permissions.
- Native complete suite: 180 suites / 1,265 tests passed. After the final KOT
  disclosure styling adjustment, TypeScript and 22 focused tests passed.
  The native menu test checks permission-based trigger visibility; actual menu
  opening was verified on-device because Paper requires native layout measurement.
- Authenticated browser screenshots at 1440, 820 and 390px cover bill/KOT and
  catalogue filtering. Desktop/tablet dropdowns measured 320px within viewport.
  Bill screenshots cover both themes; KOT browser screenshots cover dark mode.
- Final armeabi-v7a APK built and installed on the attached POS device. Bill and
  KOT inspected in light and dark; no payment, order or waiter change submitted.
  Device left on the light-theme KOT for review.

This completes this refinement pass, not global POS UI sign-off. Broader kitchen
board review, native tablet/orientation/font-scale checks, installed-PWA-specific
acceptance and the unresolved desktop test remain. Restaurant cross-device Hold
remains explicitly deferred under DEF-028.

## User acceptance scope update

On 17 December 2026 the user accepted the existing KDS design and explicitly
requested no further KDS redesign. It is not a remaining redesign requirement.
Native tablet/rotation acceptance is deferred under DEF-033; Restaurant Hold
remains deferred under DEF-028. Failed-invoice recovery and actionable shift
blockers were addressed separately from visual sign-off, along with the desktop
preview regression. See [shift submission recovery](../shift-submission-recovery-2026-12-17.md)
for the implementation, validation and remaining acceptance limits.
