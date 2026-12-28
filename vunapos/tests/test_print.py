import base64
from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase

from vunapos.api.pos import get_pos_bootstrap_config
from vunapos.api.print import render_invoice
from vunapos.services.print_service import thermal_receipt_pdf
from vunapos.tests.helpers import (
	create_invoice_with_item,
	ensure_test_pos_profile,
	ensure_test_restaurant_profile,
)


class TestVunaPOSPrint(IntegrationTestCase):
	def test_thermal_receipt_preserves_format_and_encodes_pdf(self):
		with (
			patch(
				"vunapos.services.print_service.render_invoice",
				return_value={"html": "<p>Receipt</p><script>bad()</script>"},
			) as render,
			patch("frappe.utils.pdf.get_pdf", return_value=b"%PDF-test") as pdf,
		):
			result = thermal_receipt_pdf("Sales Invoice", "INV-TEST", "Till Receipt")
			render.assert_called_once_with("Sales Invoice", "INV-TEST", "Till Receipt")
			self.assertEqual(base64.b64decode(result["pdf"]), b"%PDF-test")
			self.assertNotIn("<script", pdf.call_args.args[0])
			self.assertEqual(pdf.call_args.args[1]["page-width"], "80mm")

	def test_thermal_receipt_enforces_existing_read_permission(self):
		with (
			patch("vunapos.services.print_service.require_read", side_effect=frappe.PermissionError),
			patch("frappe.utils.pdf.get_pdf") as pdf,
		):
			with self.assertRaises(frappe.PermissionError):
				thermal_receipt_pdf("Sales Invoice", "INV-TEST")
			pdf.assert_not_called()

	def test_render_invoice_print_html(self):
		invoice = create_invoice_with_item("Sales Invoice")

		response = render_invoice(invoice["doctype"], invoice["name"])

		self.assertTrue(response["ok"], response)
		self.assertEqual(response["data"]["invoice_doctype"], invoice["doctype"])
		self.assertEqual(response["data"]["invoice_name"], invoice["name"])
		self.assertIn("<", response["data"]["html"])

	def test_order_history_uses_order_format_for_invoice_profile_receipt(self):
		from vunapos.services.invoice_service import create_draft_invoice
		from vunapos.services.print_service import resolve_print_format

		order = create_draft_invoice(pos_profile=ensure_test_pos_profile(), invoice_doctype="Sales Order")
		template = frappe.get_doc(
			{
				"doctype": "Print Format",
				"name": frappe.generate_hash(length=12),
				"doc_type": "POS Invoice",
				"custom_format": 1,
				"html": "{{ frappe.utils.format_datetime(doc.posting_date ~ ' ' ~ doc.posting_time) }}",
			}
		).insert()
		result = render_invoice("Sales Order", order["name"], template.name)
		self.assertTrue(result["ok"], result)
		self.assertNotEqual(result["data"]["print_format"], template.name)
		self.assertIn(order["name"], result["data"]["html"])
		self.assertEqual(resolve_print_format("POS Invoice", template.name), template.name)
		self.assertEqual(resolve_print_format("Sales Order", "Standard"), "Standard")

	def test_receipt_printer_is_loaded_from_the_assigned_profile(self):
		for profile in (ensure_test_pos_profile(), ensure_test_restaurant_profile()):
			with self.subTest(profile=profile):
				frappe.db.set_value("POS Profile", profile, "vunapos_retail_receipt_printer", "Till Receipt")
				frappe.clear_document_cache("POS Profile", profile)
				config = get_pos_bootstrap_config(profile)
				self.assertTrue(config["ok"], config)
				self.assertEqual(config["data"]["pos_profile"]["retail_receipt_printer"], "Till Receipt")
