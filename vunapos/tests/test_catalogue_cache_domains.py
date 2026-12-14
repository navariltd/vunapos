from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase

from vunapos.services import catalogue_cache as cache
from vunapos.services import item_service as items


class TestCatalogueCacheDomains(IntegrationTestCase):
	def test_warm_item_structure_keeps_customer_and_list_prices_separate(self):
		from vunapos.tests.helpers import ensure_test_pos_profile, ensure_test_stock_item

		profile = frappe.get_doc("POS Profile", ensure_test_pos_profile())
		code = ensure_test_stock_item("POS-" + frappe.generate_hash(length=8))
		row = frappe.db.get_value("Item", code, items.CATALOGUE_ITEM_FIELDS, as_dict=True)
		key = cache.item_structure_key(frappe.session.user, profile.name, [row])
		self.addCleanup(frappe.cache.delete_value, key)
		profile.ignore_pricing_rule = 1
		with (
			patch.object(items, "_get_barcodes_by_item", wraps=items._get_barcodes_by_item) as barcodes,
			patch.object(items, "_get_uom_map", wraps=items._get_uom_map) as units,
			patch.object(
				items, "_get_item_tax_template_map", wraps=items._get_item_tax_template_map
			) as assignments,
			patch.object(
				items,
				"_get_uom_rate_map",
				side_effect=[
					{code: {row.stock_uom: 25}},
					{code: {row.stock_uom: 18}},
				],
			) as prices,
			patch.object(items, "_get_item_tax_summary_map", wraps=items._get_item_tax_summary_map) as taxes,
		):

			def browse(customer, price_list):
				return items._catalogue_payloads(
					[row], profile, customer, price_list, metadata_only=True, reuse_structure=True
				)[0]

			first = browse("Retail customer", "Retail")
			second = browse("Wholesale customer", "Wholesale")
		for read in (barcodes, units, assignments):
			read.assert_called_once_with([code])
		self.assertEqual(taxes.call_count, 2)
		self.assertEqual(
			[args.args for args in prices.call_args_list],
			[
				([code], "Retail", "Retail customer"),
				([code], "Wholesale", "Wholesale customer"),
			],
		)
		self.assertEqual((first["rate"], second["rate"]), (25, 18))
		self.assertEqual((first["uoms"][0]["rate"], second["uoms"][0]["rate"]), (25, 18))
		self.assertNotEqual(
			key,
			cache.item_structure_key(
				frappe.session.user,
				profile.name,
				[
					frappe._dict(name=code, modified="changed"),
				],
			),
		)

	def test_material_receipt_changes_balance_without_evicting_searches(self):
		from erpnext.stock.doctype.stock_entry.stock_entry_utils import make_stock_entry

		from vunapos.tests.helpers import ensure_test_pos_profile, ensure_test_stock_item

		profile = frappe.get_doc("POS Profile", ensure_test_pos_profile())
		code = ensure_test_stock_item("POS-" + frappe.generate_hash(length=8))
		customer_key = cache.customer_search_key(frappe.session.user, code, 20)
		cache.set(customer_key, ["customer"])
		self.addCleanup(frappe.cache.delete_value, customer_key)
		with (
			patch.dict(frappe.flags, in_test=False),
			patch.object(items, "_search_items_uncached", wraps=items._search_items_uncached) as build,
		):
			first = items.search_items(code, profile.name)
			make_stock_entry(
				item_code=code, qty=5, company=profile.company, to_warehouse=profile.warehouse, rate=10
			)
			second = items.search_items(code, profile.name)
		build.assert_called_once()
		self.assertEqual((first[0]["actual_qty"], second[0]["actual_qty"]), (0, 5))
		self.assertEqual(cache.get(customer_key), ["customer"])

	def test_warm_search_reuses_metadata_but_reads_balances_each_time(self):
		profile = frappe._dict(name="Cache Test", warehouse="Stores", customer="Walk In")
		metadata = [
			{"item_code": "Milk", "bundle_items": [], "actual_qty": None},
			{
				"item_code": "Pair",
				"bundle_items": [
					{"item_code": "Milk", "qty": 2, "is_stock_item": True, "available_qty": None}
				],
				"actual_qty": None,
			},
		]
		key = cache.item_search_key(frappe.session.user, "", profile.name, profile.customer, "Selling", 0)
		frappe.cache.delete_value(key)
		self.addCleanup(frappe.cache.delete_value, key)
		with (
			patch.dict(frappe.flags, in_test=False),
			patch.object(items, "resolve_pos_profile", return_value=profile),
			patch.object(items, "resolve_price_list", return_value="Selling"),
			patch.object(items, "retail_item_groups", return_value=None),
			patch.object(items, "_search_items_uncached", return_value=metadata) as build,
			patch.object(items, "_get_actual_qty_map", side_effect=[{"Milk": 7}, {"Milk": 1}]) as balances,
		):
			first = items.search_items()
			second = items.search_items()
		build.assert_called_once()
		self.assertTrue(build.call_args.kwargs["metadata_only"])
		self.assertEqual(balances.call_count, 2)
		self.assertEqual([r["actual_qty"] for r in first], [7, 3])
		self.assertEqual([r["actual_qty"] for r in second], [1, 0])
		self.assertEqual(second[1]["bundle_items"][0]["available_qty"], 1)
		self.assertIsNone(cache.get(key)[1]["bundle_items"][0]["available_qty"])

	def test_tracking_and_customer_invalidations_are_independent(self):
		keys = [cache.item_search_key("cashier", q, "till", None, "Selling", 20) for q in ("", "BAT")]
		keys.append(cache.customer_search_key("cashier", "", 20))
		for key in keys:
			cache.set(key, 1)
			self.addCleanup(frappe.cache.delete_value, key)
		cache.invalidate_tracked_search_cache()
		self.assertEqual([cache.get(key) for key in keys], [1, None, 1])
		cache.invalidate_customer_search_cache()
		self.assertEqual([cache.get(key) for key in keys], [1, None, None])
