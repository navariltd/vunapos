# VunaPOS Windows till — architecture and release proposal

**Status — single-till development started 1 December 2026.** The first target is a single fixed Windows retail till. A technician installs VunaPOS once, a cashier opens it from the Start menu, and the application launches from local files even when the store loses internet. Installing the application and authorizing it to trade are separate steps. First enrolment requires access to the merchant's VunaPOS site.

## Release checklist for the first Windows retail till

Scope is one enrolled Windows x64 till with connected retail checkout and offline cash sales. Complete each milestone by attaching the tested app and SPA revisions, installer hash, test environment and results. Product, store IT and finance review the pilot evidence before marking this release complete.

### 1. Open a shift, browse items and close it on Windows

- [x] Install and launch the unsigned 0.1.0 x64 pilot build on a Windows PC. Confirmed by the pilot user on 1 December 2026. Installer SHA-256 `8ec3128fc412804244a458f9bcae53f5c299b44e85b6c1ab6fa85e88e2bc891c`.
- Pilot feedback on 0.1.0: the app works on the test PC, but the cashier interface needs visual polish.
- Version 0.1.1 uses the web opening form, selling workspace in browse-only list mode, and closing reconciliation and confirmation screens. Both build entries bundle these components from `vunapos_spa/src/features/pos/components`. The desktop adapter supplies data through its existing native session. The unsigned x64 installer passed archive verification (SHA-256 `856fa17fd9ed34a2750f464dd488a888d362215f68331d77f831b892544debca`); the upgrade from 0.1.0 awaits a Windows pilot run.
- [x] Create the separate local desktop repository and configure the Tauri host and NSIS installer.
- [x] Build the shared SPA's desktop start screen and render the built assets locally without a Frappe server. Verified in a simulated browser DOM on Linux, 1 December 2026.
- [x] Implement the connected workflow in the bundled React UI and native host. Password sign-in uses the test site's HTTPS endpoint, assigned profiles supply the payment modes and Frappe owns opening and closing records. A reopened app asks the cashier to sign in again.
- [x] Verify the desktop React flow with a simulated native bridge and the closing service with the local ERPNext CI suite. These checks cover resume, item display, counted cash, variance and rejection of a stale opening-entry reference. Windows installation and live sign-in are separate checks below.
- [ ] On the installed Windows build, open a test shift with a known opening float. Quit and reopen the app and verify the cashier resumes the same shift. A repeated open must not create another shift.
- [ ] Browse the item catalogue and search by item name or code. Verify the displayed item, selling unit and price against the pilot catalogue.
- [ ] Close the same shift with counted cash. For a test with an opening float of KES 1,000 and zero sales, counting KES 1,000 should give zero variance. Verify the closing record and confirm the shift remains closed after relaunch.
- [ ] Produce the x64 setup executable from recorded revisions on a Windows build runner.
- [ ] Install on a clean pilot machine with its network disconnected, then launch the app from Start as a standard user and record Windows and WebView2 versions.

### 2. Update and recover

- [ ] Sign the executable, installer and update payload. Promote a test release to an internal till and verify its publisher and version.
- [ ] Exercise an interrupted download and an invalid signature. Finish a shift before applying the valid update.
- [ ] Upgrade a database containing unsent receipts, simulate a failed migration and recover all receipts. Verify that recovery preserves sales created after an upgrade.

### 3. Trade while connected

Use the [Windows SPA feature checklist](windows-spa-feature-checklist.md) for the build-by-build cashier inventory and installed-till acceptance results.

- [x] Package the shared selling workspace in Windows pilot 0.1.3. Open the test site's HTTPS address from **Open selling workspace**. The site supplies login, the authenticated page and ERP APIs. The installer supplies the cashier JavaScript, CSS and fonts. The earlier draft register remains accessible through **Access earlier pilot baskets**.
- [x] Build both web and Windows assets, run the SPA suite, smoke-test packaged assets against the Frappe page in Chromium, and verify the x64 NSIS archive. SHA-256 `1672a3ec3bfc9a67730f0c2d91bde2494a8cbf0c27e5afa40ae1e2e5bb65e39d`.
- [ ] On Windows, sign in on a test retail POS Profile with **Allow Order Type Change** enabled. Start a Sales Invoice, add or scan two items, change quantity, remove a line, switch customer, and check prices and taxes. Hold the basket, resume it, select a configured payment mode and complete checkout. Compare customer, items, amount, tender, change and receipt number against ERPNext.
- [ ] Switch to Sales Order, select a customer and delivery date and submit. Confirm that ERPNext has one Sales Order with the expected lines and customer. Reprint the test receipt from history and check the shift totals at closing.

