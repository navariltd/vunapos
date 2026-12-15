from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase
from frappe.utils import add_days, today

from vunapos.services import customer_service as service
from vunapos.tests.helpers import ensure_test_customer, ensure_test_pos_profile


class TestCustomerAddressBook(IntegrationTestCase):
	def test_address_summary_omits_restricted_fields_and_unreadable_documents(self):
		customer = ensure_test_customer()
		profile = ensure_test_pos_profile()
		address = frappe.get_doc(
			{
				"doctype": "Address",
				"address_title": "Restricted summary test",
				"address_type": "Shipping",
				"address_line1": "Private street",
				"city": "Visible City",
				"country": "Kenya",
				"links": [{"link_doctype": "Customer", "link_name": customer}],
			}
		).insert()
		frappe.db.set_value("Customer", customer, "customer_primary_address", address.name)
		meta = frappe.get_meta("Address")
		readable = set(meta.get_permitted_fieldnames(permission_type="read")) - {"address_line1"}
		with patch.object(meta, "get_permitted_fieldnames", return_value=list(readable)):
			details = service.get_customer_details(profile, customer)
		self.assertNotIn("address", details)
		row = next(row for row in details["addresses"] if row["name"] == address.name)
		self.assertNotIn("address_line1", row)
		self.assertNotIn("Private street", row["formatted_address"])
		self.assertIn("Visible City", row["formatted_address"])
		permission = frappe.has_permission

		def can_read(doctype, *args, **kwargs):
			if doctype == "Address" and kwargs.get("doc") == address.name:
				return False
			return permission(doctype, *args, **kwargs)

		with patch.object(frappe, "has_permission", side_effect=can_read):
			details = service.get_customer_details(profile, customer)
		self.assertNotIn("address", details)
		self.assertNotIn(address.name, [row["name"] for row in details["addresses"]])

	def test_profile_switch_create_edit_and_stale_edit(self):
		customer = ensure_test_customer()
		profile = frappe.get_doc("POS Profile", ensure_test_pos_profile())
		values = {"address_line1": "12 Test Road", "city": "Test City", "country": "Kenya"}
		with patch.object(service, "resolve_pos_profile", return_value=profile):
			profile.vunapos_manage_customer_addresses = 0
			profile.vunapos_add_customer_addresses = 0
			with self.assertRaises(frappe.PermissionError):
				service.save_customer_address(profile.name, customer, values)
			profile.vunapos_add_customer_addresses = 1
			name = service.save_customer_address(profile.name, customer, values)
			book = service._address_book(profile, frappe.get_doc("Customer", customer))
			row = next(row for row in book["addresses"] if row["name"] == name)
			self.assertTrue(book["can_add_address"])
			self.assertFalse(row["can_edit"])
			with self.assertRaises(frappe.PermissionError):
				service.save_customer_address(profile.name, customer, values, name, str(row["modified"]))
			profile.vunapos_add_customer_addresses = 0
			profile.vunapos_manage_customer_addresses = 1
			with self.assertRaises(frappe.PermissionError):
				service.save_customer_address(profile.name, customer, values)
			book = service._address_book(profile, frappe.get_doc("Customer", customer))
			self.assertFalse(book["can_add_address"])
			row = next(row for row in book["addresses"] if row["name"] == name)
			self.assertTrue(row["can_edit"])
			self.assertIn("Column Break", [f["type"] for f in row["form"]["fields"]])
			self.assertNotIn("links", row["form"]["values"])
			with self.assertRaises(frappe.PermissionError):
				service.save_customer_address(
					profile.name, customer, {"links": "another party"}, name, str(row["modified"])
				)
			service.save_customer_address(
				profile.name, customer, {"city": "New City"}, name, str(row["modified"])
			)
			self.assertEqual(frappe.db.get_value("Address", name, "city"), "New City")
			with self.assertRaises(frappe.ValidationError):
				service.save_customer_address(profile.name, customer, values, name, str(row["modified"]))
			doc = frappe.get_doc("Address", name)
			doc.append("links", {"link_doctype": "Company", "link_name": profile.company})
			doc.save()
			with self.assertRaises(frappe.PermissionError):
				service.save_customer_address(profile.name, customer, values, name, str(doc.modified))

	def test_details_show_live_unexpired_loyalty_balance(self):
		customer = ensure_test_customer()
		profile = ensure_test_pos_profile()
		company = frappe.db.get_value("POS Profile", profile, "company")
		program = frappe.get_doc(
			{
				"doctype": "Loyalty Program",
				"loyalty_program_name": frappe.generate_hash(length=10),
				"company": company,
				"from_date": today(),
				"conversion_factor": 2,
				"collection_rules": [{"tier_name": "Standard", "collection_factor": 1}],
			}
		).insert()
		frappe.db.set_value("Customer", customer, "loyalty_program", program.name)
		for points, expiry in [(25, 30), (-5, 30), (8, -1)]:
			frappe.get_doc(
				{
					"doctype": "Loyalty Point Entry",
					"loyalty_program": program.name,
					"customer": customer,
					"company": company,
					"posting_date": add_days(today(), -2),
					"expiry_date": add_days(today(), expiry),
					"loyalty_points": points,
					"invoice_type": "Sales Invoice",
				}
			).insert()
		self.assertEqual(service.get_customer_details(profile, customer)["loyalty"]["points"], 20)
		self.assertEqual(service.get_customer_loyalty(profile, customer)["redemption_value"], 40)
