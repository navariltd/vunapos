"""Stable report entry points; validation and permissions also apply to service callers."""

import frappe

from vunapos.services import kitchen_report_service, shift_summary_service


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
