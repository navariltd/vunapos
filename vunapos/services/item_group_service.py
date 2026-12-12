"""POS Profile item scope. None means unrestricted; an empty resolved scope allows nothing."""

import frappe
from frappe import _


def profile_item_groups(profile):
	if not profile.get("item_groups"):
		return None
	groups = set()
	for row in profile.get("item_groups") or []:
		bounds = frappe.db.get_value("Item Group", row.item_group, ["lft", "rgt"], as_dict=True)
		if bounds:
			groups.update(
				frappe.get_all(
					"Item Group", filters={"lft": [">=", bounds.lft], "rgt": ["<=", bounds.rgt]}, pluck="name"
				)
			)
	return sorted(groups)


def retail_item_groups(profile):
	if profile.get("vunapos_pos_mode") == "Restaurant":
		return None
	return profile_item_groups(profile)


def validate_retail_items(profile, codes, *, allow_delivery=False):
	groups = retail_item_groups(profile)
	if groups is None:
		return
	codes = {code for code in codes if code}
	if allow_delivery and profile.get("vunapos_allow_delivery_charges"):
		codes.discard(profile.get("vunapos_delivery_charge_item"))
	if not codes:
		return
	valid = frappe.get_all(
		"Item", filters={"name": ["in", sorted(codes)], "item_group": ["in", groups or [""]]}, pluck="name"
	)
	if codes.difference(valid):
		frappe.throw(_("Choose items from the Item Groups allowed on POS Profile {0}.").format(profile.name))


def validate_retail_document(doc, method=None):
	if not doc.get("vunapos_invoice") or any(
		doc.get(f)
		for f in ("is_return", "is_consolidated", "vunapos_restaurant", "vunapos_restaurant_session")
	):
		return
	name = doc.get("pos_profile") or doc.get("vunapos_pos_profile")
	if name:
		validate_retail_items(
			frappe.get_cached_doc("POS Profile", name),
			(row.item_code for row in doc.items),
			allow_delivery=True,
		)
