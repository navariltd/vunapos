# Restaurant UI refinement audit

Date: 17/12/2026. Site: `navari-cafe.localhost`. POS Profile: `Navari Cafe - Main Counter`.

## Scope and method

Live, authenticated walkthrough of existing restaurant screens using four dedicated QA users: waiter, cashier, kitchen user, and manager with cashier capability. Existing VunaPOS roles and profile assignments were used; no new authorization model or roles were introduced.

- Web: actual served production assets, isolated browser sessions per user. Desktop 1440×900, tablet portrait 820×1180, tablet landscape 1180×820 and phone 390×844. Light/dark rendering captured; representative screenshots visually inspected.
- Android: attached POS device `A59T12BGT6C00993`, installed app version 1.0.0, last updated 17/12/2026 11:24. Actual login/logout walkthrough for all four roles. Waiter Home, variant/add-ons, cart, expansion, orders and profile; kitchen queue; cashier rounds and bill; manager Home/navigation/profile inspected. Light and dark were exercised, not every screen in every theme.
- This is a UI/workflow-entry audit, not certification of payment settlement, kitchen production or every permission combination. No existing order was modified, cancelled, prepared, served or settled. No payments were initiated. Table selection was local; no new restaurant session/order was placed.
- Source inspection followed `vunapos-ui`: reuse shared patterns and semantic colours, preserve restaurant-specific operations and deferred work.

## Main conclusion

The shared foundation already exists. Web `SessionScreen` imports `SellingWorkspace` and `CartPanel`. Native restaurant cart composes the shared POS cart components. The gaps are primarily theme scope, surrounding restaurant controls, information density and cross-client terminology—not a reason to build another catalogue/cart.

## Prioritized findings

### RUI-01 — Partial theme adoption creates different visual identities

Confirmed in screenshots and source:

- Web shared cart uses `retail-theme`, while restaurant order lists, bill controls and kitchen controls retain the older black/white primary treatment.
- `styles/globals.css` scopes the approved palette to `.retail-theme` and `.shift-theme` rather than the entire restaurant workspace.
- Native restaurant screens use the base `useAppearance()` palette. `src/theme/tokens.ts` still defines green light-mode primary and white dark-mode primary; the newer retail palette is applied selectively.
- Native service/category chips appear green in light mode. Kitchen primary actions appear black on web and white in native dark mode.

Recommendation: give the restaurant workspace the same approved semantic palette, preserving operational success/warning/danger colours. Check Paper components, portals/sheets and navigation theme together; changing only the cart leaves the mismatch intact.

### RUI-02 — Restaurant Home consumes too much mobile height

- APK stacks restaurant identity/role, service controls, category controls and search before the catalogue. Initial product cards begin around physical y=551 on the 720×1440 device. Opening an existing session adds another action/status band and pushes cards lower.
- Web and APK have different toolbar order and header content. Web has an account shortcut; APK routes to Profile through the drawer.
- APK variant cards include an extra “Choose an option” line; web does not show that same cue in the initial grid.

Recommendation: use the shared compact search/header conventions and agree one placement for service/table context. Preserve category scrolling, table selection, scanner capabilities and the floating cart action. Do not squeeze cards merely to compensate for an oversized toolbar.

### RUI-03 — Cart composition still differs

- Web mobile displays two “Cart” headings: drawer title plus CartPanel header.
- Web puts service type, guests and customer in the cart. Native puts service type on Home and customer/guests in the cart.
- Native customer selector lacks the inset customer label used on web; guest controls and quantity presentation differ.
- Web collapsed waiter line shows rate/line amount and QSR metadata; native waiter line omits financial details. Both still display subtotal, taxes and grand total in the footer.
- Expanded waiter controls correctly omit editable rate/discounts in both clients. Native shows Duplicate line and kitchen note; web also exposes raw pricing-rule metadata (`[ "PRLE-0001" ]`) for the tested promoted variant.

Recommendation: one compact header, common context/customer/guest anatomy and shared quantity controls. Keep waiter editing focused on notes/duplication. Reconcile the visible financial information with the previously requested waiter simplification without changing pricing calculations or cashier permissions.

### RUI-04 — Template products look like free items

Both clients show KES 0.00 on templates such as Espresso before selecting a priced variant. The variant chooser then correctly offers priced options; the tested Double variant showed its configured promotion.

Recommendation: show a truthful variant cue rather than presenting an unavailable template rate as a sellable zero price. Use a “from” price only if authoritative variant pricing is already available. Preserve genuine zero-priced item behavior and configured promotions.

### RUI-05 — Open Orders has not adopted the Sales management pattern

