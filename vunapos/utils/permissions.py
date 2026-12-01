import frappe
from frappe import _


def require_read(doctype, name=None):
	if not frappe.has_permission(doctype, "read", doc=name):
		frappe.throw(_("Not permitted to read {0}").format(doctype), frappe.PermissionError)


def require_write(doctype, name=None):
	if not frappe.has_permission(doctype, "write", doc=name):
		frappe.throw(_("Not permitted to write {0}").format(doctype), frappe.PermissionError)


def require_create(doctype):
	if not frappe.has_permission(doctype, "create"):
		frappe.throw(_("Not permitted to create {0}").format(doctype), frappe.PermissionError)


# Resolve the existing service names to their native Report documents.
RESTAURANT_REPORTS = {
	"get_order_kitchen_report": "Order and Kitchen Performance",
	"get_kitchen_exceptions_report": "Kitchen Exceptions and Waste",
	"get_shift_summary_report": "Restaurant Shift Summary",
}


def require_report_access(report_name):
	from frappe.desk.query_report import get_report_doc

	# Native Report roles (including Custom Role), disabled state and reference
	# DocType report permission apply equally to Desk and direct service/API calls.
	return get_report_doc(report_name)
