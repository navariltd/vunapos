import frappe
from frappe import _

from vunapos.services.floor_plan_service import require_restaurant_profile
from vunapos.services.pin_service import consume_pin_token
from vunapos.services.profile_service import require_pos_profile_assignment, resolve_pos_profile


def approve_cart_removal(pos_profile, manager_pin_token):
	profile = resolve_pos_profile(pos_profile)
	require_restaurant_profile(profile.name)
	require_pos_profile_assignment(profile.name)
	if not profile.get("vunapos_require_manager_pin_item_removal"):
		return {"approved": True}
	state = consume_pin_token(manager_pin_token, profile, "manager")
	frappe.get_doc(
		{
			"doctype": "Comment",
			"comment_type": "Info",
			"reference_doctype": "POS Profile",
			"reference_name": profile.name,
			"content": _("Unplaced restaurant cart removal approved by {0} for {1}.").format(
				state.get("subject"), frappe.session.user
			),
		}
	).insert(ignore_permissions=True)
	return {"approved": True}
