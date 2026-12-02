# Restaurant reporting contract and PR 109 validation

## Audience and permissions

Live Desk and API services use Frappe's native Report access check, including
Report/Custom Role configuration, disabled state and reference-DocType report
permission. The supplied reports list System Manager, VunaPOS Restaurant Manager,
Accounts Manager and Accounts User; site configuration remains authoritative.
A reporting role is not a grant of underlying document permissions. Native read, branch, station,
field, export and print permissions still apply. Accounts-only users may lack
restaurant document access; Restaurant Managers may lack POS Opening Entry
access. Site administrators must provision the necessary native rights. Services
never use `get_all` or `ignore_permissions` to retrieve reporting source data.

Missing/restricted referenced invoices or journals produce unavailable amounts,
not zero or partial financial totals. Restricted reconciliation amount fields
fail closed. Visible-document totals remain permission-scoped; they are not
claimed to represent documents the requesting user cannot see.

## Time and metric definitions

All windows are half-open `[from_datetime, to_datetime)` in site timezone.
Kitchen reports select tickets sent in the window. Successful action history
strictly before the cutoff reconstructs cancellation and checkout-completion
state; current mutable flags cannot leak later outcomes into earlier reports.
Legacy records without action history cannot establish later states.

Visits are associated with selected tickets, including visits opened before the
window. Only visits closed before the cutoff enter the duration denominator.
Visit counts/covers are unique within each group and globally; groups can share
visits. Preparation SLA and percentiles exclude unknown durations. Each stage
average uses its own observed sample; grouped charts include acceptance, queue,
cooking and serving and must not be read as additive elapsed time.

Shift selection uses opening-entry start time, unless an explicit opening is
requested. Closed-shift finances cover the whole shift. Explicit open shifts
use generation time as their activity end even outside the date window.
Waiter attribution uses session waiter/profile and opening time; cashier
attribution uses verified invoice-to-session and opening-entry links. Roles are
transaction evidence, independent of current User roles. Multi-role shifts have
multiple rows; idle shifts are Unattributed under All. Historical job titles
cannot be inferred for idle shifts without persisted role snapshots.

Reconciliation is attached once per selected opening. No reconciliation means
N/A. Net variance, positive shortage magnitude and overage magnitude are separate;
zero net with offsetting discrepancies is not green. Reconciled/unreconciled
counts describe coverage. Role rows can share sessions/sales; summaries deduplicate.
Currency precision and rounding follow Frappe's company currency/system settings.

Exceptions use one taxonomy, including successful Reject Items and cancelled
remakes. Charts count records: a ticket and its cancellation action can both
appear. Ticket-level remake/cancellation KPIs count tickets, not incident records.
Waste costs count each permitted posted journal once, never per retry/action.
Malformed legacy quantity payloads are ignored, not interpreted as full preparation.

## Work limits and background access

Live requests permit at most 31 days and 10,000 records per logical source read;
IN lists are deduplicated and batched at 500. Overflow fails the whole report,
never returns partial totals. Projections replace wildcard reads. Logs contain
report identifier, elapsed milliseconds and output row count, not filters or data.
These are conservative safety limits, not measured capacity claims.

All three reports are live-only: `prepared_report = 0` and
`disable_prepared_report_automation = 1`. The services reject background execution
for every user, including Administrator, so direct native preparation requests,
custom reports using these services and Auto Email cannot generate snapshots.
No custom preparation API, File extension, or reporting-specific File/Prepared
Report permission hooks remain. Native Frappe controls live export and print.
Large asynchronous reporting is outside the approved scope; users must narrow
filters when a live request exceeds its limits.

### Deployment prerequisite: existing saved results

Before deploying removal of the old guards, inventory Prepared Report records
for these three reports and any Custom Report references, plus their File
attachments and queued/running generation jobs. Check each deployment site;
absence on a development site does not establish absence in production.
Resolve existing snapshots and jobs before enabling the new code. Any deletion
requires the owner's approval. This change does not delete saved results.

The local database is offline, so the saved-result inventory could not be
completed in this session. Do not treat this code push as deployment clearance.

## Validation status

The change adds unit regressions for authorization, date/record limits, batched
ID deduplication, cutoff state, overnight visits, historical/idle/multiple roles,
missing/restricted finance fields, reconciliation coverage and offsetting amounts,
exception taxonomy, legacy JSON, precision, native Report access and live-only execution.
An additional database integration test rejects direct API access by an
operational Waiter role.

The existing local Frappe environment is available, but its MariaDB port 3316
and Redis services are stopped. Docker startup is unavailable to this session.
Consequently these acceptance checks remain required before merge:

- Run all reporting database integration tests on a migrated Frappe v16 site,
  including the native child projection, Report access and background rejection.
- Verify Desk, API, native CSV/XLSX and print under each advertised role, with
  required native document rights and with branch/station/finance restrictions.
- Measure representative large windows and concurrent requests (latency, peak
  memory and query counts), including rejected limits and native export/print permissions.
- Run EXPLAIN with/without station filters and inspect existing event-history,
  actor-window, invoice-opening and shift indexes. No new indexes or migrations
  were added without measurements; assess write/migration costs before adding any.
