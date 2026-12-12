import frappe


def execute():
	name = "POS Profile-vunapos_selling_unit_shortcut"
	if frappe.db.exists("Custom Field", name):
		frappe.delete_doc("Custom Field", name, ignore_permissions=True)
		frappe.clear_cache(doctype="POS Profile")
