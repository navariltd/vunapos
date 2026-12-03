"""Permission-scoped reporting. Windows are [from_datetime, to_datetime).

Ticket KPIs use tickets sent in the window and successful events before its end.
Unknown durations are excluded from percentiles and SLA denominators. Values are
in company currency. get_list invokes restaurant_permissions via hooks.py.
"""

from collections import defaultdict
from math import isfinite
from statistics import mean

import frappe
from frappe.query_builder.functions import Sum
from frappe.utils import get_datetime

from vunapos.services.reporting import (
	metadata,
	read_rows,
	report_entry,
	scoped_filters,
	timestamp,
	validate_filters,
)
from vunapos.utils.permissions import require_read

TICKET = "Kitchen Order Ticket"
ACTION = "Kitchen Ticket Action"
SESSION = "Restaurant Session"


def minutes(start, end):
	if not start or not end:
		return None
	value = (get_datetime(end) - get_datetime(start)).total_seconds() / 60
	return value if value >= 0 else None


def percentile(values, fraction):
	values = sorted(value for value in values if value is not None)
	if not values:
		return None
	position = (len(values) - 1) * fraction
	lower = int(position)
	return values[lower] + (values[min(lower + 1, len(values) - 1)] - values[lower]) * (position - lower)


def average(values):
	values = [value for value in values if value is not None]
	return mean(values) if values else None


def ticket_durations(ticket, events):
	# Repeated partial actions do not advance the ticket stage. Ignore notes,
	# retries and checkout overrides even when they change the ticket status.
	stamps = {"Sent": ticket.get("sent_at")}
	transitions = {
		"Accept": ("Sent", "Accepted"),
		"Start": ("Accepted", "Preparing"),
		"Ready": ("Preparing", "Ready"),
		"Serve": ("Ready", "Served"),
	}
	for event in sorted(events, key=lambda row: (str(row.get("occurred_at") or ""), row.get("name", ""))):
		pair = transitions.get(event.get("action"))
		if event.get("outcome") != "Succeeded" or not pair:
			continue
		if (event.get("from_status"), event.get("to_status")) == pair:
			stamps.setdefault(pair[1], event.get("occurred_at"))
	return {
		"accept": minutes(stamps.get("Sent"), stamps.get("Accepted")),
		"queue": minutes(stamps.get("Accepted"), stamps.get("Preparing")),
		"cook": minutes(stamps.get("Preparing"), stamps.get("Ready")),
		"serve": minutes(stamps.get("Ready"), stamps.get("Served")),
		"prep": minutes(stamps.get("Sent"), stamps.get("Ready")),
	}


def load_kitchen(filters):
	conditions = [*scoped_filters(filters, "sent_at"), ["docstatus", "!=", 0]]
	for key in ("kitchen_station", "service_type"):
		if filters.get(key):
			conditions.append([key, "=", filters[key]])
	tickets = read_rows(TICKET, conditions)
	if not tickets:
		return [], []
	events = read_rows(
		ACTION,
		[
			*scoped_filters(filters),
			["kitchen_ticket", "in", [row.name for row in tickets]],
			["occurred_at", "<", filters["to_datetime"]],
		],
		order_by="occurred_at, name",
	)
	by_ticket = defaultdict(list)
	for event in events:
		by_ticket[event.kitchen_ticket].append(event)
	# Reconstruct cutoff state; current mutable status/checkout flags can include
	# later events and must never be treated as historical evidence.
	for ticket in tickets:
		history = sorted(by_ticket[ticket.name], key=lambda row: (str(row.occurred_at), row.name))
		ticket.status = "Sent"
		ticket.production_completed_at_billing = 0
		for event in history:
			if event.outcome == "Succeeded":
				if event.to_status:
					ticket.status = event.to_status
				if event.action == "Complete for Billing":
					ticket.production_completed_at_billing = 1
	return tickets, events


