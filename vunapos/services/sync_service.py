import frappe
from frappe.utils import cint, now_datetime

from vunapos.dto.profile import profile_to_dict
from vunapos.services.customer_group_service import profile_customer_groups
from vunapos.services.customer_service import customers_outside_groups, search_customers
from vunapos.services.item_service import search_items
from vunapos.services.profile_service import (
	get_invoice_mode,
	get_pos_session,
	get_restaurant_user_context,
	resolve_pos_profile,
)

# Catalogue doctypes included in incremental in-memory refreshes. Deleted records
# are reported so active terminals can remove them from their current snapshot.
SYNCED_DOCTYPES = ("Item", "Customer")
CACHE_SCHEMA_REVISION = 6
# Keep the first paint bounded. Search endpoints continue to resolve the full
# catalogue on demand, while the initial snapshot contains the most useful rows.
INITIAL_ITEM_LIMIT = 500
INITIAL_CUSTOMER_LIMIT = 200


def _bootstrap_version():
	configured = cint(frappe.db.get_single_value("POS Settings", "vunapos_bootstrap_version")) or 1
	# Keep the administrator-controlled version meaningful while adding an application
	# schema revision. This changes every pre-fix terminal's observed version exactly
	# once, forcing a full snapshot that repairs stock and item-tracking metadata missed
	# by older deltas.
	return configured + CACHE_SCHEMA_REVISION


def _tax_template_to_dict(template_name):
	doc = frappe.get_cached_doc("Sales Taxes and Charges Template", template_name)
	return {
		"name": doc.name,
		"title": doc.get("title"),
		"company": doc.company,
		"is_default": bool(doc.get("is_default")),
		"disabled": bool(doc.get("disabled")),
		"modified": doc.get("modified"),
		"taxes": [
			{
				"account_head": row.account_head,
				"charge_type": row.charge_type,
				"rate": row.rate,
				"included_in_print_rate": bool(row.get("included_in_print_rate")),
				"description": row.get("description"),
			}
			for row in doc.get("taxes", [])
		],
	}


def _sync_tax_templates(since=None):
	filters = {}
	if since:
		filters["modified"] = [">", since]
	names = frappe.get_all("Sales Taxes and Charges Template", filters=filters, pluck="name")
	return [_tax_template_to_dict(name) for name in names]


def _item_tax_template_to_dict(template_name):
	doc = frappe.get_cached_doc("Item Tax Template", template_name)
	return {
		"name": doc.name,
		"title": doc.get("title"),
		"company": doc.company,
		"disabled": bool(doc.get("disabled")),
		"modified": doc.get("modified"),
		# Item Tax Template Detail has no charge_type/included_in_print_rate - it is
		# always a flat percentage added on top of that item's own amount.
		"taxes": [{"account_head": row.tax_type, "rate": row.tax_rate} for row in doc.get("taxes", [])],
	}


def _sync_item_tax_templates(since=None):
	filters = {}
	if since:
		filters["modified"] = [">", since]
	names = frappe.get_all("Item Tax Template", filters=filters, pluck="name")
	return [_item_tax_template_to_dict(name) for name in names]


def _get_tax_settings():
	# The active tax configuration is a company setting, not determined by the
	# available templates. The Invoice Engine uses it to match the server.
	return {
		"add_taxes_from_item_tax_template": bool(
			frappe.db.get_single_value("Accounts Settings", "add_taxes_from_item_tax_template")
		),
		"add_taxes_from_taxes_and_charges_template": bool(
			frappe.db.get_single_value("Accounts Settings", "add_taxes_from_taxes_and_charges_template")
		),
	}


def _sync_payment_modes(profile):
	return [
		{
			"mode_of_payment": row.mode_of_payment,
			"default": bool(row.get("default")),
			"type": frappe.get_cached_value("Mode of Payment", row.mode_of_payment, "type"),
			"payment_gateway": row.get("payment_gateway"),
		}
		for row in profile.get("payments", [])
	]


def _get_bootstrap_config(profile, invoice_mode, server_time):
	"""Return the small configuration payload needed to render the POS shell.

	Catalogue enrichment is intentionally kept out of this response. The client
	can render the profile/session/payment controls immediately while the larger
	item and customer snapshot hydrates in the background.
	"""
	return {
		"site_name": frappe.local.site,
		"server_time": server_time,
		# The SPA caches this as its profile, so user-level rights travel with it.
		"pos_profile": {**profile_to_dict(profile, invoice_mode), **get_restaurant_user_context()},
		"pos_session": {
			**get_pos_session(frappe.session.user, profile.name, server_time),
			"cashier_full_name": frappe.get_cached_value("User", frappe.session.user, "full_name"),
		},
		"tax_settings": _get_tax_settings(),
		"payment_modes": _sync_payment_modes(profile),
	}


def get_pos_bootstrap_config(pos_profile=None):
	profile = resolve_pos_profile(pos_profile)
	server_time = now_datetime()
	return _get_bootstrap_config(profile, get_invoice_mode(), server_time)


def _deleted_since(since):
	if not since:
		return {}
	rows = frappe.get_all(
		"Deleted Document",
		filters={"deleted_doctype": ["in", list(SYNCED_DOCTYPES)], "creation": [">", since]},
		fields=["deleted_doctype", "deleted_name"],
	)
	deleted = {doctype: [] for doctype in SYNCED_DOCTYPES}
	for row in rows:
		deleted.setdefault(row.deleted_doctype, []).append(row.deleted_name)
	return deleted


def get_pos_bootstrap(pos_profile=None, since=None):
	profile = resolve_pos_profile(pos_profile)
	invoice_mode = get_invoice_mode()
	server_time = now_datetime()
	since = since or None

	result = {
		**_get_bootstrap_config(profile, invoice_mode, server_time),
		"bootstrap_version": _bootstrap_version(),
		"mode": "delta" if since else "full",
		"items": search_items(
			pos_profile=profile.name,
			limit=0 if since else INITIAL_ITEM_LIMIT,
			since=since,
		),
		"customers": search_customers(
			limit=0 if since else INITIAL_CUSTOMER_LIMIT, since=since, pos_profile=profile.name
		),
		"tax_templates": _sync_tax_templates(since=since),
		"item_tax_templates": _sync_item_tax_templates(since=since),
		"tax_settings": _get_tax_settings(),
		"payment_modes": _sync_payment_modes(profile),
	}
	if since:
		result["deleted"] = _deleted_since(since)
		groups = result["pos_profile"].get("item_groups")
		if groups is not None:
			result["deleted"]["Item"] += frappe.get_list(
				"Item",
				filters={"modified": [">", since], "item_group": ["not in", groups or [""]]},
				pluck="name",
				limit_page_length=0,
			)
		# A customer moved out of this till's Customer Groups leaves its snapshot.
		result["deleted"]["Customer"] += customers_outside_groups(since, profile_customer_groups(profile))
	return result
