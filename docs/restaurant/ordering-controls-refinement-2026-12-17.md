# Restaurant ordering controls — 17 December 2026

## Scope and shared components

The restaurant service-mode control now occupies the retail Invoice/Order
selector position in the application header. Both clients extract and reuse
`HeaderModeSelector`; service changes still call the existing restaurant context
handlers. Existing visits keep their service mode locked. No API, permission,
table, placement, payment or kitchen workflow was changed.

Guest editing moves out of the cart into the order/session identity area. Web
session details show it beside customer/waiter information; Android also exposes
it in the placed-orders sheet. Dine-in retains capture before opening a visit
and uses the existing update handler afterwards. Non-table service modes hide
the control. The current service configuration exposes `requires_table`, not a
separate required-guest-count flag; no new configuration rule was invented.

`ItemGroupSelector` is shared through web `ItemSearch`/`SellingWorkspace` and
native `PosItemSearch`: a labelled searchable dropdown on wider screens and an
icon-triggered searchable sheet on phones. It uses existing menu categories and
filter state, All Groups, a selected indicator and clear action. The horizontal
category strip is removed. Cancelled placed orders are muted and use the existing
Sales status colour conventions. Place Order remains unchanged.

The Quiet Professional skill guided reuse of header controls, search pickers,
sheet containers, semantic theme tokens and status styling instead of introducing
a separate restaurant presentation system.

## Modified areas

- Web: shared Header/selector, catalogue search/workspace/filter, SessionScreen,
  SessionPlacedOrders, control and session tests.
- Android: shared PosTopBar/selector, RestaurantChrome/header registration,
  PosItemSearch/filter, RestaurantSellScreen, RoundsSheet, ordering-control tests.
- The native cart test double used the old hardcoded error colour; it now reads
  the existing semantic palette. No cart production code was changed.
- DEF-029 records the user's decision to resume service-mode placement work.

## Validation

- Web: 58 suites / 389 tests passed, including restaurant and shared header,
  catalogue and group-control tests. Production build and TypeScript passed.
- Android: full suite, 179 suites / 1,261 tests passed; TypeScript passed.
- Browser: real restaurant profile at 390×844, 820×1180, 1180×820 and 1440×900,
  light and dark themes. No page-level horizontal overflow or page errors.
  Verified desktop group search, phone sheet selection/clear, absence of service
  and guest controls in the cart, retained Place Order, locked existing-session
  service mode and muted cancelled rounds.
- Connected Android POS: release APK built and installed. Verified header mode
  menu, group search/select/clear, Dine In table-selection requirement and guest
  increment/decrement before placement. Home and the group sheet were visually
  checked in both light and dark mode; the original light preference was restored.
  Guest stepper targets were increased to 44dp after device review.
  No table was claimed, order placed,
  payment taken or existing session guest count changed during this walkthrough.
- Evidence is local under `/tmp/vunapos-restaurant-review-8aoOXv/ordering-*`.

## Limits

Retail and stock currently do not expose a user-selectable catalogue group
filter through their existing API contracts. Their profile restrictions are not
the same thing. The shared toolbar accepts the filter configuration, but this
pass does not add an incomplete first-page-only filter or change those APIs.
Restaurant uses its already-supported menu filtering. Extending retail/stock
filter capabilities needs separate scope confirmation.

Native tablet layouts and accessibility font scaling need physical-device review;
browser tablet portrait/landscape were checked. No actual restaurant order or
payment submission was performed in this UI-only validation.
