"""Stable report entry points; validation and permissions also apply to service callers."""

import frappe

from vunapos.services import kitchen_report_service, reporting, shift_summary_service


@frappe.whitelist()
def get_order_kitchen_report(filters: dict | str):
	return kitchen_report_service.get_order_kitchen_report(filters)


@frappe.whitelist()
def get_kitchen_exceptions_report(filters: dict | str):
	return kitchen_report_service.get_kitchen_exceptions_report(filters)


@frappe.whitelist()
def get_shift_summary_report(filters: dict | str):
	return shift_summary_service.get_shift_summary_report(filters)


@frappe.whitelist(methods=["GET"])
def get_shift_close_slip(pos_closing_entry: str):
	return shift_summary_service.get_shift_close_summary(pos_closing_entry)


@frappe.whitelist(methods=["GET"])
def get_reporting_capabilities(pos_profile: str | None = None):
	return reporting.get_reporting_capabilities(pos_profile=pos_profile)


@frappe.whitelist(methods=["GET", "POST"])
def get_reporting_filter_options(
	report_key: str,
	field: str,
	scope: dict | str | None = None,
	search: str | None = None,
	cursor: str | None = None,
	page_size: int | str | None = 50,
):
	return reporting.get_reporting_filter_options(
		report_key=report_key,
		field=field,
		scope=scope,
		search=search,
		cursor=cursor,
		page_size=page_size,
	)


@frappe.whitelist(methods=["GET", "POST"])
def list_my_shift_closings(
	from_datetime: str | None = None,
	to_datetime: str | None = None,
	pos_profile: str | None = None,
	cursor: str | None = None,
	page_size: int | str | None = 20,
):
	return shift_summary_service.list_my_shift_closings(
		from_datetime=from_datetime,
		to_datetime=to_datetime,
		pos_profile=pos_profile,
		cursor=cursor,
		page_size=page_size,
	)