- [x] Build a shift-scoped draft basket from catalogue selections or barcode lookups. Windows pilot 0.1.2 shares the web quantity and price controls and saves the draft on the till. The automated cashier test covers adding, scanning, editing, removing and reopening the same basket. Installer SHA-256 `48255faf9ccc3e5ae92d412661b61f823f538be6825473df7c8644efe19cab8d`.
- [ ] On Windows, scan one product twice with the pilot scanner, check the selling unit and quantity, reopen the same shift and verify that the draft is restored.
- [ ] Enrol the device to the correct site, branch and POS Profile. Test cashier login, session expiry, logout and switching cashiers on the same device.
- [ ] Scan the pilot basket, apply the supported prices, discounts and taxes, take payment, print and reprint. Match the receipt to ERPNext.
- [ ] Verify the pilot scanner, printer and cash drawer, and any scale required by the retailer. Record the cashier experience if the network or printer fails mid-sale.

### 4. Trade offline and reconcile

- [ ] Agree offline staff authorization, supported tenders and permitted fiscal receipt handling for the pilot. Show when the till is ready to trade offline.
- [ ] Cold-start the enrolled till with its saved catalogue, complete a cash sale and recover the same receipt after a power cut. Exercise low disk, expired authorization and a printer jam.
- [ ] Restore connectivity and replay after a lost server acknowledgement. Trace each receipt to one ERPNext posting or an actionable exception. Reconcile drawer cash and close the shift.
- [ ] Have the pilot cashier, finance lead and store IT accept the results on the target hardware. Record outstanding exceptions and their disposition before rollout.

## Handoff for Monday, 30 November 2026

Start with one Windows till. Use Tauri and Rust for the desktop application and keep the cashier interface in the existing React SPA. Put the desktop application in a separate repository with the working name `vunapos_desktop`. Each Windows release will bundle a tested revision of the SPA. SQLite is the proposed local store, and the release plan calls for signed updates installed between shifts.

The local start screen provides an installation smoke test. The first installer for cashier testing must also support the shift and catalogue workflow in milestone 1. The later single-till pilot covers taking cash, recovering receipts and reconciling with ERPNext.

## Proposed stack

