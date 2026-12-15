import frappe


def execute():
	# Frappe's customization sync skips existing system-generated fields.
	# Update the field definition, never the position stored on a POS Profile.
	field = frappe.db.get_value(
		"Custom Field",
		{"dt": "POS Profile", "fieldname": "vunapos_new_item_position"},
		["name", "default"],
		as_dict=True,
	)
	if field and field.default in (None, "", "Bottom"):
		frappe.db.set_value("Custom Field", field.name, {"default": "Top", "options": "Top\nBottom"})
		frappe.clear_cache(doctype="POS Profile")
