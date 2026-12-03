"""Shift summaries: selling shifts use opening entries; chefs use actor windows.

Session totals in the summary are deduplicated across role rows. Shift financial
figures cover the complete shift (not a clipped fraction of its reconciliation).
Only shifts starting in the requested half-open window are selected, unless an
explicit opening entry is supplied. Explicit open shifts run through generation
time; visits belong to the shift in which they opened (cashier visits follow
verified invoice opening links). Roles describe historical transaction activity,
not current assignments; idle shifts are Unattributed. Missing finance is N/A.
Chef events always use the requested window.
"""

from collections import defaultdict
from datetime import datetime
from zoneinfo import ZoneInfo

import frappe
from frappe import _
from frappe.utils import flt, get_datetime, get_system_timezone, now_datetime

from vunapos.services.kitchen_report_service import (
	ACTION,
	SESSION,
	TICKET,
	average,
	ticket_durations,
)
from vunapos.services.reporting import (
	metadata,
	parse_pagination,
	read_rows,
	report_entry,
	scoped_filters,
	timestamp,
	validate_filters,
)
from vunapos.setup.utils import CASHIER_ROLE, RESTAURANT_MANAGER_ROLE, WAITER_ROLE
from vunapos.utils.permissions import require_non_kiosk_authenticated, require_read

CHEF_ACTIONS = ("Accept", "Start", "Ready")


def invoice_map(sessions, company):
	"""Resolve only the verified Dynamic Link pair, never infer invoice type."""
	result = {}
	for doctype in ("Sales Invoice", "POS Invoice"):
		names = {
			row.billing_invoice for row in sessions if row.billing_doctype == doctype and row.billing_invoice
		}
		if not names or not frappe.has_permission(doctype, "read"):
			continue
		for row in read_rows(
			doctype,
			{"name": ["in", sorted(names)], "company": company, "docstatus": 1},
			[
				"name",
				"base_net_total",
				"owner",
				"vunapos_opening_entry",
				"vunapos_restaurant_session",
				"vunapos_cashier_sales_person",
			],
		):
			result[(doctype, row.name)] = row
	return result


def session_invoice(session, invoices):
	invoice = invoices.get((session.billing_doctype, session.billing_invoice))
	return invoice if invoice and invoice.vunapos_restaurant_session == session.name else None


def empty_row(user, role, start, end, shift_ref=None):
	return {
		"user": user,
		"display_name": user,
		"sales_person": None,
		"role": role,
		"shift_ref": shift_ref,
		"shift_start": timestamp(start),
		"shift_end": timestamp(end),
		"sessions_handled": 0,
		"guest_covers": 0,
		"net_sales": 0.0,
		"avg_spend_per_cover": 0.0,
		"open_unpaid_tabs": 0,
		"walkouts_count": 0,
		"cancellations_count": 0,
		"payment_reconciliation": [],
		"reconciliation_status": "unavailable",
		"sales_status": "complete",
		"kitchen_metrics": {"tickets_processed": 0, "avg_cook_mins": None, "remakes": 0, "errors": 0},
	}


def session_metrics(row, sessions, invoices):
	row.update(
		sessions_handled=len(sessions),
		guest_covers=sum(session.guest_count or 0 for session in sessions),
		walkouts_count=sum(session.status == "Closed - Unpaid" for session in sessions),
		cancellations_count=sum(session.status == "Cancelled" for session in sessions),
		open_unpaid_tabs=sum(session.status in ("Open", "Settling") for session in sessions),
	)
	unique = {
		(session.billing_doctype, session.billing_invoice): session_invoice(session, invoices)
		for session in sessions
	}
	missing = any(
		session.status == "Settled"
		and (
			not session_invoice(session, invoices)
			or session_invoice(session, invoices).get("base_net_total") is None
		)
		for session in sessions
	)
	row["sales_status"] = "restricted_or_unavailable" if missing else "complete"
	row["net_sales"] = (
		None if missing else sum(float(invoice.base_net_total or 0) for invoice in unique.values() if invoice)
	)
	row["avg_spend_per_cover"] = (
		None if missing else row["net_sales"] / row["guest_covers"] if row["guest_covers"] else None
	)


