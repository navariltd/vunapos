from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase
from frappe.utils import add_days, today

from vunapos.services import customer_service as service
from vunapos.tests.helpers import ensure_test_customer, ensure_test_pos_profile


class TestCustomerAddressBook(IntegrationTestCase):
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
