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

from vunapos.setup.utils import RESTAURANT_MANAGER_ROLE
from vunapos.utils.permissions import (
	REPORT_KEYS,
	RESTAURANT_REPORTS,
	get_report_permissions,
	require_non_kiosk_authenticated,
	require_read,
	require_report_access,
)


def report_entry(fn):
	@wraps(fn)
	def run(*args, **kwargs):
		require_report_access(RESTAURANT_REPORTS[fn.__name__])
		if background_report():
			frappe.throw(
				_(
					"Restaurant reports support live execution only. Run the report in Desk or through the live API."
				),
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
	if days > 31:
		frappe.throw(_("Report window exceeds the live limit of 31 days. Narrow the window."))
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
	limit = 10000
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
			_("Report workload exceeds the live limit. Narrow the filters; no partial totals were returned.")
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


REPORT_OPTION_FIELDS = {
	"order_kitchen_performance": frozenset(
		{"company", "restaurant", "branch", "kitchen_station", "service_type"}
	),
	"kitchen_exceptions_waste": frozenset(
		{"company", "restaurant", "branch", "kitchen_station", "service_type"}
	),
	"restaurant_shift_summary": frozenset(
		{"company", "restaurant", "branch", "pos_profile", "user", "pos_opening_entry"}
	),
}
ALLOWED_SCOPE_KEYS = frozenset({"company", "restaurant", "branch", "pos_profile", "user"})
MAX_OPTION_PAGE_SIZE = 100
MAX_CURSOR_OFFSET = 10000
MAX_SEARCH_LENGTH = 100


def parse_pagination(cursor=None, page_size=None, *, default_size=50, max_size=MAX_OPTION_PAGE_SIZE):
	if page_size is None or page_size == "":
		size = default_size
	elif isinstance(page_size, bool):
		frappe.throw(_("Invalid page_size"))
	else:
		try:
			size = int(page_size)
		except (TypeError, ValueError):
			frappe.throw(_("Invalid page_size"))
	if size < 1 or size > max_size:
		frappe.throw(_("page_size must be between 1 and {0}").format(max_size))

	if cursor is None or cursor == "":
		offset = 0
	elif isinstance(cursor, bool):
		frappe.throw(_("Invalid cursor"))
	else:
		try:
			offset = int(cursor)
		except (TypeError, ValueError):
			frappe.throw(_("Invalid cursor"))
	if offset < 0 or offset > MAX_CURSOR_OFFSET:
		frappe.throw(_("Invalid cursor"))
	return offset, size


def _parse_scope(scope):
	if scope is None or scope == "":
		return {}
	if isinstance(scope, str):
		try:
			scope = frappe.parse_json(scope)
		except (ValueError, TypeError):
			frappe.throw(_("scope must be a JSON object"))
	if not isinstance(scope, dict) or set(scope) - ALLOWED_SCOPE_KEYS:
		frappe.throw(_("Invalid filter scope"))
	cleaned = {}
	for key, value in scope.items():
		if value is None or value == "":
			continue
		if not isinstance(value, str) or not value.strip():
			frappe.throw(_("Invalid {0}").format(key))
		cleaned[key] = value.strip()
	return cleaned


def _validate_parent_scope(scope, *, require_company=False, require_location=False):
	company = scope.get("company")
	restaurant = scope.get("restaurant")
	branch = scope.get("branch")

	if require_company or require_location:
		if not company:
			frappe.throw(_("company is required"))
		require_read("Company", company)

	if require_location:
		if not restaurant:
			frappe.throw(_("restaurant is required"))
		if not branch:
			frappe.throw(_("branch is required"))
		require_read("Restaurant", restaurant)
		require_read("Branch", branch)
		if frappe.get_cached_value("Restaurant", restaurant, "company") != company:
			frappe.throw(_("Restaurant does not belong to this company"))
		if frappe.get_cached_value("Branch", branch, "vunapos_company") != company:
			frappe.throw(_("Branch does not belong to this company"))

	return company, restaurant, branch


def _resolve_default_scope(pos_profile):
	if not isinstance(pos_profile, str) or not pos_profile.strip():
		return None
	name = pos_profile.strip()
	if not frappe.has_permission("POS Profile", "read"):
		return None
	rows = frappe.get_list(
		"POS Profile",
		filters={"name": name},
		fields=["name", "company", "vunapos_pos_mode", "vunapos_restaurant", "vunapos_branch"],
		limit_page_length=1,
	)
	if not rows:
		return None
	profile = rows[0]
	if profile.get("vunapos_pos_mode") != "Restaurant":
		return None

	company = profile.get("company")
	restaurant = profile.get("vunapos_restaurant")
	branch = profile.get("vunapos_branch")

	if company and not frappe.has_permission("Company", "read", doc=company):
		company = None
	if (
		not company
		or not restaurant
		or not frappe.has_permission("Restaurant", "read", doc=restaurant)
		or frappe.get_cached_value("Restaurant", restaurant, "company") != company
	):
		restaurant = None
	if (
		not company
		or not branch
		or not frappe.has_permission("Branch", "read", doc=branch)
		or frappe.get_cached_value("Branch", branch, "vunapos_company") != company
	):
		branch = None

	if not any((company, restaurant, branch)):
		return None
	return {"company": company, "restaurant": restaurant, "branch": branch}


def get_reporting_capabilities(pos_profile=None):
	"""Return server-driven report and shift-history capabilities for the current session."""
	require_non_kiosk_authenticated()
	reports = {key: get_report_permissions(report_name) for key, report_name in REPORT_KEYS.items()}

	has_closing_read = frappe.has_permission("POS Closing Entry", "read")
	has_opening_read = frappe.has_permission("POS Opening Entry", "read")
	has_profile_read = frappe.has_permission("POS Profile", "read")
	can_view_own_shift_history = bool(has_closing_read and has_opening_read and has_profile_read)
	can_print_shift_slip = False
	if can_view_own_shift_history:
		has_closing_print = frappe.has_permission("POS Closing Entry", "print")
		can_print_shift_slip = bool(has_closing_print)
	can_lookup_other_shift_slips = can_view_own_shift_history and (
		frappe.session.user == "Administrator"
		or bool({RESTAURANT_MANAGER_ROLE, "System Manager"}.intersection(frappe.get_roles()))
	)

	return {
		"reports": reports,
		"can_view_any_report": any(cap["can_view"] for cap in reports.values()),
		"can_view_own_shift_history": can_view_own_shift_history,
		"can_print_shift_slip": can_print_shift_slip,
		"can_lookup_other_shift_slips": can_lookup_other_shift_slips,
		"site_timezone": get_system_timezone(),
		"server_now": timestamp(now_datetime()),
		"default_scope": _resolve_default_scope(pos_profile),
	}


def _format_option_item(field, row):
	if field == "restaurant":
		return {"value": row.name, "label": row.get("restaurant_name") or row.name}
	if field == "kitchen_station":
		return {"value": row.name, "label": row.get("station_name") or row.name}
	if field == "service_type":
		return {"value": row.name, "label": row.get("service_type_name") or row.name}
	if field == "user":
		label = (
			f"{row.full_name} ({row.name})"
			if row.get("full_name") and row.full_name != row.name
			else row.name
		)
		return {"value": row.name, "label": label}
	if field == "pos_opening_entry":
		return {"value": row.name, "label": f"{row.name} · {row.pos_profile} ({row.user})"}
	return {"value": row.name, "label": row.name}


def get_reporting_filter_options(report_key, field, scope=None, search=None, cursor=None, page_size=50):
	"""Permission-aware, parent-scoped, bounded filter option discovery for allowlisted reports."""
	require_non_kiosk_authenticated()
	if not isinstance(report_key, str) or report_key not in REPORT_KEYS:
		frappe.throw(_("Invalid report key"))
	require_report_access(REPORT_KEYS[report_key])
	if not isinstance(field, str) or field not in REPORT_OPTION_FIELDS[report_key]:
		frappe.throw(_("Invalid filter option field"))

	parsed_scope = _parse_scope(scope)
	offset, size = parse_pagination(cursor, page_size, default_size=50, max_size=MAX_OPTION_PAGE_SIZE)

	term = ""
	if search is not None:
		if not isinstance(search, str):
			frappe.throw(_("Invalid search term"))
		term = search.strip()
		if len(term) > MAX_SEARCH_LENGTH:
			frappe.throw(_("Search term is too long"))

	or_filters = None
	if field == "company":
		doctype = "Company"
		require_read(doctype)
		filters = []
		fields = ["name"]
		order_by = "name asc"
		if term:
			filters.append(["name", "like", f"%{term}%"])
	elif field == "restaurant":
		company, _rest, _branch = _validate_parent_scope(parsed_scope, require_company=True)
		doctype = "Restaurant"
		require_read(doctype)
		filters = [["company", "=", company]]
		fields = ["name", "restaurant_name"]
		order_by = "name asc"
		if term:
			or_filters = [["name", "like", f"%{term}%"], ["restaurant_name", "like", f"%{term}%"]]
	elif field == "branch":
		company, _rest, _branch = _validate_parent_scope(parsed_scope, require_company=True)
		doctype = "Branch"
		require_read(doctype)
		filters = [["vunapos_company", "=", company]]
		fields = ["name"]
		order_by = "name asc"
		if term:
			filters.append(["name", "like", f"%{term}%"])
	elif field == "kitchen_station":
		company, restaurant, branch = _validate_parent_scope(parsed_scope, require_location=True)
		doctype = "Kitchen Station"
		require_read(doctype)
		filters = [
			["company", "=", company],
			["restaurant", "=", restaurant],
			["branch", "=", branch],
		]
		fields = ["name", "station_name"]
		order_by = "station_name asc, name asc"
		if term:
			or_filters = [["name", "like", f"%{term}%"], ["station_name", "like", f"%{term}%"]]
	elif field == "service_type":
		doctype = "Restaurant Service Type"
		require_read(doctype)
		filters = []
		fields = ["name", "service_type_name"]
		order_by = "display_order asc, name asc"
		if term:
			or_filters = [["name", "like", f"%{term}%"], ["service_type_name", "like", f"%{term}%"]]
	elif field == "pos_profile":
		company, restaurant, branch = _validate_parent_scope(parsed_scope, require_location=True)
		doctype = "POS Profile"
		require_read(doctype)
		filters = [
			["company", "=", company],
			["vunapos_restaurant", "=", restaurant],
			["vunapos_branch", "=", branch],
			["vunapos_pos_mode", "=", "Restaurant"],
		]
		fields = ["name"]
		order_by = "name asc"
		if term:
			filters.append(["name", "like", f"%{term}%"])
	elif field == "user":
		_validate_parent_scope(parsed_scope, require_location=True)
		doctype = "User"
		require_read(doctype)
		filters = [["enabled", "=", 1], ["name", "not in", ["Guest"]]]
		fields = ["name", "full_name"]
		order_by = "full_name asc, name asc"
		if term:
			or_filters = [["name", "like", f"%{term}%"], ["full_name", "like", f"%{term}%"]]
	elif field == "pos_opening_entry":
		company, restaurant, branch = _validate_parent_scope(parsed_scope, require_location=True)
		require_read("POS Profile")
		profile_filters = {
			"company": company,
			"vunapos_restaurant": restaurant,
			"vunapos_branch": branch,
			"vunapos_pos_mode": "Restaurant",
		}
		if parsed_scope.get("pos_profile"):
			require_read("POS Profile", parsed_scope["pos_profile"])
			for context_val, field_name in (
				(company, "company"),
				(restaurant, "vunapos_restaurant"),
				(branch, "vunapos_branch"),
				("Restaurant", "vunapos_pos_mode"),
			):
				if (
					frappe.get_cached_value("POS Profile", parsed_scope["pos_profile"], field_name)
					!= context_val
				):
					frappe.throw(_("Selected pos_profile does not match report scope"))
			profile_filters["name"] = parsed_scope["pos_profile"]
		profiles = frappe.get_list(
			"POS Profile",
			filters=profile_filters,
			fields=["name"],
			limit_page_length=500,
		)
		if not profiles:
			return {"items": [], "next_cursor": None}
		doctype = "POS Opening Entry"
		require_read(doctype)
		filters = [
			["company", "=", company],
			["docstatus", "=", 1],
			["pos_profile", "in", [row.name for row in profiles]],
		]
		if parsed_scope.get("user"):
			require_read("User", parsed_scope["user"])
			filters.append(["user", "=", parsed_scope["user"]])
		if term:
			or_filters = [
				["name", "like", f"%{term}%"],
				["pos_profile", "like", f"%{term}%"],
				["user", "like", f"%{term}%"],
			]
		fields = ["name", "pos_profile", "user", "period_start_date"]
		order_by = "period_start_date desc, name desc"
	else:
		frappe.throw(_("Invalid filter option field"))

	rows = frappe.get_list(
		doctype,
		filters=filters,
		or_filters=or_filters,
		fields=fields,
		order_by=order_by,
		limit_start=offset,
		limit_page_length=size + 1,
	)
	has_more = len(rows) > size
	page_rows = rows[:size]
	return {
		"items": [_format_option_item(field, row) for row in page_rows],
		"next_cursor": str(offset + size) if has_more else None,
	}