def waste_amount(events, filters):
	# A journal may be referenced by retries/multiple actions: count it once.
	names = sorted(
		{
			row.get("journal_entry")
			for row in events
			if row.get("action") == "Record Waste"
			and row.get("outcome") == "Succeeded"
			and row.get("journal_entry")
		}
	)
	if not names:
		return 0.0
	if not frappe.has_permission("Journal Entry", "read"):
		return None
	journals = read_rows(
		"Journal Entry",
		{"name": ["in", names], "docstatus": 1, "company": filters["company"]},
		["name", "total_debit"],
	)
	if {row.name for row in journals} != set(names) or any(
		row.get("total_debit") is None for row in journals
	):
		return None
	return sum(float(row.total_debit or 0) for row in journals)


def item_quantities(tickets):
	if not tickets:
		return {}
	# Query through the parent so native permissions and the restaurant branch /
	# station hooks are applied to the aggregate as well as the ticket list.
	require_read(TICKET)
	if len(tickets) > 500:
		return {
			key: value
			for offset in range(0, len(tickets), 500)
			for key, value in item_quantities(tickets[offset : offset + 500]).items()
		}
	item = frappe.qb.DocType("Kitchen Order Ticket Item")
	rows = frappe.qb.get_query(
		TICKET,
		fields=["name", Sum(item.qty).as_("qty")],
		filters=[
			["name", "in", [row.name for row in tickets]],
			["Kitchen Order Ticket Item", "parent_line_id", "is", "not set"],
			["Kitchen Order Ticket Item", "parentfield", "=", "items"],
		],
		group_by="name",
		ignore_permissions=False,
	).run(as_dict=True)
	return {row.name: float(row.qty or 0) for row in rows}


def prepared_quantity(ordered_qty, events):
	"""Count successful Ready deltas; checkout overrides are not preparation."""
	quantity = 0.0
	for event in events:
		if event.get("outcome") != "Succeeded" or event.get("action") != "Ready":
			continue
		if event.get("item_quantities") is None:
			# Legacy Ready actions advanced the whole ticket.
			return ordered_qty
		try:
			payload = frappe.parse_json(event.get("item_quantities"))
			if not isinstance(payload, dict) or not isinstance(payload.get("deltas"), dict):
				continue
			values = [float(value or 0) for value in payload["deltas"].values()]
			if all(isfinite(value) and value >= 0 for value in values):
				quantity += sum(values)
		except ValueError, TypeError, OverflowError:
			continue
	return min(ordered_qty, max(0.0, quantity))


@report_entry
def get_order_kitchen_report(filters):
	filters = validate_filters(filters)
	tickets, events = load_kitchen(filters)
	by_ticket = defaultdict(list)
	for event in events:
		by_ticket[event.kitchen_ticket].append(event)
	groups = defaultdict(list)
	quantities = item_quantities(tickets)
	for ticket in tickets:
		qty = quantities.get(ticket.name, 0.0)
		groups[(ticket.kitchen_station, ticket.service_type, ticket.restaurant, ticket.branch)].append(
			(ticket, qty, ticket_durations(ticket, by_ticket[ticket.name]))
		)
	rows = []
	all_prep = []
	for key, values in groups.items():
		prep = [timing["prep"] for _, _, timing in values if timing["prep"] is not None]
		all_prep.extend(prep)
		row = dict(zip(("kitchen_station", "service_type", "restaurant", "branch"), key, strict=True))
		row.update(
			station_label=values[0][0].station_label,
			tickets=len(values),
			items_qty=sum(qty for _, qty, _ in values),
			prepared_items_qty=sum(
				prepared_quantity(qty, by_ticket[ticket.name]) for ticket, qty, _ in values
			),
			p90_prep_mins=percentile(prep, 0.9),
			sla_hit_pct=100 * sum(value <= filters["sla_target_mins"] for value in prep) / len(prep)
			if prep
			else None,
			remakes=sum(bool(ticket.remake_of) for ticket, _, _ in values),
			errors=sum(
				event.outcome != "Succeeded" for ticket, _, _ in values for event in by_ticket[ticket.name]
			),
		)
		for stage in ("accept", "queue", "cook", "serve"):
			durations = [timing[stage] for _, _, timing in values]
			row[f"avg_{stage}_mins"] = average(durations)
			row[f"median_{stage}_mins"] = percentile(durations, 0.5)
			row[f"p90_{stage}_mins"] = percentile(durations, 0.9)
		rows.append(row)
	session_conditions = scoped_filters(filters)
	if filters.get("service_type"):
		session_conditions.append(["service_type", "=", filters["service_type"]])
	session_conditions.append(["name", "in", [ticket.restaurant_session for ticket in tickets] or [""]])
	sessions = read_rows(SESSION, session_conditions)
	sessions_by_name = {session.name: session for session in sessions}
	for row, values in zip(rows, groups.values(), strict=True):
		names = {ticket.restaurant_session for ticket, _, _ in values}
		group_sessions = [sessions_by_name[name] for name in names if name in sessions_by_name]
		row["visits"] = len(group_sessions)
		row["guest_count"] = sum(session.guest_count or 0 for session in group_sessions)
		row["avg_visit_mins"] = average(visit_minutes(session, filters) for session in group_sessions)
	visits = [visit_minutes(row, filters) for row in sessions]
	summary = {
		"total_tickets": len(tickets),
		"total_items_qty": sum(row["items_qty"] for row in rows),
		"prepared_items_qty": sum(row["prepared_items_qty"] for row in rows),
		"median_prep_mins": percentile(all_prep, 0.5),
		"p90_prep_mins": percentile(all_prep, 0.9),
		"sla_compliance_pct": 100
		* sum(value <= filters["sla_target_mins"] for value in all_prep)
		/ len(all_prep)
		if all_prep
		else None,
		"sla_sample_count": len(all_prep),
		"remake_count": sum(bool(row.remake_of) for row in tickets),
		"cancelled_count": sum(row.status == "Cancelled" for row in tickets),
		"prod_error_count": sum(row.outcome != "Succeeded" for row in events),
		"billed_at_checkout_count": sum(bool(row.production_completed_at_billing) for row in tickets),
		"waste_cost_amount": waste_amount(events, filters),
		"total_visits": len(sessions),
		"guest_count": sum(row.guest_count or 0 for row in sessions),
		"avg_visit_mins": average(visits),
	}
	return {"filters": filters, "summary": summary, "rows": rows, "meta": metadata(filters)}


