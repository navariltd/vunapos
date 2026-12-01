# Windows POS feature checklist

**Baseline: connected VunaPOS Till 0.1.6.** Use **Open selling workspace** for this checklist. **Access earlier pilot baskets** opens the 0.1.2 register and its separate saved drafts. The selling window uses the cashier's HTTPS Frappe site and the profile, permissions, inventory and payment configuration on that site.

Each row has two independent checks. **Included** means the web entry point reaches the feature and the desktop build contains the matching web cashier assets. **Windows** is for an observed result on an installed till. Record the build, test profile and outcome before checking that column. Where a profile disables a feature, use an enabled test profile or record the reason it could not be exercised.

| Cashier workflow | Included | Windows | What to cross-check |
|---|---|---|---|
| Start and resume a shift | ✓ | ☐ | Sign in, select an assigned profile, enter opening balances, relaunch and resume the same shift. |
| Identity and profile | ✓ | ☐ | Check cashier, warehouse, price list and theme. Lock/unlock a salesperson PIN, exercise a configured manager approval and sign out. |
| Invoice or order | ✓ | ☐ | Enable **Allow Order Type Change**. Switch modes with items in the cart. Check invoice stock validation, Sales Order delivery date, optional advance and resulting document type. |
| Catalogue and scanning | ✓ | ☐ | Search by name, code and barcode, switch list/grid, use keyboard scanner and camera scan on supported hardware. Confirm the selling unit. |
| Complex items and availability | ✓ | ☐ | Choose a variant, inspect bundle contents, check stock balance and try a batch- or serial-controlled item using the site's supported rules. |
| Cart and pricing | ✓ | ☐ | Add, change quantity or UOM, remove and clear lines. Switch to an allowed price list on an existing basket, then change customer and verify the recalculated line prices. Check allowed rate/discount overrides, pricing rules, taxes, rounding and totals. |
| Customer and salesperson | ✓ | ☐ | Switch from walk-in to a named customer, create a customer if allowed, select a shipping address and salesperson, and verify the saved document. |
| Hold and resume | ✓ | ☐ | Hold a basket, start another sale, open **Sales History → Draft Invoices**, find the held invoice by number, customer or date, and open **Edit**. |
| Edit and checkout a draft | ✓ | ☐ | Change a restored quantity, check its revised price and complete checkout. Also use **Checkout** directly from a different draft. Verify each original invoice number appears once in paid history and leaves the held list. |
| Cash, split and credit checkout | ✓ | ☐ | Select configured modes, split a payment, tender excess cash, record a bank reference, and try authorized partial/credit sales with deposit or due date. |
| Checkout options and gateways | ✓ | ☐ | Exercise configured extra fields, shipping/delivery charges, tax ID and loyalty redemption. For a test gateway, initiate or attach a payment, refresh its status and confirm the receipt uses it once. |
| Sales History | ✓ | ☐ | Open Sales Invoices, Draft Invoices, Sales Orders and Draft Orders. Filter by invoice/customer, date, status, tender, sale type or current shift as offered. Check totals, pagination and document details. |
| Receipt and after-sale actions | ✓ | ☐ | Print at checkout, reprint from history, open linked ERP records, review payments, exercise an available workflow action and start a return/credit note within the returnable quantity. |
| Checkout queue | ✓ | ☐ | With background submission enabled, verify the queue updates without reloading and that a manual refresh shows the same result. Check pending, submitted and failed states. Verify an authorized retry and the link to the underlying invoice. |
| Customer accounts and collections | ✓ | ☐ | Open customer directory/details and outstanding invoices. Record and allocate a customer payment, review its references and history, and open its Payment Entry. |
| Close and reconcile | ✓ | ☐ | Preview invoices and expected tenders, enter counted amounts, handle variance, submit closing and compare with ERPNext. |
| Stock operations | ✓ | ☐ | With stock permissions, create a Material Request, review transfers, receive stock and complete an applicable quality inspection. |
| Restaurant selling | ✓ | ☐ | With a restaurant profile, use floor/table plans, service types, orders, modifiers, table sessions, bills, settlement and role/PIN controls. Check shared sales, customer and shift pages available to that role. |
| Restaurant kitchen | ✓ | ☐ | Exercise station routing, tickets, partial preparation, ready alerts, exceptions, waste/walkout and configured QZ printing on the target equipment. |
| Kiosk and guest table orders | ✓ | ☐ | Use an assigned kiosk login. Separately follow a guest table QR URL, submit an order and check it appears on the staff side. The guest normally uses their own device. |

## Single-window terminal

- [x] In 0.1.5, prepare the selling view out of sight, hide the setup screen, show the cashier and close the launcher. The setup screen remains available for errors during the native handoff.
- [ ] On Windows, open the selling workspace. Check that only the cashier appears in Alt+Tab. Close it, relaunch from Start, and verify the saved site address. Also check the handoff with the launcher maximized.
- The pilot cashier confirmed placing a restaurant order on Windows in 0.1.4. Kitchen printing, settlement and the 0.1.5 window handoff still need individual Windows results.

## Desktop-specific behavior to check

