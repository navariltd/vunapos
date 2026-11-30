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


@frappe.whitelist()
def prepare_restaurant_report(report_name: str, filters: dict | str):
	"""Administrator-only native background path; scoped users use live reports."""
	from frappe import _
	from frappe.core.doctype.prepared_report.prepared_report import make_prepared_report

	from vunapos.utils.permissions import RESTAURANT_REPORTS

	if frappe.session.user != "Administrator":
		frappe.throw(_("Prepared restaurant reports require Administrator"), frappe.PermissionError)
	if report_name not in RESTAURANT_REPORTS:
		frappe.throw(_("Invalid restaurant report"))
	return make_prepared_report(report_name, filters)
