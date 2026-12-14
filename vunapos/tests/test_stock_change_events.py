from unittest.mock import patch
from uuid import uuid4

import frappe
from erpnext.stock.doctype.stock_entry.stock_entry_utils import make_stock_entry
from frappe.tests import IntegrationTestCase
from frappe.utils import CallbackManager

from vunapos.services import stock_change_events as events
from vunapos.services.restaurant_balance_subscription import PREFIX, mapping_generation
from vunapos.tests.helpers import ensure_test_pos_profile, ensure_test_stock_item


class TestStockChangeEvents(IntegrationTestCase):
	def test_no_listeners_skips_per_item_work_and_resets_on_rollback(self):
		with (
			patch.object(frappe.db, "after_commit", CallbackManager()),
			patch.object(frappe.db, "after_rollback", CallbackManager()),
			patch.object(frappe.local, "vunapos_pending_stock", None, create=True),
			patch.object(frappe.cache, "exists", return_value=False) as exists,
			patch.object(events, "_balance") as balance,
		):
			for code in ("first", "second"):
				events.capture(frappe._dict(item_code=code, warehouse="test"))
			exists.assert_called_once_with(events.WATCHING)
			balance.assert_not_called()
			frappe.db.after_rollback.run()
			self.assertIsNone(frappe.local.vunapos_pending_stock)

	def test_receipts_and_reservations_coalesce_without_emitting_rolled_back_changes(self):
		profile = frappe.get_doc("POS Profile", ensure_test_pos_profile())
		warehouse = profile.warehouse
		codes = [ensure_test_stock_item("POS-" + uuid4().hex[:8]) for _ in range(3)]
		revision = uuid4().hex
		pools = {str(i): (code, warehouse) for i, code in enumerate(codes)}
		frappe.cache.set_value(
			PREFIX + revision,
			{"generation": mapping_generation(), "pools": pools, "user": "test-cashier"},
			expires_in_sec=60,
		)
		events.watch(revision, pools)
		self.addCleanup(frappe.cache.delete_value, PREFIX + revision)
		for pair in pools.values():
			self.addCleanup(frappe.cache.delete_value, events._index_key(pair), shared=True)

		def receive(code):
			make_stock_entry(item_code=code, qty=1, rate=10, company=profile.company, to_warehouse=warehouse)

		# Keep the fixture transaction rollbackable; drive the actual registered callbacks.
		commit, rollback = CallbackManager(), CallbackManager()
		with (
			patch.object(frappe.db, "after_commit", commit),
			patch.object(frappe.db, "after_rollback", rollback),
			patch.object(frappe.local, "vunapos_pending_stock", None, create=True),
			patch.object(frappe, "publish_realtime") as emit,
		):
			receive(codes[0])
			receive(codes[0])
			receive(codes[1])
			frappe.db.savepoint("skip_pool")
			receive(codes[2])
			frappe.db.rollback(save_point="skip_pool")

			def hints():
				return [c for c in emit.call_args_list if c.args and c.args[0] == events.EVENT]

			self.assertFalse(hints())
			commit.run()
			self.assertEqual(len(hints()), 1)
			self.assertEqual(hints()[0].args[1], {"mapping_revision": revision, "pool_ids": ["0", "1"]})
			self.assertEqual(hints()[0].kwargs, {"room": "user:test-cashier"})
			bin_doc = frappe.get_doc("Bin", {"item_code": codes[0], "warehouse": warehouse})
			bin_doc.db_set("reserved_stock", 1)
			commit.run()
			self.assertEqual(hints()[-1].args[1]["pool_ids"], ["0"])
			frappe.db.savepoint("undo_reservation")
			bin_doc.db_set("reserved_stock", 0)
			frappe.db.rollback(save_point="undo_reservation")
			commit.run()
			self.assertEqual(len(hints()), 2)
