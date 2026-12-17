# Scroll and content reachability audit

Date: 2026-12-17. Scope: web/PWA and native Android. The baseline findings below are retained for comparison; implementation and regression results follow at the end.

Baseline: web `a6e6762`, backend `8383a2c`, Android `c05b39f` (plus documentation commit `e0469a1`). Unrelated printing work was not changed.

## Executive summary

The application does not have one universal scrolling failure. There are missing scroll containers, height-contract mismatches between shared screens and their parents, fixed-navigation overlap, and conditional picker/menu problems.

Four defects were reproduced in browser layout checks. Two further native defects/risks were identified in shared-component code. Two short-screen risks need targeted runtime follow-up. Do not interpret the working cases below as certification of every role, data volume, keyboard, orientation or transaction state.

## Confirmed browser defects

### SCROLL-01 — Stock Entry creation/editing has no vertical scroll owner (high)

- File: `vunapos_spa/src/features/stock/StockEntryForm.tsx:442`.
- Ancestors: `components/layout/AppShell.tsx:50` and `styles/globals.css:257` onward.
- `html`, `body`, `#root` and the app shell intentionally prevent document scrolling. The editor root is an ordinary content-height `main`, with neither a bounded height nor `overflow-y-auto`.
- Applies to new entries and editing drafts; all purposes use this editor. Material Request uses a different root that already has `h-full overflow-y-auto`.
- Reproduction: render the real editor and AppShell with a synthetic 45-line draft. At 390×680, Save changes was at y=3563–3607; no vertical scroll container existed. The same failure occurred at 820×700, 1440×900 and 1024×450, in both themes.
- Consequence: items, output sections, remarks and Save can become unreachable. Adding `overflow-y-auto` without constraining height is insufficient.
- Recommended fix: make the editor a bounded scrolling page, or a bounded flex frame with scrolling content and an action footer. Preserve selector return state and field values.

### SCROLL-02 — Restaurant shared screens lack the retail flex-height wrapper (high)

- Files: `components/layout/AppShell.tsx:73`, `features/restaurant/RestaurantApp.tsx:227`, `features/restaurant/components/SharedRestaurantPages.tsx:64`, `features/pos/components/UserProfilePage.tsx:28`.
- Retail mounts these screens inside `POSHomePage`'s `flex h-full min-h-0 flex-col overflow-hidden` root. Restaurant mounts Profile directly and returns Sales, Payments and Customers screens through a fragment/component without that wrapper.
- These shared screens depend on `flex-1` being inside a constrained flex parent. AppShell's `main` is not itself a flex column. Their `overflow-y-auto` therefore need not produce a scrollbar: they can simply grow with their content.
- Browser reproduction: expanded Profile with long configuration values, inside the actual AppShell. At 390×680, Sign out was y=898–942 and there were no scrollable containers. Adding the existing retail wrapper in the comparison fixture made the same page scroll and put Sign out at y=520–564. Both themes reproduced this difference. Short desktop and tablet cases also failed without the wrapper.
- Profile is runtime-confirmed; restaurant Sales/Payments/Customers and their shared details have the same unsafe parent contract by source inspection, but were not separately exercised with authenticated restaurant data.
- Recommended fix: establish an explicit shared page-height contract at the restaurant/shared-page boundary, or carefully update AppShell with regression coverage for all direct children. Do not indiscriminately add a second outer scroller around the selling workspace.

### SCROLL-03 — Mobile Stock list ends underneath bottom navigation (medium)

- File: `features/stock/StockOperationsPage.tsx:112`; fixed navigation: `styles/globals.css:12`.
- The list scrolls, but its only bottom space is `p-4`. The fixed bottom navigation does not participate in layout.
- Reproduction: 20 synthetic stock records, phone 390×680, maximum scroll. Last visible record spans y=544–648; hit-testing its lower area returns Primary navigation. Both themes reproduce it.
- Consequence: the final row's lower metadata/status is covered even at maximum scroll. This is not a missing scrollbar.
- Recommended fix: reserve actual navigation/safe-area space in the list content. Check all five tabs and loading/error/end-of-list states. Prefer a shared inset contract over unrelated hardcoded padding values.