- **Site navigation.** The launcher takes an HTTPS site address and opens its selling home. It cannot open a pasted invoice URL or guest table QR URL directly. Staff can navigate to invoice details from Sales History. Check the manager's table QR print from the till and the guest order on a phone.
- **External sign-in.** The selling window restricts navigation to the selected site. An authentication flow that redirects to another domain is blocked. Record the site's actual sign-in method when testing.
- **Scanner and printing.** Check a USB keyboard-style scanner separately from camera scanning, which requires camera permission and WebView2 barcode detection support. Exercise receipt print/reprint and, for restaurant profiles, QZ Tray pairing, certificate download and a physical kitchen ticket.
- **Kiosk and kitchen hardware.** Verify the first tap enters kiosk fullscreen on the installed till. Enable sound, trigger a kitchen or waiter alert from another session and confirm it is both visible and audible.

## Printer and scanner pilot on 0.1.5

Run on a test profile. Record Windows version, printer model and connection, scanner model, barcode, expected item/UOM, and the result of each check.

- [ ] **Customer receipt.** In Sales History, open an existing test invoice and choose **Print receipt**. Select the Windows receipt printer. Confirm a single readable copy with the same invoice number, items and total, with no clipped lines.
- [ ] **Kitchen ticket.** With QZ Tray running and the kitchen station mapped to its Windows printer, choose **Print test slip** beside the detected station. Check which physical printer produces it and that the station label matches.
- [ ] **USB keyboard scanner.** On a new test basket scan a known, in-stock item twice. For restaurant dine-in, select a table and use an item on its menu. Confirm the correct selling unit and a total quantity of two. Scan an unassigned barcode and confirm it adds nothing. Discard the unsent test basket.
- [ ] **Camera scanner.** Select **Scan with camera**, allow camera access and present the same barcode once. Check for one added unit. If camera decoding or permission is unavailable, record the exact message separately from the USB result.

Development checks passed for keyboard scan timing and focus, barcode lookup, receipt rendering and reprinting, and kitchen print handling. The five targeted frontend suites passed 58 tests. The three ERPNext suites passed 12 tests with one skip. Physical output and input on the Windows till are pending.

## Retail auto-print pilot on 0.1.6

- [x] The pilot cashier reported the barcode scanner and printer working together on Windows. Camera scanning and kitchen-station routing still need separate results.
- [x] Implement opt-in direct receipt printing for submitted Sales Invoices, POS Invoices and Sales Orders. An empty **Retail Auto-print Printer** on the POS Profile uses the existing print dialog.
- [ ] Update the VunaPOS server and run its site migration. In the retail POS Profile beside **Print Format**, enter the exact Windows printer name in **Retail Auto-print Printer**. Use an 80 mm receipt format, run QZ Tray on the till and trust the site's signing certificate for unattended printing.
- [ ] Submit a test invoice and a test order. Verify one slip for each on the assigned printer without a print dialog. Hold a basket and verify there is no slip. Disconnect the printer, complete a sale and recover the receipt in Sales History without repeating checkout.
- [ ] With background submission enabled, keep the till open until the queued invoice posts. The originating till checks for up to two minutes. If posting takes longer or the till closes, use Sales History to print the submitted receipt.

## How to update the checklist with each build

1. Review the routes in `src/app/App.tsx`, `src/lib/stores/navigationStore.ts` and the retail, restaurant, kiosk and table-order screens under `vunapos_spa/src/features`. Add a row or extend the relevant workflow whenever the web SPA gains an action.
2. From `vunapos_spa`, run `npm run build`, `npm run build:desktop`, `npm run check:desktop-parity` and `npm test`. The parity check compares every emitted web cashier asset with the desktop copy, plus the two entry aliases used by WebView2.
3. Run the affected ERPNext suites on the CI site. For changes involving browser APIs, inspect Windows handling of navigation, new windows, camera access, downloads and printing.
4. Build and integrity-check the Windows installer, record its hash here, and use the Windows column for the installed hardware pass. A changed workflow needs a fresh Windows result.

## 0.1.4 evidence

The production web and desktop builds matched across 58 cashier assets and both Windows entry aliases. The packaged JavaScript and stylesheet loaded from Frappe HTML in a Chromium smoke test. The x64 installer passed the NSIS archive check. SHA-256 `48364db5bbdf4bbaf295065945d93e409dcc558b158e1fe6599d33e3f237cd0a`.

The packaged cashier opened Sales History in Chromium using test responses, filtered a held draft and exposed both actions. All 731 frontend tests passed. The five targeted ERPNext suites ran 123 cases with 122 passes and one skip. A single database-backed regression follows the same held invoice through a quantity edit, checkout, removal from the draft list and appearance in paid history.

Draft-history UI coverage exercises combined invoice/customer filtering and dispatch of **Edit** and **Checkout** for the selected draft. ERPNext integration coverage includes hold, restore, line edits, tender validation, posting, order history, invoice history and returns. The installed WebView2, payment devices, scanner and printer require the Windows column above. Offline posting and recovery have their own [release milestone](windows-till-design.md).
