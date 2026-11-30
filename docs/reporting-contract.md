# Restaurant reporting contract and PR 109 validation

## Audience and permissions

Live Desk and API services require Administrator or one of System Manager,
VunaPOS Restaurant Manager, Accounts Manager, Accounts User. A reporting role is
not a grant of underlying document permissions. Native read, branch, station,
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

`vunapos.api.reports.prepare_restaurant_report(report_name, filters)` schedules a
native Prepared Report for **Administrator only**, with 366-day / 100,000-record
limits. Desk remains live by default. Non-Administrator background generation,
cached report access and attached file download are denied for these reports.
This intentionally excludes broad prepared-report/Auto Email access: native
Frappe prepared permissions are report-wide and cannot safely reauthorize a
saved branch/station aggregate. File's direct-download mixin also guards native
owner shortcuts. No background path switches to a more privileged user.

## Validation status

The change adds unit regressions for authorization, date/record limits, batched
ID deduplication, cutoff state, overnight visits, historical/idle/multiple roles,
missing/restricted finance fields, reconciliation coverage and offsetting amounts,
exception taxonomy, legacy JSON, precision and cached-result permissions.
An additional database integration test rejects direct API access by an
operational Waiter role.

The existing local Frappe environment is available, but its MariaDB port 3316
and Redis services are stopped. Docker startup is unavailable to this session.
Consequently these acceptance checks remain required before merge:

- Run all reporting database integration tests on a migrated Frappe v16 site,
  including the native child projection and File mixin/download path.
- Verify Desk, API, native CSV/XLSX and print under each advertised role, with
  required native document rights and with branch/station/finance restrictions.
- Measure representative large windows and concurrent requests (latency, peak
  memory and query counts), including rejected limits and Administrator workers.
- Run EXPLAIN with/without station filters and inspect existing event-history,
  actor-window, invoice-opening and shift indexes. No new indexes or migrations
  were added without measurements; assess write/migration costs before adding any.
- Confirm the chosen business contracts and decide whether scoped background
  reporting needs a separately designed snapshot-reauthorization mechanism.

PR 109 is not ready to merge solely on unit-test results.
