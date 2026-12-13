import frappe

from vunapos.services import cash_drop_service


@frappe.whitelist(methods=["POST"])
def record_drop(
	pos_profile: str,
	opening_entry: str,
	amount: str,
	received_by: str,
	request_id: str,
	bag_reference: str = "",
	pin: str = "",
):
	return cash_drop_service.record_drop(
		pos_profile, opening_entry, amount, received_by, bag_reference, request_id, pin
	)


@frappe.whitelist(methods=["GET"])
def available_drops(pos_profile: str):
	return cash_drop_service.available_drops(pos_profile)


@frappe.whitelist(methods=["POST"])
def record_deposit(pos_profile: str, drops: list | str, reference: str, request_id: str):
	return cash_drop_service.record_deposit(pos_profile, drops, reference, request_id)
