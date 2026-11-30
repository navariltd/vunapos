import frappe
from frappe import _

from vunapos.setup.utils import RESTAURANT_MANAGER_ROLE


def require_read(doctype, name=None):
	if not frappe.has_permission(doctype, "read", doc=name):
		frappe.throw(_("Not permitted to read {0}").format(doctype), frappe.PermissionError)


def require_write(doctype, name=None):
	if not frappe.has_permission(doctype, "write", doc=name):
		frappe.throw(_("Not permitted to write {0}").format(doctype), frappe.PermissionError)


def require_create(doctype):
	if not frappe.has_permission(doctype, "create"):
		frappe.throw(_("Not permitted to create {0}").format(doctype), frappe.PermissionError)


# Same audience as native Report role lists; underlying DocType permissions apply.
REPORT_ROLES = frozenset({"System Manager", RESTAURANT_MANAGER_ROLE, "Accounts Manager", "Accounts User"})


def require_report_access():
	if frappe.session.user != "Administrator" and not REPORT_ROLES.intersection(frappe.get_roles()):
		frappe.throw(_("Not permitted to run restaurant reports"), frappe.PermissionError)


RESTAURANT_REPORTS = {
	"Order and Kitchen Performance",
	"Kitchen Exceptions and Waste",
	"Restaurant Shift Summary",
}


def prepared_report_permission(doc, user=None, **kwargs):
	# Native Prepared Report permission is report-wide, not branch/station scoped.
	# Until snapshots can be re-authorized, only Administrator may access ours.
	if (user or frappe.session.user) == "Administrator":
		return None
	name = doc.report_name
	seen = set()
	while name and name not in seen:
		if name in RESTAURANT_REPORTS:
			return False
		seen.add(name)
		name = frappe.db.get_value("Report", name, "reference_report")
	if name:  # Fail closed on a cyclic custom-report reference.
		return False
	return None


def prepared_file_permission(doc, user=None, **kwargs):
	if doc.attached_to_doctype == "Prepared Report" and doc.attached_to_name:
		return prepared_report_permission(frappe.get_doc("Prepared Report", doc.attached_to_name), user)
	return None