| Layer | Choice | Reason and condition to validate |
|---|---|---|
| Windows application | Tauri 2 with a small Rust host and Microsoft Edge WebView2 Evergreen | Lets us ship the React interface locally and gives Windows-specific operations a narrow native boundary. Validate Rust maintenance capacity, WebView2 policy and peripheral drivers on the pilot hardware. Electron is the fallback to evaluate if the retailer requires an app-controlled browser version or a critical device only has a supported Node integration. |
| Cashier interface | Existing React, TypeScript and Vite code in `vunapos_spa`, with a desktop build entry | Reuse the basket UI and calculation logic. Package icons, fonts and other launch assets with the executable. The current Vite build targets Frappe asset paths, so a desktop build must resolve its own assets. |
| Till storage | SQLite on the local disk, accessed through typed Rust commands using rusqlite | One transaction can persist a receipt, tender lines and upload record together. Use WAL mode and FULL synchronization for sale commits. Benchmark on the slowest supported till and test power interruption on real hardware. [SQLite WAL](https://sqlite.org/wal.html) |
| ERP integration | Existing Frappe/VunaPOS APIs over HTTPS through a site-scoped desktop adapter | Keep the existing ERPNext business rules. The native host owns authenticated requests. Expose specific operations to the bundled UI and restrict native permissions to that UI. [Tauri capabilities](https://v2.tauri.app/security/capabilities/) |
| Packaging | Windows x64 first, signed NSIS setup executable, per-machine install by store IT | Cashiers run the installed app as standard users. Supply the Evergreen standalone runtime installer in the offline installation kit. Confirm how store IT grants installation and update privileges. [Tauri Windows installers](https://v2.tauri.app/distribute/windows-installer/) · [Microsoft WebView2 distribution](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution) |

## Repository ownership and shared UI releases

Keep the React checkout in `vunapos_spa` in the existing `vunapos` repository. That repository owns shared screens, business calculations, Frappe APIs and the build entry that produces assets for desktop use. Use a separate repository, provisionally named `vunapos_desktop`, for the Tauri host, Windows integrations, SQLite migrations, installer and update workflow.

To ship a basket layout change, merge it in `vunapos`. In a desktop release pull request, update the pinned `vunapos` commit to the reviewed revision. Desktop CI checks out both repositories, builds the SPA's desktop entry using its lockfile, packages the resulting assets into Tauri and tests checkout from the installed app. Record both commit IDs in the release. This keeps each Windows release reproducible and lets store IT choose when tills receive the new UI. A feature that needs a new native command requires compatible changes in both repositories before that desktop release.

## How a till is set up and used

1. Store IT installs the signed package, configures the trusted site and enrols the till against a branch and POS Profile. Assign a stable device ID. Keep the database in a protected application-data directory outside the replaceable binaries. A replacement device gets its own identity.
2. Cashiers sign in individually on the shared register. Keep device credentials in Windows-protected storage, scope cached data by merchant and till, and define how long an enrolled cashier may unlock the till offline. Store IT must confirm disk encryption, Windows account policy and access to backups.
3. The first desktop milestone supports online checkout and a locally loaded start screen during outages. Full offline selling follows as a separate milestone. The current [catalogue cache](../vunapos_spa/src/lib/db.ts) resets on reload, the [checkout store](../vunapos_spa/src/features/pos/stores/cartStore.ts) requires connectivity, and the [authentication gate](../vunapos_spa/src/app/AuthGate.tsx) assumes a web session. Prototype enrolment, expiry, logout and CSRF handling from the packaged app before porting checkout.
4. For offline cash sales, activate a complete versioned catalogue and supported pricing rules together. Persist the exact amount charged, receipt ID and pending upload before confirming the sale or printing. Reprints use the original receipt. Reconnect using the original sale ID and retain the receipt until ERP posting can be traced. Compare pilot baskets against ERPNext, including tax, rounding and discounts, before enabling the profile offline.
5. Verify the barcode scanner, Windows printer queue and cash drawer on the pilot machine. Existing [kitchen printing](../vunapos_spa/src/services/kitchenPrinting.ts) loads QZ Tray assets from Frappe and can require server-side signing. Test online compatibility separately from the proposed local receipt path. An offline printer or paper jam must leave a committed receipt available to reprint.

## How updates reach tills

| Step | Proposed operating procedure |
|---|---|
| Build | Build one versioned Windows artifact from a reviewed tag on a Windows CI runner with pinned dependencies. Record the commit, supported ERP API versions, database schema range and release notes. |
| Sign and publish | Authenticode-sign and timestamp the executable and installer for Windows publisher verification. Sign the final updater payload with the separate Tauri updater key. Publish immutable artifacts and their update metadata over HTTPS. Restrict access to the signing keys, assign a release owner and rehearse recovery with a manually distributed, publisher-verified installer. [Tauri updater](https://v2.tauri.app/plugin/updater/) |
| Offer | Promote the same tested artifact from an internal till to named pilot tills and then to the stable channel. Check on start and periodically while connected. Show the installed version and pending version to support. A missed check or interrupted download leaves the current version usable. |
| Install | Stage and verify the update while the till is idle. Install during a manager-approved maintenance window after the shift closes, with no open basket or tender in progress. Lock out new checkout during the transition. Store IT can deploy the same signed installer locally when the update service is unreachable. |
| Migrate | Verify free space and create a consistent SQLite backup using the database backup API. Check it can be opened. Apply versioned transactional migrations and verify database integrity, receipt counts, pending uploads and launch health before reopening checkout. Pending receipts may span an upgrade. |
| Recover | Pause promotion if the pilot fails. Before trading resumes, recover the previous compatible binary and verified pre-upgrade data if necessary. Once new sales exist, preserve the live database. Use a compatible recovery release with a higher app version or a forward repair. Restoring yesterday's database over today's sales would lose receipts. |

Application binaries, catalogue updates and ERP deployments have separate lifecycles. A price change should arrive as business data. A desktop release should declare which ERP versions it supports. During a staged rollout, HQ must continue supporting tills on the previous supported release. WebView2 Evergreen also receives Microsoft updates independently, so include its version in diagnostics and exercise it on the internal till.

## Decisions before development

| Owner to involve | Decision or evidence needed |
|---|---|
| Retailer and store IT | Identify the pilot till, supported Windows edition and architecture, RAM, disk, printer, scanner and scale. Confirm shared Windows account use, admin rights and software deployment policy. |
| Product and finance | Choose the first POS Profile and cash scenarios. Agree which receipt can be issued in each outage state with the fiscal integrator, how long offline authorization lasts and who resolves differences on reconnect. |
| Engineering and support | Name the Windows/Rust maintainer, signing-key custodian and release operator. Select the artifact host, pilot tills, maintenance window, backup retention and recovery owner. Agree on redacted diagnostics covering app/runtime versions, last successful update, schema and pending receipt counts. |
| Security and operations | Choose the enrolment and revocation flow, protected credential store, data access policy and off-device backup procedure. A local database can survive reboot but cannot recover sales from a destroyed disk by itself. |

## Delivery gates after design review

1. **Install and update rehearsal.** On a clean pilot PC, install from the offline kit, launch as a standard user, upgrade between two signed test releases, interrupt the download and reject a damaged update. Demonstrate recovery after a failed migration with seeded pending receipts.
2. **Connected retail checkout.** Enrol one device, sign in and out, scan a representative basket, complete an online sale and print. Compare the receipt and ERPNext posting with the current web checkout. Demonstrate the cashier's experience during a lost connection.
3. **Single-till offline cash pilot.** Cold-start an enrolled till, recover an interrupted sale, reprint, reconnect and reconcile each receipt to exactly one ERPNext posting or a visible exception. Exercise low disk, power loss, expired authorization and an upgrade with unsent receipts. Confirm the agreed fiscal flow before live use.

Branch coordination and cross-lane operations are tracked in [deferred work](deferred-work.md#def-025--distributed-branch-operations).