### SCROLL-04 — Stock workflow menu can extend above the viewport (medium, conditional)

- File: `features/stock/StockDocumentUi.tsx:39`.
- Menu uses absolute positioning and `overflow-hidden`, without a viewport-relative maximum height or its own scrolling area. The phone/tablet primary-action menu opens upward from a fixed footer.
- Reproduction: real action component with 20 synthetic permitted transitions. On 390×680 the menu spans y=-482–560, with no scrollable menu or page capable of revealing its top. Tablet has the same problem. This fixture tests capacity; it does not claim the current site has 20 transitions.
- Desktop can sometimes expose the menu through page scrolling, but this moves the underlying document rather than scrolling a bounded menu.
- Recommended fix: constrain the menu to available space, give it internal vertical scrolling, and preserve keyboard focus/reveal behavior and server-provided transitions.

## Native source findings — targeted reproduction still required

### SCROLL-05 — Unit-of-measure picker has no scrolling body (medium, conditional)

- Native file: `src/features/pos/components/PosUomPickerSheet.tsx:69`.
- Options are mapped directly into an unbounded `View`. There is no `ScrollView`/`FlatList`, no maximum panel height, and no top-safe-area-aware limit.
- Enough options, long labels, large text or landscape height can push the top of this bottom-anchored sheet off-screen; scrolling cannot recover it.
- This affects existing callers of this picker. Stock's separate unit-selection sheet must not be conflated with it.
- Recommended fix: retain header/dismissal and render options in a bounded shared sheet/list. Test with a deliberately long permitted UOM list; no production item configuration was changed for this audit.

### SCROLL-06 — Shared native cart assumes its first child is a sticky header (medium, conditional)

- Native file: `src/features/pos/components/PosCartLayout.tsx:28`.
- `PosCartBody` automatically sets `stickyHeaderIndices={[0]}` when window height is at least 800. This is appropriate for the selling customer section, but StockItemSelector and ReceivingCart provide item rows instead.
- An expanded first item with many batch/serial controls can consequently pin transaction content into the scroll viewport. This can look like stuck scrolling or hide later rows, especially when the available drawer height is much smaller than window height.
- Source reuse is confirmed; the tall-window/long-tracking combination was not reproduced on a physical tablet.
- Recommended fix: make sticky header behavior explicit at the caller. Stock carts should not inherit a customer-header assumption. Test 799/800 height boundary, keyboard open and expanded first row.

## Additional short-screen risks

### SCROLL-07 — Desktop sidebar has no overflow policy

- File: `components/layout/Sidebar.tsx:63`.
- Fixed-height shell, stacked navigation and footer, but no scrollable sidebar region. Normal tested desktop height fitted the available links; short windows, larger text and more authorized restaurant links can overflow the shell.
- Recommended follow-up: test the most expansive permitted navigation at short landscape heights and 200% zoom; keep account/footer actions reachable. This is source-identified, not a reproduced normal-desktop failure.

### SCROLL-08 — Older compact web overlays do not all use the bounded dialog pattern

- Examples: `features/pos/components/ManagerPinDialog.tsx:67`, installation sheet in `components/InstallPrompt.tsx:140`.
- Unlike Sheet/GatewayDialogFrame, these have no bounded scrolling body. Ordinary tested Manager PIN layout fitted; keyboard-reduced visual viewport, enlarged text or long server errors remain risks.
- Generic ConfirmDialog scrolls its children, but its description/header and actions are outside that scroller. Stress-test long descriptions and wrapped actions separately.
- Recommended follow-up: use the existing constrained dialog conventions without changing authorization, dismissal or payment safeguards. Do not claim a small-window test simulates a real Android keyboard.

## Coverage map