- The user approved live-only scope. Background reporting remains deferred;
  confirm its audience and authorization design before any future implementation.

PR 109 is not ready to merge solely on unit-test results.

## Shift close slips (Phase 3)

`GET vunapos.api.reports.get_shift_close_slip(pos_closing_entry)` returns a
single submitted Restaurant closing. The service reloads the saved closing and
checks native read access, opening linkage, POS Profile, Company, Restaurant and
Branch scope. Only the shift user, Administrator, or a Restaurant/System Manager
with those native rights can read it. This operational slip does not require
access to the aggregate Desk Report. It reuses the same bounded, permission-aware
shift calculation; it does not grant access to restricted source records.

`Shift Summary Slip` is a standard Jinja Print Format on POS Closing Entry. Its
native document context calls the existing closing mixin's narrow
`get_shift_close_summary` method, which repeats service authorization. No global
Jinja method, permission hook, core override or printing queue is added. Native
print permission still applies, and the method reloads persisted data even if a
print caller supplied a document object. Draft, queued, failed and cancelled
closings cannot produce finalized slips.

The preview response adds `shift_summary` for Restaurant profiles. It has no
closing ID, `summary_state: preview`, and null counted amounts, differences and
total variance. The close API commits the original closure before optional
summary enrichment. Failure adds `shift_summary: null` and
`shift_summary_status: unavailable`; it does not roll back or retry closure.
Queued closings remain unavailable until successfully submitted. Retail responses
are unchanged. Direct service callers of `close_pos_session` retain ownership of
their transaction; call `enrich_shift_summary` only after committing if needed.
Printing is an explicit read after closure, never an automatic accounting action.

Finalized `net_sales` comes from the saved closing `net_total` (including its
refunds), and expected/count amounts come from persisted reconciliation children
through permission-aware projections. Each difference is counted minus expected
at native company currency precision. Missing reconciliation means null variance,
while a counted zero is an actual zero. Zero covers means null average spend.
Configured tender names are preserved. Foreign-currency profiles are rejected:
native closing entries do not retain an exchange-rate snapshot sufficient to
safely combine their amounts with company-currency restaurant metrics.

Session counts, covers, walkouts and cancellations reuse the deduplicated report
summary. Roles reflect historical transaction activity, including Unattributed
idle shifts, rather than current role assignments. `activity_state: live` explicitly
marks restaurant activity as a current permission-scoped read. These metrics and
staff display names can change on reprint; this is not an immutable historical
snapshot. Slips omit email addresses and role lists. No new snapshot schema is
introduced.

### Print setup and validation

Migrate the development site to sync the format, then select **Shift Summary
Slip** in native POS Closing Entry Print. Use the printer driver to select 80mm
paper and a suitable roll length. The shared content is 72mm wide, with tender
names above two-column amounts so long labels wrap. For PDF select A4 in native
Print Settings; the same receipt remains centered. Do not change global paper
settings automatically. Inspect actual thermal hardware separately.

```sh
bench --site pr95-realtime.localhost migrate
bench --site pr95-realtime.localhost run-tests --module vunapos.tests.test_shift_print_and_closing
bench --site pr95-realtime.localhost run-tests --module vunapos.tests.test_reporting_services
bench --site pr95-realtime.localhost run-tests --module vunapos.tests.test_desk_reports
bench --site pr95-realtime.localhost run-tests --module vunapos.tests.test_reporting_regressions
bench --site pr95-realtime.localhost run-tests --module vunapos.tests.test_reporting_integration
bench --site pr95-realtime.localhost run-tests --module vunapos.tests.test_pos_closing
pre-commit run --all-files
```

Tests cover submitted-state checks, own/manager access, linked opening and currency
validation, saved financial totals, missing/zero reconciliation, refunds, role
deduplication, escaped labels, native document rendering and post-commit failure
isolation. Database tests exercise both invoice modes and denied native printing.
No new close-lock or financial retry mechanism is introduced; existing concurrent
closing behavior remains a separate validation dependency.

### Local Phase 3 evidence (2026-12-02)

Against PR 109 base `d90398aa33d66ec98225063100f8cf766b28814d`, Frappe and
ERPNext 16.61.0, and MariaDB 11.8.6: development-site migration completed; all
67 selected tests passed (15 slip/closing, 21 reporting service, 7 Desk, 13
reporting regression, 4 database reporting integration and 7 existing closing
tests). Native cashier and manager fixture HTML rendered successfully. Chromium
PDF output was inspected at A4 and 80mm with explicit four-millimetre margins.
The old seeded closing records contain zero `net_total`; the slip preserves that
saved value. New invoice-mode integration fixtures reconcile nonzero saved totals.

The earlier offline notes above describe the Phase 2 review. For this validation,
the local MariaDB service was reachable and temporary Redis services supplied the
development site's configured ports. Python loaded the isolated implementation
checkout for these runs; the bench's existing app symlink was not changed.
Apply this implementation to the bench's app checkout before regular runtime use.

Remaining release checks: fresh-site installation, full HTTP role/scope matrix,
concurrent close interleavings, thermal printer hardware and remote CI after a
push. Existing historical activity remains mutable, and foreign-currency profiles
are deliberately unavailable. No release/production readiness claim follows
from these selected tests.