def reconciliation_map(closings):
	"""Project children through permitted parents, retaining child field permissions."""
	result = defaultdict(list)
	if not closings:
		return result
	for payment in read_rows(
		"POS Closing Entry",
		{
			"name": ["in", [closing.name for closing in closings.values()]],
			"docstatus": 1,
			"status": "Submitted",
			"payment_reconciliation.parentfield": "payment_reconciliation",
		},
		["name"]
		+ [
			f"payment_reconciliation.{field} as {field}"
			for field in ("mode_of_payment", "expected_amount", "closing_amount", "difference")
		],
	):
		if any(
			payment.get(field) is None
			for field in ("mode_of_payment", "expected_amount", "closing_amount", "difference")
		):
			frappe.throw(_("Reconciliation fields are restricted or unavailable"), frappe.PermissionError)
		if payment.mode_of_payment:
			result[payment.name].append(
				{
					"mode_of_payment": payment.mode_of_payment,
					"expected": float(payment.expected_amount or 0),
					"counted": float(payment.closing_amount or 0),
					"diff": float(payment.difference or 0),
				}
			)
	return result


def reconciliation_summary(rows):
	"""Coverage is per opening, not per role; offsetting amounts remain visible."""
	shifts = {row["pos_opening_entry"]: row for row in rows if row.get("pos_opening_entry")}
	reconciled = [row for row in shifts.values() if row["payment_reconciliation"]]
	payments = [payment for row in reconciled for payment in row["payment_reconciliation"]]
	return {
		"total_variance": sum(payment["diff"] for payment in payments) if payments else None,
		"total_shortages": sum(-min(payment["diff"], 0) for payment in payments) if payments else None,
		"total_overages": sum(max(payment["diff"], 0) for payment in payments) if payments else None,
		"reconciled_shifts": len(reconciled),
		"unreconciled_shifts": len(shifts) - len(reconciled),
	}


def chef_rows(filters):
	conditions = [*scoped_filters(filters, "occurred_at"), ["action", "in", list(CHEF_ACTIONS)]]
	if filters.get("user"):
		conditions.append(["actor", "=", filters["user"]])
	events = read_rows(ACTION, conditions, order_by="occurred_at, name")
	if not events:
		return []
	conditions = [*scoped_filters(filters), ["name", "in", sorted({row.kitchen_ticket for row in events})]]
	if filters.get("pos_profile"):
		conditions.append(["pos_profile", "=", filters["pos_profile"]])
	tickets = {row.name: row for row in read_rows(TICKET, conditions)}
	if not tickets:
		return []
	# Include prior start events for a Ready within the window, but attribute only
	# the selected actor's actual events. Another cook's Ready must not be credited.
	history = read_rows(
		ACTION,
		[
			*scoped_filters(filters),
			["kitchen_ticket", "in", list(tickets) or [""]],
			["occurred_at", "<", filters["to_datetime"]],
		],
		order_by="occurred_at, name",
	)
	by_ticket = defaultdict(list)
	for event in history:
		by_ticket[event.kitchen_ticket].append(event)
	actors = defaultdict(list)
	for event in events:
		if event.actor and event.kitchen_ticket in tickets:
			actors[event.actor].append(event)
	rows = []
	for actor, actions in actors.items():
		row = empty_row(actor, "Chef", filters["from_datetime"], filters["to_datetime"])
		processed = {
			event.kitchen_ticket
			for event in actions
			if event.outcome == "Succeeded" and event.action in CHEF_ACTIONS
		}
		ready = {
			event.kitchen_ticket
			for event in actions
			if event.outcome == "Succeeded"
			and event.action == "Ready"
			and event.from_status == "Preparing"
			and event.to_status == "Ready"
		}
		row["kitchen_metrics"] = {
			"tickets_processed": len(processed),
			"avg_cook_mins": average(
				ticket_durations(tickets[name], by_ticket[name])["cook"] for name in ready
			),
			"remakes": sum(bool(tickets[name].remake_of) for name in processed),
			"errors": sum(event.outcome != "Succeeded" for event in actions),
		}
		rows.append(row)
	return rows


@report_entry
def get_shift_summary_report(filters):
	return _build_shift_summary(validate_filters(filters, shift=True))


