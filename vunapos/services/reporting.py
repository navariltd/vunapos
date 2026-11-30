"""Shared report validation and permission-preserving bounded data access."""

from datetime import datetime
from functools import wraps
from math import isfinite
from time import perf_counter
from zoneinfo import ZoneInfo

import frappe
from frappe import _
from frappe.model.meta import get_field_precision
from frappe.utils import flt, get_datetime, get_system_timezone, now_datetime

from vunapos.utils.permissions import require_read, require_report_access


def report_entry(fn):
	@wraps(fn)
	def run(*args, **kwargs):
		require_report_access()
		if background_report() and frappe.session.user != "Administrator":
			frappe.throw(
				_("Prepared restaurant reports are restricted to Administrator; use a bounded live report."),
				frappe.PermissionError,
			)
		start = perf_counter()
		result = fn(*args, **kwargs)
		round_currency_values(result)
		result["meta"]["elapsed_ms"] = round((perf_counter() - start) * 1000, 2)
		result["meta"]["row_count"] = len(result["rows"])
		frappe.logger("reporting").info(
			{
				"report": fn.__name__,
				"elapsed_ms": result["meta"]["elapsed_ms"],
				"row_count": len(result["rows"]),
			}
		)
		return result

	return run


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
			frappe.throw(_("filters must be a JSON object"))
	if not isinstance(filters, dict) or set(filters) - (COMMON | (SHIFT if shift else KITCHEN)):
		frappe.throw(_("Invalid report filters"))
	result = dict(filters)
	for key in COMMON:
		if not isinstance(result.get(key), str) or not result[key].strip():
			frappe.throw(_("{0} is required").format(key))
	for key, doctype in LINKS.items():
		value = result.get(key)
		if value is not None:
			if not isinstance(value, str) or not value.strip():
				frappe.throw(_("Invalid {0}").format(key))
			require_read(doctype, value)
	for key in ("from_datetime", "to_datetime"):
		try:
			value = datetime.fromisoformat(result[key].replace("Z", "+00:00"))
			if value.tzinfo:
				value = value.astimezone(ZoneInfo(get_system_timezone())).replace(tzinfo=None)
			result[key] = value.isoformat()
		except ValueError, TypeError:
			frappe.throw(_("{0} must be an ISO-8601 datetime").format(key))
	if result["from_datetime"] >= result["to_datetime"]:
		frappe.throw(_("from_datetime must precede to_datetime"))
	days = (
		get_datetime(result["to_datetime"]) - get_datetime(result["from_datetime"])
	).total_seconds() / 86400
	if days > (366 if background_report() else 31):
		frappe.throw(
			_(
				"Report window exceeds the limit (31 days synchronous, 366 days prepared). Use a Prepared Report or narrow the window."
			)
		)
	if frappe.get_cached_value("Restaurant", result["restaurant"], "company") != result["company"]:
		frappe.throw(_("Restaurant does not belong to this company"))
	if frappe.get_cached_value("Branch", result["branch"], "vunapos_company") != result["company"]:
		frappe.throw(_("Branch does not belong to this company"))
	for key, mapping in {
		"kitchen_station": {"company": "company", "restaurant": "restaurant", "branch": "branch"},
		"pos_profile": {"company": "company", "restaurant": "vunapos_restaurant", "branch": "vunapos_branch"},
	}.items():
		if result.get(key):
			for context, field in mapping.items():
				if frappe.get_cached_value(LINKS[key], result[key], field) != result[context]:
					frappe.throw(_("Selected {0} does not match report scope").format(key))
	if shift:
		result.setdefault("employee_role", "All")
		if result["employee_role"] not in ("All", "Waiter", "Cashier", "Chef"):
			frappe.throw(_("Invalid employee_role"))
		if result.get("include_pin_attribution", False) not in (True, False, 0, 1):
			frappe.throw(_("include_pin_attribution must be a boolean"))
	else:
		try:
			if isinstance(result.get("sla_target_mins"), bool):
				raise ValueError
			target = float(result.get("sla_target_mins", 15))
		except TypeError, ValueError:
			frappe.throw(_("Invalid sla_target_mins"))
		if not isfinite(target) or target <= 0:
			frappe.throw(_("sla_target_mins must be positive and finite"))
		result["sla_target_mins"] = target
	return result


