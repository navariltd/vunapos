"""Shift summaries: selling shifts use opening entries; chefs use actor windows.

Session totals in the summary are deduplicated across role rows. Shift financial
figures cover the complete shift (not a clipped fraction of its reconciliation).
Only shifts starting in the requested half-open window are selected, unless an
explicit opening entry is supplied. Chef events always use the requested window.
"""

from collections import defaultdict

import frappe
from frappe import _
from frappe.utils import get_datetime

from vunapos.services.kitchen_report_service import (
	ACTION,
	SESSION,
	TICKET,
	average,
	metadata,
	read_rows,
	scoped_filters,
	ticket_durations,
	timestamp,
	validate_filters,
)
from vunapos.setup.utils import CASHIER_ROLE, RESTAURANT_MANAGER_ROLE, WAITER_ROLE

MANAGER_ROLES = {RESTAURANT_MANAGER_ROLE, "System Manager"}
CHEF_ACTIONS = ("Accept", "Start", "Ready")


def invoice_map(sessions, company):
	"""Resolve only the verified Dynamic Link pair, never infer invoice type."""
	result = {}
	for doctype in ("Sales Invoice", "POS Invoice"):
		names = {
			row.billing_invoice for row in sessions if row.billing_doctype == doctype and row.billing_invoice
		}
		if not names:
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
	row["net_sales"] = sum(float(invoice.base_net_total or 0) for invoice in unique.values() if invoice)
	row["avg_spend_per_cover"] = row["net_sales"] / row["guest_covers"] if row["guest_covers"] else 0.0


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


def get_shift_summary_report(filters):
	filters = validate_filters(filters, shift=True)
	rows, used_sessions, invoices = [], {}, {}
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
		openings = read_rows("POS Opening Entry", conditions)
		closings = (
			read_rows(
				"POS Closing Entry",
				{
					"pos_opening_entry": ["in", [row.name for row in openings] or [""]],
					"docstatus": 1,
					"status": "Submitted",
				},
			)
			if openings
			else []
		)
		closings = {row.pos_opening_entry: row for row in closings}
		if openings:
			# Retrieve old visits only when a permitted invoice belongs to a selected
			# cashier shift. Waiter visits are bounded by the selected shift windows.
			cashier_sessions = set()
			for doctype in ("Sales Invoice", "POS Invoice"):
				if not frappe.has_permission(doctype, "read"):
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
				[get_datetime(filters["to_datetime"])]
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
		for opening in openings:
			closing = closings.get(opening.name)
			end = closing.period_end_date if closing else filters["to_datetime"]
			roles = set(frappe.get_roles(opening.user))
			waiter_sessions = [
				session
				for session in sessions
				if session.waiter == opening.user
				and session.pos_profile == opening.pos_profile
				and (
					get_datetime(opening.period_start_date)
					<= get_datetime(session.opened_at)
					< get_datetime(end)
				)
			]
			cashier_sessions = [
				session
				for session in sessions
				if (invoice := session_invoice(session, invoices))
				and invoice.vunapos_opening_entry == opening.name
				and session.status == "Settled"
			]
			role_names = [
				role
				for role, required_role in (("Waiter", WAITER_ROLE), ("Cashier", CASHIER_ROLE))
				if required_role in roles
			]
			if not role_names and (opening.user == "Administrator" or roles & MANAGER_ROLES):
				if waiter_sessions:
					role_names.append("Waiter")
				if cashier_sessions or closing or not role_names:
					role_names.append("Cashier")
			for role in role_names:
				if filters["employee_role"] not in ("All", role):
					continue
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
				if role == "Cashier" and closing:
					# A closing document can contain retail receipts too. Do not expose
					# any reconciliation unless its complete profile is in this scope.
					doc = frappe.get_doc("POS Closing Entry", closing.name)
					doc.check_permission("read")
					row["payment_reconciliation"] = [
						{
							"mode_of_payment": payment.mode_of_payment,
							"expected": float(payment.expected_amount or 0),
							"counted": float(payment.closing_amount or 0),
							"diff": float(payment.difference or 0),
						}
						for payment in doc.payment_reconciliation
					]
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
			"total_net_sales": summary["net_sales"],
			"total_walkouts": summary["walkouts_count"],
			"total_variance": sum(
				payment["diff"] for row in rows for payment in row["payment_reconciliation"]
			),
		},
		"rows": rows,
		"meta": metadata(filters),
	}
