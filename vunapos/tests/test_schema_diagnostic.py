from unittest import TestCase
from unittest.mock import patch

import frappe

from vunapos.setup import schema_diagnostic


class TestSchemaDiagnostic(TestCase):
	def test_partial_install_with_broken_dynamic_link_and_leftover_columns(self):
		def definitions(*args, filters, **kwargs):
			if filters.get("dt") == "Sales Order":
				return [
					frappe._dict(
						fieldname="vunapos_billing_invoice",
						fieldtype="Dynamic Link",
						options="vunapos_billing_doctype",
					)
				]
			return []

		def columns(query, params, pluck):
			self.assertIn("information_schema.COLUMNS", query)
			return {
				"tabSales Order": ["name", "vunapos_billing_invoice"],
				"tabSales Invoice": ["name", "vunapos_queue_attempts", "vunapos_unknown"],
				"tabPOS Invoice": [],
			}.get(params[0], [])

		with (
			patch.object(frappe, "get_all", side_effect=definitions),
			patch.object(frappe.db, "sql", side_effect=columns),
			patch.object(
				frappe.db,
				"get_value",
				side_effect=lambda dt, key, *a, **kw: int(key == "POS Settings") if dt == "DocType" else None,
			),
			patch.object(
				schema_diagnostic, "_counts", side_effect=lambda dt, fields: dict.fromkeys(fields, 2)
			),
		):
			result = schema_diagnostic.report()
		self.assertFalse(result["POS Invoice"]["table_exists"])
		order = result["Sales Order"]["fields"]
		self.assertIn("missing_dynamic_link_target_column", order["vunapos_billing_invoice"]["issues"])
		self.assertEqual(order["vunapos_billing_doctype"]["issues"], ["missing_definition", "missing_column"])
		invoice = result["Sales Invoice"]["fields"]
		self.assertEqual(invoice["vunapos_queue_attempts"]["rows_with_nondefault_value"], 2)
		self.assertEqual(invoice["vunapos_unknown"]["classification"], "unrecognized")
		self.assertNotIn("missing_column", invoice["vunapos_restaurant_section"]["issues"])
		self.assertIn("Item", result)
		self.assertIn("Payment Entry", result)
		self.assertIn("configured_role_rows", result["Account"])
		self.assertFalse(result["Stock Reservation Entry"]["reservation_option"]["option_present"])
		self.assertEqual(
			result["POS Profile"]["fields"]["custom_column_break_elrs6"]["classification"], "expected"
		)
		self.assertNotIn(
			"missing_column", result["POS Settings"]["fields"]["vunapos_bootstrap_version"]["issues"]
		)