def background_report():
	# Set by Frappe's worker, never by client filters.
	return bool(getattr(frappe.local, "job", None))


def read_rows(doctype, filters, fields=None, *, order_by="name", or_filters=None):
	"""Permission scoped, bounded, batched reads; overflow fails the entire report."""
	require_read(doctype)
	fields = fields or REPORT_FIELDS[doctype]
	# A visit can occur on many tickets; duplicate IDs must not cross batches.
	if isinstance(filters, dict):
		filters = {
			key: [value[0], list(dict.fromkeys(value[1]))]
			if isinstance(value, (list, tuple)) and len(value) == 2 and value[0] == "in"
			else value
			for key, value in filters.items()
		}
	else:
		filters = [
			[*condition[:-1], list(dict.fromkeys(condition[-1]))]
			if len(condition) == 3 and condition[1] == "in"
			else condition
			for condition in filters
		]
	limit = 100000 if background_report() else 10000
	# Split one large IN list, preserving all AND conditions. Recursive calls
	# handle additional IN lists; no page can silently become a partial total.
	items = list(filters.items()) if isinstance(filters, dict) else list(enumerate(filters))
	for key, condition in items:
		pair = condition if isinstance(filters, dict) else condition[1:]
		if isinstance(pair, (list, tuple)) and len(pair) == 2 and pair[0] == "in" and len(pair[1]) > 500:
			rows = []
			for offset in range(0, len(pair[1]), 500):
				part = dict(filters) if isinstance(filters, dict) else list(filters)
				values = pair[1][offset : offset + 500]
				part[key] = ["in", values] if isinstance(filters, dict) else [condition[0], "in", values]
				rows.extend(read_rows(doctype, part, fields, order_by=order_by, or_filters=or_filters))
				check_workload(len(rows), limit)
			return rows
	rows = frappe.get_list(
		doctype,
		filters=filters,
		fields=fields,
		order_by=order_by,
		limit_page_length=limit + 1,
		or_filters=or_filters,
	)
	check_workload(len(rows), limit)
	return rows


def check_workload(count, limit):
	if count > limit:
		frappe.throw(
			_(
				"Report workload exceeds the limit. Use a Prepared Report or narrow the filters; no partial totals were returned."
			)
		)


REPORT_FIELDS = {
	"Kitchen Order Ticket": "name kitchen_station station_label service_type restaurant branch restaurant_session remake_of remake_reason original_disposition status sent_at production_completed_at_billing pos_profile".split(),
	"Kitchen Ticket Action": "name kitchen_ticket kitchen_station actor action outcome from_status to_status occurred_at item_quantities journal_entry reason approved_by error_code error_message".split(),
	"Restaurant Session": "name opened_at closed_at guest_count waiter pos_profile status billing_doctype billing_invoice service_type".split(),
	"POS Opening Entry": "name user pos_profile period_start_date status".split(),
	"POS Closing Entry": "name pos_opening_entry period_end_date".split(),
}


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
	currency = frappe.get_cached_value("Company", filters["company"], "default_currency")
	return {
		"currency_precision": get_field_precision(frappe._dict(fieldtype="Currency"), currency=currency),
		"currency": frappe.get_cached_value("Company", filters["company"], "default_currency"),
		"generated_at": timestamp(now_datetime()),
		"temporal_contract": "whole selected shifts; explicit open shifts through generation time; chef actor window"
		if "employee_role" in filters
		else "tickets sent in window; recorded events and completed visits before exclusive cutoff",
	}


MONEY_FIELDS = {
	"net_sales",
	"avg_spend_per_cover",
	"total_net_sales",
	"total_variance",
	"total_shortages",
	"total_overages",
	"waste_cost_amount",
	"expected",
	"counted",
	"diff",
}


def round_currency_values(result):
	precision = result["meta"].get("currency_precision", 2)

	def visit(value):
		if isinstance(value, dict):
			for key, item in value.items():
				if key in MONEY_FIELDS and item is not None:
					value[key] = flt(item, precision)
				else:
					visit(item)
		elif isinstance(value, list):
			for item in value:
				visit(item)

	visit(result["rows"])
	visit(result["summary"])
