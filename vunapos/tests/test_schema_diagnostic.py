from unittest import TestCase
from unittest.mock import patch

import frappe

from vunapos.setup import schema_diagnostic


class TestSchemaDiagnostic(TestCase):
	def test_partial_install_with_broken_dynamic_link_and_leftover_columns(self):
		def definitions(*args, filters, **kwargs):
			if filters["dt"] == "Sales Order":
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
			}[params[0]]

		with (
			patch.object(frappe, "get_all", side_effect=definitions),
			patch.object(frappe.db, "sql", side_effect=columns),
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