- Web uses compact bordered session rows but prominent age strings such as “188 h 20 min” and a dash tile for takeaway orders. At phone width the session reference truncates quickly.
- APK uses larger individually bordered rows and permanently visible service/floor/owner filter strips.
- Date conventions differ: native shows “9 Dec, 16:08” or “Mon 21:02”; web emphasizes elapsed hours. These do not match the agreed numeric calendar-date conventions in Sales.

Recommendation: shared list/filter presentation, readable identity/status, clear numeric dates alongside any operational elapsed time that is still useful. Retain kitchen status, ownership, independent service/floor filters and order access rules.

### RUI-06 — Existing order details and bills need shared document/action hierarchy

- Web labels the sheet “Session bill”; native labels it “Unpaid bill”. Both expose the correct items and tax breakdown for the same served session.
- Web mobile bill footer has Close, Refresh bill, Print bill and Checkout arranged as competing controls. Native has a different arrangement including its supported Share PDF action.
- Native calls rounds “Round 1”; web calls them “Order 1”. Both retain cancelled rounds.
- Web bill controls remain black/grey; primary Checkout does not have the established orange prominence.

Recommendation: use the established compact financial summary, document sections and primary/secondary actions. Unify terminology while retaining native sharing and existing waiter/cashier differences. Do not change payment allocation, invoice submission or kitchen rules.

### RUI-07 — Kitchen needs visual alignment, not workflow redesign

Queue/station controls, ticket containers and primary actions retain the earlier style. Web and native expose History differently (web overflow versus native queue tab). Both retain their existing pre-start ticket visibility treatment.

Recommendation: align typography, controls, density and primary colour. Preserve the configured visibility/blur rule, preparation transitions, quantity selection, alerts and printing. No Start cooking or subsequent action was invoked on existing tickets.

### RUI-08 — Native restaurant Profile remains a separate older composition

Restaurant profile shows identity/role, Appearance, collapsed POS configuration, Application information and Account. It is scrollable, and Sign out is reachable after scrolling, but its structure/spacing still differs from the latest retail profile work.

Recommendation: reuse the existing account/preferences composition while retaining restaurant context and supported device actions. Do not implement authentication changes as part of this refinement.

## Working behavior verified

- Each QA role could authenticate on web and Android. Kitchen-only users land on Kitchen without an opening-shift gate; waiter/cashier/manager require the existing shift workflow.
- Variant selection and modifier selection produced an unsent Espresso line on both clients.
- Waiter item-name expansion exposes restricted item controls, not rate/discount editing.
- Web protects unplaced items with a discard confirmation when leaving the draft; native sign-out has its existing confirmation. Only the QA draft was discarded.
- Existing served/cancelled rounds and bills load for waiter and cashier. Web cashier has Checkout; web waiter has view/print but no Checkout. Native cashier bill also exposes Checkout.
- The waiter's visible Payments destination opens History only on web, not Receive/Reconcile. Its existence is not an authorization defect. Early navigation differences were investigated rather than treated as permission failures.
- Manager floor loads six free Main Hall tables; waiter can select Table 1 and load its dine-in menu without placing an order.
- Native profile scroll reaches Sign out; Android Back dismisses the inspected rounds/bill sheets.
- Four-role responsive capture run: 32 combinations for waiter/cashier bill, manager Orders and kitchen queue across four widths/two themes, with no document-level horizontal overflow or uncaught page errors. This does not prove all nested text/controls are free of clipping. Additional Home/cart captures were inspected separately.

## Automated checks

- Web: `npx vitest run src/features/restaurant/__tests__ src/components/layout/__tests__/restaurantSidebar.test.tsx` — **56 suites, 387 tests passed**.
- Native: `npm test -- --runInBand --testPathPattern='Restaurant|OrderSheet|Kitchen'` — **44 suites, 227 tests passed**.
- Existing unit/component tests are supporting regression evidence, not a substitute for end-to-end settlement tests.

## QA data and evidence

- Accounts: `qa.ui.20261217.{waiter,cashier,kitchen,manager}@navaricafe.test`, using only existing operational roles. Credentials are private temporary local artifacts, not repository content.
- Opening entries: waiter `POS-OPE-2026-00013`, cashier `POS-OPE-2026-00014`, manager `POS-OPE-2026-00015`. All opened at zero.
- Cashier and manager zero-activity shifts closed using the normal closing service: `POS-CLO-2026-00010` and `POS-CLO-2026-00011`, Submitted. No existing shift was closed.
- Waiter QA shift remains open for follow-up UI review. Existing user/password/profile business settings were not changed; only QA user assignments were appended.
- Cashier, kitchen and manager QA accounts were disabled after the walkthrough. The waiter QA account remains enabled for follow-up review.
- Browser screenshots/harness/test logs: `/tmp/vunapos-restaurant-audit-YVmShw/`.
- Native screenshots: `/tmp/vunapos-live-qa-tGEWlj/restaurant-waiter-home.png`, `restaurant-waiter-expanded.png`, `restaurant-waiter-orders.png`, `restaurant-kitchen-dark.png`, `restaurant-cashier-rounds.png`, `restaurant-cashier-bill.png`, `restaurant-manager-home.png`.
- No application source was changed or APK installed during this audit. Unrelated printing changes were left untouched.

