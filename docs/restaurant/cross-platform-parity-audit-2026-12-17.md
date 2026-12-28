# Retail / restaurant cross-platform parity audit

Date: 17 December 2026. Clients: web/PWA and native Android. Local restaurant site: `navari-cafe.localhost`.

## Verdict

The applications share the authoritative backend and increasingly share screen components within each client. They do **not yet consistently share all design rules, terminology and interaction behaviour**. Profile and the application theme now use common foundations; restaurant-specific adapters still introduce important differences elsewhere.

This is an audit, not a claim that every transaction or permission combination has passed device acceptance. No production source was changed during this audit. Findings below are implementation recommendations, not completed fixes.

## What is shared

| Area | Current position | Remaining qualification |
| --- | --- | --- |
| Backend | Both clients call the same restaurant menu, session, order, kitchen, billing and gateway services | Matching APIs do not guarantee matching client interaction or presentation |
| Theme | Shared application palettes within each client; native selling palette aliases the global palette; web global semantic tokens | Some restaurant status colours and control treatments still bypass those conventions |
| Profile | Restaurant now opens the common Profile implementation in both clients | Native updates/device capabilities remain platform-specific |
| Sales, Payments, Customers | Restaurant adapters mount the existing common screen families | Native adapters omit some contextual action callbacks; see P1-02 |
| Shift | Shared overview, opening/closing components and common shift APIs | Kitchen-only shift exemption is intentional and permission/context-driven |
| Stock | Shared stock workspace and permission gates | This audit did not repeat all stock transaction acceptance tests |
| Catalogue | Shared product cards, grid/list primitives and responsive catalogue/cart shell | Search/scanning, view controls, tax display and restaurant toolbar composition differ |
| Navigation | Centralized registry and effective-permission resolution in each client | Labels and some supported destinations differ; icon meanings match, glyph libraries differ |
| Operational refresh | Both restaurant clients use approximately 12-second foreground/focused polling, with guarded requests and refresh after changes | This appropriately differs from lazily loaded historical lists |
| Draft safety | Restaurant drafts remain independent of retail; local persistence and request recovery exist in both clients | Local drafts are not cross-device Hold; DEF-028 remains deferred |

Primary sources: web `features/restaurant/components/SharedRestaurantPages.tsx`, `SessionBill.tsx`, `RestaurantApp.tsx`, `components/layout/navItems.ts`, and `services/vunaApi.ts`; native `src/app/(restaurant)/more/[page].tsx`, `src/features/shell/navigation.ts`, `src/features/restaurant/api/restaurantApi.ts`, shift components and shared POS screens. Web paths are relative to `vunapos_spa/src`; native paths are relative to `/home/manu/projects/vunapos_mobile-shifts`.

## Priority 1: behavioural and financial presentation gaps

### P1-01 — Native restaurant checkout and gateway remain separate presentations

Web restaurant billing uses the refined shared `CheckoutDialog` and gateway presentation. Android `BillSheet.tsx` / `VisitGateway.tsx` retain their own payment-row controls, inline gateway forms and terminology such as “Confirm checkout”, “Collect with” and “Electronic payments”.

There is also a credit-sale interaction mismatch: native `PaymentStep` clears payments when credit is enabled, but its add-payment controls are not consistently guarded by the credit flag. Web disables the payment controls while credit sale is enabled. This is a source-confirmed UI mismatch, not evidence of an authorization bypass or a completed incorrect payment.

Reuse common checkout/gateway presentation while preserving restaurant bill fingerprints, persisted attempts, uncertain-outcome lookup, handover, cancellation and duplicate-request safeguards. Do not replace restaurant checkout with the retail API.

Acceptance: cash, credit, split payments, gateway pending/verified/uncertain states, repeated taps and exit safeguards behave consistently; payment controls remain visible but disabled for credit sales.

### P1-02 — Shared detail screens have missing native restaurant actions

Native `src/app/(restaurant)/more/[page].tsx` mounts `PosCustomerDetailsScreen` without `onStartSale` and `onReceivePayment`. The shared screen hides those actions when callbacks are absent, even when an authorized cashier should have access. The web adapter supplies the restaurant New sale behaviour and permits Receive payment through the shared screen.

The native invoice-details adapter similarly omits several callbacks offered by the shared component. Each must be checked against restaurant eligibility before wiring it; retail draft resume/return behaviour must not be blindly connected to the restaurant cart. Both restaurant adapters also omit some generic held-document actions; this must not be confused with implementing deferred restaurant Hold.

Acceptance: an authorized restaurant cashier can use the supported customer and invoice contextual actions, while waiter/restricted users remain restricted. Back navigation preserves list context. Native list-state callback omissions are a risk requiring runtime reproduction, not a confirmed state-loss bug.

