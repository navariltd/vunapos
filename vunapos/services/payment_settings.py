import frappe
from frappe.utils import cint


def require_bank_payment_reference() -> bool:
	if not frappe.get_meta("POS Settings").has_field("vunapos_require_bank_payment_reference"):
		return False
	value = frappe.db.get_singles_dict("POS Settings").get("vunapos_require_bank_payment_reference")
	return bool(cint(value))


def ensure_bank_payment_reference_default():
	values = frappe.db.get_singles_dict("POS Settings")
	if values.get("vunapos_require_bank_payment_reference") in (None, ""):
		frappe.db.set_single_value("POS Settings", "vunapos_require_bank_payment_reference", 0)


def validate_checkout_payment_entries(doc, method=None):
	if not doc.get("vunapos_checkout_payment_entries") or doc.get("vunapos_pos_mode") == "Restaurant":
		return
	from vunapos.services.profile_service import get_invoice_mode
	from vunapos.services.workflow_service import workflow_enabled_for

	if get_invoice_mode() != "Sales Invoice":
		frappe.throw(
			frappe._(
				"Set the POS Settings invoice type to Sales Invoice before enabling checkout Payment Entries."
			)
		)
	if doc.get("vunapos_enable_background_submission") or workflow_enabled_for(doc, "Sales Invoice"):
		frappe.throw(
			frappe._(
				"Disable background submission and the Sales Invoice workflow before enabling checkout Payment Entries."
			)
		)
