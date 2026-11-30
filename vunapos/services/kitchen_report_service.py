"""Permission-scoped reporting. Windows are [from_datetime, to_datetime).

Ticket KPIs use tickets sent in the window and successful events before its end.
Unknown durations are excluded from percentiles and SLA denominators. Values are
in company currency. get_list invokes restaurant_permissions via hooks.py.
"""

from collections import defaultdict
from datetime import datetime
from math import isfinite
from statistics import mean
from zoneinfo import ZoneInfo

import frappe
from frappe.utils import get_datetime, get_system_timezone, now_datetime

from vunapos import restaurant_permissions
from vunapos.utils.permissions import require_read

TICKET = "Kitchen Order Ticket"
ACTION = "Kitchen Ticket Action"
SESSION = "Restaurant Session"
COMMON = {"company", "restaurant", "branch", "from_datetime", "to_datetime"}
KITCHEN = {"kitchen_station", "service_type", "sla_target_mins"}
SHIFT = {"pos_profile", "employee_role", "user", "pos_opening_entry", "include_pin_attribution"}
LINKS = {
	"company": "Company",
	"restaurant": "Restaurant",
	"branch": "Branch",
	"kitchen_station": "Kitchen Station",
	"service_type": "Restaurant Service Type",
	"pos_profile": "POS Profile",
	"user": "User",
	"pos_opening_entry": "POS Opening Entry",
}


def timestamp(value):
	return get_datetime(value).isoformat() if value else None


def validate_filters(filters, *, shift=False):
	if isinstance(filters, str):
		try:
			filters = frappe.parse_json(filters)
		except ValueError, TypeError:
			frappe.throw("filters must be a JSON object")
	if not isinstance(filters, dict) or set(filters) - (COMMON | (SHIFT if shift else KITCHEN)):
		frappe.throw("Invalid report filters")
	result = dict(filters)
	for key in COMMON:
		if not isinstance(result.get(key), str) or not result[key].strip():
			frappe.throw(f"{key} is required")
	for key, doctype in LINKS.items():
		value = result.get(key)
		if value is not None:
			if not isinstance(value, str) or not value.strip():
				frappe.throw(f"Invalid {key}")
			require_read(doctype, value)
	for key in ("from_datetime", "to_datetime"):
		try:
			value = datetime.fromisoformat(result[key].replace("Z", "+00:00"))
			if value.tzinfo:
				value = value.astimezone(ZoneInfo(get_system_timezone())).replace(tzinfo=None)
			result[key] = value.isoformat()
		except ValueError, TypeError:
			frappe.throw(f"{key} must be an ISO-8601 datetime")
	if result["from_datetime"] >= result["to_datetime"]:
		frappe.throw("from_datetime must precede to_datetime")
	if frappe.get_cached_value("Restaurant", result["restaurant"], "company") != result["company"]:
		frappe.throw("Restaurant does not belong to this company")
	if shift:
		result.setdefault("employee_role", "All")
		if result["employee_role"] not in ("All", "Waiter", "Cashier", "Chef"):
			frappe.throw("Invalid employee_role")
		if result.get("include_pin_attribution", False) not in (True, False, 0, 1):
			frappe.throw("include_pin_attribution must be a boolean")
	else:
		try:
			if isinstance(result.get("sla_target_mins"), bool):
				raise ValueError
			target = float(result.get("sla_target_mins", 15))
		except TypeError, ValueError:
			frappe.throw("Invalid sla_target_mins")
		if not isfinite(target) or target <= 0:
			frappe.throw("sla_target_mins must be positive and finite")
		result["sla_target_mins"] = target
	return result


def read_rows(doctype, filters, fields=None, *, order_by="name", or_filters=None):
	"""Never use get_all: native permissions and restaurant scope must both apply."""
	require_read(doctype)
	return frappe.get_list(
		doctype,
		filters=filters,
		fields=fields or ["*"],
		order_by=order_by,
		limit_page_length=0,
		or_filters=or_filters,
	)


def context_filters(filters):
	return {key: filters[key] for key in ("company", "restaurant", "branch")}


