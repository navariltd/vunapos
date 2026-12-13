import frappe
from frappe import _
from frappe.utils.nestedset import get_descendants_of


def profile_customer_groups(profile):
	"""Customer groups a till shows: the POS Profile's Customer Groups and their descendants.

	Returns None when the table is empty, meaning the till shows every customer.
	"""
	allowed = set()
	for row in profile.get("customer_groups") or []:
		if row.customer_group:
			allowed.update([row.customer_group, *get_descendants_of("Customer Group", row.customer_group)])
	return sorted(allowed) or None


def validate_retail_customer_group(doc, method=None):
	"""Apply the customer picker's scope to retail sales, including queued and workflow submissions."""
	if (
		not doc.get("vunapos_invoice")
		or doc.get("vunapos_restaurant")
		or doc.get("vunapos_restaurant_session")
		or doc.get("is_return")
		or doc.get("is_consolidated")
	):
		return
	profile_name = doc.get("pos_profile") or doc.get("vunapos_pos_profile")
	if not profile_name or not doc.customer:
		return
	validate_profile_customer_group(frappe.get_cached_doc("POS Profile", profile_name), doc.customer)


def validate_profile_customer_group(profile, customer):
	if not customer:
		return
	allowed = profile_customer_groups(profile)
	if allowed and frappe.db.get_value("Customer", customer, "customer_group") not in allowed:
		frappe.throw(
			_("Choose a customer from the Customer Groups allowed on POS Profile {0}.").format(profile.name)
		)
