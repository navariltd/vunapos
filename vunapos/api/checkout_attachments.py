import frappe


@frappe.whitelist(methods=["POST"])
def upload(pos_profile: str, transaction_doctype: str, fieldname: str):
	from vunapos.services.checkout_attachment_service import upload as stage_upload

	return stage_upload(pos_profile, transaction_doctype, fieldname)