## Suggested implementation order and limits

### Phased delivery tracker

| Phase | Scope | Status |
| --- | --- | --- |
| 1 | Shared restaurant theme scope across web and Android, including sheets and controls (RUI-01) | Implemented; representative web/native checks passed, broader role/surface coverage remains |
| 2 | Compact Home/context and consistent cart composition; truthful variant pricing presentation (RUI-02–04) | Started: variant cue, duplicate web cart heading and waiter technical pricing metadata fixed; density/context work remains |
| 3 | Open Orders, placed-order details and bill hierarchy (RUI-05–06) | Planned |
| 4 | Kitchen visual alignment and restaurant Profile reuse (RUI-07–08) | Profile reuse implemented; Kitchen visual alignment remains planned |

Each phase preserves the existing workflows and is validated against retail regressions before handoff. Planned phases are part of this refinement programme, not silently completed by Phase 1. Restaurant Hold remains explicitly deferred.

Current cross-client findings and priorities are consolidated in the
[cross-platform parity audit](cross-platform-parity-audit-2026-12-17.md).
It distinguishes shared foundations from remaining adapter, payment, pricing
and presentation gaps; historical findings below retain their original context.

1. Apply the common theme across restaurant web/native components and overlays.
2. Refine Home/context controls and unify waiter cart composition.
3. Align Open Orders and placed-order/bill details with the Sales patterns.
4. Refine Kitchen and remaining restaurant profile/context controls.

Restaurant Hold remains deferred under DEF-028. This audit does not implement it.

Not verified here: placing a new order end-to-end, cooking/serving transitions, gateway payment/settlement, background invoice submission, actual receipt printing, physical scanner/camera, offline recovery, native tablet/rotation/large-font combinations or installed standalone PWA. Existing transactions were deliberately not used to exercise mutating actions. Those require a separately isolated transactional test scenario before declaring the entire restaurant workflow certified.

## Implementation follow-up after the workstation reboot

- Web AppShell now scopes restaurant screens to the approved semantic palette,
  reusing existing light/dark retail tokens rather than introducing another theme.
- Native RestaurantThemeProvider uses the same selling palette and shares the
  existing persisted appearance preference through AppearancePaletteProvider.
  Paper and navigation themes remain mapped through the existing adapters.
- Shared catalogue grid/list components now show `Choose options` for templates
  instead of presenting their placeholder rate as an actual price. Template tax
  and promotion claims are suppressed until a concrete variant is chosen.
  Genuine zero-priced non-template products retain their normal price display.
- Native menu cards no longer repeat the template instruction beneath the price
  area. Stock selection's existing hidden-pricing presentation is unchanged.
- Restaurant mobile web reuses the drawer heading without a second CartPanel
  heading. Waiter expanded lines no longer expose technical pricing overrides
  or pricing-rule identifiers when pricing details are disabled. Cashier pricing
  controls and server calculations are unchanged.
- Remaining Phase 2 work includes native Home toolbar density, customer/guest
  alignment and waiter financial presentation. Service-type placement remains
  tracked separately in DEF-029; Restaurant Hold remains deferred in DEF-028.

Validation in this follow-up:

- Web: 64 suites / 417 tests passed (restaurant, layout and shared selling checks).
- Native: 47 suites / 253 tests passed (restaurant, kitchen, appearance and shared
  catalogue checks). Native TypeScript check passed. After the status-bar fix,
  another seven appearance/navigation/launch suites (38 tests) and TypeScript
  passed; these overlap the earlier suites rather than being an additive total.
- Web production build, including TypeScript, passed. Android release builds
  logged success in 62, 55 and 70 seconds using two Gradle/Metro workers and
  the attached device's armeabi-v7a ABI. This is a local device APK, not a store
  distribution build. Updated APKs installed on A59T12BGT6C00993 for review.
- Authenticated waiter web Home captured at 390×844, 820×1180, 1180×820 and
  1440×900 in both themes. Computed primary tokens are #C54514 / #F58C54;
  no document horizontal overflow or uncaught page errors in that walkthrough.
  Representative phone light and desktop dark screenshots visually inspected.
- Web: selected Espresso Double and confirmed modifier choices into an isolated,
  unsent QA draft; opened/expanded the mobile cart and confirmed one Cart heading
  and no raw pricing-rule identifier. Did not place the order or initiate payment.
