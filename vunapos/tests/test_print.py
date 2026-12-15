import frappe
from frappe.tests import IntegrationTestCase

from vunapos.api.pos import get_pos_bootstrap_config
from vunapos.api.print import render_invoice
from vunapos.tests.helpers import (
	create_invoice_with_item,
	ensure_test_pos_profile,
	ensure_test_restaurant_profile,
)


class TestVunaPOSPrint(IntegrationTestCase):
	def test_render_invoice_print_html(self):
		invoice = create_invoice_with_item("Sales Invoice")

		response = render_invoice(invoice["doctype"], invoice["name"])

		self.assertTrue(response["ok"], response)
		self.assertEqual(response["data"]["invoice_doctype"], invoice["doctype"])
		self.assertEqual(response["data"]["invoice_name"], invoice["name"])
		self.assertIn("<", response["data"]["html"])

	def test_receipt_printer_is_loaded_from_the_assigned_profile(self):
		for profile in (ensure_test_pos_profile(), ensure_test_restaurant_profile()):
			with self.subTest(profile=profile):
				frappe.db.set_value("POS Profile", profile, "vunapos_retail_receipt_printer", "Till Receipt")
				frappe.clear_document_cache("POS Profile", profile)
				config = get_pos_bootstrap_config(profile)
				self.assertTrue(config["ok"], config)
				self.assertEqual(config["data"]["pos_profile"]["retail_receipt_printer"], "Till Receipt")