def _build_shift_summary(filters):
	"""Shared calculation; callers must authorize and validate their scope first."""
	rows, used_sessions, invoices = [], {}, {}
	run_at = now_datetime()
	finance_complete = True
	if filters["employee_role"] != "Chef":
		profiles = read_rows(
			"POS Profile",
			{
				"company": filters["company"],
				"vunapos_restaurant": filters["restaurant"],
				"vunapos_branch": filters["branch"],
			},
			["name", "vunapos_enable_salesperson_pin"],
		)
		profiles = {
			row.name: row
			for row in profiles
			if not filters.get("pos_profile") or row.name == filters["pos_profile"]
		}
		conditions = [
			["company", "=", filters["company"]],
			["docstatus", "=", 1],
			["pos_profile", "in", list(profiles) or [""]],
		]
		if filters.get("user"):
			conditions.append(["user", "=", filters["user"]])
		if filters.get("pos_opening_entry"):
			conditions.append(["name", "=", filters["pos_opening_entry"]])
		else:
			conditions.extend(
				[
					["period_start_date", ">=", filters["from_datetime"]],
					["period_start_date", "<", filters["to_datetime"]],
				]
			)
		openings = read_rows(
			"POS Opening Entry", conditions, ["name", "user", "pos_profile", "period_start_date", "status"]
		)
		can_read_closings = frappe.has_permission("POS Closing Entry", "read")
		closings = (
			read_rows(
				"POS Closing Entry",
				{
					"pos_opening_entry": ["in", [row.name for row in openings] or [""]],
					"docstatus": 1,
					"status": "Submitted",
				},
				["name", "pos_opening_entry", "period_end_date"],
			)
			if openings and can_read_closings
			else []
		)
		closings = {row.pos_opening_entry: row for row in closings}
		payments_by_closing = reconciliation_map(closings)
		if openings:
			# Retrieve old visits only when a permitted invoice belongs to a selected
			# cashier shift. Waiter visits are bounded by the selected shift windows.
			cashier_sessions = set()
			for doctype in ("Sales Invoice", "POS Invoice"):
				if not frappe.has_permission(doctype, "read"):
					finance_complete = False
					continue
				for invoice in read_rows(
					doctype,
					{
						"company": filters["company"],
						"docstatus": 1,
						"vunapos_opening_entry": ["in", [row.name for row in openings]],
					},
					["vunapos_restaurant_session"],
				):
					if invoice.vunapos_restaurant_session:
						cashier_sessions.add(invoice.vunapos_restaurant_session)
			earliest = min(get_datetime(row.period_start_date) for row in openings)
			latest = max(
				[run_at if filters.get("pos_opening_entry") else get_datetime(filters["to_datetime"])]
				+ [get_datetime(row.period_end_date) for row in closings.values()]
			)
			session_rows = read_rows(
				SESSION, [*scoped_filters(filters), ["opened_at", ">=", earliest], ["opened_at", "<", latest]]
			)
			if cashier_sessions:
				session_rows.extend(
					read_rows(SESSION, [*scoped_filters(filters), ["name", "in", sorted(cashier_sessions)]])
				)
			sessions = list({row.name: row for row in session_rows}.values())
			invoices = invoice_map(sessions, filters["company"])
		else:
			sessions = []
		by_waiter = defaultdict(list)
		by_opening = defaultdict(list)
		for session in sessions:
			by_waiter[(session.waiter, session.pos_profile)].append(session)
			invoice = session_invoice(session, invoices)
			if invoice and session.status == "Settled":
				by_opening[invoice.vunapos_opening_entry].append(session)
		for opening in openings:
			closing = closings.get(opening.name)
			end = (
				closing.period_end_date
				if closing
				else (run_at if filters.get("pos_opening_entry") else filters["to_datetime"])
			)
			waiter_sessions = [
				session
				for session in by_waiter[(opening.user, opening.pos_profile)]
				if get_datetime(opening.period_start_date)
				<= get_datetime(session.opened_at)
				< get_datetime(end)
			]
			cashier_sessions = by_opening[opening.name]
			# Historical activity is evidence; current roles cannot rewrite history.
			role_names = []
			if waiter_sessions:
				role_names.append("Waiter")
			if cashier_sessions:
				role_names.append("Cashier")
			if not role_names:
				role_names.append("Unattributed")
			role_names = [role for role in role_names if filters["employee_role"] in ("All", role)]
			for role in role_names:
				selected = waiter_sessions if role == "Waiter" else cashier_sessions
				row = empty_row(
					opening.user,
					role,
					opening.period_start_date,
					closing.period_end_date if closing else None,
					closing.name if closing else None,
				)
				row["pos_opening_entry"] = opening.name
				session_metrics(row, selected, invoices)
				if role in ("Cashier", "Unattributed") and not finance_complete:
					row["net_sales"] = row["avg_spend_per_cover"] = None
					row["sales_status"] = "restricted_or_unavailable"
				# Attach a closing once, on the last role row for its opening.
				if role == role_names[-1] and closing:
					row["payment_reconciliation"] = payments_by_closing.get(closing.name, [])
					row["reconciliation_status"] = (
						"complete" if row["payment_reconciliation"] else "unavailable"
					)
				if (
					role == "Cashier"
					and filters.get("include_pin_attribution")
					and profiles[opening.pos_profile].vunapos_enable_salesperson_pin
				):
					people = sorted(
						{
							invoice.vunapos_cashier_sales_person
							for session in selected
							if (invoice := session_invoice(session, invoices))
							and invoice.vunapos_cashier_sales_person
						}
					)
					row["sales_person"] = people[0] if len(people) == 1 else None
					row["sales_persons"] = people
				rows.append(row)
				used_sessions.update({session.name: session for session in selected})
	if filters["employee_role"] in ("All", "Chef"):
		if filters.get("pos_opening_entry"):
			# Explicit selling-shift filters do not describe a kitchen-only shift.
			if filters["employee_role"] == "Chef":
				frappe.throw(_("Chef reports use datetime windows, not POS opening entries"))
		else:
			rows.extend(chef_rows(filters))
	users = {row["user"] for row in rows}
	if users and frappe.has_permission("User", "read"):
		names = {
			row.name: row.full_name
			for row in read_rows("User", {"name": ["in", sorted(users)]}, ["name", "full_name"])
		}
		for row in rows:
			row["display_name"] = names.get(row["user"]) or row["user"]
	summary = empty_row(None, None, None, None)
	session_metrics(summary, list(used_sessions.values()), invoices)
	return {
		"filters": filters,
		"summary": {
			"employee_count": len(users),
			"total_sessions": summary["sessions_handled"],
			"total_covers": summary["guest_covers"],
			"total_net_sales": summary["net_sales"] if finance_complete else None,
			"sales_status": summary["sales_status"] if finance_complete else "restricted_or_unavailable",
			"total_walkouts": summary["walkouts_count"],
			"total_cancellations": summary["cancellations_count"],
			**reconciliation_summary(rows),
		},
		"rows": rows,
		"meta": metadata(filters),
	}


