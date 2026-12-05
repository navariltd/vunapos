from unittest import TestCase
from unittest.mock import patch

import frappe

from vunapos.setup import schema_sync


class TestCustomFieldSchemaSync(TestCase):
	def test_repairs_only_drifted_table_once_and_skips_it_on_second_pass(self):
		field_rows = [
			frappe._dict(dt="Sales Order", fieldname="vunapos_restaurant"),
			frappe._dict(dt="Sales Order", fieldname="vunapos_billing_doctype"),
			frappe._dict(dt="Sales Invoice", fieldname="vunapos_restaurant"),
			frappe._dict(dt="POS Settings", fieldname="vunapos_bootstrap_version"),
		]
		columns = [("tabSales Invoice", "vunapos_restaurant")]

		def get_all(dt, filters, **kwargs):
			if dt == "Custom Field":
				self.assertEqual(filters["module"], "VunaPOS")
				self.assertEqual(filters["is_virtual"], 0)
				self.assertNotIn("Section Break", filters["fieldtype"][1])
				self.assertNotIn("Table", filters["fieldtype"][1])
				return field_rows
			self.assertEqual(dt, "DocType")
			self.assertEqual(filters["issingle"], 0)
			self.assertEqual(filters["is_virtual"], 0)
			return ["Sales Invoice", "Sales Order"]

		def repair(dt):
			columns.extend(("tab" + dt, row.fieldname) for row in field_rows if row.dt == dt)

		with (
			patch.object(frappe, "get_all", side_effect=get_all),
			patch.object(schema_sync, "_physical_columns", return_value=columns),
			patch.object(frappe, "clear_cache") as clear,
			patch.object(frappe.db, "updatedb", side_effect=repair) as sync,
		):
			schema_sync.sync_missing_custom_field_columns()
			schema_sync.sync_missing_custom_field_columns()
		sync.assert_called_once_with("Sales Order")
		clear.assert_called_once_with(doctype="Sales Order")
