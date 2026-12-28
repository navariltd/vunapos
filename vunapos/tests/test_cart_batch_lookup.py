from contextlib import ExitStack
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import patch

import frappe

from vunapos.services.invoice_service import _append_cart_items


class TestCartBatchLookup(TestCase):
	def setUp(self):
		stack = ExitStack()
		self.addCleanup(stack.close)
		prefix = "vunapos.services.invoice_service."
		stack.enter_context(patch(prefix + "_reserved_batch_qtys", return_value={}))
		stack.enter_context(
			patch(
				prefix + "get_item_tracking_flags",
				return_value={
					"requires_batch": True,
					"requires_serial": False,
				},
			)
		)
		stack.enter_context(patch(prefix + "_resolve_item_uom", return_value=("Pcs", 1)))
		stack.enter_context(patch(prefix + "_get_item_row", return_value={}))
		stack.enter_context(patch(prefix + "_apply_vunapos_item_metadata"))
		self.lookup = stack.enter_context(patch(prefix + "get_item_batches"))
		self.profile = frappe._dict(warehouse="Store")
		self.doc = SimpleNamespace(
			doctype="Sales Invoice",
			append=lambda *_: SimpleNamespace(
				flags=SimpleNamespace(),
				meta=SimpleNamespace(has_field=lambda _: False),
			),
		)

	def test_reuses_only_matching_item_stock(self):
		self.lookup.return_value = {"batches": [{"batch_no": "B", "available_qty": 10}]}
		_append_cart_items(
			self.doc, self.profile, [{"item_code": code, "qty": 1} for code in ["A", "B", "A", "B"]]
		)
		self.assertEqual(self.lookup.call_count, 2)
		self.assertEqual([call.args[0] for call in self.lookup.call_args_list], ["A", "B"])

	def test_repeated_lines_cannot_overallocate_cached_stock(self):
		self.lookup.return_value = {"batches": [{"batch_no": "B", "available_qty": 3}]}
		with self.assertRaises(frappe.ValidationError) as error:
			_append_cart_items(self.doc, self.profile, [{"item_code": "A", "qty": 2}] * 2)
		self.assertEqual(error.exception.vuna_error_code, "INSUFFICIENT_BATCH_STOCK")
		self.assertEqual(self.lookup.call_count, 1)

	def test_next_calculation_checks_changed_stock(self):
		self.lookup.side_effect = [
			{"batches": [{"batch_no": "B", "available_qty": 1}]},
			{"batches": []},
		]
		items = [{"item_code": "A", "qty": 1}]
		_append_cart_items(self.doc, self.profile, items)
		with self.assertRaises(frappe.ValidationError):
			_append_cart_items(self.doc, self.profile, items)
		self.assertEqual(self.lookup.call_count, 2)
