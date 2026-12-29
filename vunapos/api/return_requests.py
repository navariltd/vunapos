"""Optional return-request APIs, distinct from immediate invoice returns."""

import frappe

from vunapos.api.stock import endpoint
from vunapos.services import transport_return_service


@frappe.whitelist()
@endpoint
def capabilities(
	pos_profile: str,
	context: str | None = None,
	source_doctype: str | None = None,
	source_name: str | None = None,
):
	return transport_return_service.capabilities(pos_profile, context, source_doctype, source_name)


@frappe.whitelist()
@endpoint
def preview(pos_profile: str, context: str, source_doctype: str, source_name: str, name: str | None = None):
	return transport_return_service.preview(pos_profile, context, source_doctype, source_name, name)


@frappe.whitelist()
@endpoint
def details(pos_profile: str, name: str):
	return transport_return_service.details(pos_profile, name)


@frappe.whitelist()
@endpoint
def history(pos_profile: str, docstatus: str = "all", query: str = "", start: int = 0):
	return transport_return_service.history(pos_profile, docstatus, query, start)


@frappe.whitelist()
@endpoint
def sources(pos_profile: str, context: str, query: str = "", start: int = 0):
	return transport_return_service.sources(pos_profile, context, query, start)


@frappe.whitelist(methods=["POST"])
@endpoint
def create_stock_entry(pos_profile: str, name: str, modified: str):
	return transport_return_service.create_stock_entry(pos_profile, name, modified)


@frappe.whitelist()
@endpoint
def for_source(pos_profile: str, context: str, source_doctype: str, source_name: str, start: int = 0):
	return transport_return_service.for_source(pos_profile, context, source_doctype, source_name, start)


@frappe.whitelist(methods=["POST"])
@endpoint
def save(
	pos_profile: str,
	context: str,
	source_doctype: str,
	source_name: str,
	items: list,
	return_warehouse: str,
	idempotency_key: str | None = None,
	name: str | None = None,
	modified: str | None = None,
	delivery_method: str | None = None,
	pickup_addresses: list | None = None,
):
	return transport_return_service.save(
		pos_profile,
		context,
		source_doctype,
		source_name,
		items,
		return_warehouse,
		idempotency_key,
		name,
		modified,
		delivery_method,
		pickup_addresses,
	)


@frappe.whitelist()
@endpoint
def options(
	pos_profile: str, context: str, source_doctype: str, source_name: str, field: str, query: str = ""
):
	return transport_return_service.options(pos_profile, context, source_doctype, source_name, field, query)


@frappe.whitelist(methods=["POST"])
@endpoint
def perform_action(pos_profile: str, name: str, action: str, modified: str):
	return transport_return_service.perform_action(pos_profile, name, action, modified)
