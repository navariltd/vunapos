from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase
from frappe.utils import nowdate

from vunapos.api.sales import (
	checkout_invoice,
	hold_invoice,
	list_held_invoices,
	restore_invoice,
	update_invoice_from_cart,
)
from vunapos.services.invoice_history_service import (
	_sales_order_status,
	get_invoice_details,
	get_invoice_history,
	receipt_status,
)
from vunapos.services.invoice_return_service import (
	create_invoice_return,
	get_return_preview,
)
from vunapos.services.invoice_service import update_item
from vunapos.tests.helpers import (
	create_invoice_with_item,
	ensure_open_pos_opening_entry,
	ensure_test_customer,
	ensure_test_pos_profile,
)


class TestVunaPOSInvoiceHistory(IntegrationTestCase):
	def setUp(self):
		self.profile = ensure_test_pos_profile()
		self.customer = ensure_test_customer()
		self.opening_entry = ensure_open_pos_opening_entry(self.profile)

	def test_sales_order_history_treats_string_draft_status_as_draft(self):
		row = frappe._dict({"docstatus": "0", "rounded_total": 100, "grand_total": 100, "advance_paid": 0})
		self.assertEqual(_sales_order_status(row), "Draft")

	def test_restored_batches_reallocate_in_stock_units_across_rows(self):
		from vunapos.services.invoice_service import _refresh_restored_batches

		rows = [
			{
				"item_code": "BATCHED",
				"qty": 1,
				"conversion_factor": 24,
				"has_batch_no": 1,
				"warehouse": "WH",
				"batch_no": "OLD",
				"serial_and_batch_bundle": "OLD-BUNDLE",
				"batch_allocations": [{"batch_no": "OLD", "qty": 24}],
			}
			for _ in range(2)
		]
		with patch(
			"vunapos.services.invoice_service.get_item_batches",
			return_value={
				"batches": [
					{"batch_no": "FIRST", "available_qty": 30},
					{"batch_no": "SECOND", "available_qty": 20},
				]
			},
		) as lookup:
			_refresh_restored_batches({"items": rows}, frappe._dict(warehouse="WH"))
			lookup.assert_called_once_with("BATCHED", warehouse="WH")
		self.assertEqual([(a["batch_no"], a["qty"]) for a in rows[0]["batch_allocations"]], [("FIRST", 24)])
		self.assertEqual(
			[(a["batch_no"], a["qty"]) for a in rows[1]["batch_allocations"]], [("FIRST", 6), ("SECOND", 18)]
		)
		self.assertIsNone(rows[1]["batch_no"])
		self.assertIsNone(rows[0]["serial_and_batch_bundle"])
		self.assertEqual(rows[0]["qty"], 1)

	def test_restore_keeps_valid_batch_selection_and_skips_serials(self):
		from vunapos.services.invoice_service import _refresh_restored_batches

		row = {
			"item_code": "BATCHED",
			"qty": 2,
			"has_batch_no": 1,
			"batch_allocations": [{"batch_no": "CHOSEN", "qty": 2}],
		}
		serial = {"item_code": "SERIAL", "qty": 1, "has_batch_no": 1, "has_serial_no": 1}
		with patch(
			"vunapos.services.invoice_service.get_item_batches",
			return_value={
				"batches": [
					{"batch_no": "EARLIER", "available_qty": 5},
					{"batch_no": "CHOSEN", "available_qty": 5},
				]
			},
		) as lookup:
			_refresh_restored_batches({"items": [row, serial]}, frappe._dict(warehouse="WH"))
			lookup.assert_called_once_with("BATCHED", warehouse="WH")
		self.assertEqual(row["batch_allocations"][0]["batch_no"], "CHOSEN")

	def test_restore_rejects_insufficient_batch_stock(self):
		from vunapos.services.invoice_service import _refresh_restored_batches

		row = {"item_code": "BATCHED", "qty": 24, "has_batch_no": 1, "batch_allocations": []}
		with patch(
			"vunapos.services.invoice_service.get_item_batches",
			return_value={"batches": [{"batch_no": "B", "available_qty": 23}]},
		):
			with self.assertRaises(frappe.ValidationError) as caught:
				_refresh_restored_batches({"items": [row]}, frappe._dict(warehouse="WH"))
		self.assertEqual(caught.exception.vuna_error_code, "INSUFFICIENT_BATCH_STOCK")

	def test_history_payment_details_are_page_scoped_without_changing_summary(self):
		rows = [
			frappe._dict(
				name=f"HISTORY-{index}",
				docstatus=1,
				is_return=0,
				grand_total=100,
				outstanding_amount=0,
				paid_amount=100,
				vunapos_credit_sale=0,
			)
			for index in range(100)
		]
		with (
			patch(
				"vunapos.services.invoice_history_service.resolve_pos_profile",
				return_value=frappe._dict(name="QA", company="QA"),
			),
			patch("vunapos.services.invoice_history_service.get_invoice_mode", return_value="Sales Invoice"),
			patch("vunapos.services.invoice_history_service.workflow_enabled_for", return_value=False),
			patch("frappe.get_list", return_value=rows),
			patch("frappe.get_all", return_value=[]) as payments,
			patch("vunapos.services.checkout_receipt_service.checkout_receipts", return_value={}) as receipts,
		):
			result = get_invoice_history(current_shift=0, start=25, page_length=25, status="Paid")
			self.assertEqual(len(result["invoices"]), 25)
			self.assertEqual(result["summary"]["invoice_count"], 100)
			self.assertEqual(result["summary"]["gross_sales"], 10000)
			self.assertTrue(result["has_more"])
			names = [row.name for row in rows[25:50]]
			receipts.assert_called_once_with(names)
			for call in payments.call_args_list:
				self.assertEqual(call.kwargs["filters"]["parent"], ["in", names])

	def test_payment_mode_filter_checks_candidates_before_slicing(self):
		from vunapos.services.invoice_history_service import _payment_history_rows

		rows = [frappe._dict(name=f"ROW-{index}") for index in range(100)]
		self.assertEqual(_payment_history_rows(rows, 25, 25, "Cash"), rows)
		self.assertEqual(_payment_history_rows(rows, 25, 25, None), rows[25:50])

	def test_order_combined_search_preserves_profile_and_draft_scope(self):
		for document_type in ("Order", "Draft Order"):
			with (
				self.subTest(document_type=document_type),
				patch("frappe.get_list", return_value=[]) as query,
			):
				get_invoice_history(
					pos_profile=self.profile,
					document_type=document_type,
					current_shift=0,
					search=" Customer ",
				)
				call = next(call for call in query.call_args_list if call.args[0] == "Sales Order")
				self.assertEqual(call.kwargs["filters"]["vunapos_pos_profile"], self.profile)
				self.assertIn("docstatus", call.kwargs["fields"])
				self.assertEqual(call.kwargs["limit"], 51)
				self.assertEqual(call.kwargs["offset"], 0)
				self.assertEqual(
					call.kwargs["filters"]["docstatus"],
					0 if document_type == "Draft Order" else ["in", [1, 2]],
				)
				self.assertEqual(
					call.kwargs["or_filters"],
					{field: ["like", "%Customer%"] for field in ("name", "customer", "customer_name")},
				)

	def test_unified_order_history_includes_real_drafts_without_changing_legacy_scope(self):
		from vunapos.services.invoice_service import create_draft_invoice

		draft = create_draft_invoice(pos_profile=self.profile, invoice_doctype="Sales Order")
		for mode in ("All Orders", "Draft Order"):
			with self.subTest(mode=mode):
				result = get_invoice_history(
					pos_profile=self.profile,
					document_type=mode,
					current_shift=0,
					invoice=draft["name"],
				)
				self.assertEqual([row["name"] for row in result["invoices"]], [draft["name"]])
				self.assertEqual(result["invoices"][0]["docstatus"], 0)
				self.assertEqual(result["summary"]["gross_sales"], 0)
		for status in ("Draft", "Submitted", "Cancelled"):
			with self.subTest(status=status):
				result = get_invoice_history(
					pos_profile=self.profile,
					document_type="All Orders",
					current_shift=0,
					invoice=draft["name"],
					status=status,
				)
				self.assertEqual(len(result["invoices"]), 1 if status == "Draft" else 0)
		legacy = get_invoice_history(
			pos_profile=self.profile,
			document_type="Order",
			current_shift=0,
			invoice=draft["name"],
			status="Draft",
		)
		self.assertEqual(legacy["invoices"], [])

	def test_sales_order_history_uses_erpnext_native_status(self):
		row = frappe._dict(
			{"status": "To Deliver and Bill", "docstatus": 1, "rounded_total": 100, "grand_total": 100}
		)
		self.assertEqual(_sales_order_status(row), "To Deliver and Bill")

	def test_lists_submitted_vunapos_invoice_in_current_shift(self):
		invoice = create_invoice_with_item("Sales Invoice")
		self.assertEqual(
			receipt_status(self.profile, invoice["name"], "Sales Invoice"),
			{"docstatus": 0, "queue_status": None},
		)
		amount = invoice["totals"]["rounded_total"] or invoice["totals"]["grand_total"]
		mode = frappe.get_doc("POS Profile", self.profile).get("payments")[0].mode_of_payment
		response = checkout_invoice(
			invoice["doctype"],
			invoice["name"],
			payments=[{"mode_of_payment": mode, "amount": amount}],
		)
		self.assertTrue(response["ok"], response)

		history = get_invoice_history(pos_profile=self.profile, current_shift=1)
		row = next(value for value in history["invoices"] if value["name"] == invoice["name"])
		self.assertEqual(row["status"], "Paid")
		self.assertEqual(row["vunapos_opening_entry"], self.opening_entry)
		self.assertEqual(row["payments"][0]["mode_of_payment"], mode)
		self.assertGreaterEqual(history["summary"]["gross_sales"], amount)
		details = get_invoice_details(pos_profile=self.profile, invoice_name=invoice["name"])
		self.assertEqual(details["name"], invoice["name"])
		self.assertEqual(details["cashier"], frappe.session.user)
		self.assertTrue(details["items"])
		self.assertEqual(details["payments"][0]["mode_of_payment"], mode)

		for search in (invoice["name"], row["customer"], row["customer_name"]):
			with self.subTest(search=search):
				matched = get_invoice_history(pos_profile=self.profile, current_shift=1, search=search)
				self.assertIn(invoice["name"], [value["name"] for value in matched["invoices"]])
				paged = get_invoice_history(
					pos_profile=self.profile, current_shift=1, search=search, start=1, page_length=1
				)
				self.assertEqual(matched["summary"], paged["summary"])
		missing = get_invoice_history(
			pos_profile=self.profile, current_shift=1, search="not-a-real-invoice-or-customer"
		)
		self.assertEqual(missing["invoices"], [])
		self.assertEqual(missing["summary"]["invoice_count"], 0)
		scoped = get_invoice_history(
			pos_profile=self.profile, current_shift=1, search=invoice["name"], customer="not-the-customer"
		)
		self.assertEqual(scoped["invoices"], [])

	def test_held_draft_reaches_paid_history_with_edited_quantity(self):
		invoice = create_invoice_with_item("Sales Invoice")
		key = (invoice["doctype"], invoice["name"])
		self.assertTrue(hold_invoice(*key)["ok"])
		self.assertIn(key[1], [row["name"] for row in list_held_invoices(pos_profile=self.profile)["data"]])
		self.assertTrue(restore_invoice(*key)["ok"])
		updated = update_invoice_from_cart(
			*key, items=[{"item_code": invoice["items"][0]["item_code"], "qty": 2}]
		)
		self.assertTrue(updated["ok"], updated)
		totals = updated["data"]["totals"]
		amount = totals["rounded_total"] or totals["grand_total"]
		mode = frappe.get_doc("POS Profile", self.profile).payments[0].mode_of_payment
		result = checkout_invoice(*key, payments=[{"mode_of_payment": mode, "amount": amount}])
		self.assertTrue(result["ok"], result)
		self.assertNotIn(
			key[1], [row["name"] for row in list_held_invoices(pos_profile=self.profile)["data"]]
		)
		history = get_invoice_history(pos_profile=self.profile, current_shift=1, invoice=key[1])
		self.assertEqual([(row["name"], row["status"]) for row in history["invoices"]], [(key[1], "Paid")])
		details = get_invoice_details(pos_profile=self.profile, invoice_name=key[1])
		self.assertEqual(details["items"][0]["qty"], 2)
		self.assertEqual(details["payments"][0]["amount"], amount)

	def test_filters_history_by_customer_and_invoice_number(self):
		history = get_invoice_history(
			pos_profile=self.profile,
			customer="customer-that-does-not-exist",
			invoice="missing-invoice",
			current_shift=0,
		)
		self.assertEqual(history["invoices"], [])
		self.assertEqual(history["summary"]["invoice_count"], 0)

	def test_identifies_and_filters_credit_sales(self):
		frappe.db.set_value(
			"POS Profile", self.profile, "vunapos_allow_credit_sales", 1, update_modified=False
		)
		frappe.clear_cache(doctype="POS Profile")
		invoice = create_invoice_with_item("Sales Invoice")
		amount = invoice["totals"]["rounded_total"] or invoice["totals"]["grand_total"]
		response = checkout_invoice(
			invoice["doctype"],
			invoice["name"],
			payments=[],
			is_credit_sale=True,
			due_date=nowdate(),
		)
		self.assertTrue(response["ok"], response)

		history = get_invoice_history(pos_profile=self.profile, current_shift=1, sale_type="Credit Sale")
		row = next(value for value in history["invoices"] if value["name"] == invoice["name"])
		self.assertTrue(row["vunapos_credit_sale"])
		self.assertEqual(str(row["due_date"]), nowdate())
		self.assertGreaterEqual(history["summary"]["credit_sales"], amount)
		self.assertGreaterEqual(history["summary"]["credit_outstanding"], amount)

		cash_history = get_invoice_history(pos_profile=self.profile, current_shift=1, sale_type="Cash Sale")
		self.assertNotIn(invoice["name"], [row["name"] for row in cash_history["invoices"]])

	def test_creates_partial_credit_note_and_prevents_over_return(self):
		invoice = create_invoice_with_item("Sales Invoice")
		invoice = update_item(invoice["doctype"], invoice["name"], invoice["items"][0]["row_name"], 3)
		amount = invoice["totals"]["rounded_total"] or invoice["totals"]["grand_total"]
		mode = frappe.get_doc("POS Profile", self.profile).get("payments")[0].mode_of_payment
		response = checkout_invoice(
			invoice["doctype"], invoice["name"], payments=[{"mode_of_payment": mode, "amount": amount}]
		)
		self.assertTrue(response["ok"], response)

		preview = get_return_preview(self.profile, invoice["name"])
		self.assertEqual(preview["items"][0]["returnable_qty"], 3)
		key = frappe.generate_hash(length=20)
		result = create_invoice_return(
			self.profile,
			invoice["name"],
			[{"row_name": invoice["items"][0]["row_name"], "qty": 1}],
			"Customer returned the item",
			key,
		)
		credit_note = frappe.get_doc("Sales Invoice", result["invoice"]["name"])
		self.assertEqual(credit_note.return_against, invoice["name"])
		# A one-row page uses SQL aggregation; a large page uses the in-memory
		# projection. Both must include returns and yield identical totals.
		small = get_invoice_history(pos_profile=self.profile, current_shift=1, page_length=1)
		large = get_invoice_history(pos_profile=self.profile, current_shift=1, page_length=200)
		self.assertEqual(small["summary"], large["summary"])
		self.assertEqual(credit_note.items[0].qty, -1)
		self.assertEqual(credit_note.vunapos_opening_entry, self.opening_entry)
		self.assertIn("Customer returned the item", credit_note.remarks)

		preview = get_return_preview(self.profile, invoice["name"])
		self.assertEqual(preview["items"][0]["returnable_qty"], 2)
		duplicate = create_invoice_return(
			self.profile,
			invoice["name"],
			[{"row_name": invoice["items"][0]["row_name"], "qty": 1}],
			"Retry",
			key,
		)
		self.assertTrue(duplicate["duplicate"])
		self.assertEqual(duplicate["invoice"]["name"], credit_note.name)

		with self.assertRaises(frappe.ValidationError) as context:
			create_invoice_return(
				self.profile,
				invoice["name"],
				[{"row_name": invoice["items"][0]["row_name"], "qty": 3}],
				"Too many",
				frappe.generate_hash(length=20),
			)
		self.assertEqual(context.exception.vuna_error_code, "RETURN_QUANTITY_EXCEEDED")

	def test_partial_payment_return_matches_erpnext_desk_refund(self):
		frappe.db.set_value("POS Profile", self.profile, "allow_partial_payment", 1, update_modified=False)
		try:
			invoice = create_invoice_with_item("Sales Invoice")
			invoice = update_item(invoice["doctype"], invoice["name"], invoice["items"][0]["row_name"], 3)
			mode = frappe.get_doc("POS Profile", self.profile).get("payments")[0].mode_of_payment
			response = checkout_invoice(
				invoice["doctype"], invoice["name"], payments=[{"mode_of_payment": mode, "amount": 150}]
			)
			self.assertTrue(response["ok"], response)
			self.assertEqual(frappe.db.get_value("Sales Invoice", invoice["name"], "outstanding_amount"), 150)

			result = create_invoice_return(
				self.profile,
				invoice["name"],
				[{"row_name": invoice["items"][0]["row_name"], "qty": 1}],
				"Partial sale return",
				frappe.generate_hash(length=20),
			)
			credit_note = frappe.get_doc("Sales Invoice", result["invoice"]["name"])
			self.assertEqual(credit_note.grand_total, -100)
			self.assertEqual(credit_note.paid_amount, -100)
			self.assertEqual(credit_note.payments[0].amount, -100)
			self.assertEqual(credit_note.outstanding_amount, 0)
			self.assertEqual(frappe.db.get_value("Sales Invoice", invoice["name"], "outstanding_amount"), 150)
		finally:
			frappe.db.set_value(
				"POS Profile", self.profile, "allow_partial_payment", 0, update_modified=False
			)