def get_shift_close_summary(pos_closing_entry):
	"""Read a saved, submitted closing; never trust document data supplied by a caller."""
	name = pos_closing_entry if isinstance(pos_closing_entry, str) else pos_closing_entry.name
	if not isinstance(name, str) or not name.strip():
		frappe.throw(_("A saved POS Closing Entry is required"))
	require_read("POS Closing Entry", name)
	closing = frappe.get_doc("POS Closing Entry", name)
	if closing.docstatus != 1 or closing.status != "Submitted":
		frappe.throw(_("Shift slips require a successfully submitted closing entry"))
	return _shift_close_summary(closing, finalized=True)


def get_shift_close_preview(closing):
	"""Internal only: closing is the server-built, unsaved reconciliation preview."""
	if closing.get("name") or closing.docstatus != 0:
		frappe.throw(_("Shift preview requires an unsaved closing entry"))
	return _shift_close_summary(closing, finalized=False)


def _shift_close_summary(closing, *, finalized):
	require_non_kiosk_authenticated()
	require_read("POS Opening Entry", closing.pos_opening_entry)
	opening = frappe.get_doc("POS Opening Entry", closing.pos_opening_entry)
	if opening.docstatus != 1 or any(
		opening.get(field) != closing.get(field) for field in ("company", "pos_profile", "user")
	):
		frappe.throw(_("Closing entry does not match its opening entry"))
	if get_datetime(opening.period_start_date) != get_datetime(closing.period_start_date):
		frappe.throw(_("Closing entry does not match its opening window"))
	if frappe.session.user != opening.user and frappe.session.user != "Administrator":
		if not {RESTAURANT_MANAGER_ROLE, "System Manager"}.intersection(frappe.get_roles()):
			frappe.throw(_("Not permitted to read another staff member's shift"), frappe.PermissionError)
	require_read("POS Profile", opening.pos_profile)
	profile = frappe.get_doc("POS Profile", opening.pos_profile)
	if profile.vunapos_pos_mode != "Restaurant":
		frappe.throw(_("Shift slips require a Restaurant POS Profile"))
	filters = validate_filters(
		{
			"company": opening.company,
			"restaurant": profile.vunapos_restaurant,
			"branch": profile.vunapos_branch,
			"pos_profile": opening.pos_profile,
			"pos_opening_entry": opening.name,
			"from_datetime": timestamp(opening.period_start_date),
			"to_datetime": timestamp(closing.period_end_date),
		},
		shift=True,
	)
	meta = metadata(filters)
	# Native closing values have no exchange-rate snapshot. Never label a foreign
	# profile's amounts as company currency or sum them with base-currency metrics.
	if profile.currency and profile.currency != meta["currency"]:
		frappe.throw(_("Shift slips require the POS Profile to use company currency"))
	report = _build_shift_summary(filters)
	rows = [row for row in report["rows"] if row.get("pos_opening_entry") == opening.name]
	if not rows:
		frappe.throw(_("Shift data is restricted or unavailable"), frappe.PermissionError)
	if finalized:
		# Parent projection preserves field permissions as well as document access.
		financials = read_rows("POS Closing Entry", {"name": closing.name}, ["name", "net_total"])
		if not financials or financials[0].get("net_total") is None:
			frappe.throw(_("Closing totals are restricted or unavailable"), frappe.PermissionError)
		net_sales = financials[0].net_total
		payments = reconciliation_map({opening.name: closing}).get(closing.name, [])
	else:
		net_sales = closing.net_total
		payments = [
			{
				"mode_of_payment": row.mode_of_payment,
				"expected": row.expected_amount,
				"counted": None,
				"diff": None,
			}
			for row in closing.get("payment_reconciliation", [])
		]
	precision = meta["currency_precision"]
	for payment in payments:
		for key in ("expected", "counted"):
			if payment[key] is not None:
				payment[key] = flt(payment[key], precision)
		if finalized:
			payment["diff"] = flt(payment["counted"] - payment["expected"], precision)
	metrics = report["summary"]
	covers = metrics["total_covers"]
	return {
		"pos_closing_entry": closing.name if finalized else None,
		"pos_opening_entry": opening.name,
		"company": opening.company,
		"restaurant": profile.vunapos_restaurant,
		"branch": profile.vunapos_branch,
		"pos_profile": opening.pos_profile,
		"currency": meta["currency"],
		"user": opening.user,
		"display_name": rows[0]["display_name"],
		"roles": sorted({row["role"] for row in rows}),
		"sales_person": None,
		"shift_start": timestamp(opening.period_start_date),
		"shift_end": timestamp(closing.period_end_date),
		"sessions_handled": metrics["total_sessions"],
		"guest_covers": covers,
		"net_sales": flt(net_sales, precision) if net_sales is not None else None,
		"avg_spend_per_cover": flt(net_sales / covers, precision)
		if covers and net_sales is not None
		else None,
		"walkouts_count": metrics["total_walkouts"],
		"cancellations_count": metrics["total_cancellations"],
		"payment_reconciliation": payments,
		"total_variance": flt(sum(row["diff"] for row in payments), precision)
		if finalized and payments
		else None,
		"summary_state": "finalized" if finalized else "preview",
		"generated_at": meta["generated_at"],
		"activity_state": "live",
	}