| Area | Web/PWA inspection | Android inspection/check |
| --- | --- | --- |
| App shell/navigation | Fixed viewport, body/root locks, mobile inset, rail/sidebar, restaurant mounting traced | Flex screen/app shell and scrollable drawer inspected |
| Home/catalogue | SellingWorkspace owns bounded catalogue scroll; cart/drawer structure inspected | FlatList catalogue and drawer/body inspected; existing cart retained |
| Retail cart | Item region and anchored summary/actions inspected | Keyboard-aware body and separate summary scroll inspected; sticky assumption flagged |
| Checkout | Mobile content scroller; desktop split pane and capped payment methods inspected | Keyboard-aware content and wide summary pane inspected |
| Gateway | Shared frame stress-tested with long content | Keyboard-aware gateway frame inspected; no payment requests sent |
| Sales lists/details | Retail bounded wrapper and list/document scrollers inspected; restaurant wrapper issue flagged | Lists/details inspected; Sales list swipe smoke check |
| Payments Receive/Reconcile/History/details | Parent/content scroll split, capped selection lists and horizontal allocation table inspected; restaurant wrapper issue flagged | Keyboard-aware page, nested selection lists and horizontal allocation preview inspected; History swipe visibly revealed later records |
| Customers/details/addresses | Main page and nested payment-details scroll chains inspected; restaurant wrapper issue flagged | List/details and address/picker wrappers inspected; no live customer edits |
| Profile | Actual component stress-tested with/without retail wrapper | Expanded configuration scrolled to account actions on attached device |
| Shift overview/open/close/cash operations | Overview scroller, ShiftDialogSurface viewport handling, payment list and shared sheet inspected | ScrollView overview, keyboard-aware forms, bounded payment list and cash-operation containers inspected |
| Five Stock lists | Actual StockOperationsPage/StockTransactionList rendered with 20 records; bottom overlap reproduced | FlatList/onEndReached structure inspected; Incoming Transfers list visibly moved to later records |
| Request/transfer/entry/receipt details | Actual components rendered with 45 items; vertical scroll ranges worked in tested dimensions | StockDocumentScreen/TransferScreen inspected; existing partially received transfer scrolled to remaining quantities and Additional information |
| Stock creation/editing | Missing StockEntryForm scroll confirmed; RequestPage has bounded scroller | StockLauncher keyboard-aware form inspected |
| Stock selector/receiving | Shared catalogue/cart and compact review scroll boundaries inspected | Shared FlatList/cart/drawer/review inspected; sticky child risk flagged |
| Batch/serial and quality inspection | TrackingPicker bounded flex body and QI fixed header/body/footer inspected | Inline tracking relies on parent; ReceiptInspection uses keyboard-aware scroll |
| Restaurant operational screens | Menu, orders, kitchen, session/cart, floor editor and QR page scroll/pan boundaries inspected | FlashList orders/kitchen, menu/cart and more/settings scroll structures inspected |
| Kiosk/table ordering | Full-height roots and catalogue/cart/table-selection scroll owners inspected | Not an equivalent native staff workflow |
| Authentication/other overlays | PIN/install risks identified; variant, bundle, search, confirmation and filter patterns inspected | Auth keyboard-aware forms, variant/bundle, filters, price-list and UOM picker structures inspected |

## Executed checks and evidence

- 104 browser layout cases: 13 surfaces × four viewports × light/dark. Viewports: 390×680, 820×700, 1440×900, 1024×450.
- Surfaces: Stock Entry editor, entry details, transfer details, request details, receipt details, stock list, workflow menu, Sheet, ConfirmDialog, GatewayDialogFrame, restaurant-style Profile, retail-style Profile, ManagerPinDialog.
- Harness imports current React components and CSS and uses the actual AppShell. Data APIs are stubbed with synthetic read fixtures; mutation calls are rejected. These are layout/reachability probes, not end-to-end financial tests.
- Checks measure content versus client height, set scroll offsets to their maximum, inspect action positions and hit-test final content against navigation. Zero uncaught page errors in the final run. Expected negative audit findings remain; this is not a passing regression suite.
- Stock document detail scrollers, Sheet, ConfirmDialog's child body and GatewayDialogFrame had working bounded vertical scroll ranges across those viewports. Retail Profile worked with its required wrapper.
- Physical device: attached Android POS, existing authenticated session; incoming-transfer list and details, Sales list, Payment History and expanded Profile inspected with UI hierarchy dumps/swipes. Payment History and Profile visibly moved to later content; transfer details exposed Remaining and Additional information.
- No records saved/submitted, no payments initiated, no shift closed, no role/profile changes, no APK replacement. Selling cart was not edited. Source and transaction behavior were not changed.
- Local evidence: `/tmp/vunapos-live-qa-tGEWlj/scroll-audit.cjs`, `scroll-audit-results.json`, `scroll-editor-phone.png`, `scroll-editor-short.png`, `scroll-menu-phone.png`, `scroll-menu-short.png`. These are local audit artifacts, not committed automated tests.