### P1-03 — Ordinary item tax-price presentation can differ

Web `ItemTaxPrice.tsx` chooses `tax.gross_rate` when a tax rate is present. Native `PosItemCard.tsx` and `PosItemListRow.tsx` render `item.rate` for ordinary items; the restaurant `MenuItemCard` passes through the menu payload without equivalent gross-price normalization.

For a payload with rate 100, tax rate 16 and gross rate 116, these render different prices. This is a source-derived conditional counterexample, not a live incorrect charge observed during this audit. Newly added variant ranges use the common backend range data and are not the same issue.

Acceptance: establish one display contract for inclusive/exclusive taxes, mixed rates, promotions and unavailable tax data. Test ordinary cards and list rows as well as variants. Keep authoritative server calculations unchanged.

## Priority 2: interaction and visual consistency

| Finding | Evidence and required alignment |
| --- | --- |
| Home density and toolbar | Current phone captures show Android's taller identity/service/category/search arrangement versus web's compact search-first header. Share the hierarchy and spacing rules, not identical pixel sizes across different device densities. |
| Item scanning | Web uses shared item scanning and menu auto-add. Android restaurant `RestaurantSellScreen` wires its camera action to receipt KRA PIN scanning, not the equivalent product scan action. Search can match barcodes, but that is not the same camera workflow. Physical-scanner behaviour still needs acceptance testing. |
| Grid/list control | Native restaurant layout is chosen from `hide_images`; web exposes view controls. Preserve profile restrictions while aligning permitted user controls. |
| Customer selection | Android restaurant uses a separate `CustomerPickerSheet`; web uses the shared cart selection pattern. Inline permitted customer creation is not equivalently wired. Customer/guest control placement and inset labels also differ. |
| Waiter cart | Web `CartPanel` and native `OrderSheet` retain financial totals despite the earlier requested waiter-focused order-taking presentation. Hiding expanded pricing controls is not equivalent to hiding the financial summary. |
| Orders and bills | Custom restaurant filters and cards are not yet aligned with the refined list conventions. “Order” versus “Round”, “Session bill” versus “Unpaid bill”, and checkout action wording differ. Keep elapsed preparation times where useful; use consistent calendar formatting for actual dates. |
| Kitchen | Shared transitions, optimistic-concurrency arguments and backend permissions are present, but history placement, ticket density and controls differ. Preserve configured pre-start visibility and meaningful operational states. |
| Confirmations and feedback | Web still uses `window.confirm` in restaurant paths; native uses platform alerts and a separate sheet wrapper in several paths. Standardize presentation without removing necessary confirmations or payment lifecycle guards. |
| Keyboard and overlays | Restaurant sheet keyboard handling is opt-in and not enabled by every caller. This is a coverage risk needing device testing, not proof every affected input is obscured. Scrim/blur behaviour differs from refined shared dialogs. |

Service-type placement remains the existing explicitly deferred DEF-029 decision; this audit does not implement it.

## Priority 3: maintenance and finishing work

- Replace remaining component-specific restaurant status colours with shared semantic roles where the meaning is equivalent. Domain-specific kitchen statuses can retain distinct semantic mappings.
- Android dark-mode system status-bar icons remain dark against a dark background, visible in the fresh device capture.
- Align navigation terminology where the destination is equivalent: desktop web still includes “Sales History”, “Close Shift” and “User profile”, while native uses “Sales”, “Shift” and “Profile & settings”.
- Review legacy web `MenuPanel.tsx`: its alternate staff/guest/kiosk paths still declare variant items unavailable, unlike the current staff Home. Establish the supported-route policy before removing or extending it; guest/kiosk features must not be assumed to match staff capabilities.
- Keep the common feedback renderer and settings conventions centralized rather than allowing restaurant-only copies to evolve independently.

## Intentional differences to preserve

- Restaurant tables, guests, service types, order rounds, kitchen tickets and session billing are real domain differences, not retail screens to remove.
- Native printing/sharing, updates and device integration need not appear on web when unsupported. Web-only administration and guest/kiosk entry points need not be duplicated in Android.
- Different roles must see different permitted operations. Multiple roles continue to resolve through the existing effective permissions, not a new authorization model.
- Lucide and MaterialCommunity icons can express the same meaning without sharing source assets. Typography and touch density should adapt to input method and accessibility settings.
- Both clients use the same Frappe business services for corresponding operations. Restaurant and retail legitimately use different domain operations where their workflows differ. Server authorization, financial calculations and transaction state remain authoritative.

Backend trace: `vunapos/api/restaurant.py` delegates billing to restaurant billing services, order/session operations to restaurant services and kitchen actions to existing transition handling. Both clients use the same `preview_session_bill`, `checkout_session`, `create_session_round`, `recover_session_round`, `kitchen_action`, customer search, gateway and closing-preview API families. This tracing does not replace end-to-end settlement testing.