- Device: latest APK waiter Home visually confirms orange selection controls and
  truthful template labels in light and dark mode. Dark-mode inspection also
  found black system status-bar icons: root native Stack statusBarStyle now
  follows the existing appearance preference, matching AppearanceProvider, but
  the installed device still renders black status icons in dark mode after the
  update sheet closes. This is NOT verified fixed and needs further investigation
  of native window/modal overrides. Final APK installed at 13:14 EAT.
  The existing HTTPS development address was retained
  after loopback HTTP was rejected by the release network policy. No network
  security policy was weakened. Dedicated QA waiter credentials were regenerated
  privately because the prior temporary credential file was lost during reboot;
  no personal account credentials or existing business documents were changed.
- Fresh screenshots, harness and private credentials are under
  `/tmp/vunapos-restaurant-review-8aoOXv/`; credentials are mode 0600 and must not
  be committed. Prior `/tmp` evidence listed above was lost during reboot.
- No OOM kills observed in the current boot during these checks. This is evidence
  for the lower-concurrency workload, not a guarantee of sustained stability.

Source files changed: web AppShell, globals.css, SessionScreen, CartItemRow,
ItemTaxPrice and their layout/catalogue tests; native AppearanceProvider,
RestaurantThemeProvider, tokens, MenuItemCard, PosItemCard, PosItemListRow and
appearance/catalogue tests. Unrelated printing edits remain untouched.

### Shared Profile, application theme and variant ranges

User requested consolidation after finding restaurant Profile differed from
retail, and requested lowest–highest variant prices instead of Choose options.

- Android's separate RestaurantMoreScreen is now a compatibility redirect to
  the existing `/profile` route. Navigation opens that route directly. The
  shared ProfileScreen retains appearance, updates, version and guarded sign-out;
  optional context fields preserve restaurant, branch, role and shift metadata.
  The signed-in-user lookup now reads the shared authentication provider, so it
  works outside the restaurant route provider too.
- Web already used UserProfilePage in both workspaces. It now reads the existing
  session-status hook for the display name instead of falling back to email when
  the cached bootstrap adapter omits session metadata.
- Quiet Professional is the application default, not an opt-in workspace
  override: web @theme/dark root tokens; native lightPalette/darkPalette and the
  shared Paper adapter. sellingPalettes is a compatibility alias to those same
  objects. Restaurant providers only adapt framework theme contracts. Semantic
  kitchen/table statuses and the previously approved shift-action treatment remain.
  This supersedes the earlier scoped-theme implementation described above.
- Backend range enrichment batches all eligible variants and reuses existing
  catalogue pricing, taxes and customer/price-list context. Restaurant menu
  eligibility is applied before pricing; visible search results/page limits do
  not determine the range. No pricing, ordering or payment rules changed.
  Both clients' shared grid/list cards show the range, a single price for equal
  endpoints, and Price unavailable when range data is absent. Currency appears
  once; Android ranges wrap instead of shrinking to tiny text.

Validation:

- Web restaurant/layout/catalogue: 63 suites, 413 tests passed; Profile and
  session-status: two suites, four tests passed. Web production build passed.
- Native restaurant/shared components/appearance: 47 suites, 252 tests passed;
  final catalogue readability: 16 tests; range formatting: three tests. Native
  TypeScript passed. Overlapping suites are not additive coverage totals.
- Backend: two new range tests and all 25 existing restaurant menu tests passed.
- Authenticated web Home captures at phone, portrait/landscape tablet and desktop
  widths in both themes showed no page overflow/errors. Espresso range matches
  the chooser's KES 156–320 prices. Web Profile checked at 390, 820 and 1440px in
  both themes, including configuration expansion and actual preference switching.
- APK built/installed on A59T12BGT6C00993; opened shared Profile from restaurant,
  changed Light/Dark, expanded configuration and returned to the existing Home.
  Device screenshots confirmed the shared full-screen layout and variant ranges.
  The first range screenshot exposed undersized text, prompting the final wrap
  adjustment. No order, payment, reconciliation or shift closure was submitted.
- Final readability APK rebuilt successfully (73 seconds), installed at 13:31
  EAT and visually checked on the device: Espresso shows KES 156.00–320.00 at
  readable size, wrapping across two lines. Final web build and nine targeted
  Profile/catalogue tests passed after the single-currency range adjustment.
- Existing Android black system status-bar icons in dark appearance remain an
  outstanding device-specific issue; this change does not claim to resolve it.
  Retail-specific live role switching and every catalogue pricing permutation
  were not re-exercised on the device in this follow-up.

Additional changed sources: item_service.py, menu_service.py, range tests;
web UserProfilePage/ItemTaxPrice/types/global tokens and tests; native profile
route, ProfileScreen, RestaurantMoreScreen, navigation registry, signed-in-user
hook, framework theme adapters, shared palette/hook, catalogue cards/types,
variantPrice helper and tests. Evidence remains in the private temporary QA
directory above; credentials must never be committed.