## Recommended correction and regression order

1. Repair StockEntryForm and the restaurant shared-page height contract. Verify all direct AppShell children before changing shell styles globally.
2. Fix mobile stock-list/navigation inset and constrain workflow menus.
3. Remove implicit sticky-header behavior from stock carts; bound native UOM choices.
4. Stress-test short-height navigation, keyboard-open overlays, long errors and accessibility font scaling.
5. Add browser geometry/scroll regression tests and native device tests. JSDOM/component mocks do not implement browser layout or native touch scrolling and cannot certify this behavior.

Acceptance should require: first and last item reachable; active input visible with keyboard; footer/action not covering content; long menus scroll internally; no accidental outer/inner scroll competition; list/draft context retained on navigation and rotation. Preserve existing business logic and transaction safeguards.

## Limits

No exhaustive authenticated role/workflow run, physical tablet, native large-font/landscape run, actual browser keyboard run, installed-PWA run, or transaction completion test was performed. The PWA shares the inspected web components but standalone browser chrome/safe-area behavior still needs device verification. Source-inspected areas without a confirmed issue are not declared defect-free.

## Implementation and regression results

Implemented on 2026-12-17, following authorization to fix the findings:

- SCROLL-01: StockEntryForm now owns bounded vertical scrolling.
- SCROLL-02: AppShell main establishes a constrained flex-column parent for shared pages without adding another scrolling layer.
- SCROLL-03: Mobile stock lists reserve bottom-navigation and safe-area space.
- SCROLL-04: Workflow menus measure available viewport space, reposition on scroll/resize and scroll internally. Existing transitions and selection behavior are unchanged.
- SCROLL-05: Android UOM options use a bounded ScrollView with top/bottom safe-area allowance.
- SCROLL-06: Native cart sticky headers are opt-in. Selling and restaurant context retain their headers; stock item rows no longer become sticky accidentally.
- SCROLL-07: Desktop sidebar can scroll at constrained heights.
- SCROLL-08: PIN and install overlays have bounded scrolling; PIN follows visual viewport changes. Confirmation descriptions and content share a scroller while actions remain outside it.

The 104 browser layout cases were rerun in both themes with zero uncaught page errors and no remaining failures in the four targeted reachability assertions. Phone measurements (390×680):

| Target | Before | After scrolling |
| --- | --- | --- |
| Stock editor Save | y=3563–3607, no scroll owner | y=616–660 |
| Restaurant Profile Sign out | y=898–942, no scroll owner | y=520–564 |
| Final stock row | y=544–648, navigation intercepts hit | y=480–584, unobscured |
| Long workflow menu | top=-482, not scrollable | top=12, bottom=560, internal scroll |

Automated checks:

- Web TypeScript and production build passed.
- Focused stock/POS-document/restaurant suite: 444 tests passed.
- Layout/navigation and stock-menu regression suites: 26 tests passed.
- Full web suite: 906 passed, one failed. The unrelated desktop Till shift test supplies a get_preview fixture without `invoices`; ShiftOverview reads `preview.invoices.length`. Neither that fixture nor ShiftOverview was changed by this work. This remains a reported test limitation, not a passing full-suite claim.
- Native TypeScript passed; existing focused stock/cart/checkout/restaurant/PIN suites: 248 tests passed.
- Four new native component tests cover explicit sticky-header behavior at the 799/800 boundary and bounded UOM choices/selection.
- Android release build succeeded. Installation of the updated APK is awaiting user approval; these new fixes have not yet been verified in the installed APK.

Browser harness fixtures reject mutations. No stock documents, payments, carts or shifts were submitted or cleared during this implementation. Physical tablet, native large-font/keyboard and standalone-PWA validation remain outstanding. The baseline physical-device checks above must not be confused with verification of the newly built APK.