MAX_SHIFT_HISTORY_PAGE_SIZE = 50


def _parse_optional_datetime(value, field_name):
	if value is None or value == "":
		return None
	if not isinstance(value, str) or not value.strip():
		frappe.throw(_("{0} must be an ISO-8601 datetime").format(field_name))
	try:
		parsed = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
		if parsed.tzinfo:
			parsed = parsed.astimezone(ZoneInfo(get_system_timezone())).replace(tzinfo=None)
		return parsed.isoformat()
	except (ValueError, TypeError):
		frappe.throw(_("{0} must be an ISO-8601 datetime").format(field_name))


def list_my_shift_closings(from_datetime=None, to_datetime=None, pos_profile=None, cursor=None, page_size=20):
	"""List the authenticated user's own eligible submitted Restaurant shift closings.

	Uses session identity strictly (no user selector) and avoids running full shift
	calculations for list rows. Detail/print endpoints revalidate eligibility on access.
	"""
	require_non_kiosk_authenticated()
	require_read("POS Closing Entry")
	require_read("POS Opening Entry")
	require_read("POS Profile")

	user = frappe.session.user
	offset, size = parse_pagination(cursor, page_size, default_size=20, max_size=MAX_SHIFT_HISTORY_PAGE_SIZE)
	from_iso = _parse_optional_datetime(from_datetime, "from_datetime")
	to_iso = _parse_optional_datetime(to_datetime, "to_datetime")
	if from_iso and to_iso and from_iso >= to_iso:
		frappe.throw(_("from_datetime must precede to_datetime"))

	profile_filters = [["vunapos_pos_mode", "=", "Restaurant"]]
	if pos_profile is not None and pos_profile != "":
		if not isinstance(pos_profile, str) or not pos_profile.strip():
			frappe.throw(_("Invalid pos_profile"))
		pos_profile = pos_profile.strip()
		require_read("POS Profile", pos_profile)
		profile_filters.append(["name", "=", pos_profile])

	profiles = frappe.get_list(
		"POS Profile",
		filters=profile_filters,
		fields=["name", "company", "currency", "vunapos_restaurant", "vunapos_branch"],
		limit_page_length=500,
	)
	eligible_profiles = {}
	for profile in profiles:
		if (
			not profile.get("company")
			or not profile.get("vunapos_restaurant")
			or not profile.get("vunapos_branch")
		):
			continue
		company_currency = frappe.get_cached_value("Company", profile.company, "default_currency")
		if profile.get("currency") and company_currency and profile.currency != company_currency:
			continue
		eligible_profiles[profile.name] = profile

	if not eligible_profiles:
		return {"items": [], "next_cursor": None}

	conditions = [
		["user", "=", user],
		["docstatus", "=", 1],
		["status", "=", "Submitted"],
		["pos_profile", "in", sorted(eligible_profiles)],
	]
	if from_iso:
		conditions.append(["period_end_date", ">=", from_iso])
	if to_iso:
		conditions.append(["period_end_date", "<", to_iso])

	items = []
	scan_offset = offset
	next_cursor = None
	for _batch in range(5):
		rows = frappe.get_list(
			"POS Closing Entry",
			filters=conditions,
			fields=[
				"name",
				"pos_profile",
				"pos_opening_entry",
				"company",
				"period_start_date",
				"period_end_date",
			],
			order_by="period_end_date desc, name desc",
			limit_start=scan_offset,
			limit_page_length=size + 1,
		)
		if not rows:
			next_cursor = None
			break

		has_more_raw = len(rows) > size
		batch_rows = rows[:size]
		opening_names = sorted({row.pos_opening_entry for row in batch_rows if row.get("pos_opening_entry")})
		openings = {}
		if opening_names:
			for opening in frappe.get_list(
				"POS Opening Entry",
				filters={"name": ["in", opening_names], "docstatus": 1, "user": user},
				fields=["name", "company", "pos_profile", "user", "period_start_date"],
				limit_page_length=len(opening_names),
			):
				openings[opening.name] = opening

		consumed = 0
		for row in batch_rows:
			consumed += 1
			profile = eligible_profiles.get(row.pos_profile)
			opening = openings.get(row.pos_opening_entry)
			if not profile or not opening:
				continue
			if (
				opening.company != row.company
				or opening.pos_profile != row.pos_profile
				or opening.user != user
				or get_datetime(opening.period_start_date) != get_datetime(row.period_start_date)
			):
				continue
			items.append(
				{
					"pos_closing_entry": row.name,
					"pos_opening_entry": row.pos_opening_entry,
					"pos_profile": row.pos_profile,
					"company": row.company,
					"restaurant": profile.vunapos_restaurant,
					"branch": profile.vunapos_branch,
					"shift_start": timestamp(row.period_start_date),
					"shift_end": timestamp(row.period_end_date),
				}
			)
			if len(items) == size:
				remaining_in_batch = consumed < len(batch_rows)
				next_cursor = str(scan_offset + consumed) if (remaining_in_batch or has_more_raw) else None
				return {"items": items, "next_cursor": next_cursor}

		scan_offset += len(batch_rows)
		if not has_more_raw:
			next_cursor = None
			break
		next_cursor = str(scan_offset)

	return {"items": items, "next_cursor": next_cursor}