def window_filters(filters, field):
	return [[field, ">=", filters["from_datetime"]], [field, "<", filters["to_datetime"]]]


def scoped_filters(filters, time_field=None):
	result = [[key, "=", value] for key, value in context_filters(filters).items()]
	if time_field:
		result.extend(window_filters(filters, time_field))
	return result


def metadata(filters):
	return {
		"currency": frappe.get_cached_value("Company", filters["company"], "default_currency"),
		"generated_at": timestamp(now_datetime()),
	}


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
	journals = read_rows(
		"Journal Entry",
		{"name": ["in", names], "docstatus": 1, "company": filters["company"]},
		["name", "total_debit"],
	)
	return sum(float(row.total_debit or 0) for row in journals)


def item_quantities(tickets):
	if not tickets:
		return {}
	# The parent set already has native document permissions. Repeat the branch
	# and station hook on this child-table aggregate rather than querying children
	# without their parent. All caller-provided values remain bound parameters.
	condition = restaurant_permissions.ticket_conditions()
	rows = frappe.db.sql(
		f"""
		SELECT `tabKitchen Order Ticket`.name, SUM(item.qty) AS qty
		FROM `tabKitchen Order Ticket`
		JOIN `tabKitchen Order Ticket Item` item
		  ON item.parent = `tabKitchen Order Ticket`.name
		 AND item.parenttype = 'Kitchen Order Ticket' AND item.parentfield = 'items'
		WHERE `tabKitchen Order Ticket`.name IN %(names)s
		  AND COALESCE(item.parent_line_id, '') = '' AND ({condition})
		GROUP BY `tabKitchen Order Ticket`.name
	""",
		{"names": tuple(row.name for row in tickets)},
		as_dict=True,
	)
	return {row.name: float(row.qty or 0) for row in rows}


def prepared_quantity(ordered_qty, events):
	"""Count successful Ready deltas; checkout overrides are not preparation."""
	quantity = 0.0
	for event in events:
		if event.get("outcome") != "Succeeded" or event.get("action") != "Ready":
			continue
		payload = frappe.parse_json(event.get("item_quantities"))
		if payload is None:
			# Legacy Ready actions advanced the whole ticket.
			return ordered_qty
		quantity += sum(float(value or 0) for value in payload.get("deltas", {}).values())
	return min(ordered_qty, max(0.0, quantity))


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
	session_conditions = scoped_filters(filters, "opened_at")
	if filters.get("service_type"):
		session_conditions.append(["service_type", "=", filters["service_type"]])
	session_conditions.append(["name", "in", [ticket.restaurant_session for ticket in tickets] or [""]])
	sessions = read_rows(SESSION, session_conditions)
	for row, values in zip(rows, groups.values(), strict=True):
		names = {ticket.restaurant_session for ticket, _, _ in values}
		group_sessions = [session for session in sessions if session.name in names]
		row["visits"] = len(group_sessions)
		row["guest_count"] = sum(session.guest_count or 0 for session in group_sessions)
		row["avg_visit_mins"] = average(
			minutes(session.opened_at, session.closed_at) for session in group_sessions
		)
	visits = [minutes(row.opened_at, row.closed_at) for row in sessions]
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


def get_kitchen_exceptions_report(filters):
	filters = validate_filters(filters)
	tickets, events = load_kitchen(filters)
	rows = []
	for ticket in tickets:
		if ticket.remake_of or ticket.status == "Cancelled":
			rows.append(
				{
					"kind": "Remake" if ticket.remake_of else "Cancellation",
					"kitchen_ticket": ticket.name,
					"kitchen_station": ticket.kitchen_station,
					"status": ticket.status,
					"remake_of": ticket.remake_of,
					"remake_reason": ticket.remake_reason,
					"original_disposition": ticket.original_disposition,
				}
			)
	for event in events:
		if event.outcome != "Succeeded" or event.action in (
			"Record Waste",
			"Cancel Order",
			"Cancel Remake",
			"Cancel Items",
			"Stop Preparation",
		):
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