@report_entry
def get_kitchen_exceptions_report(filters):
	filters = validate_filters(filters)
	tickets, events = load_kitchen(filters)
	rows = []
	for ticket in tickets:
		if ticket.remake_of or ticket.status == "Cancelled":
			rows.append(
				{
					"kind": "Cancelled Remake"
					if ticket.remake_of and ticket.status == "Cancelled"
					else "Remake"
					if ticket.remake_of
					else "Cancellation",
					"kitchen_ticket": ticket.name,
					"kitchen_station": ticket.kitchen_station,
					"status": ticket.status,
					"remake_of": ticket.remake_of,
					"remake_reason": ticket.remake_reason,
					"original_disposition": ticket.original_disposition,
				}
			)
	for event in events:
		if event.outcome != "Succeeded" or event.action in EXCEPTION_ACTIONS:
			rows.append(
				{
					"kind": "Error" if event.outcome != "Succeeded" else event.action,
					**{
						key: event.get(key)
						for key in (
							"name",
							"kitchen_ticket",
							"kitchen_station",
							"actor",
							"outcome",
							"reason",
							"approved_by",
							"error_code",
							"error_message",
							"journal_entry",
						)
					},
					"occurred_at": timestamp(event.occurred_at),
				}
			)
	return {
		"filters": filters,
		"summary": {
			"remake_count": sum(bool(row.remake_of) for row in tickets),
			"cancelled_count": sum(row.status == "Cancelled" for row in tickets),
			"prod_error_count": sum(row.outcome != "Succeeded" for row in events),
			"waste_cost_amount": waste_amount(events, filters),
		},
		"rows": rows,
		"meta": metadata(filters),
	}


EXCEPTION_ACTIONS = {
	"Record Waste": "Waste",
	"Cancel Order": "Cancellation",
	"Cancel Remake": "Cancelled Remake",
	"Cancel Items": "Cancellation",
	"Stop Preparation": "Stop Preparation",
	"Reject Items": "Rejection",
}


def exception_type(kind):
	return EXCEPTION_ACTIONS.get(kind, kind)


def visit_minutes(session, filters):
	if not session.closed_at or get_datetime(session.closed_at) >= get_datetime(filters["to_datetime"]):
		return None
	return minutes(session.opened_at, session.closed_at)