## Validation performed in this audit

- Web: **64 suites / 414 tests passed** across restaurant, layout, selling presentation and Profile.
- Android: **48 suites / 255 tests passed** across restaurant, appearance, cards, settings sheets and variant pricing.
- Browser: captured Home, Open Orders and Profile at 390×844, 820×1180, 1180×820 and 1440×900 in light and dark presentations: **24 captures**, no measured page-width overflow, no uncaught browser errors reported by the script. Theme capture used DOM theme switching; it does not independently prove preference persistence.
- Attached Android POS: fresh dark-mode Home capture reviewed alongside mobile web. It confirms current variant ranges, common semantic colour direction, remaining density differences and the status-bar contrast issue.
- Read-only code tracing of adapters, callbacks, permission gates, API mappings, polling, draft recovery and payment presentation.

Temporary evidence: `/tmp/vunapos-restaurant-review-8aoOXv/audit-*.png`, `/tmp/vunapos-parity-browser.log`, `/tmp/vunapos-parity-web-tests.log`, `/tmp/vunapos-parity-native-tests.log`. These are local temporary artifacts, not durable repository fixtures.

### Limits

Fresh browser/device checks used the QA waiter; the earlier audit contains the cashier, kitchen and manager walkthrough. Those role walkthroughs were not repeated for this audit. No real sale, payment, reconciliation, stock movement or shift closure was submitted. No new APK was built or installed during this audit. Native tablet rotation, all keyboard scenarios, physical scanner input, offline recovery and gateway settlement still require targeted acceptance checks. Passing existing tests does not mean these uncovered parity gaps are covered by tests.

## Recommended implementation order

1. Define and test ordinary-item price presentation; fix native contextual action wiring with role tests.
2. Bring native restaurant checkout/gateway presentation onto the shared patterns, including credit-control parity, while retaining restaurant payment adapters and safeguards.
3. Align Home toolbar, scanning, customer selection and waiter cart presentation.
4. Align Orders, bills, Kitchen, confirmations and remaining terminology; resolve legacy-route policy explicitly.
5. Repeat role/device/theme acceptance, including native keyboard, rotation and controlled transactional scenarios.

The audit is complete as a source-and-representative-UI comparison. Implementation parity and full transactional acceptance are **not** complete.

## Priority implementation — first pass, 17 December 2026

Implemented following approval to start the recommendations:

- **P1-03:** matching web/native `cataloguePrice` display contracts use authoritative gross pricing when supplied, with finite-value fallback to the supplied base rate. Native cards and list rows share tax labels, including mixed taxes. Discounted original-price presentation uses the same comparison basis as web; no tax or invoice calculation changed.
- **P1-02:** native restaurant customer and invoice adapters now supply permitted Receive payment and New sale callbacks. Receive opens the existing Payments form with customer/invoice context. New sale uses only the restaurant draft store and refuses to replace pending placement, opened-visit recovery or unfinished edits. It requires an open shift. Customer-to-invoice navigation is withheld when Sales access is absent. Generic retail draft-resume/return callbacks were not blindly connected.
- **P1-01, behavioural portion:** native restaurant credit sale keeps its current payment inputs visible but disabled, disables adding/removing payment modes, clears manual allocations on activation, prevents activating credit when gateway receipts exist, and adds a final credit/payment conflict guard before calling checkout. The label and switch are one accessible target. Submitting disables payment editing; fingerprint, PIN and receipt recovery paths remain intact.
- **P1-01, presentation foundation:** restaurant gateway forms now use the existing `GatewayDialogFrame`, preserving their restaurant-specific request/recovery logic. Inputs are outlined and disabled while busy; mode terminology and primary actions are aligned. Checkout uses “Checkout”, “Complete sale” / “Complete credit sale”, the existing `CheckoutSection` for additional details, and keyboard-aware sheet handling.

Remaining P1-01 presentation work: the restaurant bill-to-checkout composition and manual payment rows are still separate from the full retail checkout layout. Moving the gateway form into a shared frame is not a claim that every gateway status/result row is now shared. Complete that work with cashier device acceptance before marking P1-01 fully resolved.

Checks: web 64 suites / 420 tests passed; native 51 suites / 339 tests passed, including new price, customer adapter and protected-draft tests, plus existing credit checkout, gateway recovery and retail checkout coverage. Native TypeScript and web production build passed. No actual sale or payment was submitted during these automated checks.

Changed production files in this pass:

