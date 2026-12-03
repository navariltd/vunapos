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

# Stable capability keys exposed to clients for the three restaurant reports.
REPORT_KEYS = {
	"order_kitchen_performance": "Order and Kitchen Performance",
	"kitchen_exceptions_waste": "Kitchen Exceptions and Waste",
	"restaurant_shift_summary": "Restaurant Shift Summary",
}


def require_non_kiosk_authenticated():
	from vunapos.services.profile_service import is_kiosk_user

	if not frappe.session.user or frappe.session.user == "Guest":
		frappe.throw(_("Login required"), frappe.PermissionError)
	if is_kiosk_user():
		frappe.throw(_("Not permitted for kiosk sessions"), frappe.PermissionError)


def require_report_access(report_name):
	from frappe.desk.query_report import get_report_doc

	# Native Report roles (including Custom Role), disabled state and reference
	# DocType report permission apply equally to Desk and direct service/API calls.
	return get_report_doc(report_name)


def get_report_permissions(report_name):
	"""Return server-driven native capabilities; default-deny on any missing access."""
	denied = {"can_view": False, "can_export": False, "can_print": False}
	previous_log = list(getattr(frappe.local, "message_log", []) or [])
	try:
		require_non_kiosk_authenticated()
		report = require_report_access(report_name)
	except Exception:
		if hasattr(frappe.local, "message_log"):
			frappe.local.message_log = previous_log
		return denied

	ref_doctype = getattr(report, "ref_doctype", None)
	if not ref_doctype:
		return {"can_view": True, "can_export": False, "can_print": False}

	try:
		can_export = bool(frappe.permissions.can_export(ref_doctype, raise_exception=False))
	except Exception:
		can_export = False
	try:
		has_print = frappe.has_permission(ref_doctype, "print")
		can_print = bool(has_print)
	except Exception:
		can_print = False
	return {"can_view": True, "can_export": can_export, "can_print": can_print}
