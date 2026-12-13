from unittest import TestCase
from unittest.mock import patch

import frappe

from vunapos.setup.utils import _preserve_existing_field_ownership, custom_field_definitions


class TestCustomFieldOwnership(TestCase):
	def test_all_new_fields_declare_the_app_module(self):
		fields = custom_field_definitions()
		with patch.object(frappe, "get_all", return_value=[]):
			_preserve_existing_field_ownership(fields)
		for dt, definitions in fields.items():
			for field in definitions:
				with self.subTest(dt=dt, field=field["fieldname"]):
					self.assertEqual(field["module"], "VunaPOS")

	def test_only_adopts_declared_app_fields_without_an_explicit_owner(self):
		fields = custom_field_definitions()
		rows = [
			frappe._dict(dt="Sales Invoice", fieldname="vunapos_invoice", module=None),
			frappe._dict(dt="POS Invoice", fieldname="vunapos_invoice", module="Another App"),
			frappe._dict(dt="Customer", fieldname="is_walkin", module=None),
			frappe._dict(dt="POS Payment Method", fieldname="payment_gateway", module="Payments"),
		]
		with patch.object(frappe, "get_all", return_value=rows):
			_preserve_existing_field_ownership(fields)
		modules = {
			(dt, field["fieldname"]): field.get("module")
			for dt, definitions in fields.items()
			for field in definitions
		}
		self.assertEqual(modules["Sales Invoice", "vunapos_invoice"], "VunaPOS")
		self.assertEqual(modules["POS Profile", "custom_run_kitchen_print_worker_on_pos"], "VunaPOS")
		self.assertEqual(modules["Sales Invoice", "vunapos_restaurant"], "VunaPOS")
		# No module key is sent to create_custom_fields for foreign or shared fields.
		self.assertIsNone(modules["POS Invoice", "vunapos_invoice"])
		self.assertIsNone(modules["Customer", "is_walkin"])
		self.assertIsNone(modules["POS Payment Method", "payment_gateway"])