- Web: `features/pos/cataloguePrice.ts`, `features/pos/components/ItemTaxPrice.tsx`.
- Native: `features/pos/cataloguePrice.ts`, `features/pos/types.ts`, `PosItemCard.tsx`, `PosItemListRow.tsx`, `CatalogueLabels.tsx`, `app/(restaurant)/more/[page].tsx`, `features/restaurant/logic/customerSale.ts`, `logic/payments.ts`, `components/BillSheet.tsx`, `components/VisitGateway.tsx`.
- Tests: web `cataloguePrice.test.ts`; native `cataloguePrice-test.ts`, `restaurantCustomerSale-test.ts`, `restaurantRecords-test.tsx`, and updates to card, payment, walkout/credit and gateway recovery tests.

Reused semantic application palette, existing customer/payment screens, restaurant draft store, gateway frame and checkout disclosure section; no dependencies or backend contracts changed.

Device/build follow-through: single-ABI Android release build passed (1m 40s),
installed successfully on `A59T12BGT6C00993` at 13:52 EAT, and the retained QA
waiter session reopened Home successfully. Reviewed
`/tmp/vunapos-restaurant-review-8aoOXv/priority-installed-home.png`. The existing
dark system-status-bar contrast issue remains outside this priority pass.
An additional gateway component test passed, exercising the shared frame,
original restaurant fingerprint/amount payload and dismissal lock while sending
(2 gateway tests passed in the final targeted run). No live gateway request was
sent; cashier checkout and contextual customer actions still need a controlled
on-device walkthrough beyond the automated adapter/component checks.

## Checkout layout phase — 17 December 2026

Following approval to proceed, Android restaurant checkout now uses a focused
full-screen phone surface, a fixed primary action and a wide layout with the
invoice summary alongside payment controls. On phones the summary is collapsed
below the payment controls. Additional required invoice fields still force their
section open. The invoice summary uses existing server amounts; missing optional
financial values are not invented as zero.

`CheckoutPaymentControl` is now genuinely shared by native retail and restaurant
checkout: inset payment-method label, editable currency amount, allocation action,
selected/disabled states and adaptive text/icon button. Restaurant checkout shows
all configured manual methods, supports direct split entry, and allocates the
remaining bill to a method on a button press. Verified gateway allocations are
not overwritten. The restaurant fingerprint, PIN, credit guard, bank-reference
validation and checkout API remain unchanged. No Hold or Clear operation was
invented for restaurant bills.

`CheckoutWorkflowFrame` reuses `PosFixedPageHeader`, `KeyboardAwareFormScroll`,
`KeyboardStickyView`, safe-area insets and existing semantic tokens. Device
inspection found the first footer version was hidden behind the keyboard; it was
replaced with the retail keyboard-aware footer pattern before final handoff.
`CheckoutSection` provides the responsive invoice summary and additional fields.

Files: native `CheckoutPaymentControl.tsx`, `CheckoutWorkflowFrame.tsx`,
`PosCheckoutScreen.tsx`, `BillSheet.tsx`; new shared-control/frame tests and
restaurant checkout regression tests. Web restaurant already uses the shared
`CheckoutDialog`; its production implementation did not need a parallel rewrite.

Validation so far: 49 native suites / 286 tests passed, including retail checkout,
restaurant split allocation, credit/payment guards and frame rendering/Back locks
at four widths. Native TypeScript passed. Existing web restaurant checkout was
captured at 390, 820, 1180 and 1440px in light/dark (8 captures), with no measured
page-width overflow. Physical Android cashier checkout and Back-to-bill were
exercised in light and dark; no Complete sale or live gateway request was invoked.
Native tablet visual acceptance and live payment settlement remain separate checks.

QA context: re-enabled the existing dedicated QA cashier and opened a zero-balance
QA shift because its previous shift was closed. Inspected existing visit
`RS-2026-00013`, without changing its orders or settling its bill. Credentials
remain in private temporary files, never in the repository. Screenshots are in
`/tmp/vunapos-restaurant-review-8aoOXv/checkout-*`.

The gateway request/status controller still intentionally uses restaurant-specific
recovery and bill linkage. Further consolidation of gateway status/result rows is
not implied by sharing its dialog frame or the manual payment control.

Final device follow-through: updated release APK built and installed successfully.
The compact inline total was checked on the physical POS device; focusing both
the first and last payment fields now scrolls the input above the keyboard while
keeping Complete sale visible. Evidence: `checkout-native-final-light.png`,
`checkout-native-final-keyboard.png`, `checkout-native-last-field.png` in the
temporary evidence directory above. Earlier dark and light captures document the
same checkout composition before the final compact-total/keyboard adjustment.
Final TypeScript and whitespace checks passed. The QA cashier remains enabled,
with the zero-opening-balance QA shift open, and the APK is left at checkout for
review. The existing bill was not submitted or otherwise financially changed.
