from unittest.mock import patch
from uuid import uuid4

import frappe
from frappe.tests import IntegrationTestCase
from frappe.utils import nowdate

from vunapos.api import stock
from vunapos.tests.helpers import (
	ensure_open_pos_opening_entry,
	ensure_test_pos_profile,
	ensure_test_restaurant,
	ensure_test_stock_item,
)


class TestPOSStockOperations(IntegrationTestCase):
	def setUp(self):
		frappe.set_user("Administrator")
		self.token = uuid4().hex[:8]
		base = frappe.get_doc("POS Profile", ensure_test_pos_profile())
		self.company = base.company
		self.target = self._warehouse("Target")
		self.source = self._warehouse("Source")
		self.transit = self._warehouse("Transit", transit=True)
		self.profile = frappe.copy_doc(base)
		self.profile.set("__newname", f"_Test Stock Till {self.token}")
		self.profile.warehouse = self.target
		self.profile.vunapos_allow_stock_requests = 1
		self.profile.vunapos_allow_end_transit = 1
		self.profile.set(
			"vunapos_workflow_configuration",
			[{"transaction_doctype": "Material Request", "apply_workflow": 1}],
		)
		for row in self.profile.applicable_for_users:
			row.default = 0
		self.profile.set("item_groups", [])
		self.profile.insert()
		self.opening = ensure_open_pos_opening_entry(self.profile.name)
		self.item = ensure_test_stock_item(f"_Test Request Item {self.token}")
		self.uom = frappe.get_cached_value("Item", self.item, "stock_uom")

	def tearDown(self):
		frappe.set_user("Administrator")

	def test_pos_repack_draft_and_submit(self):
		from erpnext.stock.doctype.stock_entry.stock_entry_utils import make_stock_entry

		self.profile.db_set("vunapos_allow_stock_entry_creation", 0)
		self.assertFalse(stock.stock_entry_form(self.profile.name)["ok"])
		self.profile.db_set("vunapos_allow_stock_entry_creation", 1)
		form = stock.stock_entry_form(self.profile.name)
		self.assertTrue(form["ok"], form)
		self.assertIn("Repack", form["data"]["types"])
		table = next(f for f in form["data"]["header"] if f["name"] == "items")
		self.assertEqual(table["type"], "Table")
		self.assertEqual(table["options"], "Stock Entry Detail")
		for field in form["data"]["row"]:
			native = frappe.get_meta("Stock Entry Detail").get_field(field["name"])
			self.assertEqual(field["in_list_view"], bool(native.in_list_view))
		self.assertIn("qty", [f["name"] for f in form["data"]["row"]])
		make_stock_entry(item_code=self.item, to_warehouse=self.target, qty=10, rate=100)
		output = ensure_test_stock_item(f"_Test Repacked {self.token}")
		args = (self.profile.name, "Repack", {}, [{"item_code": self.item, "qty": 3}])
		self.assertFalse(
			stock.create_repack(*args, {"item_code": output, "qty": 1, "t_warehouse": self.source})["ok"]
		)
		# Model the new-document defaults Frappe supplies for a single-warehouse
		# cashier. In particular, these defaults are reapplied to missing links on insert.
		templates = {dt: frappe.new_doc(dt, as_dict=True) for dt in ("Stock Entry", "Stock Entry Detail")}
		templates["Stock Entry"].update(from_warehouse=self.target, to_warehouse=self.target)
		templates["Stock Entry Detail"].update(s_warehouse=self.target, t_warehouse=self.target)
		with patch.dict(frappe.local.new_doc_templates, templates):
			r = stock.create_repack(*args, {"item_code": output, "qty": 1})
		self.assertTrue(r["ok"], r)
		name, modified = r["data"]["name"], r["data"]["modified"]
		draft = frappe.get_doc("Stock Entry", name)
		self.assertFalse(draft.from_warehouse or draft.to_warehouse)
		self.assertEqual(
			[(row.s_warehouse or None, row.t_warehouse or None, row.is_finished_item) for row in draft.items],
			[(self.target, None, 0), (None, self.target, 1)],
		)
		rows = stock.pos_stock_entries(self.profile.name)
		self.assertTrue(rows["ok"], rows)
		self.assertIn(name, [row.name for row in rows["data"]])
		details = stock.pos_stock_entry_details(self.profile.name, name)
		self.assertTrue(details["ok"], details)
		self.assertCountEqual([row["item_code"] for row in details["data"]["items"]], [self.item, output])
		self.assertEqual(r["data"]["docstatus"], 0)
		self.assertFalse(frappe.db.exists("Stock Ledger Entry", {"voucher_no": name}))
		self.assertFalse(stock.submit_repack(self.profile.name, name, "stale")["ok"])
		definition = frappe._dict(
			name="Approval",
			workflow_state_field="stock_entry_type",
			states=[frappe._dict(state="Pending", doc_status=0)],
			transitions=[
				frappe.get_doc(
					{
						"doctype": "Workflow Transition",
						"state": "Repack",
						"action": "Send for approval",
						"next_state": "Pending",
						"allowed": "System Manager",
						"allow_self_approval": 1,
					}
				)
			],
		)
		with (
			patch("vunapos.services.stock_entry_creation.get_workflow_name", return_value="Approval"),
			patch("vunapos.services.stock_entry_creation.get_workflow", return_value=definition),
			patch("vunapos.services.stock_entry_creation.apply_workflow") as advance,
		):
			self.assertFalse(stock.submit_repack(self.profile.name, name, modified)["ok"])
			options = stock.pos_stock_entry_details(self.profile.name, name)["data"]["workflow"]["actions"]
			self.assertEqual(
				options,
				[{"action": "Send for approval", "next_state": "Pending", "next_docstatus": 0}],
			)
			self.assertFalse(
				stock.stock_entry_workflow_action(self.profile.name, name, "Submit", modified)["ok"]
			)
			self.assertFalse(
				stock.stock_entry_workflow_action(self.profile.name, name, "Send for approval", "stale")["ok"]
			)
			advance.assert_not_called()
			self.assertTrue(
				stock.stock_entry_workflow_action(self.profile.name, name, "Send for approval", modified)[
					"ok"
				]
			)
			advance.assert_called_once()
		for _attempt in range(2):
			response = stock.submit_repack(self.profile.name, name, modified)
			self.assertTrue(response["ok"], response)
		self.assertNotIn(name, [row.name for row in stock.pos_stock_entries(self.profile.name)["data"]])
		self.assertIn(
			name, [row.name for row in stock.pos_stock_entries(self.profile.name, docstatus=1)["data"]]
		)
		self.assertCountEqual(
			frappe.get_all(
				"Stock Ledger Entry",
				filters={"voucher_no": name},
				fields=["item_code", "actual_qty", "warehouse"],
				as_list=True,
			),
			[(self.item, -3, self.target), (output, 1, self.target)],
		)

	def test_edit_pos_issue_updates_same_draft_only(self):
		self.profile.db_set("vunapos_allow_stock_entry_creation", 1)
		args = (
			"Material Issue",
			self.target,
			"",
			[{"item_code": self.item, "qty": 2}],
			[],
			{"remarks": "New"},
		)
		created = stock.create_stock_entry(self.profile.name, *args)
		self.assertTrue(created["ok"], created)
		name = created["data"]["name"]
		original = frappe.get_doc("Stock Entry", name)
		editor = stock.pos_stock_entry_details(self.profile.name, name)["data"]["editor"]
		self.assertEqual(editor["inputs"][0]["name"], self.item)
		args[3][0]["qty"] = 5
		with (
			patch("vunapos.services.stock_entry_creation.get_workflow_name", return_value="Review"),
			patch(
				"vunapos.services.stock_entry_creation.get_workflow",
				return_value=frappe._dict(
					workflow_state_field="stock_entry_type",
					states=[frappe._dict(state="Material Issue", allow_edit="Not an assigned role")],
				),
			),
		):
			self.assertFalse(
				stock.update_stock_entry(self.profile.name, name, editor["modified"], *args)["ok"]
			)
		updated = stock.update_stock_entry(self.profile.name, name, editor["modified"], *args)
		self.assertTrue(updated["ok"], updated)
		self.assertFalse(stock.update_stock_entry(self.profile.name, name, editor["modified"], *args)["ok"])
		doc = frappe.get_doc("Stock Entry", name)
		self.assertEqual((doc.docstatus, doc.items[0].qty, doc.items[0].name), (0, 5, original.items[0].name))
		self.assertFalse(frappe.db.exists("Stock Ledger Entry", {"voucher_no": name}))

	def test_tracked_pos_stock_entries(self):
		from vunapos.tests.helpers import ensure_test_batch_item

		self.profile.db_set("vunapos_allow_stock_entry_creation", 1)

		def tracked(suffix, serial=False):
			item = ensure_test_batch_item(f"POS-{self.token}-{suffix}", has_serial_no=int(serial))
			batch = frappe.get_doc(
				{"doctype": "Batch", "batch_id": f"B-{self.token}-{suffix}", "item": item}
			).insert()
			return {"item_code": item, "qty": 1, "tracking": [{"batch_no": batch.name, "qty": 1}]}

		def assert_conversion_draft(name, inputs, outputs, source, target):
			doc = frappe.get_doc("Stock Entry", name)
			expected = [(r["item_code"], source, None, 0) for r in inputs]
			expected.extend((r["item_code"], None, target, 1) for r in outputs)
			self.assertEqual(
				[
					(r.item_code, r.s_warehouse or None, r.t_warehouse or None, r.is_finished_item)
					for r in doc.items
				],
				expected,
			)
			for r in doc.items:
				self.assertFalse(r.secondary_item_type or r.valuation_type)
				self.assertEqual(
					frappe.db.get_value(
						"Serial and Batch Bundle", r.serial_and_batch_bundle, "type_of_transaction"
					),
					"Inward" if r.is_finished_item else "Outward",
				)

		row = tracked("input")
		item = row["item_code"]
		self.assertTrue(
			any(i.name == item for i in stock.stock_entry_items(self.profile.name, self.target, item)["data"])
		)
		for purpose, source, target, qty, outputs in [
			("Material Receipt", "", self.target, 8, []),
			("Material Issue", self.target, "", 1, []),
			("Material Transfer", self.target, self.source, 1, []),
			("Repack", self.target, self.target, 1, [tracked("repack")]),
			("Manufacture", self.target, self.target, 1, [tracked("manufacture")]),
		]:
			row["qty"] = row["tracking"][0]["qty"] = qty
			inputs = [{**row, **({"manual_rate": 10} if not source else {})}]
			args = (purpose, source, target, inputs, outputs, {})
			created = stock.create_stock_entry(self.profile.name, *args)
			self.assertTrue(created["ok"], (purpose, created))
			name = created["data"]["name"]
			if outputs:
				assert_conversion_draft(name, inputs, outputs, source, target)
			details = stock.pos_stock_entry_details(self.profile.name, name)["data"]
			self.assertEqual(details["purpose"], purpose)
			self.assertEqual(details["company"], self.profile.company)
			self.assertEqual(details["items"][0]["transfer_qty"], qty)
			if outputs:
				self.assertEqual([r["is_finished_item"] for r in details["items"]], [0, 1])
			editor = details["editor"]
			self.assertEqual(editor["inputs"][0]["tracking"][0]["batch_no"], row["tracking"][0]["batch_no"])
			bundle = frappe.db.get_value(
				"Stock Entry Detail", {"parent": name, "item_code": item}, "serial_and_batch_bundle"
			)
			self.assertFalse(frappe.db.exists("Stock Ledger Entry", {"voucher_no": name}))
			edited = stock.update_stock_entry(self.profile.name, name, editor["modified"], *args)
			self.assertTrue(edited["ok"], (purpose, edited))
			if outputs:
				assert_conversion_draft(name, inputs, outputs, source, target)
			self.assertEqual(
				bundle,
				frappe.db.get_value(
					"Stock Entry Detail", {"parent": name, "item_code": item}, "serial_and_batch_bundle"
				),
			)
			posted = stock.submit_stock_entry(self.profile.name, name, edited["data"]["modified"])
			self.assertTrue(posted["ok"], (purpose, posted))

	def test_manual_serial_transfer_keeps_identity(self):
		from vunapos.tests.helpers import ensure_test_batch_item

		self.profile.db_set("vunapos_allow_stock_entry_creation", 1)
		code = ensure_test_batch_item(f"POS-SN-{self.token}", has_serial_no=1)
		serial = f"SN-{self.token}"
		row = {
			"item_code": code,
			"qty": 1,
			"tracking": [{"qty": 1, "serial_no": serial, "batch_no": f"SNB-{self.token}"}],
		}
		receipt = stock.create_stock_entry(
			self.profile.name, "Material Receipt", "", self.target, [{**row, "manual_rate": 10}], [], {}
		)
		self.assertTrue(receipt["ok"], receipt)
		posted = stock.submit_stock_entry(
			self.profile.name, receipt["data"]["name"], receipt["data"]["modified"]
		)
		self.assertTrue(posted["ok"], posted)
		args = (self.profile.name, "Material Transfer", self.target, self.source, [row], [], {})
		del row["tracking"][0]["batch_no"]  # the outward picker only needs the serial identity
		row["qty"] = 2
		self.assertFalse(stock.create_stock_entry(*args)["ok"])
		row["qty"] = 1
		draft = stock.create_stock_entry(*args)
		self.assertTrue(draft["ok"], draft)
		posted = stock.submit_stock_entry(self.profile.name, draft["data"]["name"], draft["data"]["modified"])
		self.assertTrue(posted["ok"], posted)
		self.assertEqual(frappe.db.get_value("Serial No", serial, "warehouse"), self.source)

	def test_competing_batch_drafts_do_not_reallocate_at_submit(self):
		from erpnext.stock.doctype.stock_entry.stock_entry_utils import make_stock_entry

		from vunapos.tests.helpers import ensure_test_batch_item

		self.profile.db_set("vunapos_allow_stock_entry_creation", 1)
		code = ensure_test_batch_item(f"POS-RACE-{self.token}")
		uom = f"Carton-{self.token}"
		frappe.get_doc({"doctype": "UOM", "uom_name": uom}).insert()
		item = frappe.get_doc("Item", code)
		item.append("uoms", {"uom": uom, "conversion_factor": 24})
		item.save()
		batches = []
		for suffix in ("A", "B"):
			b = frappe.get_doc(
				{"doctype": "Batch", "item": code, "batch_id": f"R-{self.token}-{suffix}"}
			).insert()
			make_stock_entry(item_code=code, to_warehouse=self.target, qty=30, rate=10, batch_no=b.name)
			batches.append(b.name)
		row = {
			"item_code": code,
			"qty": 2,
			"uom": uom,
			"tracking": [{"qty": 30, "batch_no": batches[0]}, {"qty": 18, "batch_no": batches[1]}],
		}
		args = (self.profile.name, "Material Issue", self.target, "", [row], [], {})
		first, second = (stock.create_stock_entry(*args)["data"] for _ in range(2))
		self.assertTrue(stock.submit_stock_entry(self.profile.name, first["name"], first["modified"])["ok"])
		self.assertFalse(
			stock.submit_stock_entry(self.profile.name, second["name"], second["modified"])["ok"]
		)
		self.assertEqual(frappe.db.get_value("Stock Entry", second["name"], "docstatus"), 0)
		self.assertFalse(frappe.db.exists("Stock Ledger Entry", {"voucher_no": second["name"]}))

	def test_stock_selector_balances_use_the_selected_warehouse(self):
		from erpnext.stock.doctype.stock_entry.stock_entry_utils import make_stock_entry

		self.profile.db_set("vunapos_allow_stock_entry_creation", 1)
		frappe.db.set_value("Item", self.item, "image", "/files/stock-selector-test.png")
		make_stock_entry(item_code=self.item, to_warehouse=self.target, qty=20, rate=25)
		make_stock_entry(item_code=self.item, to_warehouse=self.source, qty=3, rate=10)
		for warehouse, qty in [(self.target, 20), (self.source, 3), (self.transit, 0)]:
			response = stock.stock_entry_items(self.profile.name, warehouse, self.item)
			self.assertTrue(response["ok"], response)
			row = response["data"][0]
			self.assertEqual(row["actual_qty"], qty)
			self.assertEqual(row["image"], "/files/stock-selector-test.png")
			self.assertEqual(row["stock_uom"], self.uom)

	def test_manual_stock_entry_layouts(self):
		from erpnext.stock.doctype.stock_entry.stock_entry_utils import make_stock_entry

		self.profile.db_set("vunapos_allow_stock_entry_creation", 1)
		make_stock_entry(item_code=self.item, to_warehouse=self.target, qty=20, rate=25)
		item = frappe.get_doc("Item", self.item)
		barcode = f"ENTRY-{self.token}"
		item.append("barcodes", {"barcode": barcode, "uom": self.uom})
		item.save()
		found = stock.stock_entry_items(self.profile.name, self.target, barcode)
		self.assertTrue(found["ok"], found)
		self.assertEqual(found["data"][0]["stock_uom"], self.uom)
		output = ensure_test_stock_item(f"_Test Output {self.token}")
		for purpose, source, target, outputs in [
			("Material Issue", self.target, "", []),
			("Material Receipt", "", self.target, []),
			("Material Transfer", self.target, self.source, []),
			("Manufacture", self.target, self.source, [{"item_code": output, "qty": 1}]),
		]:
			with self.subTest(purpose=purpose):
				row = {"item_code": self.item, "qty": 1}
				if purpose == "Material Receipt":
					row["manual_rate"] = 25
				response = stock.create_stock_entry(
					self.profile.name, purpose, source, target, [row], outputs, {}
				)
				self.assertTrue(response["ok"], response)
				doc = frappe.get_doc("Stock Entry", response["data"]["name"])
				self.assertEqual(doc.docstatus, 0)
				self.assertEqual(doc.items[0].s_warehouse or "", source)
				self.assertEqual(doc.items[-1].t_warehouse or "", target)
				posted = stock.submit_stock_entry(self.profile.name, doc.name, str(doc.modified))
				self.assertTrue(posted["ok"], posted)
		for purpose, source, target in [
			("Material Transfer", self.target, self.target),
			("Material Issue", self.source, ""),
			("Send to Subcontractor", self.target, self.source),
		]:
			self.assertFalse(
				stock.create_stock_entry(self.profile.name, purpose, source, target, [row], [], {})["ok"]
			)
		outputs = [
			{"item_code": code, "qty": 1, "manual_rate": rate}
			for code, rate in ((output, 20), (ensure_test_stock_item(f"_Test Byproduct {self.token}"), 5))
		]
		repack = stock.create_stock_entry(
			self.profile.name,
			"Repack",
			self.target,
			self.source,
			[{"item_code": self.item, "qty": 1}],
			outputs,
			{},
		)
		self.assertTrue(repack["ok"], repack)
		posted = stock.submit_stock_entry(
			self.profile.name, repack["data"]["name"], repack["data"]["modified"]
		)
		self.assertTrue(posted["ok"], posted)

	def test_request_barcode_resolves_item_and_barcode_uom_without_stock(self):
		item = frappe.get_doc("Item", self.item)
		item.sales_uom = "Box"
		item.append("uoms", {"uom": "Box", "conversion_factor": 24})
		barcode = f"REQUEST-{self.token}"
		item.append("barcodes", {"barcode": barcode, "uom": self.uom})
		item.save()
		self.profile.db_set("vunapos_allow_stock_entry_creation", 1)
		found = stock.stock_entry_items(self.profile.name, self.target, self.item)
		self.assertIn({"uom": "Box", "conversion_factor": 24}, found["data"][0]["uoms"])
		row = {"item_code": self.item, "qty": 2, "manual_rate": 240}

		def receipt(unit):
			return stock.create_stock_entry(
				self.profile.name, "Material Receipt", "", self.target, [{**row, "uom": unit}], [], {}
			)

		self.assertFalse(receipt("UNKNOWN")["ok"])
		draft = receipt("Box")
		self.assertTrue(draft["ok"], draft)
		part = frappe.get_doc("Stock Entry", draft["data"]["name"]).items[0]
		self.assertEqual(
			(part.uom, part.qty, part.transfer_qty, part.basic_rate, part.basic_amount),
			("Box", 2, 48, 10, 480),
		)
		request = self._request(qty=2, uom="Box")
		self.assertTrue(request["ok"], request)
		part = frappe.get_doc("Material Request", request["data"]["name"]).items[0]
		self.assertEqual((part.uom, part.qty, part.stock_qty), ("Box", 2, 48))
		response = stock.scan_request_item(self.profile.name, barcode)
		self.assertTrue(response["ok"], response)
		self.assertEqual(response["data"]["item"]["item_code"], self.item)
		self.assertEqual(response["data"]["uom"], self.uom)
		self.assertEqual(response["data"]["item"]["actual_qty"], 0)
		self.assertTrue(stock.scan_request_item(self.profile.name, self.item)["ok"])
		self.assertFalse(stock.scan_request_item(self.profile.name, "unknown-barcode")["ok"])

	def test_restaurant_profile_requests_and_receives_into_its_warehouse(self):
		# The shared fixture opened an unused retail shift. Start a fresh
		# restaurant shift rather than changing the till mode mid-shift.
		frappe.get_doc("POS Opening Entry", self.opening).cancel()
		restaurant = ensure_test_restaurant()
		self.profile.update(
			{
				"vunapos_pos_mode": "Restaurant",
				"vunapos_restaurant": restaurant,
				"vunapos_branch": f"{restaurant} Branch",
			}
		)
		self.profile.save()
		ensure_open_pos_opening_entry(self.profile.name)
		access = stock.capabilities(self.profile.name)["data"]
		self.assertTrue(access["can_request"] and access["can_receive"])
		entry = self._dispatch()
		request = entry.items[0].material_request
		self.assertTrue(stock.request_details(self.profile.name, request)["ok"])
		result = stock.end_transit(self.profile.name, entry.name, self._review(entry)["fingerprint"])
		self.assertTrue(result["ok"], result)
		self.assertEqual(self._qty(self.target), 3)

	def test_transfer_request_accepts_non_selling_non_purchase_stock(self):
		from vunapos.api.item import search_items

		item = frappe.get_doc("Item", self.item)
		item.is_sales_item = item.is_purchase_item = 0
		barcode = f"PACK-{self.token}"
		item.append("barcodes", {"barcode": barcode, "uom": self.uom})
		item.save()
		self.profile.append("item_groups", {"item_group": item.item_group})
		self.profile.save()
		found = stock.catalogue(self.profile.name, self.item)
		self.assertTrue(found["ok"], found)
		self.assertIn(self.item, [row["item_code"] for row in found["data"]])
		scan = stock.scan_request_item(self.profile.name, barcode)
		self.assertTrue(scan["ok"], scan)
		self.assertEqual(scan["data"]["item"]["item_code"], self.item)
		sale = search_items(query=self.item, pos_profile=self.profile.name)
		self.assertTrue(sale["ok"], sale)
		self.assertNotIn(self.item, [row["item_code"] for row in sale["data"]])
		request = self._request()
		self.assertTrue(request["ok"], request)
		self.assertEqual(frappe.db.get_value("Material Request", request["data"]["name"], "docstatus"), 1)

	def test_stock_catalogues_page_all_items_and_scan_beyond_first_page(self):
		self.profile.db_set("vunapos_allow_stock_entry_creation", 1)
		prefix = f"_Test Page {self.token}"
		group = frappe.db.get_value("Item", self.item, "item_group")
		codes = []
		for index in range(63):
			item = frappe.get_doc(
				{
					"doctype": "Item",
					"item_code": f"{prefix}-{index:03}",
					"item_name": prefix,
					"item_group": group,
					"stock_uom": self.uom,
					"is_stock_item": 1,
					"is_sales_item": 0,
				}
			)
			if index == 62:
				item.append("barcodes", {"barcode": f"PAGE-{self.token}", "uom": self.uom})
			item.insert()
			codes.append(item.name)
		for fetch in (
			lambda start, size: stock.catalogue(self.profile.name, prefix, start=start, page_length=size),
			lambda start, size: stock.stock_entry_items(
				self.profile.name, self.target, prefix, start=start, page_length=size
			),
		):
			first, second, end = (fetch(start, 60) for start in (0, 60, 63))
			for page in (first, second, end):
				self.assertTrue(page["ok"], page)
			self.assertEqual(len(first["data"]), 60)
			self.assertEqual(len(second["data"]), 3)
			self.assertEqual(end["data"], [])
			self.assertEqual([row["name"] for row in first["data"] + second["data"]], codes)
			self.assertEqual(len(fetch(-1, 10000)["data"]), 60)
		scan = stock.scan_request_item(self.profile.name, f"PAGE-{self.token}")
		self.assertTrue(scan["ok"], scan)
		self.assertEqual(scan["data"]["item"]["item_code"], codes[-1])
		self.assertEqual(
			stock.stock_entry_items(self.profile.name, self.target, f"PAGE-{self.token}")["data"][0]["name"],
			codes[-1],
		)
		self.assertEqual(
			stock.stock_entry_items(self.profile.name, self.target, f"PAGE-{self.token}", start=60)["data"],
			[],
		)

	def test_request_barcode_enforces_profile_and_item_restrictions(self):
		self.profile.db_set("vunapos_allow_stock_requests", 0)
		self.assertFalse(stock.scan_request_item(self.profile.name, self.item)["ok"])
		self.profile.db_set("vunapos_allow_stock_requests", 1)
		frappe.db.set_value("Item", self.item, "disabled", 1)
		self.assertFalse(stock.scan_request_item(self.profile.name, self.item)["ok"])
		frappe.db.set_value("Item", self.item, "disabled", 0)

	def test_profile_switches_hide_and_block_stock_operations_independently(self):
		self.profile.db_set("vunapos_allow_stock_requests", 0)
		access = stock.capabilities(self.profile.name)["data"]
		self.assertFalse(access["can_request"])
		self.assertTrue(access["can_receive"])
		self.assertFalse(self._request()["ok"])
		self.assertFalse(stock.catalogue(self.profile.name)["ok"])
		self.assertFalse(stock.held_requests(self.profile.name)["ok"])
		self.profile.db_set("vunapos_allow_end_transit", 0)
		self.assertFalse(stock.capabilities(self.profile.name)["data"]["can_receive"])
		self.assertFalse(stock.list_transit(self.profile.name)["ok"])
		self.assertFalse(stock.transit_details(self.profile.name, "missing")["ok"])
		self.assertFalse(stock.end_transit(self.profile.name, "missing", "x")["ok"])
		self.assertFalse(stock.list_requests(self.profile.name)["ok"])
		self.assertFalse(stock.request_details(self.profile.name, "missing")["ok"])

	def test_request_estimates_use_destination_valuation_on_search_scan_and_resume(self):
		from erpnext.stock.doctype.stock_entry.stock_entry_utils import make_stock_entry

		make_stock_entry(item_code=self.item, to_warehouse=self.target, qty=10, rate=25)
		make_stock_entry(item_code=self.item, to_warehouse=self.source, qty=10, rate=80)
		rows = stock.catalogue(self.profile.name, self.item)["data"]
		self.assertEqual(rows[0]["valuation_rate"], 25)
		self.assertEqual(
			stock.scan_request_item(self.profile.name, self.item)["data"]["item"]["valuation_rate"], 25
		)
		held = stock.create_request(
			self.profile.name,
			[{"item_code": self.item, "qty": 2, "uom": self.uom}],
			nowdate(),
			str(uuid4()),
			hold=True,
		)
		self.assertTrue(held["ok"], held)
		recovered = stock.held_request(self.profile.name, held["data"]["name"])
		self.assertEqual(recovered["data"]["lines"][0]["item"]["valuation_rate"], 25)

	def test_request_history_is_warehouse_scoped_and_includes_held_drafts(self):
		name = stock.create_request(
			self.profile.name,
			[{"item_code": self.item, "qty": 2, "uom": self.uom}],
			nowdate(),
			"history",
			hold=True,
		)["data"]["name"]
		listing = stock.list_requests(self.profile.name)
		self.assertTrue(listing["ok"], listing)
		self.assertIn(name, [row.name for row in listing["data"]])
		details = stock.request_details(self.profile.name, name)
		self.assertTrue(details["ok"], details)
		self.assertEqual(details["data"]["items"][0]["qty"], 2)
		self.assertTrue(details["data"]["result"]["is_held"])
		self.assertEqual(stock.list_requests(self.profile.name, query="no-match")["data"], [])
		self.profile.db_set("warehouse", self.source)
		self.assertEqual(stock.list_requests(self.profile.name)["data"], [])
		self.assertFalse(stock.request_details(self.profile.name, name)["ok"])

	def _ordinary_request_draft(self):
		result = stock.create_request(
			self.profile.name,
			[{"item_code": self.item, "qty": 3, "uom": self.uom}],
			nowdate(),
			str(uuid4()),
			hold=True,
		)
		self.assertTrue(result["ok"], result)
		doc = frappe.get_doc("Material Request", result["data"]["name"])
		doc.vunapos_stock_request_held = 0
		doc.save()
		return doc

	def test_ordinary_request_draft_can_be_recovered_edited_and_submitted_without_duplication(self):
		doc = self._ordinary_request_draft()
		state = stock.request_details(self.profile.name, doc.name)
		self.assertTrue(state["ok"], state)
		self.assertTrue(state["data"]["can_edit"])
		self.assertTrue(state["data"]["can_submit"])
		recovered = stock.request_draft(self.profile.name, doc.name)
		self.assertTrue(recovered["ok"], recovered)
		self.assertEqual(recovered["data"]["name"], doc.name)
		self.assertEqual(recovered["data"]["lines"][0]["item"]["item_code"], self.item)
		response = stock.create_request(
			self.profile.name,
			[{"item_code": self.item, "qty": 7, "uom": self.uom}],
			nowdate(),
			"edit-existing",
			draft_name=doc.name,
			draft_modified=recovered["data"]["modified"],
		)
		self.assertTrue(response["ok"], response)
		self.assertEqual(response["data"]["name"], doc.name)
		self.assertEqual(response["data"]["docstatus"], 1)
		doc.reload()
		self.assertEqual(doc.items[0].qty, 7)
		self.assertEqual(self._qty(self.target), 0)
		self.assertFalse(stock.request_draft(self.profile.name, doc.name)["ok"])

	def test_ordinary_request_draft_submit_is_explicit_stale_safe_and_retryable(self):
		doc = self._ordinary_request_draft()
		old_modified = str(doc.modified)
		doc.terms = "Changed by another terminal"
		doc.save()
		self.assertFalse(stock.submit_request(self.profile.name, doc.name, old_modified)["ok"])
		response = stock.submit_request(self.profile.name, doc.name, str(doc.modified))
		self.assertTrue(response["ok"], response)
		self.assertEqual(response["data"]["docstatus"], 1)
		retry = stock.submit_request(self.profile.name, doc.name, old_modified)
		self.assertTrue(retry["ok"], retry)
		self.assertEqual(retry["data"]["name"], doc.name)

	def test_ordinary_request_draft_edit_rejects_stale_changes_and_foreign_scope(self):
		doc = self._ordinary_request_draft()
		modified = str(doc.modified)
		doc.terms = "Changed in Desk"
		doc.save()
		result = stock.create_request(
			self.profile.name,
			[{"item_code": self.item, "qty": 9}],
			nowdate(),
			"stale-edit",
			draft_name=doc.name,
			draft_modified=modified,
		)
		self.assertFalse(result["ok"], result)
		doc.reload()
		self.assertNotEqual(doc.items[0].qty, 9)
		self.profile.db_set("warehouse", self.source)
		self.assertFalse(stock.request_draft(self.profile.name, doc.name)["ok"])
		self.assertFalse(stock.submit_request(self.profile.name, doc.name, str(doc.modified))["ok"])

	def test_ordinary_request_recovery_rejects_desk_origins_and_mixed_warehouses(self):
		doc = self._ordinary_request_draft()
		desk = frappe.copy_doc(doc)
		desk.vunapos_stock_request_key = None
		desk.vunapos_stock_request_fingerprint = None
		desk.vunapos_created_in_pos = 0
		desk.vunapos_pos_profile = None
		desk.insert()
		self.assertFalse(stock.request_details(self.profile.name, desk.name)["data"]["can_edit"])
		self.assertFalse(stock.request_draft(self.profile.name, desk.name)["ok"])
		self.assertFalse(stock.submit_request(self.profile.name, desk.name, str(desk.modified))["ok"])
		doc.append(
			"items",
			{
				"item_code": self.item,
				"qty": 1,
				"warehouse": self.source,
				"schedule_date": frappe.utils.getdate(nowdate()),
			},
		)
		doc.save()
		self.assertFalse(stock.request_details(self.profile.name, doc.name)["data"]["can_edit"])
		self.assertFalse(stock.request_draft(self.profile.name, doc.name)["ok"])
		self.assertFalse(stock.submit_request(self.profile.name, doc.name, str(doc.modified))["ok"])

	def test_workflow_request_recovery_respects_state_edit_rules_and_never_direct_submits(self):
		doc = self._ordinary_request_draft()
		workflow = frappe._dict(
			name="MR approval",
			workflow_state_field="status",
			states=[frappe._dict(state="Draft", allow_edit="System Manager")],
			transitions=[],
		)
		with (
			patch("vunapos.services.stock_service.get_workflow_name", return_value=workflow.name),
			patch("vunapos.services.stock_service.get_workflow", return_value=workflow),
			patch("vunapos.services.stock_service.apply_workflow") as advance,
		):
			state = stock.request_details(self.profile.name, doc.name)
			self.assertTrue(state["ok"], state)
			self.assertTrue(state["data"]["can_edit"])
			self.assertFalse(state["data"]["can_submit"])
			self.assertTrue(stock.request_draft(self.profile.name, doc.name)["ok"])
			self.assertFalse(stock.submit_request(self.profile.name, doc.name, str(doc.modified))["ok"])
			response = stock.create_request(
				self.profile.name,
				[{"item_code": self.item, "qty": 4}],
				nowdate(),
				"workflow-edit",
				draft_name=doc.name,
				draft_modified=str(doc.modified),
			)
			self.assertTrue(response["ok"], response)
			self.assertEqual(response["data"]["docstatus"], 0)
			advance.assert_not_called()
			workflow.states[0].allow_edit = "_Unassigned Workflow Role"
			self.assertFalse(stock.request_details(self.profile.name, doc.name)["data"]["can_edit"])
			self.assertFalse(stock.request_draft(self.profile.name, doc.name)["ok"])
			doc.reload()
			self.assertFalse(
				stock.create_request(
					self.profile.name,
					[{"item_code": self.item, "qty": 5}],
					nowdate(),
					"locked-edit",
					draft_name=doc.name,
					draft_modified=str(doc.modified),
				)["ok"]
			)

	def test_existing_request_can_be_saved_without_create_or_submit_permission(self):
		doc = self._ordinary_request_draft()
		original = frappe.permissions.has_permission

		def permission(doctype, ptype="read", *args, **kwargs):
			return (
				False
				if doctype == "Material Request" and ptype in ("create", "submit")
				else original(doctype, ptype, *args, **kwargs)
			)

		with (
			patch("frappe.has_permission", side_effect=permission),
			patch("frappe.permissions.has_permission", side_effect=permission),
		):
			recovered = stock.request_draft(self.profile.name, doc.name)
			self.assertTrue(recovered["ok"], recovered)
			self.assertFalse(recovered["data"]["submitAllowed"])
			self.assertTrue(stock.catalogue(self.profile.name)["ok"])
			modified = recovered["data"]["modified"]
			for _ in range(2):
				response = stock.create_request(
					self.profile.name,
					[{"item_code": self.item, "qty": 4}],
					nowdate(),
					"edit-only",
					draft_name=doc.name,
					draft_modified=modified,
				)
				self.assertTrue(response["ok"], response)
				self.assertEqual(response["data"]["docstatus"], 0)
				self.assertEqual(response["data"]["name"], doc.name)
			self.assertFalse(self._request()["ok"])
		doc.reload()
		self.assertEqual(doc.items[0].qty, 4)

	def test_request_draft_recovery_enforces_write_and_submit_permissions(self):
		doc = self._ordinary_request_draft()
		original = frappe.permissions.has_permission
		denied = "write"

		def permission(doctype, ptype="read", *args, **kwargs):
			return (
				False
				if doctype == "Material Request" and ptype == denied
				else original(doctype, ptype, *args, **kwargs)
			)

		with patch("frappe.permissions.has_permission", side_effect=permission):
			self.assertFalse(stock.request_draft(self.profile.name, doc.name)["ok"])
			self.assertFalse(stock.submit_request(self.profile.name, doc.name, str(doc.modified))["ok"])
			denied = "submit"
			self.assertTrue(stock.request_draft(self.profile.name, doc.name)["ok"])
			self.assertFalse(stock.request_details(self.profile.name, doc.name)["data"]["can_submit"])
			self.assertFalse(stock.submit_request(self.profile.name, doc.name, str(doc.modified))["ok"])

	def test_request_history_remains_available_to_receivers_without_request_creation(self):
		name = self._request()["data"]["name"]
		self.profile.db_set("vunapos_allow_stock_requests", 0)
		self.assertTrue(stock.capabilities(self.profile.name)["data"]["can_view_requests"])
		self.assertTrue(stock.list_requests(self.profile.name)["ok"])
		self.assertTrue(stock.request_details(self.profile.name, name)["ok"])

	def test_request_history_includes_desk_requests_but_only_shows_own_warehouse_items(self):
		doc = frappe.get_doc(
			{
				"doctype": "Material Request",
				"material_request_type": "Material Transfer",
				"company": self.company,
				"schedule_date": nowdate(),
				"items": [
					{"item_code": self.item, "qty": 2, "warehouse": self.target, "schedule_date": nowdate()},
					{"item_code": self.item, "qty": 7, "warehouse": self.source, "schedule_date": nowdate()},
				],
			}
		).insert()
		listing = stock.list_requests(self.profile.name)
		self.assertTrue(listing["ok"], listing)
		self.assertIn(doc.name, [row.name for row in listing["data"]])
		details = stock.request_details(self.profile.name, doc.name)["data"]
		self.assertTrue(details["has_other_warehouses"])
		self.assertEqual(len(details["items"]), 1)
		self.assertEqual(details["items"][0]["qty"], 2)

	def test_profile_workflow_option_does_not_bypass_native_approval(self):
		self.profile.set("vunapos_workflow_configuration", [])
		self.profile.save()
		with (
			patch("vunapos.services.stock_service.get_workflow_name", return_value="Approval required"),
			patch(
				"vunapos.services.stock_service.get_workflow",
				return_value=frappe._dict(
					name="Approval required", workflow_state_field="status", transitions=[]
				),
			),
		):
			self.assertEqual(
				stock.capabilities(self.profile.name)["data"]["request_workflow"], "Approval required"
			)
			response = self._request()
			self.assertTrue(response["ok"], response)
			self.assertEqual(response["data"]["docstatus"], 0)
			self.assertEqual(response["data"]["workflow"]["actions"], [])
			self.assertFalse(
				stock.request_workflow_action(
					self.profile.name, response["data"]["name"], "Approve", response["data"]["modified"]
				)["ok"]
			)

	def test_save_only_request_stays_draft_until_explicit_submission(self):
		items = [{"item_code": self.item, "qty": 2, "uom": self.uom}]
		saved = stock.create_request(self.profile.name, items, nowdate(), "save-only", save_only=True)
		self.assertTrue(saved["ok"], saved)
		self.assertEqual(saved["data"]["docstatus"], 0)
		self.assertFalse(saved["data"]["is_held"])
		name = saved["data"]["name"]
		items[0]["qty"] = 4
		args = dict(draft_name=name, draft_modified=saved["data"]["modified"], save_only=True)
		updated = stock.create_request(self.profile.name, items, nowdate(), "save-edit", **args)
		self.assertTrue(updated["ok"], updated)
		self.assertEqual(updated["data"]["docstatus"], 0)
		self.assertFalse(updated["data"]["is_held"])
		self.assertEqual(frappe.get_doc("Material Request", name).items[0].qty, 4)
		retry = stock.create_request(self.profile.name, items, nowdate(), "save-edit", **args)
		self.assertTrue(retry["ok"], retry)
		self.assertEqual(retry["data"]["name"], name)
		submitted = stock.submit_request(self.profile.name, name, updated["data"]["modified"])
		self.assertTrue(submitted["ok"], submitted)
		self.assertEqual(submitted["data"]["docstatus"], 1)

	def test_hold_resume_and_submit_same_request(self):
		items = [{"item_code": self.item, "qty": 2, "uom": self.uom}]
		held = stock.create_request(
			self.profile.name, items, nowdate(), "hold-key", "For tomorrow", hold=True
		)
		self.assertTrue(held["ok"], held)
		name = held["data"]["name"]
		self.assertEqual(held["data"]["docstatus"], 0)
		self.assertTrue(held["data"]["is_held"])
		retry = stock.create_request(
			self.profile.name, items, nowdate(), "hold-key", "For tomorrow", hold=True
		)
		self.assertEqual(retry["data"]["name"], name)
		self.assertIn(name, [row.name for row in stock.held_requests(self.profile.name)["data"]])
		draft = stock.held_request(self.profile.name, name)["data"]
		self.assertEqual(draft["notes"], "For tomorrow")
		items[0]["qty"] = 4
		response = stock.create_request(
			self.profile.name,
			items,
			nowdate(),
			"resume",
			"Updated",
			draft_name=name,
			draft_modified=draft["modified"],
		)
		self.assertTrue(response["ok"], response)
		self.assertEqual(response["data"]["name"], name)
		self.assertEqual(response["data"]["docstatus"], 1)
		self.assertFalse(response["data"]["is_held"])
		self.assertEqual(frappe.get_doc("Material Request", name).items[0].qty, 4)
		self.assertEqual(stock.held_requests(self.profile.name)["data"], [])
		retry = stock.create_request(
			self.profile.name,
			items,
			nowdate(),
			"resume",
			"Updated",
			draft_name=name,
			draft_modified=draft["modified"],
		)
		self.assertTrue(retry["ok"], retry)
		self.assertEqual(retry["data"]["name"], name)

	def test_held_request_rejects_stale_edits_and_other_users(self):
		items = [{"item_code": self.item, "qty": 2, "uom": self.uom}]
		name = stock.create_request(self.profile.name, items, nowdate(), "held", hold=True)["data"]["name"]
		response = stock.create_request(
			self.profile.name, items, nowdate(), "held-edit", draft_name=name, draft_modified="stale"
		)
		self.assertFalse(response["ok"])
		frappe.db.set_value("Material Request", name, "owner", "Guest")
		self.assertFalse(stock.held_request(self.profile.name, name)["ok"])
		self.assertFalse(
			stock.create_request(self.profile.name, items, nowdate(), "held-edit", draft_name=name)["ok"]
		)

	def _warehouse(self, label, transit=False):
		if transit and not frappe.db.exists("Warehouse Type", "Transit"):
			frappe.get_doc({"doctype": "Warehouse Type", "name": "Transit"}).insert()
		return (
			frappe.get_doc(
				{
					"doctype": "Warehouse",
					"warehouse_name": f"_Test {label} {self.token}",
					"company": self.company,
					"warehouse_type": "Transit" if transit else None,
				}
			)
			.insert()
			.name
		)

	def _request(self, qty=3, key=None, **changes):
		return stock.create_request(
			self.profile.name,
			[{"item_code": self.item, "qty": qty, "uom": self.uom, **changes}],
			nowdate(),
			key or str(uuid4()),
		)

	def _dispatch(self, qty=3, extra=None):
		from erpnext.stock.doctype.stock_entry.stock_entry_utils import make_stock_entry

		response = self._request(qty)
		self.assertTrue(response["ok"], response)
		request = frappe.get_doc("Material Request", response["data"]["name"])
		make_stock_entry(item_code=self.item, to_warehouse=self.source, qty=qty + 5, rate=100)
		rows = [
			{
				"item_code": self.item,
				"qty": qty,
				"s_warehouse": self.source,
				"t_warehouse": self.transit,
				"material_request": request.name,
				"material_request_item": request.items[0].name,
			}
		]
		if extra:
			rows.append(extra)
		entry = frappe.get_doc(
			{
				"doctype": "Stock Entry",
				"stock_entry_type": "Material Transfer",
				"purpose": "Material Transfer",
				"add_to_transit": 1,
				"company": self.company,
				"from_warehouse": self.source,
				"to_warehouse": self.transit,
				"items": rows,
			}
		)
		entry.insert()
		entry.submit()
		return entry

	def _review(self, entry):
		response = stock.transit_details(self.profile.name, entry.name)
		self.assertTrue(response["ok"], response)
		return response["data"]

	def _draft_receipt(self, entry):
		from erpnext.stock.doctype.stock_entry.stock_entry import make_stock_in_entry

		doc = make_stock_in_entry(entry.name)
		doc.insert()
		return doc

	def _inspection_receipt(self):
		entry = self._dispatch()
		draft = self._draft_receipt(entry)
		draft.inspection_required = 1
		draft.save()
		return entry, draft

	def _inspection(self, draft, status="Accepted"):
		return frappe.get_doc(
			{
				"doctype": "Quality Inspection",
				"inspection_type": "Outgoing",
				"reference_type": "Stock Entry",
				"reference_name": draft.name,
				"child_row_reference": draft.items[0].name,
				"item_code": self.item,
				"inspected_by": frappe.session.user,
				"sample_size": 1,
				"status": status,
			}
		).insert()

	def test_inspection_required_receipt_is_saved_as_draft_without_moving_stock(self):
		from erpnext.stock.doctype.stock_entry.stock_entry import make_stock_in_entry

		from vunapos.services.stock_service import _save

		entry = self._dispatch()
		draft = make_stock_in_entry(entry.name)
		draft.inspection_required = 1
		result = _save(draft)
		self.assertEqual(result["docstatus"], 0)
		self.assertTrue(result["inspection_required"])
		self.assertEqual(self._qty(self.target), 0)
		self.assertFalse(frappe.db.exists("Quality Inspection", {"reference_name": result["name"]}))

	def test_receipt_inspection_context_is_row_specific_and_submission_waits_for_approval(self):
		frappe.db.set_single_value("Stock Settings", "action_if_quality_inspection_is_not_submitted", "Stop")
		frappe.db.set_single_value("Stock Settings", "action_if_quality_inspection_is_rejected", "Stop")
		entry, draft = self._inspection_receipt()
		details = stock.receipt_details(self.profile.name, entry.name, draft.name)
		self.assertTrue(details["ok"], details)
		self.assertFalse(details["data"]["can_submit"])
		self.assertTrue(details["data"]["inspection_messages"])
		row = details["data"]["items"][0]
		self.assertTrue(row["inspection"]["create_url"])
		context = stock.inspection_context(self.profile.name, entry.name, draft.name, row["name"])
		self.assertTrue(context["ok"], context)
		self.assertEqual(context["data"]["defaults"]["child_row_reference"], draft.items[0].name)
		self.assertNotIn("status", context["data"]["defaults"])
		self.assertFalse(
			stock.complete_receipt(self.profile.name, entry.name, draft.name, details["data"]["review"])["ok"]
		)
		qi = self._inspection(draft)
		pending = stock.receipt_details(self.profile.name, entry.name, draft.name)["data"]
		self.assertFalse(pending["can_submit"])
		self.assertEqual(pending["items"][0]["inspection"]["name"], qi.name)
		self.assertIsNone(pending["items"][0]["inspection"]["create_url"])
		qi.submit()
		ready = stock.receipt_details(self.profile.name, entry.name, draft.name)["data"]
		self.assertTrue(ready["can_submit"])
		self.assertEqual(ready["inspection_messages"], [])
		response = stock.complete_receipt(self.profile.name, entry.name, draft.name, ready["review"])
		self.assertTrue(response["ok"], response)
		self.assertEqual(self._qty(self.target), 3)

	def test_rejected_inspection_respects_stock_settings_stop_and_warn_policies(self):
		frappe.db.set_single_value("Stock Settings", "action_if_quality_inspection_is_not_submitted", "Stop")
		frappe.db.set_single_value("Stock Settings", "action_if_quality_inspection_is_rejected", "Stop")
		entry, draft = self._inspection_receipt()
		qi = self._inspection(draft, status="Rejected")
		qi.submit()
		details = stock.receipt_details(self.profile.name, entry.name, draft.name)["data"]
		self.assertFalse(details["can_submit"])
		self.assertFalse(
			stock.complete_receipt(self.profile.name, entry.name, draft.name, details["review"])["ok"]
		)
		frappe.db.set_single_value("Stock Settings", "action_if_quality_inspection_is_rejected", "Warn")
		ready = stock.receipt_details(self.profile.name, entry.name, draft.name)["data"]
		self.assertTrue(ready["can_submit"])
		response = stock.complete_receipt(self.profile.name, entry.name, draft.name, ready["review"])
		self.assertTrue(response["ok"], response)

	def test_inspection_creation_requires_permission_and_valid_receipt_row(self):
		entry, draft = self._inspection_receipt()
		self.assertFalse(
			stock.inspection_context(self.profile.name, entry.name, draft.name, "another-row")["ok"]
		)
		original = frappe.has_permission

		def permission(doctype, ptype="read", *args, **kwargs):
			return False if doctype == "Quality Inspection" else original(doctype, ptype, *args, **kwargs)

		with patch("frappe.has_permission", side_effect=permission):
			details = stock.receipt_details(self.profile.name, entry.name, draft.name)["data"]
			self.assertIsNone(details["items"][0]["inspection"]["create_url"])
			self.assertFalse(
				stock.inspection_context(self.profile.name, entry.name, draft.name, draft.items[0].name)["ok"]
			)

	def _pos_inspection(self, entry, draft, payload=None):
		args = (self.profile.name, entry.name, draft.name, draft.items[0].name)
		return stock.inspection_details(*args) if payload is None else stock.save_inspection(*args, payload)

	def test_pos_inspection_can_be_created_submitted_and_receipt_completed_without_desk(self):
		frappe.db.set_single_value("Stock Settings", "action_if_quality_inspection_is_not_submitted", "Stop")
		entry, draft = self._inspection_receipt()
		opened = self._pos_inspection(entry, draft)
		self.assertTrue(opened["ok"], opened)
		self.assertIsNone(opened["data"]["name"])
		self.assertEqual(opened["data"]["status"], "Rejected")
		self.assertFalse(frappe.db.exists("Quality Inspection", {"reference_name": draft.name}))
		payload = {"sample_size": 1, "remarks": "Checked packaging", "status": "Accepted", "readings": []}
		saved = self._pos_inspection(entry, draft, payload)
		self.assertTrue(saved["ok"], saved)
		self.assertEqual(saved["data"]["docstatus"], 0)
		retry = self._pos_inspection(entry, draft, payload)
		self.assertTrue(retry["ok"], retry)
		self.assertEqual(saved["data"]["name"], retry["data"]["name"])
		self.assertFalse(
			stock.receipt_details(self.profile.name, entry.name, draft.name)["data"]["can_submit"]
		)
		submitted = self._pos_inspection(entry, draft, {**saved["data"], "submit": True})
		self.assertTrue(submitted["ok"], submitted)
		self.assertEqual(submitted["data"]["docstatus"], 1)
		qi = frappe.get_doc("Quality Inspection", submitted["data"]["name"])
		self.assertEqual(qi.child_row_reference, draft.items[0].name)
		ready = stock.receipt_details(self.profile.name, entry.name, draft.name)["data"]
		self.assertTrue(ready["can_submit"])
		result = stock.complete_receipt(self.profile.name, entry.name, draft.name, ready["review"])
		self.assertTrue(result["ok"], result)
		self.assertEqual(self._qty(self.target), 3)

	def test_pos_inspection_rejects_blank_results_stale_updates_and_wrong_context(self):
		entry, draft = self._inspection_receipt()
		payload = {"sample_size": 1, "readings": []}
		self.assertFalse(self._pos_inspection(entry, draft, payload)["ok"])
		self.assertFalse(
			self._pos_inspection(entry, draft, {**payload, "status": "Accepted", "sample_size": -1})["ok"]
		)
		saved = self._pos_inspection(entry, draft, {**payload, "status": "Rejected"})
		self.assertTrue(saved["ok"], saved)
		self.assertFalse(self._pos_inspection(entry, draft, {**saved["data"], "modified": "old"})["ok"])
		self.assertFalse(
			stock.inspection_details(self.profile.name, entry.name, draft.name, "wrong-row")["ok"]
		)
		self.profile.db_set("vunapos_allow_end_transit", 0)
		self.assertFalse(self._pos_inspection(entry, draft)["ok"])

	def test_pos_inspection_uses_native_numeric_value_and_formula_criteria(self):
		parameters = []
		for label in ("Temperature", "Appearance", "Seal"):
			parameters.append(
				frappe.get_doc(
					{"doctype": "Quality Inspection Parameter", "parameter": f"{label} {self.token}"}
				)
				.insert()
				.name
			)
		template = frappe.get_doc(
			{
				"doctype": "Quality Inspection Template",
				"quality_inspection_template_name": f"_Test POS Inspection {self.token}",
				"item_quality_inspection_parameter": [
					{"specification": parameters[0], "numeric": 1, "min_value": 2, "max_value": 8},
					{"specification": parameters[1], "numeric": 0, "value": "Good"},
					{
						"specification": parameters[2],
						"numeric": 0,
						"formula_based_criteria": 1,
						"acceptance_formula": 'reading_value in ("Intact", "OK")',
					},
				],
			}
		).insert()
		frappe.db.set_value("Item", self.item, "quality_inspection_template", template.name)
		frappe.clear_document_cache("Item", self.item)
		entry, draft = self._inspection_receipt()
		opened = self._pos_inspection(entry, draft)
		self.assertTrue(opened["ok"], opened)
		data = opened["data"]
		self.assertEqual(len(data["readings"]), 3)
		self.assertTrue(all(row["status"] == "Rejected" for row in data["readings"]))
		self.assertFalse(self._pos_inspection(entry, draft, data)["ok"])
		data["readings"][0].update(
			{"values": ["12"] + [""] * 9, "max_value": 100, "manual_inspection": 1, "status": "Accepted"}
		)
		data["readings"][1]["reading_value"] = "Good"
		data["readings"][2]["reading_value"] = "Intact"
		rejected = self._pos_inspection(entry, draft, data)
		self.assertTrue(rejected["ok"], rejected)
		self.assertEqual(rejected["data"]["status"], "Rejected")
		self.assertEqual(rejected["data"]["readings"][0]["max_value"], 8)
		data = rejected["data"]
		data["readings"][0]["values"][0] = "5"
		accepted = self._pos_inspection(entry, draft, {**data, "submit": True})
		self.assertTrue(accepted["ok"], accepted)
		self.assertEqual(accepted["data"]["status"], "Accepted")

	def _inspection_template(self, suffix="A"):
		parameter = frappe.get_doc(
			{"doctype": "Quality Inspection Parameter", "parameter": f"_Test Template {suffix} {self.token}"}
		).insert()
		return frappe.get_doc(
			{
				"doctype": "Quality Inspection Template",
				"quality_inspection_template_name": f"_Test Inspection {suffix} {self.token}",
				"item_quality_inspection_parameter": [
					{"specification": parameter.name, "numeric": 1, "min_value": 2, "max_value": 8}
				],
			}
		).insert()

	def test_pos_inspection_template_can_be_selected_previewed_and_changed_on_a_draft(self):
		entry, draft = self._inspection_receipt()
		a, b = self._inspection_template(), self._inspection_template("B")
		args = (self.profile.name, entry.name, draft.name, draft.items[0].name)
		listed = stock.inspection_templates(*args, query=self.token)
		self.assertTrue(listed["ok"], listed)
		self.assertIn(a.name, [r.name for r in listed["data"]])
		preview = stock.inspection_template_details(*args, template=a.name)
		self.assertTrue(preview["ok"], preview)
		self.assertFalse(frappe.db.exists("Quality Inspection", {"reference_name": draft.name}))
		data = preview["data"]
		self.assertEqual(data["template"], a.name)
		self.assertEqual(data["readings"][0]["status"], "Rejected")
		data["readings"][0]["values"][0] = "5"
		saved = self._pos_inspection(entry, draft, data)
		self.assertTrue(saved["ok"], saved)
		self.assertEqual(saved["data"]["template"], a.name)
		qi_name = saved["data"]["name"]
		preview = stock.inspection_template_details(*args, template=b.name)
		self.assertTrue(preview["ok"], preview)
		self.assertEqual(
			frappe.db.get_value("Quality Inspection", qi_name, "quality_inspection_template"), a.name
		)
		data = preview["data"]
		data["readings"][0]["values"][0] = "6"
		changed = self._pos_inspection(entry, draft, {**data, "submit": True})
		self.assertTrue(changed["ok"], changed)
		self.assertEqual(changed["data"]["name"], qi_name)
		self.assertEqual(changed["data"]["template"], b.name)
		self.assertFalse(stock.inspection_template_details(*args, template=a.name)["ok"])

	def test_pos_inspection_template_selection_enforces_read_permissions_and_context(self):
		entry, draft = self._inspection_receipt()
		template = self._inspection_template()
		args = (self.profile.name, entry.name, draft.name, draft.items[0].name)
		self.assertFalse(stock.inspection_template_details(*args, template="missing-template")["ok"])
		original = frappe.permissions.has_permission

		def permission(doctype, ptype="read", *args, **kwargs):
			if doctype == "Quality Inspection Template" and ptype == "read":
				return False
			return original(doctype, ptype, *args, **kwargs)

		with patch("frappe.permissions.has_permission", side_effect=permission):
			self.assertFalse(stock.inspection_template_details(*args, template=template.name)["ok"])
			self.assertFalse(
				self._pos_inspection(
					entry, draft, {"template": template.name, "sample_size": 1, "readings": []}
				)["ok"]
			)
		self.assertFalse(
			stock.inspection_template_details(
				self.profile.name, entry.name, draft.name, "wrong-row", template.name
			)["ok"]
		)

	def test_pos_inspection_manual_flag_does_not_change_the_numeric_reading_type(self):
		entry, draft = self._inspection_receipt()
		template = self._inspection_template()
		preview = stock.inspection_template_details(
			self.profile.name, entry.name, draft.name, draft.items[0].name, template.name
		)
		self.assertTrue(preview["ok"], preview)
		data = preview["data"]
		data["readings"][0]["values"][0] = "12"
		data.update(manual_inspection=True, status="Accepted")
		saved = self._pos_inspection(entry, draft, data)
		self.assertTrue(saved["ok"], saved)
		self.assertTrue(saved["data"]["manual_inspection"])
		self.assertEqual(saved["data"]["status"], "Accepted")
		self.assertEqual(saved["data"]["readings"][0]["numeric"], 1)
		self.assertEqual(saved["data"]["readings"][0]["status"], "Rejected")
		data = saved["data"]
		data["manual_inspection"] = False
		automatic = self._pos_inspection(entry, draft, data)
		self.assertTrue(automatic["ok"], automatic)
		self.assertEqual(automatic["data"]["status"], "Rejected")

	def test_inspection_live_preview_updates_numeric_status_without_saving(self):
		entry, draft = self._inspection_receipt()
		template = self._inspection_template()
		args = (self.profile.name, entry.name, draft.name, draft.items[0].name)
		data = stock.inspection_template_details(*args, template.name)["data"]
		before = str(frappe.db.get_value("Stock Entry", draft.name, "modified"))
		for value, status in (("5", "Accepted"), ("12", "Rejected"), ("", "Rejected")):
			data["readings"][0]["values"][0] = value
			result = stock.preview_inspection(*args, data)
			self.assertTrue(result["ok"], result)
			self.assertEqual(result["data"], {"status": status, "readings": [status]})
		data["readings"][0]["values"][0] = "not a number"
		self.assertFalse(stock.preview_inspection(*args, data)["ok"])
		self.assertFalse(frappe.db.exists("Quality Inspection", {"reference_name": draft.name}))
		self.assertEqual(str(frappe.db.get_value("Stock Entry", draft.name, "modified")), before)
		self.assertEqual(self._qty(self.target), 0)

	def test_inspection_live_preview_does_not_create_parameter_masters_and_matches_save(self):
		entry, draft = self._inspection_receipt()
		args = (self.profile.name, entry.name, draft.name, draft.items[0].name)
		name = f"_Test Preview Parameter {self.token}"
		data = {
			"sample_size": 1,
			"readings": [
				{
					"specification": name,
					"create_parameter": True,
					"numeric": 1,
					"min_value": 2,
					"max_value": 8,
					"values": ["5"] + [""] * 9,
				}
			],
		}
		preview = stock.preview_inspection(*args, data)
		self.assertTrue(preview["ok"], preview)
		self.assertEqual(preview["data"]["status"], "Accepted")
		self.assertFalse(frappe.db.exists("Quality Inspection Parameter", name))
		saved = self._pos_inspection(entry, draft, data)
		self.assertTrue(saved["ok"], saved)
		self.assertEqual(saved["data"]["status"], preview["data"]["status"])
		data = saved["data"]
		modified = data["modified"]
		data["readings"][0]["values"][0] = "12"
		preview = stock.preview_inspection(*args, data)
		self.assertTrue(preview["ok"], preview)
		self.assertEqual(preview["data"]["status"], "Rejected")
		stored = frappe.get_doc("Quality Inspection", data["name"])
		self.assertEqual(str(stored.modified), modified)
		self.assertEqual(stored.readings[0].reading_1, "5")
		self.assertEqual(stored.status, "Accepted")

	def test_inspection_live_preview_uses_native_value_formula_and_manual_rules(self):
		entry, draft = self._inspection_receipt()
		template = self._inspection_template()
		template.item_quality_inspection_parameter[0].update(
			{
				"numeric": 0,
				"formula_based_criteria": 1,
				"acceptance_formula": 'reading_value in ("Intact", "OK")',
			}
		)
		template.save()
		args = (self.profile.name, entry.name, draft.name, draft.items[0].name)
		data = stock.inspection_template_details(*args, template.name)["data"]
		for value, status in (("Intact", "Accepted"), ("Broken", "Rejected"), ("", "Rejected")):
			data["readings"][0]["reading_value"] = value
			result = stock.preview_inspection(*args, data)
			self.assertTrue(result["ok"], result)
			self.assertEqual(result["data"]["readings"], [status])
		data.update(manual_inspection=True, status="Accepted")
		result = stock.preview_inspection(*args, data)
		self.assertTrue(result["ok"], result)
		self.assertEqual(result["data"], {"status": "Accepted", "readings": ["Rejected"]})
		self.profile.db_set("vunapos_allow_end_transit", 0)
		self.assertFalse(stock.preview_inspection(*args, data)["ok"])

	def test_pos_inspection_denies_missing_create_write_and_submit_permissions(self):
		entry, draft = self._inspection_receipt()
		original = frappe.permissions.has_permission
		denied = "create"

		def permission(doctype, ptype="read", *args, **kwargs):
			if doctype == "Quality Inspection" and ptype == denied:
				return False
			return original(doctype, ptype, *args, **kwargs)

		payload = {"sample_size": 1, "status": "Accepted", "readings": []}
		# Keep the public wrapper intact: it translates throw=True into a
		# PermissionError, while the lower-level API only returns a boolean.
		with patch("frappe.permissions.has_permission", side_effect=permission):
			result = self._pos_inspection(entry, draft, payload)
			self.assertFalse(result["ok"])
			self.assertEqual(result["errors"][0]["code"], "PermissionError")
			denied = "submit"
			result = self._pos_inspection(entry, draft, {**payload, "submit": True})
			self.assertFalse(result["ok"])
			self.assertEqual(result["errors"][0]["code"], "PermissionError")
			saved = self._pos_inspection(entry, draft, payload)
			self.assertTrue(saved["ok"], saved)
			denied = "write"
			result = self._pos_inspection(entry, draft, saved["data"])
			self.assertFalse(result["ok"])
			self.assertEqual(result["errors"][0]["code"], "PermissionError")

	def test_pos_inspection_can_add_existing_and_new_parameters_and_preserves_saved_checks(self):
		entry, draft = self._inspection_receipt()
		parameter = frappe.get_doc(
			{"doctype": "Quality Inspection Parameter", "parameter": f"_Test Temperature {self.token}"}
		).insert()
		options = stock.inspection_parameters(
			self.profile.name, entry.name, draft.name, draft.items[0].name, self.token
		)
		self.assertTrue(options["ok"], options)
		self.assertIn(parameter.name, [r.name for r in options["data"]])
		payload = {
			"sample_size": 1,
			"readings": [
				{
					"specification": parameter.name,
					"numeric": 1,
					"min_value": 2,
					"max_value": 8,
					"values": ["5"] + [""] * 9,
				}
			],
		}
		saved = self._pos_inspection(entry, draft, payload)
		self.assertTrue(saved["ok"], saved)
		self.assertEqual(saved["data"]["status"], "Accepted")
		data = saved["data"]
		self.assertFalse(self._pos_inspection(entry, draft, {**data, "readings": []})["ok"])
		data["readings"][0].update(max_value=100, values=["12"] + [""] * 9)
		new_name = f"_Test Packaging {self.token}"
		data["readings"].append(
			{
				"specification": new_name,
				"create_parameter": True,
				"numeric": 0,
				"manual_inspection": 1,
				"status": "Accepted",
			}
		)
		saved = self._pos_inspection(entry, draft, data)
		self.assertTrue(saved["ok"], saved)
		self.assertTrue(frappe.db.exists("Quality Inspection Parameter", new_name))
		self.assertEqual(saved["data"]["status"], "Rejected")
		self.assertEqual(saved["data"]["readings"][0]["max_value"], 8)
		self.assertEqual(saved["data"]["readings"][1]["specification"], new_name)

	def test_pos_added_parameters_require_valid_criteria_and_roll_back_new_masters_on_failure(self):
		entry, draft = self._inspection_receipt()
		name = f"_Test Seal {self.token}"
		row = {
			"specification": name,
			"create_parameter": True,
			"numeric": 0,
			"value": "Intact",
			"reading_value": "Intact",
		}
		payload = {"sample_size": 1, "readings": [row]}
		self.assertFalse(self._pos_inspection(entry, draft, {**payload, "readings": [row, row]})["ok"])
		self.assertFalse(frappe.db.exists("Quality Inspection Parameter", name))
		invalid = {**row, "numeric": 1, "min_value": 5, "max_value": 2}
		self.assertFalse(self._pos_inspection(entry, draft, {**payload, "readings": [invalid]})["ok"])
		self.assertFalse(frappe.db.exists("Quality Inspection Parameter", name))
		saved = self._pos_inspection(entry, draft, {**payload, "submit": True})
		self.assertTrue(saved["ok"], saved)
		self.assertEqual(saved["data"]["status"], "Accepted")
		self.assertFalse(
			stock.inspection_parameters(self.profile.name, entry.name, draft.name, draft.items[0].name)["ok"]
		)

	def test_pos_parameter_creation_respects_master_permissions(self):
		entry, draft = self._inspection_receipt()
		original = frappe.permissions.has_permission
		name = f"_Test Denied Parameter {self.token}"

		def permission(doctype, ptype="read", *args, **kwargs):
			if doctype == "Quality Inspection Parameter" and ptype == "create":
				return False
			return original(doctype, ptype, *args, **kwargs)

		with (
			patch("frappe.has_permission", side_effect=permission),
			patch("frappe.permissions.has_permission", side_effect=permission),
		):
			self.assertFalse(self._pos_inspection(entry, draft)["data"]["can_create_parameter"])
			result = self._pos_inspection(
				entry,
				draft,
				{
					"sample_size": 1,
					"readings": [
						{
							"specification": name,
							"create_parameter": True,
							"manual_inspection": 1,
							"status": "Accepted",
						}
					],
				},
			)
			self.assertFalse(result["ok"], result)
		self.assertFalse(frappe.db.exists("Quality Inspection Parameter", name))

	def test_pos_inspection_workflow_is_explicit_and_cannot_be_bypassed(self):
		entry, draft = self._inspection_receipt()
		workflow = frappe._dict(
			name="Inspection approval",
			workflow_state_field="status",
			transitions=[
				frappe.get_doc(
					{
						"doctype": "Workflow Transition",
						"state": "Accepted",
						"action": "Approve check",
						"next_state": "Accepted",
						"allowed": "System Manager",
						"condition": "",
						"allow_self_approval": 1,
					}
				)
			],
		)
		payload = {"sample_size": 1, "status": "Accepted", "readings": []}
		with (
			patch("vunapos.services.inspection_service.get_workflow_name", return_value=workflow.name),
			patch("vunapos.services.inspection_service.get_workflow", return_value=workflow),
			patch("vunapos.services.inspection_service.apply_workflow") as advance,
		):
			self.assertFalse(self._pos_inspection(entry, draft, {**payload, "submit": True})["ok"])
			saved = self._pos_inspection(entry, draft, payload)
			self.assertTrue(saved["ok"], saved)
			self.assertFalse(saved["data"]["can_submit"])
			self.assertEqual(saved["data"]["docstatus"], 0)
			advance.assert_not_called()
			self.assertFalse(self._pos_inspection(entry, draft, {**saved["data"], "action": "Unknown"})["ok"])
			result = self._pos_inspection(entry, draft, {**saved["data"], "action": "Approve check"})
			self.assertTrue(result["ok"], result)
			advance.assert_called_once()
			self.assertEqual(advance.call_args.args[1], "Approve check")

	def test_existing_draft_receipt_can_be_reviewed_submitted_and_retried(self):
		entry = self._dispatch()
		draft = self._draft_receipt(entry)
		details = stock.receipt_details(self.profile.name, entry.name, draft.name)
		self.assertTrue(details["ok"], details)
		self.assertTrue(details["data"]["can_submit"])
		self.assertEqual(details["data"]["items"][0]["stock_qty"], 3)
		response = stock.complete_receipt(
			self.profile.name, entry.name, draft.name, details["data"]["review"]
		)
		self.assertTrue(response["ok"], response)
		self.assertEqual(response["data"]["name"], draft.name)
		self.assertEqual(response["data"]["docstatus"], 1)
		self.assertEqual(self._qty(self.target), 3)
		retry = stock.complete_receipt(self.profile.name, entry.name, draft.name, details["data"]["review"])
		self.assertTrue(retry["ok"], retry)
		self.assertEqual(self._qty(self.target), 3)

	def test_multiple_drafts_require_explicit_selection_and_do_not_duplicate_stock(self):
		entry = self._dispatch()
		first = self._draft_receipt(entry)
		second = self._draft_receipt(entry)
		self.assertFalse(
			stock.end_transit(self.profile.name, entry.name, self._review(entry)["fingerprint"])["ok"]
		)
		details = stock.receipt_details(self.profile.name, entry.name, first.name)["data"]
		response = stock.complete_receipt(self.profile.name, entry.name, first.name, details["review"])
		self.assertTrue(response["ok"], response)
		remaining = stock.receipt_details(self.profile.name, entry.name, second.name)
		self.assertTrue(remaining["ok"], remaining)
		self.assertTrue(remaining["data"]["blocking_reason"])
		self.assertFalse(
			stock.complete_receipt(self.profile.name, entry.name, second.name, remaining["data"]["review"])[
				"ok"
			]
		)
		self.assertEqual(frappe.get_doc("Stock Entry", second.name).docstatus, 0)
		self.assertEqual(self._qty(self.target), 3)

	def test_receipt_review_rejects_changed_drafts_and_cross_warehouse_access(self):
		entry = self._dispatch()
		draft = self._draft_receipt(entry)
		details = stock.receipt_details(self.profile.name, entry.name, draft.name)["data"]
		draft.remarks = "Changed after review"
		draft.save()
		self.assertFalse(
			stock.complete_receipt(self.profile.name, entry.name, draft.name, details["review"])["ok"]
		)
		self.profile.db_set("warehouse", self.source)
		self.assertFalse(stock.receipt_details(self.profile.name, entry.name, draft.name)["ok"])
		self.assertFalse(
			stock.complete_receipt(self.profile.name, entry.name, draft.name, details["review"])["ok"]
		)
		self.assertEqual(self._qty(self.target), 0)

	def test_receipt_over_allocation_is_blocked_after_another_partial_receipt(self):
		entry = self._dispatch()
		draft = self._draft_receipt(entry)
		partial = self._draft_receipt(entry)
		partial.items[0].qty = 1
		partial.save()
		partial.submit()
		details = stock.receipt_details(self.profile.name, entry.name, draft.name)
		self.assertTrue(details["ok"], details)
		self.assertFalse(details["data"]["can_submit"])
		self.assertTrue(details["data"]["blocking_reason"])
		self.assertFalse(
			stock.complete_receipt(self.profile.name, entry.name, draft.name, details["data"]["review"])["ok"]
		)
		self.assertEqual(self._qty(self.target), 1)

	def test_receipt_cannot_bypass_submit_permission(self):
		from frappe.model.document import Document

		entry = self._dispatch()
		draft = self._draft_receipt(entry)
		details = stock.receipt_details(self.profile.name, entry.name, draft.name)["data"]
		original = Document.has_permission

		def permission(doc, permtype="read", **kwargs):
			if doc.doctype == "Stock Entry" and permtype == "submit":
				return False
			return original(doc, permtype, **kwargs)

		with patch.object(Document, "has_permission", permission):
			response = stock.complete_receipt(self.profile.name, entry.name, draft.name, details["review"])
		self.assertFalse(response["ok"], response)
		self.assertEqual(response["errors"][0]["code"], "PermissionError")
		self.assertEqual(self._qty(self.target), 0)

	def test_receipt_workflow_requires_an_explicit_action(self):
		entry = self._dispatch()
		draft = self._draft_receipt(entry)
		workflow = frappe._dict(name="Receipt approval", workflow_state_field="stock_entry_type")
		with (
			patch("vunapos.services.stock_service.get_workflow_name", return_value="Receipt approval"),
			patch("vunapos.services.stock_service.get_workflow", return_value=workflow),
			patch("vunapos.services.stock_service.get_transitions", return_value=[]),
			patch("vunapos.services.stock_service.apply_workflow") as advance,
		):
			details = stock.receipt_details(self.profile.name, entry.name, draft.name)["data"]
			self.assertFalse(details["can_submit"])
			self.assertFalse(
				stock.complete_receipt(self.profile.name, entry.name, draft.name, details["review"])["ok"]
			)
			advance.assert_not_called()
			response = stock.complete_receipt(
				self.profile.name, entry.name, draft.name, details["review"], action="Send for approval"
			)
			self.assertTrue(response["ok"], response)
			self.assertEqual(advance.call_args.args[1], "Send for approval")
		self.assertEqual(self._qty(self.target), 0)

	def _qty(self, warehouse):
		return frappe.db.get_value("Bin", {"warehouse": warehouse, "item_code": self.item}, "actual_qty") or 0

	def test_request_uses_profile_destination_and_blank_source_even_with_no_stock(self):
		response = self._request(5000, warehouse=self.source)
		self.assertTrue(response["ok"], response)
		doc = frappe.get_doc("Material Request", response["data"]["name"])
		self.assertEqual(doc.docstatus, 1)
		self.assertEqual(doc.material_request_type, "Material Transfer")
		self.assertEqual(doc.items[0].warehouse, self.target)
		self.assertFalse(doc.items[0].from_warehouse)
		self.assertEqual(doc.vunapos_pos_profile, self.profile.name)
		self.assertEqual(self._qty(self.target), 0)

	def test_request_retry_reuses_document_but_rejects_changed_payload(self):
		key = str(uuid4())
		first, second = self._request(key=key), self._request(key=key)
		self.assertTrue(first["ok"], first)
		self.assertTrue(second["ok"], second)
		self.assertEqual(first["data"]["name"], second["data"]["name"])
		self.assertFalse(self._request(qty=4, key=key)["ok"])

	def test_request_notes_are_preserved_in_native_terms(self):
		response = stock.create_request(
			self.profile.name,
			[{"item_code": self.item, "qty": 1}],
			nowdate(),
			str(uuid4()),
			notes="Handle <fragile>\nDeliver to back door",
		)
		self.assertTrue(response["ok"], response)
		doc = frappe.get_doc("Material Request", response["data"]["name"])
		self.assertIn("fragile", doc.terms)
		self.assertIn("Deliver to back door", doc.terms)

	def test_request_workflow_does_not_auto_submit(self):
		workflow = frappe._dict(
			name="Request approval",
			states=[frappe._dict(state="Pending", doc_status=0)],
			workflow_state_field="status",
			transitions=[
				frappe._dict(
					state="Draft",
					action="Send for approval",
					next_state="Pending",
					allowed="System Manager",
					condition="",
					allow_self_approval=1,
				),
				frappe._dict(
					state="Draft",
					action="Large request",
					next_state="Pending",
					allowed="System Manager",
					condition="doc.get('items')[0].qty > 100",
					allow_self_approval=1,
				),
				frappe._dict(
					state="Draft",
					action="Other role",
					next_state="Pending",
					allowed="_Unassigned Stock Role",
					condition="",
					allow_self_approval=1,
				),
			],
		)
		workflow.transitions = [
			frappe.get_doc({"doctype": "Workflow Transition", **row}) for row in workflow.transitions
		]
		with (
			patch("vunapos.services.stock_service.get_workflow_name", return_value=workflow.name),
			patch("vunapos.services.stock_service.get_workflow", return_value=workflow),
			patch("vunapos.services.stock_service.apply_workflow") as advance,
		):
			response = self._request()
			advance.assert_not_called()
		self.assertTrue(response["ok"], response)
		self.assertEqual(response["data"]["docstatus"], 0)
		self.assertEqual(response["data"]["workflow"]["state"], "Draft")
		self.assertEqual(
			response["data"]["workflow"]["actions"],
			[{"action": "Send for approval", "next_state": "Pending", "next_docstatus": 0}],
		)

	def test_request_workflow_action_revalidates_scope_and_version(self):
		name = stock.create_request(
			self.profile.name,
			[{"item_code": self.item, "qty": 1, "uom": self.uom}],
			nowdate(),
			"workflow-held",
			hold=True,
		)["data"]["name"]
		frappe.db.set_value("Material Request", name, "vunapos_stock_request_held", 0)
		doc = frappe.get_doc("Material Request", name)
		with (
			patch("vunapos.services.stock_service.get_workflow_name", return_value="Request approval"),
			patch("vunapos.services.stock_service._stock_result", return_value={"name": name}),
			patch("vunapos.services.stock_service.apply_workflow") as advance,
		):
			self.assertFalse(stock.request_workflow_action(self.profile.name, name, "Approve", "stale")["ok"])
			advance.assert_not_called()
			response = stock.request_workflow_action(self.profile.name, name, "Approve", str(doc.modified))
			self.assertTrue(response["ok"], response)
			self.assertEqual(advance.call_args.args[1], "Approve")
			frappe.db.set_value("Material Request", name, "vunapos_pos_profile", "")
			advance.reset_mock()
			self.assertFalse(
				stock.request_workflow_action(self.profile.name, name, "Approve", str(doc.modified))["ok"]
			)
			advance.assert_not_called()

	def test_profile_item_groups_are_enforced_on_search_and_creation(self):
		root = frappe.db.get_value("Item Group", {"is_group": 1}, "name")
		group = frappe.get_doc(
			{
				"doctype": "Item Group",
				"item_group_name": f"_Test Request Only {self.token}",
				"parent_item_group": root,
			}
		).insert()
		self.profile.append("item_groups", {"item_group": group.name})
		self.profile.save()
		frappe.clear_document_cache("POS Profile", self.profile.name)
		self.assertEqual(stock.catalogue(self.profile.name, self.item)["data"], [])
		self.assertFalse(stock.scan_request_item(self.profile.name, self.item)["ok"])
		self.assertFalse(self._request()["ok"])

	def test_stock_entry_item_group_scope(self):
		parent = frappe.get_doc(
			{
				"doctype": "Item Group",
				"item_group_name": f"Packaging {self.token}",
				"is_group": 1,
				"parent_item_group": frappe.db.get_value("Item Group", {"is_group": 1}, "name"),
			}
		).insert()
		child = frappe.get_doc(
			{
				"doctype": "Item Group",
				"item_group_name": f"Cups {self.token}",
				"parent_item_group": parent.name,
			}
		).insert()
		self.profile.vunapos_allow_stock_entry_creation = 1
		self.profile.append("item_groups", {"item_group": parent.name})
		self.profile.save()
		item = frappe.get_doc("Item", self.item)
		barcode = f"PACKAGE-{self.token}"
		item.append("barcodes", {"barcode": barcode, "uom": self.uom})
		item.save()

		def receipt():
			return stock.create_stock_entry(
				self.profile.name,
				"Material Receipt",
				"",
				self.target,
				[{"item_code": self.item, "qty": 2, "manual_rate": 5}],
				[],
				{},
			)

		for query in (self.item, barcode):
			self.assertEqual(stock.stock_entry_items(self.profile.name, self.target, query)["data"], [])
		self.assertFalse(receipt()["ok"])
		original_group = item.item_group
		item.item_group = child.name
		item.is_sales_item = 0
		item.save()
		for query in (self.item, barcode):
			self.assertEqual(
				stock.stock_entry_items(self.profile.name, self.target, query)["data"][0]["name"], self.item
			)
		draft = receipt()
		self.assertTrue(draft["ok"], draft)
		item.item_group = original_group
		item.save()
		self.assertFalse(
			stock.submit_stock_entry(self.profile.name, draft["data"]["name"], draft["data"]["modified"])[
				"ok"
			]
		)

	def test_invalid_quantity_and_uom_are_rejected(self):
		for qty in (0, -1, float("nan"), True):
			self.assertFalse(self._request(qty)["ok"])
		self.assertFalse(self._request(uom="UNCONFIGURED-UOM")["ok"])

	def test_list_and_receive_use_material_request_target_not_transit_warehouse(self):
		entry = self._dispatch()
		listing = stock.list_transit(self.profile.name)
		self.assertTrue(listing["ok"], listing)
		self.assertIn(entry.name, [row["name"] for row in listing["data"]])
		details = stock.stock_entry_details(self.profile.name, entry.name)
		self.assertTrue(details["ok"], details)
		self.assertEqual(details["data"]["status"], "Awaiting receipt")
		self.assertEqual(details["data"]["items"][0]["remaining_qty"], 3)
		request_name = entry.items[0].material_request
		request_details = stock.request_details(self.profile.name, request_name)
		self.assertTrue(request_details["ok"], request_details)
		self.assertIn(entry.name, [row["name"] for row in request_details["data"]["transfers"]])
		quote = self._review(entry)
		self.assertEqual(quote["warehouse"], self.target)
		result = stock.end_transit(self.profile.name, entry.name, quote["fingerprint"])
		self.assertTrue(result["ok"], result)
		receipt = frappe.get_doc("Stock Entry", result["data"]["name"])
		self.assertEqual(receipt.docstatus, 1)
		self.assertEqual(receipt.outgoing_stock_entry, entry.name)
		self.assertEqual(receipt.items[0].ste_detail, entry.items[0].name)
		self.assertEqual(receipt.items[0].t_warehouse, self.target)
		self.assertEqual(self._qty(self.target), 3)
		self.assertEqual(self._qty(self.transit), 0)
		completed = stock.stock_entry_details(self.profile.name, entry.name)
		self.assertTrue(completed["ok"], completed)
		self.assertEqual(completed["data"]["status"], "Received")
		self.assertIsNone(completed["data"]["fingerprint"])
		self.assertEqual(completed["data"]["items"][0]["remaining_qty"], 0)
		self.assertIn(receipt.name, [row["name"] for row in completed["data"]["receipts"]])
		listing = stock.list_transit(self.profile.name)["data"]
		self.assertEqual([row["name"] for row in listing], [entry.name])
		self.assertEqual(listing[0]["receipt_status"], "Received")
		self.assertEqual(stock.list_transit(self.profile.name, progress="unreceived")["data"], [])
		self.assertEqual(stock.list_transit(self.profile.name, progress="partial")["data"], [])
		retry = stock.end_transit(self.profile.name, entry.name, quote["fingerprint"])
		self.assertTrue(retry["ok"], retry)
		self.assertEqual(retry["data"]["name"], receipt.name)
		self.assertEqual(self._qty(self.target), 3)

	def test_explicit_receipt_draft_does_not_post_stock_and_retries_safely(self):
		entry = self._dispatch()
		quote = self._review(entry)
		key = str(uuid4())
		result = stock.end_transit(
			self.profile.name, entry.name, quote["fingerprint"], request_key=key, save_draft=True
		)
		self.assertTrue(result["ok"], result)
		self.assertEqual(result["data"]["docstatus"], 0)
		self.assertEqual(self._qty(self.target), 0)
		retry = stock.end_transit(
			self.profile.name, entry.name, quote["fingerprint"], request_key=key, save_draft=True
		)
		self.assertEqual(retry["data"]["name"], result["data"]["name"])
		self.assertEqual(retry["data"]["docstatus"], 0)
		changed = stock.end_transit(self.profile.name, entry.name, quote["fingerprint"], request_key=key)
		self.assertFalse(changed["ok"])
		details = stock.receipt_details(self.profile.name, entry.name, result["data"]["name"])["data"]
		completed = stock.complete_receipt(
			self.profile.name, entry.name, result["data"]["name"], details["review"]
		)
		self.assertTrue(completed["ok"], completed)
		self.assertEqual(completed["data"]["docstatus"], 1)
		self.assertEqual(self._qty(self.target), 3)

	def test_received_history_excludes_desk_only_receipts_but_keeps_pos_completed_desk_drafts(self):
		entry = self._dispatch()
		draft = self._draft_receipt(entry)
		draft.submit()
		self.assertEqual(stock.list_transit(self.profile.name)["data"], [])
		self.assertEqual(stock.list_transit(self.profile.name, progress="received")["data"], [])
		# Merely opening/retrying a Desk-completed receipt must not claim it was received in POS.
		result = stock.complete_receipt(self.profile.name, entry.name, draft.name, "already-submitted")
		self.assertTrue(result["ok"], result)
		self.assertFalse(frappe.db.get_value("Stock Entry", draft.name, "vunapos_stock_receipt_key"))
		other = self._dispatch()
		pending = self._draft_receipt(other)
		state = stock.receipt_details(self.profile.name, other.name, pending.name)["data"]
		result = stock.complete_receipt(self.profile.name, other.name, pending.name, state["review"])
		self.assertTrue(result["ok"], result)
		self.assertTrue(frappe.db.get_value("Stock Entry", pending.name, "vunapos_received_in_pos"))
		self.assertFalse(frappe.db.get_value("Stock Entry", pending.name, "vunapos_created_in_pos"))
		self.assertFalse(frappe.db.get_value("Stock Entry", pending.name, "vunapos_stock_receipt_key"))
		history = stock.list_transit(self.profile.name, progress="received")["data"]
		self.assertEqual([row.name for row in history], [other.name])
		self.assertEqual(history[0].receipt_status, "Received")
		# Cancelled receipts no longer qualify as received stock.
		frappe.get_doc("Stock Entry", pending.name).cancel()
		self.assertEqual(stock.list_transit(self.profile.name, progress="received")["data"], [])
		self.assertEqual(stock.list_transit(self.profile.name)["data"][0].receipt_status, "Awaiting receipt")

	def test_received_history_remains_scoped_to_profile_warehouse_and_filters(self):
		entry = self._dispatch()
		quote = self._review(entry)
		result = stock.end_transit(self.profile.name, entry.name, quote["fingerprint"])
		self.assertTrue(result["ok"], result)
		listed = stock.list_transit(
			self.profile.name, progress="received", query=entry.name, from_date=nowdate(), to_date=nowdate()
		)
		self.assertTrue(listed["ok"], listed)
		self.assertEqual([row.name for row in listed["data"]], [entry.name])
		self.assertEqual(
			stock.list_transit(self.profile.name, progress="received", query="no-match")["data"], []
		)
		self.profile.db_set("warehouse", self.source)
		self.assertEqual(stock.list_transit(self.profile.name, progress="received")["data"], [])

	def test_stock_origin_checks_are_read_only_and_material_requests_track_pos_creation(self):
		for doctype, fields in (
			("Material Request", ("vunapos_created_in_pos",)),
			("Stock Entry", ("vunapos_created_in_pos", "vunapos_received_in_pos")),
		):
			for name in fields:
				field = frappe.get_meta(doctype).get_field(name)
				self.assertEqual(field.fieldtype, "Check")
				self.assertTrue(field.read_only)
				self.assertTrue(field.no_copy)
				self.assertTrue(field.allow_on_submit)
				self.assertTrue(field.in_standard_filter)
		request_fields = [f.fieldname for f in frappe.get_meta("Material Request").fields]
		stock_fields = [f.fieldname for f in frappe.get_meta("Stock Entry").fields]
		self.assertLess(request_fields.index("more_info_tab"), request_fields.index("vunapos_created_in_pos"))
		self.assertLess(stock_fields.index("other_info_tab"), stock_fields.index("vunapos_created_in_pos"))
		self.assertEqual(
			stock_fields.index("vunapos_created_in_pos") + 1, stock_fields.index("vunapos_received_in_pos")
		)
		request = self._request()
		self.assertTrue(request["ok"], request)
		self.assertTrue(request["data"]["created_in_pos"])
		self.assertTrue(
			frappe.db.get_value("Material Request", request["data"]["name"], "vunapos_created_in_pos")
		)
		self.assertEqual(frappe.new_doc("Material Request").vunapos_created_in_pos, 0)

	def test_stock_origin_checks_distinguish_creation_from_receiving_and_ignore_retry_keys(self):
		entry = self._dispatch()
		quote = self._review(entry)
		with patch("vunapos.services.stock_service.get_workflow_name", return_value="Stock approval"):
			result = stock.end_transit(self.profile.name, entry.name, quote["fingerprint"])
		self.assertTrue(result["ok"], result)
		receipt = frappe.get_doc("Stock Entry", result["data"]["name"])
		self.assertEqual(receipt.docstatus, 0)
		self.assertTrue(receipt.vunapos_created_in_pos)
		self.assertFalse(receipt.vunapos_received_in_pos)
		# Desk approval does not claim the receipt was submitted in POS.
		receipt.submit()
		self.assertFalse(frappe.get_doc("Stock Entry", receipt.name).vunapos_received_in_pos)
		# Listing relies on explicit checks, not the presence of a retry key.
		receipt.db_set(
			{"vunapos_stock_receipt_key": None, "vunapos_stock_receipt_fingerprint": None},
			update_modified=False,
		)
		self.assertEqual(
			stock.list_transit(self.profile.name, progress="received")["data"][0].name, entry.name
		)

	def test_stock_origin_backfill_is_conservative_and_idempotent(self):
		from vunapos.patches.v1_0.backfill_stock_pos_origins import backfill
		from vunapos.services.stock_service import fingerprint

		entry = self._dispatch()
		quote = self._review(entry)
		response = stock.end_transit(self.profile.name, entry.name, quote["fingerprint"])
		self.assertTrue(response["ok"], response)
		receipt = frappe.get_doc("Stock Entry", response["data"]["name"])
		self.assertTrue(receipt.vunapos_created_in_pos)
		self.assertTrue(receipt.vunapos_received_in_pos)
		request = entry.items[0].material_request
		frappe.db.set_value("Material Request", request, "vunapos_created_in_pos", 0, update_modified=False)
		receipt.db_set({"vunapos_created_in_pos": 0, "vunapos_received_in_pos": 0}, update_modified=False)
		modified = str(receipt.modified)
		other = self._dispatch()
		legacy = self._draft_receipt(other)
		legacy.submit()
		legacy.db_set(
			"vunapos_stock_receipt_key", fingerprint(["completed-in-pos", legacy.name]), update_modified=False
		)
		backfill()
		backfill()
		receipt.reload()
		legacy.reload()
		self.assertTrue(frappe.db.get_value("Material Request", request, "vunapos_created_in_pos"))
		self.assertTrue(receipt.vunapos_created_in_pos)
		self.assertFalse(receipt.vunapos_received_in_pos)
		self.assertEqual(str(receipt.modified), modified)
		self.assertFalse(legacy.vunapos_created_in_pos)
		self.assertTrue(legacy.vunapos_received_in_pos)

	def test_stock_history_filters_apply_before_pagination(self):
		entry = self._dispatch()
		self.assertTrue(
			stock.list_transit(
				self.profile.name,
				query=entry.name,
				from_date=nowdate(),
				to_date=nowdate(),
				progress="unreceived",
			)["data"]
		)
		self.assertEqual(stock.list_transit(self.profile.name, query="no-match")["data"], [])
		self.assertEqual(stock.list_transit(self.profile.name, transit_warehouse="no-match")["data"], [])
		self.assertEqual(stock.list_transit(self.profile.name, progress="partial")["data"], [])
		self.assertFalse(
			stock.list_transit(self.profile.name, from_date="2030-01-01", to_date="2020-01-01")["ok"]
		)
		self.assertTrue(
			stock.list_requests(self.profile.name, docstatus="1", from_date=nowdate(), to_date=nowdate())[
				"data"
			]
		)
		self.assertEqual(stock.list_requests(self.profile.name, docstatus="0")["data"], [])
		self.assertFalse(stock.list_requests(self.profile.name, docstatus="999")["ok"])
		self.profile.db_set("warehouse", self.source)
		self.assertFalse(stock.stock_entry_details(self.profile.name, entry.name)["ok"])

	def test_partial_receipt_keeps_remainder_and_reuses_retry_key(self):
		entry = self._dispatch(qty=5)
		quote = self._review(entry)
		quantities = [{"source_row": entry.items[0].name, "qty": 2, "uom": self.uom}]
		response = stock.end_transit(
			self.profile.name, entry.name, quote["fingerprint"], quantities, "partial-first"
		)
		self.assertTrue(response["ok"], response)
		self.assertEqual(self._qty(self.target), 2)
		self.assertEqual(self._qty(self.transit), 3)
		retry = stock.end_transit(
			self.profile.name, entry.name, quote["fingerprint"], quantities, "partial-first"
		)
		self.assertTrue(retry["ok"], retry)
		self.assertEqual(retry["data"]["name"], response["data"]["name"])
		self.assertEqual(self._qty(self.target), 2)
		self.assertFalse(
			stock.end_transit(
				self.profile.name,
				entry.name,
				quote["fingerprint"],
				[{**quantities[0], "qty": 1}],
				"partial-first",
			)["ok"]
		)
		fresh = self._review(entry)
		self.assertEqual(fresh["items"][0]["stock_qty"], 3)
		second = stock.end_transit(
			self.profile.name,
			entry.name,
			fresh["fingerprint"],
			[{**quantities[0], "qty": 3}],
			"partial-second",
		)
		self.assertTrue(second["ok"], second)
		self.assertEqual(self._qty(self.target), 5)

	def test_invalid_partial_receipt_quantities_do_not_move_stock(self):
		entry = self._dispatch()
		quote = self._review(entry)
		for qty in (0, -1, 4, float("nan"), True):
			response = stock.end_transit(
				self.profile.name,
				entry.name,
				quote["fingerprint"],
				[{"source_row": entry.items[0].name, "qty": qty}],
				str(uuid4()),
			)
			self.assertFalse(response["ok"], response)
		self.assertFalse(
			stock.end_transit(
				self.profile.name,
				entry.name,
				quote["fingerprint"],
				[{"source_row": "unknown", "qty": 1}],
				str(uuid4()),
			)["ok"]
		)
		self.assertEqual(self._qty(self.target), 0)

	def test_zero_accepted_row_is_left_in_transit(self):
		other = frappe.get_doc("Material Request", self._request(qty=2)["data"]["name"])
		entry = self._dispatch(
			extra={
				"item_code": self.item,
				"qty": 2,
				"s_warehouse": self.source,
				"t_warehouse": self.transit,
				"material_request": other.name,
				"material_request_item": other.items[0].name,
			}
		)
		quote = self._review(entry)
		response = stock.end_transit(
			self.profile.name,
			entry.name,
			quote["fingerprint"],
			[{"source_row": entry.items[0].name, "qty": 1}, {"source_row": entry.items[1].name, "qty": 0}],
			"zero-row",
		)
		self.assertTrue(response["ok"], response)
		receipt = frappe.get_doc("Stock Entry", response["data"]["name"])
		self.assertEqual(len(receipt.items), 1)
		self.assertEqual(self._qty(self.target), 1)
		self.assertEqual(self._qty(self.transit), 4)

	def test_partial_receipt_can_use_stock_uom_instead_of_whole_cartons(self):
		from erpnext.stock.doctype.stock_entry.stock_entry_utils import make_stock_entry

		case = f"_Test Receive Case {self.token}"
		frappe.get_doc({"doctype": "UOM", "uom_name": case, "must_be_whole_number": 1}).insert()
		item = frappe.get_doc("Item", self.item)
		item.append("uoms", {"uom": case, "conversion_factor": 24})
		item.save()
		request = frappe.get_doc("Material Request", self._request(qty=48)["data"]["name"])
		make_stock_entry(item_code=self.item, to_warehouse=self.source, qty=48, rate=100)
		entry = frappe.get_doc(
			{
				"doctype": "Stock Entry",
				"stock_entry_type": "Material Transfer",
				"company": self.company,
				"add_to_transit": 1,
				"from_warehouse": self.source,
				"to_warehouse": self.transit,
				"items": [
					{
						"item_code": self.item,
						"qty": 2,
						"uom": case,
						"conversion_factor": 24,
						"s_warehouse": self.source,
						"t_warehouse": self.transit,
						"material_request": request.name,
						"material_request_item": request.items[0].name,
					}
				],
			}
		).insert()
		entry.submit()
		quote = self._review(entry)
		response = stock.end_transit(
			self.profile.name,
			entry.name,
			quote["fingerprint"],
			[{"source_row": entry.items[0].name, "qty": 25, "uom": self.uom}],
			"stock-uom",
		)
		self.assertTrue(response["ok"], response)
		self.assertEqual(self._qty(self.target), 25)
		self.assertEqual(self._qty(self.transit), 23)
		fresh = self._review(entry)
		response = stock.end_transit(
			self.profile.name,
			entry.name,
			fresh["fingerprint"],
			[{"source_row": entry.items[0].name, "qty": 23, "uom": self.uom}],
			"stock-uom-rest",
		)
		self.assertTrue(response["ok"], response)
		self.assertEqual(self._qty(self.target), 48)

	def test_requested_cartons_survive_dispatch_and_partial_receiving(self):
		from erpnext.stock.doctype.stock_entry.stock_entry_utils import make_stock_entry

		case = f"_Test Preserve Case {self.token}"
		frappe.get_doc({"doctype": "UOM", "uom_name": case, "must_be_whole_number": 1}).insert()
		item = frappe.get_doc("Item", self.item)
		item.append("uoms", {"uom": case, "conversion_factor": 24})
		item.save()
		response = self._request(qty=2, uom=case)
		self.assertTrue(response["ok"], response)
		request = frappe.get_doc("Material Request", response["data"]["name"])
		self.assertEqual(request.items[0].uom, case)
		make_stock_entry(item_code=self.item, to_warehouse=self.source, qty=48, rate=100)
		entry = frappe.get_doc(
			{
				"doctype": "Stock Entry",
				"stock_entry_type": "Material Transfer",
				"company": self.company,
				"add_to_transit": 1,
				"from_warehouse": self.source,
				"to_warehouse": self.transit,
				"items": [
					{
						"item_code": self.item,
						"qty": 2,
						"uom": case,
						"conversion_factor": 24,
						"s_warehouse": self.source,
						"t_warehouse": self.transit,
						"material_request": request.name,
						"material_request_item": request.items[0].name,
					}
				],
			}
		).insert()
		entry.submit()
		for index in range(2):
			quote = self._review(entry)
			self.assertEqual(quote["items"][0]["uom"], case)
			response = stock.end_transit(
				self.profile.name,
				entry.name,
				quote["fingerprint"],
				[{"source_row": entry.items[0].name, "qty": 1, "uom": case}],
				f"carton-{index}",
			)
			self.assertTrue(response["ok"], response)
			receipt = frappe.get_doc("Stock Entry", response["data"]["name"])
			self.assertEqual(receipt.docstatus, 1)
			self.assertEqual(receipt.items[0].uom, case)
			self.assertEqual(receipt.items[0].qty, 1)
			self.assertEqual(receipt.items[0].transfer_qty, 24)
			self.assertEqual(self._qty(self.target), 24 * (index + 1))
		self.assertEqual(self._qty(self.transit), 0)

	def test_receipt_workflow_stays_draft_and_retry_does_not_duplicate_it(self):
		entry = self._dispatch()
		quote = self._review(entry)
		with patch("vunapos.services.stock_service.get_workflow_name", return_value="Approval required"):
			first = stock.end_transit(self.profile.name, entry.name, quote["fingerprint"])
			second = stock.end_transit(self.profile.name, entry.name, quote["fingerprint"])
		self.assertTrue(first["ok"], first)
		self.assertTrue(second["ok"], second)
		self.assertEqual(first["data"]["docstatus"], 0)
		self.assertEqual(first["data"]["name"], second["data"]["name"])
		self.assertEqual(self._qty(self.target), 0)

	def test_mixed_destination_transfer_receives_only_this_profiles_rows(self):
		other = self._warehouse("Other Target")
		request = frappe.get_doc(
			{
				"doctype": "Material Request",
				"material_request_type": "Material Transfer",
				"company": self.company,
				"schedule_date": nowdate(),
				"items": [{"item_code": self.item, "qty": 2, "warehouse": other, "schedule_date": nowdate()}],
			}
		).insert()
		request.submit()
		entry = self._dispatch(
			extra={
				"item_code": self.item,
				"qty": 2,
				"s_warehouse": self.source,
				"t_warehouse": self.transit,
				"material_request": request.name,
				"material_request_item": request.items[0].name,
			}
		)
		quote = self._review(entry)
		self.assertEqual(len(quote["items"]), 1)
		details = stock.stock_entry_details(self.profile.name, entry.name)
		self.assertTrue(details["ok"], details)
		self.assertEqual(len(details["data"]["items"]), 1)
		self.assertTrue(details["data"]["has_other_warehouses"])
		mixed_draft = self._draft_receipt(entry)
		mixed_before = frappe.get_doc("Stock Entry", mixed_draft.name).as_dict()
		result = stock.end_transit(self.profile.name, entry.name, quote["fingerprint"])
		self.assertTrue(result["ok"], result)
		self.assertNotEqual(result["data"]["name"], mixed_draft.name)
		self.assertEqual(frappe.get_doc("Stock Entry", mixed_draft.name).as_dict(), mixed_before)
		self.assertEqual(self._qty(self.target), 3)
		self.assertEqual(self._qty(other), 0)
		self.assertEqual(self._qty(self.transit), 2)
		self.profile.db_set("warehouse", other)
		listing = stock.list_transit(self.profile.name, progress="unreceived")
		self.assertTrue(listing["ok"], listing)
		self.assertEqual(listing["data"][0]["receipt_status"], "Awaiting receipt")
		other_details = stock.stock_entry_details(self.profile.name, entry.name)
		self.assertTrue(other_details["ok"], other_details)
		self.assertEqual(other_details["data"]["status"], listing["data"][0]["receipt_status"])
		# Receiving the other warehouse in Desk must not borrow this warehouse's POS origin.
		desk_receipt = self._draft_receipt(entry)
		desk_receipt.submit()
		self.assertEqual(stock.list_transit(self.profile.name, progress="received")["data"], [])
		self.profile.db_set("warehouse", self.target)
		history = stock.list_transit(self.profile.name, progress="received")["data"]
		self.assertEqual([row.name for row in history], [entry.name])
		self.assertEqual(history[0].receipt_status, "Received")

	def test_stale_review_is_rejected_after_native_partial_receipt(self):
		from erpnext.stock.doctype.stock_entry.stock_entry import make_stock_in_entry

		entry = self._dispatch()
		quote = self._review(entry)
		partial = make_stock_in_entry(entry.name)
		partial.items[0].qty = 1
		partial.insert()
		partial.submit()
		listing = stock.list_transit(self.profile.name, progress="partial")
		self.assertTrue(listing["ok"], listing)
		self.assertEqual(listing["data"][0]["receipt_status"], "Partially received")
		details = stock.stock_entry_details(self.profile.name, entry.name)
		self.assertTrue(details["ok"], details)
		self.assertEqual(details["data"]["status"], "Partially received")
		self.assertFalse(stock.end_transit(self.profile.name, entry.name, quote["fingerprint"])["ok"])
		fresh = self._review(entry)
		self.assertEqual(fresh["items"][0]["stock_qty"], 2)
		response = stock.end_transit(self.profile.name, entry.name, fresh["fingerprint"])
		self.assertTrue(response["ok"], response)
		self.assertEqual(self._qty(self.target), 3)

	def test_cashier_without_stock_permissions_cannot_create_or_receive(self):
		entry = self._dispatch()
		quote = self._review(entry)
		user = f"stock-cashier-{self.token}@example.test"
		frappe.get_doc(
			{
				"doctype": "User",
				"email": user,
				"first_name": "Stock permission test",
				"send_welcome_email": 0,
				"roles": [{"role": "Sales User"}],
			}
		).insert()
		self.profile.append("applicable_for_users", {"user": user})
		self.profile.save()
		opening = frappe.get_doc(
			{
				"doctype": "POS Opening Entry",
				"company": self.company,
				"pos_profile": self.profile.name,
				"user": user,
				"period_start_date": frappe.utils.now_datetime(),
				"balance_details": [
					{"mode_of_payment": row.mode_of_payment} for row in self.profile.payments
				],
			}
		)
		opening.submit()
		self.profile.db_set("vunapos_allow_stock_entry_creation", 1)
		args = (
			self.profile.name,
			"Material Issue",
			self.target,
			"",
			[{"item_code": self.item, "qty": 1}],
			[],
			{},
		)
		shared, private = (stock.create_stock_entry(*args)["data"] for _ in range(2))
		from frappe.share import add_docshare

		add_docshare("Stock Entry", shared["name"], user, read=1)
		add_docshare("POS Profile", self.profile.name, user, read=1)
		add_docshare("Warehouse", self.target, user, read=1)
		frappe.set_user(user)
		capabilities = stock.capabilities(self.profile.name)
		self.assertTrue(capabilities["ok"], capabilities)
		caps = capabilities["data"]
		self.assertTrue(caps["can_view_entries"])
		self.assertFalse(caps["can_create_entry"])
		listing = stock.pos_stock_entries(self.profile.name)
		self.assertTrue(listing["ok"], listing)
		self.assertEqual([row.name for row in listing["data"]], [shared["name"]])
		details = stock.pos_stock_entry_details(self.profile.name, shared["name"])
		self.assertTrue(details["ok"], details)
		self.assertFalse(details["data"]["can_submit"])
		self.assertFalse(stock.pos_stock_entry_details(self.profile.name, private["name"])["ok"])
		self.assertFalse(stock.create_stock_entry(*args)["ok"])
		self.assertFalse(
			stock.submit_stock_entry(self.profile.name, shared["name"], shared["modified"])["ok"]
		)
		response = self._request()
		self.assertFalse(response["ok"], response)
		self.assertEqual(response["errors"][0]["code"], "PermissionError")
		self.assertFalse(stock.end_transit(self.profile.name, entry.name, quote["fingerprint"])["ok"])

	def test_request_sales_uom_is_converted_to_stock_quantity(self):
		uom = f"_Test Request Case {self.token}"
		frappe.get_doc({"doctype": "UOM", "uom_name": uom, "must_be_whole_number": 1}).insert()
		item = frappe.get_doc("Item", self.item)
		item.append("uoms", {"uom": uom, "conversion_factor": 24})
		item.save()
		response = self._request(qty=2, uom=uom)
		self.assertTrue(response["ok"], response)
		request = frappe.get_doc("Material Request", response["data"]["name"])
		self.assertEqual(request.items[0].stock_qty, 48)

	def _tracked_receipt(self, serial=False, resume=False, partial=False, exact=False, multi=False):
		from erpnext.stock.doctype.stock_entry.stock_entry_utils import make_stock_entry

		from vunapos.tests.helpers import ensure_test_batch_item

		frappe.db.set_single_value("Stock Settings", "use_serial_batch_fields", 0)
		self.item = ensure_test_batch_item(f"_Test Transit Tracked {self.token}", has_serial_no=int(serial))
		self.uom = frappe.get_cached_value("Item", self.item, "stock_uom")
		batch = frappe.get_doc(
			{"doctype": "Batch", "batch_id": f"TRANSIT-{self.token}", "item": self.item}
		).insert()
		serials = [f"TR-{self.token}-{i}" for i in range(3)] if serial else []
		for number in serials:
			frappe.get_doc(
				{"doctype": "Serial No", "serial_no": number, "item_code": self.item, "batch_no": batch.name}
			).insert()
		make_stock_entry(
			item_code=self.item,
			to_warehouse=self.source,
			qty=3,
			rate=100,
			batch_no=batch.name,
			serial_no=serials,
		)
		batches = {batch.name: 3}
		if multi:
			second = frappe.get_doc(
				{"doctype": "Batch", "batch_id": f"TRANSIT-SECOND-{self.token}", "item": self.item}
			).insert()
			make_stock_entry(
				item_code=self.item, to_warehouse=self.source, qty=2, rate=100, batch_no=second.name
			)
			batches = {batch.name: 1, second.name: 2}
		requested = self._request()
		self.assertTrue(requested["ok"], requested)
		request = frappe.get_doc("Material Request", requested["data"]["name"])
		entry = make_stock_entry(
			item_code=self.item,
			from_warehouse=self.source,
			to_warehouse=self.transit,
			qty=3,
			rate=100,
			batches=batches,
			serial_no=serials,
			add_to_transit=1,
			do_not_save=True,
		)
		entry.items[0].material_request = request.name
		entry.items[0].material_request_item = request.items[0].name
		entry.insert()
		entry.submit()
		quote = self._review(entry)
		if exact:
			details = stock.stock_entry_details(self.profile.name, entry.name)
			self.assertTrue(details["ok"], details)
			tracking = details["data"]["items"][0]["tracking"]
			self.assertEqual(sum(row["qty"] for row in tracking), 3)
			selected = [{**tracking[-1], "qty": 1}]
			choice = [{"source_row": entry.items[0].name, "qty": 1, "allocations": selected}]
			for invalid in (
				[{**selected[0], "batch_no": "NOT-DISPATCHED"}],
				[{**selected[0], "qty": 2}],
				selected + selected,
				[{**selected[0], "qty": -1}],
				[{**selected[0], "qty": True}],
			):
				bad = stock.end_transit(
					self.profile.name,
					entry.name,
					quote["fingerprint"],
					[{**choice[0], "allocations": invalid}],
					"invalid-exact",
				)
				self.assertFalse(bad["ok"], bad)
				self.assertEqual(self._qty(self.target), 0)
			response = stock.end_transit(
				self.profile.name, entry.name, quote["fingerprint"], choice, "exact-first"
			)
			self.assertTrue(response["ok"], response)
			first = frappe.get_doc("Stock Entry", response["data"]["name"])
			bundle = frappe.get_doc("Serial and Batch Bundle", first.items[0].serial_and_batch_bundle)
			self.assertEqual(
				[(row.batch_no, row.serial_no, abs(row.qty)) for row in bundle.entries],
				[(selected[0]["batch_no"], selected[0]["serial_no"], 1)],
			)
			self.assertEqual(
				stock.end_transit(self.profile.name, entry.name, quote["fingerprint"], choice, "exact-first")[
					"data"
				]["name"],
				first.name,
			)
			changed = stock.end_transit(
				self.profile.name,
				entry.name,
				quote["fingerprint"],
				[{**choice[0], "allocations": []}],
				"exact-first",
			)
			self.assertFalse(changed["ok"], changed)
			self.assertEqual(self._qty(self.target), 1)
			fresh = self._review(entry)
			if serial:
				reused = stock.end_transit(
					self.profile.name, entry.name, fresh["fingerprint"], choice, "reused-serial"
				)
				self.assertFalse(reused["ok"], reused)
			rest = stock.stock_entry_details(self.profile.name, entry.name)["data"]["items"][0]["tracking"]
			self.assertEqual(sum(row["qty"] for row in rest), 2)
			response = stock.end_transit(
				self.profile.name,
				entry.name,
				fresh["fingerprint"],
				[{"source_row": entry.items[0].name, "qty": 2, "allocations": rest}],
				"exact-rest",
			)
		elif partial:
			response = stock.end_transit(
				self.profile.name,
				entry.name,
				quote["fingerprint"],
				[{"source_row": entry.items[0].name, "qty": 1}],
				"tracked-first",
			)
			if serial:
				self.assertFalse(response["ok"], response)
				self.assertIn("exact batches or serial", response["errors"][0]["message"])
				self.assertEqual(self._qty(self.target), 0)
				response = stock.end_transit(self.profile.name, entry.name, quote["fingerprint"])
			else:
				self.assertTrue(response["ok"], response)
				self.assertEqual(self._qty(self.target), 1)
				fresh = self._review(entry)
				self.assertEqual(fresh["items"][0]["stock_qty"], 2)
				response = stock.end_transit(
					self.profile.name,
					entry.name,
					fresh["fingerprint"],
					[{"source_row": entry.items[0].name, "qty": 2}],
					"tracked-rest",
				)
		elif resume:
			draft = self._draft_receipt(entry)
			details = stock.receipt_details(self.profile.name, entry.name, draft.name)
			self.assertTrue(details["ok"], details)
			response = stock.complete_receipt(
				self.profile.name, entry.name, draft.name, details["data"]["review"]
			)
		else:
			response = stock.end_transit(self.profile.name, entry.name, quote["fingerprint"])
		self.assertTrue(response["ok"], response)
		receipt = frappe.get_doc("Stock Entry", response["data"]["name"])
		self.assertEqual(self._qty(self.target), 3)
		bundle = frappe.get_doc("Serial and Batch Bundle", receipt.items[0].serial_and_batch_bundle)
		self.assertTrue({row.batch_no for row in bundle.entries}.issubset(set(batches)))
		if serial and not exact:
			self.assertEqual({row.serial_no for row in bundle.entries}, set(serials))

	def test_end_transit_preserves_native_batch_bundle(self):
		self._tracked_receipt()

	def test_end_transit_preserves_native_serial_and_batch_bundle(self):
		self._tracked_receipt(serial=True)

	def test_existing_draft_receipt_preserves_native_batch_bundle(self):
		self._tracked_receipt(resume=True)

	def test_existing_draft_receipt_preserves_native_serial_and_batch_bundle(self):
		self._tracked_receipt(serial=True, resume=True)

	def test_partial_batch_receipts_preserve_tracking_across_receipts(self):
		self._tracked_receipt(partial=True)

	def test_partial_serial_receipt_requires_exact_identifier_selection(self):
		self._tracked_receipt(serial=True, partial=True)

	def test_partial_serial_receipts_select_exact_dispatched_identifiers(self):
		self._tracked_receipt(serial=True, exact=True)

	def test_partial_multi_batch_receipts_select_exact_dispatched_batches(self):
		self._tracked_receipt(multi=True, exact=True)

	def test_mixed_warehouse_draft_receipt_remains_desk_only(self):
		entry = self._dispatch()
		draft = self._draft_receipt(entry)
		other = self._warehouse("Other Receipt Target")
		row = draft.items[0]
		row.qty = 2
		part = row.as_dict()
		part.update(name=None, qty=1, t_warehouse=other)
		draft.append("items", part)
		draft.save()
		details = stock.receipt_details(self.profile.name, entry.name, draft.name)
		self.assertTrue(details["ok"], details)
		self.assertTrue(details["data"]["has_other_warehouses"])
		self.assertFalse(details["data"]["can_submit"])
		self.assertIn("Desk", details["data"]["blocking_reason"])
		response = stock.complete_receipt(
			self.profile.name, entry.name, draft.name, details["data"]["review"]
		)
		self.assertFalse(response["ok"], response)
		self.assertEqual(frappe.get_doc("Stock Entry", draft.name).docstatus, 0)
		self.assertEqual(self._qty(self.target), 0)
		self.assertEqual(self._qty(other), 0)
		self.assertEqual(self._qty(self.transit), 3)
		# The mixed draft is Desk-only, not a reason to block this warehouse's
		# remaining transit rows. POS creates its own receipt without splitting
		# or modifying anyone else's draft.
		before = frappe.get_doc("Stock Entry", draft.name).as_dict()
		transfer = stock.stock_entry_details(self.profile.name, entry.name)
		self.assertTrue(transfer["ok"], transfer)
		self.assertTrue(transfer["data"]["receipts"][0]["has_other_warehouses"])
		quote = self._review(entry)
		response = stock.end_transit(self.profile.name, entry.name, quote["fingerprint"])
		self.assertTrue(response["ok"], response)
		self.assertNotEqual(response["data"]["name"], draft.name)
		received = frappe.get_doc("Stock Entry", response["data"]["name"])
		self.assertEqual({row.t_warehouse for row in received.items}, {self.target})
		self.assertEqual(self._qty(self.target), 3)
		self.assertEqual(self._qty(other), 0)
		draft = frappe.get_doc("Stock Entry", draft.name)
		self.assertEqual(draft.as_dict(), before)
		# A later Desk submission must not be able to receive the same stock twice.
		with self.assertRaises(frappe.ValidationError):
			draft.submit()
