import frappe
from frappe.tests import IntegrationTestCase

from vunapos.api.item import get_checkout_items, get_stock_balances, get_template_variants, search_items
from vunapos.tests.helpers import (
	ensure_test_batch_item,
	ensure_test_customer,
	ensure_test_item,
	ensure_test_pos_profile,
	ensure_test_sales_uom_item,
	ensure_test_stock_item,
)


class TestVunaPOSItem(IntegrationTestCase):
	def test_catalogue_uses_default_selling_price_only_when_selected_list_has_no_rate(self):
		from vunapos.services.item_service import (
			_catalogue_payloads,
			_search_items_uncached,
			_to_item_payload,
		)

		profile = frappe.get_doc("POS Profile", ensure_test_pos_profile())
		item = frappe.get_doc("Item", ensure_test_sales_uom_item())
		token = frappe.generate_hash(length=8)

		def make_list(label):
			return (
				frappe.get_doc(
					{
						"doctype": "Price List",
						"price_list_name": f"{label} {token}",
						"selling": 1,
						"currency": profile.currency,
						"price_not_uom_dependent": 0,
					}
				)
				.insert()
				.name
			)

		selected, default = make_list("Till"), make_list("Depot")

		def price(name, uom, rate):
			frappe.get_doc(
				{
					"doctype": "Item Price",
					"item_code": item.name,
					"price_list": name,
					"uom": uom,
					"price_list_rate": rate,
				}
			).insert()

		def card_rate():
			return _catalogue_payloads([item], profile, profile.customer, selected)[0]["price_list_rate"]

		price(default, item.stock_uom, 7)
		with self.change_settings(
			"Selling Settings", selling_price_list=default, fallback_to_default_price_list=0
		):
			self.assertNotEqual(card_rate(), 7 * 18)
		with self.change_settings(
			"Selling Settings", selling_price_list=default, fallback_to_default_price_list=1
		):
			self.assertEqual(card_rate(), 7 * 18)
			self.assertEqual(_to_item_payload(item.name, profile, price_list=selected)["rate"], 7 * 18)
			since = frappe.utils.now_datetime()
			price(default, item.sales_uom, 110)
			self.assertEqual(card_rate(), 110)
			profile.selling_price_list = selected
			delta = _search_items_uncached(item.name, profile, since=since)
			self.assertEqual(
				[(row["item_code"], row["price_list_rate"]) for row in delta], [(item.name, 110)]
			)
			price(selected, item.stock_uom, 9)
			self.assertEqual(card_rate(), 9 * 18)
			price(selected, item.sales_uom, 150)
			self.assertEqual(card_rate(), 150)

	def test_checkout_ledger_balances_match_native_single_item_reads(self):
		from vunapos.services.invoice_service import _checkout_stock_balances, _get_actual_qty

		profile = frappe.get_doc("POS Profile", ensure_test_pos_profile())
		codes = [ensure_test_stock_item(), ensure_test_sales_uom_item()]
		self.assertEqual(
			_checkout_stock_balances(codes, profile.warehouse),
			{code: _get_actual_qty(code, profile.warehouse) for code in codes},
		)

	def test_checkout_stock_snapshot_matches_item_details(self):
		from vunapos.services.item_service import get_item_details_for_pos

		profile = ensure_test_pos_profile()
		codes = [ensure_test_item(), ensure_test_stock_item()]
		result = get_stock_balances(profile, [*codes, codes[0]])
		self.assertTrue(result["ok"], result)
		self.assertEqual(
			result["data"], {code: get_item_details_for_pos(code, profile)["actual_qty"] for code in codes}
		)
		self.assertFalse(get_stock_balances(profile, codes * 101)["ok"])
		codes.append(ensure_test_sales_uom_item())
		facts = get_checkout_items(profile, [*codes, codes[0]])
		self.assertTrue(facts["ok"], facts)
		self.assertEqual([row["item_code"] for row in facts["data"]], codes)
		for row in facts["data"]:
			full = get_item_details_for_pos(row["item_code"], profile)
			self.assertEqual(row, {key: full[key] for key in row})

	def test_retail_profile_item_group_scope(self):
		from vunapos.services.invoice_service import validate_cart_items
		from vunapos.services.item_service import get_item_details_for_pos, resolve_scanned_barcode
		from vunapos.services.sync_service import get_pos_bootstrap

		profile = frappe.copy_doc(frappe.get_doc("POS Profile", ensure_test_pos_profile()))
		profile.set("__newname", f"_Test Scoped Retail {frappe.generate_hash(length=8)}")
		item = frappe.get_doc("Item", ensure_test_item())
		parent = frappe.get_doc(
			{
				"doctype": "Item Group",
				"item_group_name": "POS restricted test group",
				"parent_item_group": frappe.db.get_value("Item Group", {"is_group": 1}, "name"),
				"is_group": 1,
			}
		).insert()
		child = frappe.get_doc(
			{
				"doctype": "Item Group",
				"item_group_name": "POS test child group",
				"parent_item_group": parent.name,
			}
		).insert()
		profile.set("item_groups", [{"item_group": parent.name}])
		profile.insert()
		self.assertEqual(get_pos_bootstrap(profile.name)["items"], [])
		self.assertFalse(get_stock_balances(profile.name, [item.name])["ok"])
		self.assertFalse(get_checkout_items(profile.name, [item.name])["ok"])
		for query in (item.item_name, "VUNA-POS-BARCODE"):
			response = search_items(query=query, pos_profile=profile.name)
			self.assertTrue(response["ok"], response)
			self.assertEqual(response["data"], [])
		for fn, args in (
			(get_item_details_for_pos, (item.name, profile.name)),
			(resolve_scanned_barcode, ("VUNA-POS-BARCODE", profile.name)),
		):
			with self.assertRaises(frappe.ValidationError):
				fn(*args)
		rows = [{"item_code": item.name, "qty": 1}]
		with self.assertRaisesRegex(frappe.ValidationError, "Item Groups"):
			validate_cart_items(rows, profile, validate_stock=False)
		for doctype in ("Sales Invoice", "POS Invoice", "Sales Order"):
			doc = frappe.new_doc(doctype)
			doc.vunapos_invoice = 1
			doc.vunapos_pos_profile = profile.name
			doc.pos_profile = profile.name
			doc.append("items", rows[0])
			with self.subTest(doctype=doctype), self.assertRaisesRegex(frappe.ValidationError, "Item Groups"):
				doc.run_method("before_validate")
		old_group = item.item_group
		item.item_group = child.name
		item.save()
		validate_cart_items(rows, profile, validate_stock=False)
		self.assertEqual(resolve_scanned_barcode("VUNA-POS-BARCODE", profile.name)["item_code"], item.name)
		snapshot = get_pos_bootstrap(profile.name)
		self.assertIn(item.name, [row["item_code"] for row in snapshot["items"]])
		item.item_group = old_group
		item.save()
		self.assertIn(
			item.name, get_pos_bootstrap(profile.name, since=snapshot["server_time"])["deleted"]["Item"]
		)

	def test_stock_item_fixtures_allow_the_pos_warehouse_type(self):
		if not frappe.get_meta("Item").has_field("custom_warehouse_types"):
			self.skipTest("This site does not enforce item warehouse types")
		profile = frappe.get_doc("POS Profile", ensure_test_pos_profile())
		for create_item in (ensure_test_stock_item, ensure_test_batch_item, ensure_test_sales_uom_item):
			with self.subTest(create_item=create_item.__name__):
				item = frappe.get_doc("Item", create_item())
				warehouse_type = frappe.db.get_value("Warehouse", profile.warehouse, "warehouse_type")
				self.assertTrue(warehouse_type)
				self.assertIn(
					warehouse_type,
					[row.warehouse_type for row in item.get("custom_warehouse_types", [])],
				)

	def test_search_items_by_name(self):
		profile = ensure_test_pos_profile()
		item_code = ensure_test_item()

		response = search_items(query="VunaPOS Item", pos_profile=profile)

		self.assertTrue(response["ok"], response)
		self.assertIn(item_code, [item["item_code"] for item in response["data"]])

	def test_search_items_by_barcode(self):
		profile = ensure_test_pos_profile()
		item_code = ensure_test_item()

		response = search_items(query="VUNA-POS-BARCODE", pos_profile=profile)

		self.assertTrue(response["ok"], response)
		self.assertEqual(response["data"][0]["item_code"], item_code)
		self.assertEqual(response["data"][0]["barcode"], "VUNA-POS-BARCODE")

	def test_typed_search_finds_secondary_barcode(self):
		profile = ensure_test_pos_profile()
		item = frappe.get_doc("Item", ensure_test_item())
		item.append("barcodes", {"barcode": "00984763001"})
		item.save()
		response = search_items(query="9847", pos_profile=profile)
		self.assertTrue(response["ok"], response)
		self.assertEqual(response["data"][0]["item_code"], item.name)
		self.assertIn("00984763001", response["data"][0]["barcodes"])
		self.assertEqual(response["data"][0]["barcode"], "VUNA-POS-BARCODE")
		short = search_items(query="984", pos_profile=profile)
		self.assertTrue(short["ok"], short)
		self.assertNotIn(item.name, [row["item_code"] for row in short["data"]])

	def test_search_item_names_with_typos_and_reordered_words(self):
		profile = ensure_test_pos_profile()
		item = frappe.copy_doc(frappe.get_doc("Item", ensure_test_item()))
		item.item_code = "VUNATYPE-42"
		item.item_name = "Vanilla Latte 250"
		item.barcodes = []
		item.insert()
		for query, expected in (
			("vanila latte", True),
			("latte vanilla", True),
			("VUNATYPE-43", False),
			("251 latte", False),
		):
			with self.subTest(query=query):
				response = search_items(query=query, pos_profile=profile)
				self.assertTrue(response["ok"], response)
				self.assertEqual(item.name in [row["item_code"] for row in response["data"]], expected)

	def test_catalogue_applies_quantity_one_price_rule(self):
		profile_name = ensure_test_pos_profile()
		profile = frappe.get_doc("POS Profile", profile_name)
		item_code = ensure_test_item()
		rule = frappe.get_doc(
			{
				"doctype": "Pricing Rule",
				"title": "_Test VunaPOS Catalogue Discount",
				"company": profile.company,
				"apply_on": "Item Code",
				"items": [{"item_code": item_code}],
				"selling": 1,
				"currency": profile.currency,
				"price_or_product_discount": "Price",
				"rate_or_discount": "Discount Percentage",
				"discount_percentage": 10,
				"priority": 1,
			}
		).insert(ignore_permissions=True)
		self.addCleanup(lambda: frappe.delete_doc("Pricing Rule", rule.name, force=True))

		response = search_items(query=item_code, pos_profile=profile_name)

		self.assertTrue(response["ok"], response)
		item = next(row for row in response["data"] if row["item_code"] == item_code)
		self.assertEqual(item["price_list_rate"], 100)
		self.assertEqual(item["rate"], 90)
		self.assertEqual(item["pricing_rule"]["discount_percentage"], 10)
		self.assertIn(rule.name, item["pricing_rule"]["pricing_rules"])

	def test_variant_picker_prices_only_the_promoted_size(self):
		from erpnext.controllers.item_variant import create_variant

		profile = frappe.get_doc("POS Profile", ensure_test_pos_profile())
		attribute = frappe.get_doc(
			{
				"doctype": "Item Attribute",
				"attribute_name": "_Test POS Serving",
				"item_attribute_values": [
					{"attribute_value": value, "abbr": value[0]} for value in ("Single", "Double")
				],
			}
		).insert()
		template = frappe.copy_doc(frappe.get_doc("Item", ensure_test_item()))
		template.item_code = template.item_name = "_Test POS Variant Coffee"
		template.barcodes = []
		template.has_variants = 1
		template.append("attributes", {"attribute": attribute.name})
		template.insert()
		for size in ("Single", "Double"):
			variant = create_variant(template.name, {attribute.name: size})
			variant.standard_rate = 100
			variant.insert()
		rule = frappe.get_doc(
			{
				"doctype": "Pricing Rule",
				"title": "_Test POS Variant Discount",
				"company": profile.company,
				"currency": profile.currency,
				"selling": 1,
				"apply_on": "Item Code",
				"items": [{"item_code": variant.name}],
				"price_or_product_discount": "Price",
				"rate_or_discount": "Discount Percentage",
				"discount_percentage": 40,
			}
		).insert()

		response = get_template_variants(template.name, pos_profile=profile.name)
		self.assertTrue(response["ok"], response)
		single, double = sorted(response["data"]["variants"], key=lambda row: row["rate"], reverse=True)
		self.assertEqual(single["rate"], 100)
		self.assertFalse(single["pricing_rule"])
		self.assertEqual(double["item_code"], variant.item_code)
		self.assertEqual((double["price_list_rate"], double["rate"]), (100, 60))
		self.assertIn(rule.name, double["pricing_rule"]["pricing_rules"])

	def test_catalogue_describes_eligible_product_discount(self):
		profile_name = ensure_test_pos_profile()
		profile = frappe.get_doc("POS Profile", profile_name)
		item_code = ensure_test_item()
		rule = frappe.get_doc(
			{
				"doctype": "Pricing Rule",
				"title": "_Test VunaPOS Catalogue Free Item",
				"company": profile.company,
				"apply_on": "Item Code",
				"items": [{"item_code": item_code}],
				"selling": 1,
				"currency": profile.currency,
				"price_or_product_discount": "Product",
				"same_item": 1,
				"free_qty": 1,
				"rate_or_discount": "Discount Percentage",
				"priority": 1,
			}
		).insert(ignore_permissions=True)
		self.addCleanup(lambda: frappe.delete_doc("Pricing Rule", rule.name, force=True))

		response = search_items(query=item_code, pos_profile=profile_name)

		self.assertTrue(response["ok"], response)
		item = next(row for row in response["data"] if row["item_code"] == item_code)
		self.assertEqual(item["pricing_rule"]["kind"], "product")
		self.assertEqual(item["pricing_rule"]["free_items"][0]["item_code"], item_code)
		self.assertEqual(item["pricing_rule"]["free_items"][0]["qty"], 1)

	def test_catalogue_uses_item_sales_uom_and_conversion(self):
		profile_name = ensure_test_pos_profile()
		item_code = ensure_test_sales_uom_item()

		response = search_items(query=item_code, pos_profile=profile_name)

		self.assertTrue(response["ok"], response)
		item = next(row for row in response["data"] if row["item_code"] == item_code)
		self.assertEqual(item["uom"], "Box")
		self.assertEqual(item["sales_uom"], "Box")
		self.assertEqual(item["conversion_factor"], 18)

	def test_catalogue_applies_customer_pricing_rule_for_sales_uom(self):
		profile_name = ensure_test_pos_profile()
		profile = frappe.get_doc("POS Profile", profile_name)
		customer = ensure_test_customer()
		item_code = ensure_test_sales_uom_item("_Test Vuna Customer Sales UOM Item")
		rule = frappe.get_doc(
			{
				"doctype": "Pricing Rule",
				"title": "_Test VunaPOS Customer UOM Rate",
				"company": profile.company,
				"apply_on": "Item Code",
				"items": [{"item_code": item_code, "uom": "Box"}],
				"selling": 1,
				"applicable_for": "Customer",
				"customer": customer,
				"currency": profile.currency,
				"price_or_product_discount": "Price",
				"rate_or_discount": "Rate",
				"rate": 77,
				"priority": 20,
			}
		).insert(ignore_permissions=True)
		self.addCleanup(lambda: frappe.delete_doc("Pricing Rule", rule.name, force=True))

		response = search_items(query=item_code, pos_profile=profile_name, customer=customer)

		self.assertTrue(response["ok"], response)
		item = next(row for row in response["data"] if row["item_code"] == item_code)
		self.assertEqual(item["rate"], 77)
		self.assertEqual(item["pricing_rule"]["pricing_rules"], [rule.name])

	def test_catalogue_evaluates_dynamic_pricing_rule_condition(self):
		profile_name = ensure_test_pos_profile()
		profile = frappe.get_doc("POS Profile", profile_name)
		customer = ensure_test_customer()
		item_code = ensure_test_item()
		rule = frappe.get_doc(
			{
				"doctype": "Pricing Rule",
				"title": "_Test VunaPOS Dynamic Customer Discount",
				"company": profile.company,
				"apply_on": "Item Code",
				"items": [{"item_code": item_code}],
				"selling": 1,
				"currency": profile.currency,
				"price_or_product_discount": "Price",
				"rate_or_discount": "Discount Percentage",
				"discount_percentage": 15,
				"condition": f"customer == {customer!r}",
				"priority": 1,
			}
		).insert(ignore_permissions=True)
		self.addCleanup(lambda: frappe.delete_doc("Pricing Rule", rule.name, force=True))

		response = search_items(query=item_code, pos_profile=profile_name, customer=customer)

		self.assertTrue(response["ok"], response)
		item = next(row for row in response["data"] if row["item_code"] == item_code)
		self.assertEqual(item["rate"], 85)
		self.assertEqual(item["pricing_rule"]["discount_percentage"], 15)
