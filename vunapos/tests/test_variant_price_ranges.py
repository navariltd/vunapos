from unittest import TestCase
from unittest.mock import patch

import frappe

from vunapos.services.item_service import annotate_variant_price_ranges


class TestVariantPriceRanges(TestCase):
	def test_uses_all_eligible_variants_and_existing_gross_prices(self):
		items = [{"item_code": "Coffee", "has_variants": True, "rate": 0}]
		variants = [frappe._dict(name=code, variant_of="Coffee") for code in ("S", "L", "Excluded")]
		with (
			patch("vunapos.services.item_service.retail_item_groups", return_value=["Drinks"]),
			patch("vunapos.services.item_service.frappe.get_all", return_value=variants) as fetch,
			patch("vunapos.services.item_service.require_read") as access,
			patch("vunapos.services.item_service.resolve_price_list", return_value="Menu"),
			patch(
				"vunapos.services.item_service._catalogue_payloads",
				return_value=[
					{"variant_of": "Coffee", "rate": 200},
					{"variant_of": "Coffee", "rate": 100, "item_tax": {"tax_rate": 16, "gross_rate": 116}},
				],
			) as pricing,
		):
			annotate_variant_price_ranges(
				items, frappe._dict(customer="Walk in"), eligible=lambda row: row.name != "Excluded"
			)
			self.assertEqual(items[0]["variant_price_range"], {"min": 116, "max": 200})
			self.assertEqual([row.name for row in pricing.call_args.args[0]], ["S", "L"])
			self.assertFalse(pricing.call_args.kwargs["include_variant_ranges"])
			self.assertEqual(access.call_count, 2)
			self.assertNotIn("limit", fetch.call_args.kwargs)

	def test_empty_variants_do_not_invent_a_zero_price(self):
		items = [{"item_code": "Coffee", "has_variants": True}]
		with (
			patch("vunapos.services.item_service.retail_item_groups", return_value=None),
			patch("vunapos.services.item_service.frappe.get_all", return_value=[]),
			patch("vunapos.services.item_service.resolve_price_list", return_value="Menu"),
			patch("vunapos.services.item_service._catalogue_payloads", return_value=[]),
		):
			annotate_variant_price_ranges(items, frappe._dict(customer="Walk in"))
			self.assertIsNone(items[0]["variant_price_range"])
