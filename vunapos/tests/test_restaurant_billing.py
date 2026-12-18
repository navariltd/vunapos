from unittest.mock import patch
from uuid import uuid4

import frappe
from frappe.tests import IntegrationTestCase

from vunapos.api import restaurant
from vunapos.tests import test_kitchen_service as fixtures
from vunapos.tests.helpers import ensure_test_user, set_invoice_mode


class TestRestaurantBilling(IntegrationTestCase):
	tearDown = fixtures.TestKitchenService.tearDown
	_item = fixtures.TestKitchenService._item
	_raw_item = fixtures.TestKitchenService._raw_item
	_station = fixtures.TestKitchenService._station
	_send = fixtures.TestKitchenService._send
	_tickets = fixtures.TestKitchenService._tickets

	def setUp(self):
		fixtures.TestKitchenService.setUp(self)
		set_invoice_mode("Sales Invoice")
		frappe.db.set_value(
			"POS Profile",
			self.profile.name,
			{"vunapos_complete_preparation_on_billing": 0, "vunapos_checkout_payment_entries": 0},
		)
		frappe.clear_document_cache("POS Profile", self.profile.name)

	def _ready(self, qty=2):
		placed = self._send(items=[{"item_code": self.item, "qty": qty, "line_id": str(uuid4())}])
		self.assertTrue(placed["ok"], placed)
		for ticket in self._tickets(placed["data"]["name"]):
			for action, expected in (("Accept", "Sent"), ("Start", "Accepted"), ("Ready", "Preparing")):
				result = restaurant.kitchen_action(ticket, action, str(uuid4()), expected)
				self.assertTrue(result["ok"], result)
		return placed["data"]["name"]

	def _preview(self, profile=None):
		response = restaurant.preview_session_bill(self.session, profile or self.profile.name)
		self.assertTrue(response["ok"], response)
		return response["data"]

	def _checkout(self, preview=None, profile=None, payments=None):
		preview = preview or self._preview(profile)
		total = preview["invoice"]["totals"]["rounded_total"] or preview["invoice"]["totals"]["grand_total"]
		return restaurant.checkout_session(
			self.session,
			profile or self.profile.name,
			preview["fingerprint"],
			payments
			if payments is not None
			else [{"mode_of_payment": self.profile.payments[0].mode_of_payment, "amount": total}],
		)

	def test_print_unpaid_bill_does_not_bill_produce_or_release_the_visit(self):
		self.assertTrue(self._send()["ok"])
		preview = self._preview()
		before = {
			doctype: frappe.db.count(doctype)
			for doctype in ("Sales Invoice", "POS Invoice", "Stock Entry", "Payment Entry")
		}
		visit = frappe.get_doc("Restaurant Session", self.session).as_dict()
		for _ in range(2):
			response = restaurant.render_session_bill(self.session, self.profile.name, preview["fingerprint"])
			self.assertTrue(response["ok"], response)
			self.assertIn(self.session, response["data"]["html"])
			self.assertIn(self.item, response["data"]["html"])
		for doctype, count in before.items():
			self.assertEqual(frappe.db.count(doctype), count)
		self.assertEqual(frappe.get_doc("Restaurant Session", self.session).as_dict(), visit)

	def test_unpaid_bill_requires_an_up_to_date_review(self):
		self.assertTrue(self._send()["ok"])
		preview = self._preview()
		self.assertTrue(self._send()["ok"])
		response = restaurant.render_session_bill(self.session, self.profile.name, preview["fingerprint"])
		self.assertFalse(response["ok"], response)
		self.assertEqual(response["errors"][0]["code"], "SESSION_BILL_CHANGED")

	def _print_format(self, doctype="Sales Invoice"):
		name = f"_Test Restaurant Bill {uuid4().hex[:8]}"
		previous = self.profile.get("print_format")
		frappe.get_doc(
			{
				"doctype": "Print Format",
				"name": name,
				"doc_type": doctype,
				"custom_format": 1,
				"print_format_type": "Jinja",
				"html": "<h1>MY PROFILE DESIGN</h1><p>{{ doc.name | e }}</p><p>{{ doc.docstatus }}</p><p>{{ doc.paid_amount }}</p><p>{{ doc.outstanding_amount }}</p><p>{{ doc.vunapos_restaurant_session | e }}</p>{% if doc.docstatus == 0 %}<strong>PLEASE PAY AT COUNTER</strong>{% endif %}",
			}
		).insert(ignore_permissions=True)
		frappe.db.set_value("POS Profile", self.profile.name, "print_format", name)
		frappe.clear_document_cache("POS Profile", self.profile.name)

		def restore_format():
			frappe.set_user("Administrator")
			frappe.db.set_value("POS Profile", self.profile.name, "print_format", previous)
			frappe.clear_document_cache("POS Profile", self.profile.name)
			frappe.clear_document_cache("Print Format", name)

		self.addCleanup(restore_format)
		return name

	def test_unpaid_bill_asks_for_the_restaurant_receipt_when_profile_has_no_format(self):
		frappe.db.set_value("POS Profile", self.profile.name, "print_format", None)
		frappe.clear_document_cache("POS Profile", self.profile.name)
		self.assertTrue(self._send()["ok"])
		preview = self._preview()
		with patch("vunapos.services.print_service.resolve_print_format", return_value="Standard") as resolve:
			response = restaurant.render_session_bill(self.session, self.profile.name, preview["fingerprint"])
		self.assertTrue(response["ok"], response)
		resolve.assert_called_once_with("Sales Invoice", None, restaurant=True)
		self.assertEqual(response["data"]["print_format"], "Standard")

	def test_unpaid_bill_prints_on_the_restaurant_receipt_by_default(self):
		frappe.db.set_value("POS Profile", self.profile.name, "print_format", None)
		frappe.clear_document_cache("POS Profile", self.profile.name)
		self.assertTrue(self._send()["ok"])
		preview = self._preview()
		response = restaurant.render_session_bill(self.session, self.profile.name, preview["fingerprint"])
		self.assertTrue(response["ok"], response)
		html = response["data"]["html"]
		self.assertEqual(response["data"]["print_format"], "Restaurant Receipt")
		self.assertIn("Unpaid · not a receipt", html)
		self.assertIn(self.session, html)
		self.assertIn(self.item, html)
		self.assertNotIn("PAID</div>", html)

	def test_paid_restaurant_receipt_uses_the_restaurant_receipt_by_default(self):
		from vunapos.services.print_service import render_invoice

		frappe.db.set_value("POS Profile", self.profile.name, "print_format", None)
		frappe.clear_document_cache("POS Profile", self.profile.name)
		self._ready()
		result = self._checkout()
		self.assertTrue(result["ok"], result)
		invoice = result["data"]["invoice"]
		printed = render_invoice(invoice["doctype"], invoice["name"])
		self.assertEqual(printed["print_format"], "Restaurant Receipt")
		self.assertIn(invoice["name"], printed["html"])
		self.assertIn(self.session, printed["html"])
		self.assertIn(self.item, printed["html"])
		self.assertIn("rcpt-paid", printed["html"])
		# A format the till asks for (the POS Profile's) still wins.
		self.assertEqual(
			render_invoice(invoice["doctype"], invoice["name"], "Standard")["print_format"], "Standard"
		)

	def test_unpaid_bill_uses_profile_print_format_and_user_defined_watermarks(self):
		name = self._print_format()
		self.assertTrue(self._send()["ok"])
		preview = self._preview()
		with patch("frappe.get_print", wraps=frappe.get_print) as render:
			response = restaurant.render_session_bill(self.session, self.profile.name, preview["fingerprint"])
		self.assertTrue(response["ok"], response)
		self.assertEqual(render.call_args.args, ("Restaurant Session",))
		self.assertEqual(render.call_args.kwargs["name"], self.session)
		snapshot = render.call_args.kwargs["doc"]
		self.assertEqual(snapshot.doctype, "Sales Invoice")
		self.assertEqual(snapshot.docstatus, 0)
		self.assertEqual(snapshot.paid_amount, 0)
		self.assertGreater(snapshot.outstanding_amount, 0)
		self.assertEqual(response["data"]["print_format"], name)
		self.assertIn("MY PROFILE DESIGN", response["data"]["html"])
		self.assertIn("PLEASE PAY AT COUNTER", response["data"]["html"])
		self.assertNotIn("BILL — UNPAID", response["data"]["html"])
		self.assertNotIn("Not a payment receipt or tax invoice.", response["data"]["html"])

	def test_profile_format_can_be_changed_without_changing_the_bill(self):
		name = self._print_format()
		self.assertTrue(self._send()["ok"])
		preview = self._preview()
		frappe.db.set_value("Print Format", name, "html", "<h1>UPDATED DESIGN WITHOUT WATERMARK</h1>")
		frappe.clear_document_cache("Print Format", name)
		response = restaurant.render_session_bill(self.session, self.profile.name, preview["fingerprint"])
		self.assertTrue(response["ok"], response)
		self.assertIn("UPDATED DESIGN WITHOUT WATERMARK", response["data"]["html"])
		self.assertNotIn("PLEASE PAY AT COUNTER", response["data"]["html"])

	def test_unpaid_print_restores_permission_flag_when_format_rendering_fails(self):
		self.assertTrue(self._send()["ok"])
		preview = self._preview()
		previous = frappe.flags.get("ignore_print_permissions")
		with patch("frappe.get_print", side_effect=frappe.ValidationError("Broken format")):
			response = restaurant.render_session_bill(self.session, self.profile.name, preview["fingerprint"])
		self.assertFalse(response["ok"], response)
		self.assertEqual(frappe.flags.get("ignore_print_permissions"), previous)

	def test_pos_invoice_snapshot_uses_the_same_profile_format_setting(self):
		set_invoice_mode("POS Invoice")
		name = self._print_format("POS Invoice")
		self.assertTrue(self._send()["ok"])
		preview = self._preview()
		response = restaurant.render_session_bill(self.session, self.profile.name, preview["fingerprint"])
		self.assertTrue(response["ok"], response)
		self.assertEqual(response["data"]["print_format"], name)
		self.assertIn("MY PROFILE DESIGN", response["data"]["html"])

	def test_waiter_can_print_unpaid_bill_without_cashier_or_invoice_permissions(self):
		self.assertTrue(self._send()["ok"])
		waiter = ensure_test_user(
			f"print-waiter-{uuid4().hex[:8]}@example.com",
			roles=["VunaPOS Waiter"],
			pos_profile=self.profile.name,
		)
		frappe.set_user(waiter)
		self.assertNotIn("VunaPOS Cashier", frappe.get_roles())
		preview = self._preview()
		response = restaurant.render_session_bill(self.session, self.profile.name, preview["fingerprint"])
		self.assertTrue(response["ok"], response)
		self.assertFalse(self._checkout(preview)["ok"])

	def test_unpaid_bill_enforces_session_print_permission(self):
		self.assertTrue(self._send()["ok"])
		preview = self._preview()
		visit = frappe.get_doc("Restaurant Session", self.session)
		with (
			patch("vunapos.services.restaurant_billing_service._load", return_value=visit),
			patch.object(visit, "check_permission", side_effect=frappe.PermissionError("Printing denied")),
		):
			response = restaurant.render_session_bill(self.session, self.profile.name, preview["fingerprint"])
		self.assertFalse(response["ok"], response)
		self.assertEqual(response["errors"][0]["code"], "PermissionError")

	def test_settled_visit_cannot_print_a_new_unpaid_bill(self):
		self._ready()
		preview = self._preview()
		self.assertTrue(self._checkout(preview)["ok"])
		response = restaurant.render_session_bill(self.session, self.profile.name, preview["fingerprint"])
		self.assertFalse(response["ok"], response)
		self.assertEqual(response["errors"][0]["code"], "SESSION_NOT_OPEN")

	def test_one_bill_combines_rounds_consumes_own_reservations_and_settles(self):
		orders = [self._ready(2), self._ready(1)]
		preview = self._preview()
		self.assertEqual(len(preview["invoice"]["items"]), 2)
		self.assertEqual(preview["account_reference"], sorted(orders)[0])
		self.assertEqual(frappe.db.get_value("Restaurant Session", self.session, "status"), "Open")
		response = self._checkout(preview)
		self.assertTrue(response["ok"], response)
		invoice = response["data"]["invoice"]
		self.assertEqual(invoice["docstatus"], 1)
		self.assertEqual(response["data"]["session"]["status"], "Settled")
		doc = frappe.get_doc(invoice["doctype"], invoice["name"])
		self.assertEqual(
			(doc.vunapos_restaurant, doc.vunapos_branch),
			(self.profile.vunapos_restaurant, self.profile.vunapos_branch),
		)
		self.assertEqual(
			(invoice["restaurant"], invoice["branch"]), (doc.vunapos_restaurant, doc.vunapos_branch)
		)
		self.assertEqual({row.sales_order for row in doc.items}, set(orders))
		self.assertEqual(len({row.so_detail for row in doc.items}), 2)
		self.assertEqual(
			frappe.db.get_value(
				"Bin", {"item_code": self.item, "warehouse": self.profile.warehouse}, "actual_qty"
			),
			0,
		)
		for order in orders:
			self.assertEqual(frappe.db.get_value("Sales Order", order, "per_billed"), 100)
		self.assertEqual(
			frappe.db.count(
				"Stock Reservation Entry", {"voucher_type": "Sales Invoice", "voucher_no": doc.name}
			),
			0,
		)

	def test_retry_after_unknown_checkout_result_returns_the_same_bill(self):
		self._ready()
		preview = self._preview()
		first = self._checkout(preview)
		self.assertTrue(first["ok"], first)
		second = self._checkout(preview)
		self.assertTrue(second["ok"], second)
		self.assertEqual(first["data"]["invoice"]["name"], second["data"]["invoice"]["name"])
		self.assertTrue(first["data"]["submitted_now"])
		self.assertFalse(second["data"]["submitted_now"])
		self.assertEqual(frappe.db.count("Sales Invoice", {"vunapos_restaurant_session": self.session}), 1)

	def test_linked_checkout_entries_settle_split_tender_once(self):
		from vunapos.tests.helpers import ensure_test_payment_mode

		self._ready()
		if not frappe.db.exists(
			"Account", {"company": self.profile.company, "account_type": "Bank", "is_group": 0}
		):
			frappe.get_doc(
				{
					"doctype": "Account",
					"account_name": f"Restaurant Bank {self.token}",
					"company": self.profile.company,
					"account_type": "Bank",
					"parent_account": frappe.db.get_value(
						"Account",
						{"company": self.profile.company, "root_type": "Asset", "is_group": 1},
						"name",
					),
				}
			).insert()
		bank = ensure_test_payment_mode(f"_Test Restaurant Bank {self.token}", "Bank")
		self.profile.reload()
		self.profile.append("payments", {"mode_of_payment": bank})
		self.profile.vunapos_checkout_payment_entries = 1
		self.profile.save()
		preview = self._preview()
		total = preview["invoice"]["totals"]["rounded_total"] or preview["invoice"]["totals"]["grand_total"]
		rows = [
			{"mode_of_payment": self.profile.payments[0].mode_of_payment, "amount": total - 1},
			{"mode_of_payment": bank, "amount": 1, "reference_no": "CAFE-BANK-TEST"},
		]
		self.assertFalse(self._checkout(preview, payments=[rows[0], {**rows[1], "reference_no": ""}])["ok"])
		result = self._checkout(preview, payments=rows)
		self.assertTrue(result["ok"], result)
		self.assertEqual(result["data"]["session"]["status"], "Settled")
		name = result["data"]["invoice"]["name"]
		doc = frappe.get_doc("Sales Invoice", name)
		self.assertEqual(doc.outstanding_amount, 0)
		self.assertFalse(any(row.amount for row in doc.payments))
		self.assertTrue(self._checkout(preview, payments=rows)["ok"])
		receipt = frappe.get_doc(
			"VunaPOS Checkout", {"reference_doctype": "Sales Invoice", "reference_name": name}
		)
		self.assertEqual(receipt.status, "Submitted")
		self.assertEqual(len(receipt.tenders), 2)
		for row in receipt.tenders:
			entry = frappe.get_doc("Payment Entry", row.payment_entry)
			self.assertEqual(entry.docstatus, 1)
			self.assertEqual(entry.references[0].reference_name, name)
			self.assertEqual(entry.references[0].allocated_amount, row.amount)

	def test_entry_posting_failure_does_not_close_visit_or_leave_an_invoice(self):
		self._ready()
		frappe.db.set_value("POS Profile", self.profile.name, "vunapos_checkout_payment_entries", 1)
		preview = self._preview()
		with patch(
			"vunapos.services.payment_service.receive_customer_payment",
			side_effect=frappe.ValidationError("Posting failed"),
		):
			result = self._checkout(preview)
		self.assertFalse(result["ok"], result)
		self.assertEqual(frappe.db.get_value("Restaurant Session", self.session, "status"), "Open")
		self.assertFalse(frappe.db.exists("Sales Invoice", {"vunapos_restaurant_session": self.session}))
		self.assertTrue(self._checkout(preview)["ok"])

	def _queue_bill(self, separate_entries=False):
		from vunapos.services.checkout_queue_service import get_checkout_queue

		order = self._ready()
		frappe.db.set_value(
			"POS Profile",
			self.profile.name,
			{
				"vunapos_enable_background_submission": 1,
				"vunapos_checkout_payment_entries": int(separate_entries),
			},
		)
		preview = self._preview()
		with patch("frappe.enqueue") as enqueue:
			result = self._checkout(preview)
			self.assertTrue(result["ok"], result)
			name = result["data"]["invoice"]["name"]
			self.assertEqual(result["data"]["invoice"]["queue_status"], "Queued")
			self.assertFalse(result["data"]["submitted_now"])
			self.assertTrue(result["data"]["queued_now"])
			self.assertEqual(result["data"]["session"]["status"], "Settling")
			replay = self._checkout(preview)
			self.assertTrue(replay["ok"], replay)
			self.assertEqual(replay["data"]["invoice"]["name"], name)
			jobs = [
				call
				for call in enqueue.call_args_list
				if call.args and call.args[0].endswith("process_queued_invoice")
			]
			self.assertEqual(len(jobs), 1)
			self.assertTrue(jobs[0].kwargs["enqueue_after_commit"])
		self.assertIn(name, [row.name for row in get_checkout_queue(self.profile.name)])
		self.assertFalse(
			frappe.db.exists("Stock Reservation Entry", {"voucher_type": "Sales Invoice", "voucher_no": name})
		)
		ticket = self._tickets(order)[0]
		self.assertEqual(frappe.db.get_value("Kitchen Order Ticket", ticket, "status"), "Ready")
		return name, ticket

	def test_background_billing_finishes_visit_only_once_submission_succeeds(self):
		from vunapos.services.checkout_queue_service import process_queued_invoice

		self._dine_in_visit()
		name, ticket = self._queue_bill()
		self.assertFalse(restaurant.get_session(self.session)["data"]["tables"][0]["released_at"])
		draft = frappe.get_doc("Sales Invoice", name)
		draft.payments[0].amount = 0
		with self.assertRaises(frappe.ValidationError):
			draft.save()
		with patch("frappe.db.commit"):
			for _ in range(2):
				result = process_queued_invoice("Sales Invoice", name)
				self.assertEqual(result["status"], "Submitted", result)
		self.assertEqual(frappe.db.get_value("Restaurant Session", self.session, "status"), "Settled")
		self.assertEqual(frappe.db.get_value("Kitchen Order Ticket", ticket, "status"), "Served")
		self.assertTrue(restaurant.get_session(self.session)["data"]["tables"][0]["released_at"])

	def test_failed_background_payment_keeps_restaurant_bill_for_retry(self):
		from vunapos.services.checkout_queue_service import process_queued_invoice, retry_queued_invoice

		name, ticket = self._queue_bill(separate_entries=True)
		# Isolate the worker's transaction boundaries without committing the test fixture.
		rollback = frappe.db.rollback
		with (
			patch("frappe.db.commit", side_effect=lambda: frappe.db.savepoint("worker_checkpoint")),
			patch("frappe.db.rollback", side_effect=lambda: rollback(save_point="worker_checkpoint")),
			patch(
				"vunapos.services.payment_service.receive_customer_payment",
				side_effect=frappe.ValidationError("Posting failed"),
			),
		):
			result = process_queued_invoice("Sales Invoice", name)
		self.assertEqual(result["status"], "Failed", result)
		self.assertIn("Posting failed", result["error"])
		self.assertEqual(frappe.db.get_value("Sales Invoice", name, "docstatus"), 0)
		self.assertEqual(frappe.db.get_value("Restaurant Session", self.session, "status"), "Settling")
		self.assertEqual(frappe.db.get_value("Kitchen Order Ticket", ticket, "status"), "Ready")
		with patch("frappe.enqueue"):
			retry_queued_invoice(self.profile.name, name)
		with patch("frappe.db.commit"):
			result = process_queued_invoice("Sales Invoice", name)
		self.assertEqual(result["status"], "Submitted", result)
		self.assertEqual(frappe.db.get_value("Restaurant Session", self.session, "status"), "Settled")
		self.assertEqual(
			frappe.db.count("Payment Entry Reference", {"reference_name": name, "docstatus": 1}), 1
		)

	def test_linked_partial_payment_keeps_only_authorized_balance_outstanding(self):
		self._ready()
		frappe.db.set_value(
			"POS Profile",
			self.profile.name,
			{"vunapos_checkout_payment_entries": 1, "allow_partial_payment": 0},
		)
		preview = self._preview()
		total = preview["invoice"]["totals"]["rounded_total"] or preview["invoice"]["totals"]["grand_total"]
		mode = self.profile.payments[0].mode_of_payment
		for invalid in (total - 1, total + 1):
			self.assertFalse(
				self._checkout(preview, payments=[{"mode_of_payment": mode, "amount": invalid}])["ok"]
			)
		try:
			frappe.db.set_value("POS Profile", self.profile.name, "allow_partial_payment", 1)
			response = self._checkout(preview, payments=[{"mode_of_payment": mode, "amount": total - 1}])
			self.assertTrue(response["ok"], response)
			self.assertEqual(response["data"]["invoice"]["totals"]["outstanding_amount"], 1)
			name = response["data"]["invoice"]["name"]
			self.assertEqual(
				frappe.db.get_value(
					"Payment Entry Reference", {"reference_name": name, "docstatus": 1}, "allocated_amount"
				),
				total - 1,
			)
		finally:
			frappe.db.set_value(
				"POS Profile", self.profile.name, "allow_partial_payment", self.profile.allow_partial_payment
			)

	def test_changed_round_set_requires_a_new_bill_review(self):
		self._ready()
		preview = self._preview()
		self._ready(1)
		response = self._checkout(preview)
		self.assertFalse(response["ok"], response)
		self.assertEqual(response["errors"][0]["code"], "SESSION_BILL_CHANGED")
		self.assertFalse(frappe.db.exists("Sales Invoice", {"vunapos_restaurant_session": self.session}))

	def test_failed_payment_rolls_back_invoice_and_keeps_visit_open(self):
		self._ready()
		response = self._checkout(payments=[])
		self.assertFalse(response["ok"], response)
		self.assertEqual(frappe.db.get_value("Restaurant Session", self.session, "status"), "Open")
		self.assertFalse(frappe.db.exists("Sales Invoice", {"vunapos_restaurant_session": self.session}))

	def test_tax_total_changes_require_another_review_even_when_rounds_are_unchanged(self):
		from vunapos.services import restaurant_billing_service as billing

		self._ready()
		preview = self._preview()
		build = billing._build

		def changed_tax(*args, **kwargs):
			doc = build(*args, **kwargs)
			doc.grand_total += 10
			doc.rounded_total = doc.grand_total
			return doc

		with patch.object(billing, "_build", side_effect=changed_tax):
			response = self._checkout(preview)
		self.assertFalse(response["ok"], response)
		self.assertEqual(response["errors"][0]["code"], "SESSION_BILL_CHANGED")

	def test_unproduced_order_cannot_consume_someone_elses_finished_stock(self):
		self.assertTrue(self._send()["ok"])
		response = self._checkout()
		self.assertFalse(response["ok"], response)
		self.assertEqual(response["errors"][0]["code"], "SESSION_FINISHED_STOCK_REQUIRED")

	def test_billing_completes_only_the_remaining_partial_preparation(self):
		placed = self._send(items=[{"item_code": self.item, "qty": 4, "line_id": "meal"}])
		self.assertTrue(placed["ok"], placed)
		ticket = self._tickets(placed["data"]["name"])[0]
		for action, qty in (("Accept", 4), ("Start", 3), ("Ready", 2), ("Serve", 1)):
			current = restaurant.get_kitchen_ticket(ticket)["data"]
			response = restaurant.kitchen_action(
				ticket,
				action,
				str(uuid4()),
				current["status"],
				quantities={"meal": qty},
				expected_modified=str(current["modified"]),
			)
			self.assertTrue(response["ok"], response)
		self.assertFalse(self._preview()["can_checkout"])
		frappe.db.set_value("POS Profile", self.profile.name, "vunapos_complete_preparation_on_billing", 1)
		frappe.clear_document_cache("POS Profile", self.profile.name)
		response = self._checkout()
		self.assertTrue(response["ok"], response)
		current = restaurant.get_kitchen_ticket(ticket)["data"]
		self.assertEqual((current["status"], current["production_completed_at_billing"]), ("Served", 1))
		self.assertEqual(current["items"][0]["served_qty"], 4)
		self.assertEqual(current["items"][0]["ready_to_serve_qty"], 0)
		self.assertEqual(
			frappe.db.get_value("Work Order", current["items"][0]["work_order"], "produced_qty"), 4
		)
		self.assertEqual(response["data"]["invoice"]["items"][0]["qty"], 4)

	def test_placed_prices_survive_item_price_changes_without_rate_edit_permission(self):
		self._ready()
		before = self._preview()
		frappe.db.set_value("POS Profile", self.profile.name, "allow_rate_change", 0)
		frappe.db.set_value("Item", self.item, "standard_rate", 777)
		frappe.clear_document_cache("Item", self.item)
		after = self._preview()
		self.assertEqual(before["invoice"]["items"][0]["rate"], after["invoice"]["items"][0]["rate"])
		self.assertTrue(self._checkout(after)["ok"])

	def test_desk_production_must_still_be_marked_ready_before_billing(self):
		self._ready()
		frappe.db.set_value("Kitchen Order Ticket", self._tickets()[0], "status", "Preparing")
		preview = self._preview()
		self.assertFalse(preview["can_checkout"])
		response = self._checkout(preview)
		self.assertFalse(response["ok"], response)
		self.assertEqual(response["errors"][0]["code"], "SESSION_FINISHED_STOCK_REQUIRED")

	def test_waiter_can_preview_but_cannot_settle(self):
		self._ready()
		user = f"bill-waiter-{self.token}@example.com"
		ensure_test_user(user, roles=("VunaPOS Waiter",), pos_profile=self.profile.name)
		frappe.set_user(user)
		self._preview()
		response = self._checkout()
		self.assertFalse(response["ok"], response)
		self.assertEqual(response["errors"][0]["code"], "PermissionError")

	def test_workflow_draft_holds_visit_until_native_submission(self):
		self._ready()
		frappe.db.set_value("POS Profile", self.profile.name, "vunapos_enable_background_submission", 1)
		with patch("vunapos.services.workflow_service.workflow_enabled_for", return_value=True):
			response = self._checkout()
		self.assertTrue(response["ok"], response)
		self.assertEqual(response["data"]["invoice"]["docstatus"], 0)
		self.assertFalse(response["data"]["submitted_now"])
		self.assertEqual(response["data"]["session"]["status"], "Settling")
		ticket = self._tickets()[0]
		self.assertEqual(frappe.db.get_value("Kitchen Order Ticket", ticket, "status"), "Ready")
		self.assertFalse(self._send()["ok"])
		doc = frappe.get_doc("Sales Invoice", response["data"]["invoice"]["name"])
		doc.submit()
		self.assertEqual(frappe.db.get_value("Restaurant Session", self.session, "status"), "Settled")
		self.assertEqual(frappe.db.get_value("Kitchen Order Ticket", ticket, "status"), "Served")

	def test_workflow_bill_rows_cannot_be_edited_after_review(self):
		self._ready()
		with patch("vunapos.services.workflow_service.workflow_enabled_for", return_value=True):
			response = self._checkout()
		self.assertTrue(response["ok"], response)
		doc = frappe.get_doc("Sales Invoice", response["data"]["invoice"]["name"])
		doc.items[0].qty += 1
		with self.assertRaises(frappe.ValidationError):
			doc.save()

	def test_pos_invoice_uses_the_same_visit_and_source_links(self):
		from erpnext.accounts.doctype.pos_invoice.pos_invoice import POSInvoice

		self._ready()
		set_invoice_mode("POS Invoice")
		frappe.db.set_value(
			"POS Profile",
			self.profile.name,
			{
				"validate_stock_on_save": 1,
				"vunapos_enable_background_submission": 1,
			},
		)
		frappe.clear_document_cache("POS Profile", self.profile.name)
		stock = frappe.db.get_value(
			"Bin",
			{"item_code": self.item, "warehouse": self.profile.warehouse},
			["actual_qty", "reserved_stock"],
			as_dict=True,
		)
		self.assertEqual(stock.actual_qty - stock.reserved_stock, 0)
		# Older ERPNext versions do not deduct SREs. Emulate the newer native
		# rejection so this regression cannot silently pass on those versions.
		with patch.object(
			POSInvoice,
			"validate_stock_availablility",
			side_effect=frappe.ValidationError("Native check excludes the visit's own reserved stock"),
		):
			response = self._checkout()
		self.assertTrue(response["ok"], response)
		self.assertEqual(response["data"]["invoice"]["doctype"], "POS Invoice")
		invoice = response["data"]["invoice"]
		doc = frappe.get_doc("POS Invoice", invoice["name"])
		self.assertEqual(
			(doc.vunapos_restaurant, doc.vunapos_branch),
			(self.profile.vunapos_restaurant, self.profile.vunapos_branch),
		)
		self.assertEqual(response["data"]["session"]["status"], "Settled")

	def _enable_billing_preparation(self):
		frappe.db.set_value("POS Profile", self.profile.name, "vunapos_complete_preparation_on_billing", 1)
		frappe.clear_document_cache("POS Profile", self.profile.name)

	def test_cashier_can_complete_preparation_only_through_opted_in_billing(self):
		from vunapos.services.pos_entry import create_pos_opening_entry

		placed = self._send()
		self.assertTrue(placed["ok"], placed)
		ticket = self._tickets()[0]
		self._enable_billing_preparation()
		user = f"fast-bill-{self.token}@example.com"
		ensure_test_user(user, roles=("VunaPOS Cashier",), pos_profile=self.profile.name)
		frappe.set_user(user)
		create_pos_opening_entry(
			self.profile.name,
			[{"mode_of_payment": row.mode_of_payment, "opening_amount": 0} for row in self.profile.payments],
			user,
		)
		self.assertFalse(frappe.has_permission("Stock Entry", "create"))
		self.assertFalse(restaurant.kitchen_action(ticket, "Accept", str(uuid4()), "Sent")["ok"])
		preview = self._preview()
		self.assertTrue(preview["can_checkout"])
		self.assertTrue(preview["will_complete_preparation"])
		self.assertEqual(frappe.db.get_value("Kitchen Order Ticket", ticket, "status"), "Sent")
		result = self._checkout(preview)
		self.assertTrue(result["ok"], result)
		# Billing both posts production and closes the remaining service stages.
		self.assertEqual(
			frappe.db.get_value(
				"Kitchen Order Ticket", ticket, ["status", "production_completed_at_billing"]
			),
			("Served", 1),
		)
		actions = frappe.get_all(
			"Kitchen Ticket Action",
			filters={"kitchen_ticket": ticket, "outcome": "Succeeded"},
			fields=["action", "actor", "reason", "from_status", "to_status"],
			order_by="creation asc",
		)
		self.assertEqual(
			[(row.action, row.from_status, row.to_status) for row in actions],
			[
				("Complete for Billing", "Sent", "Sent"),
				("Accept", "Sent", "Accepted"),
				("Start", "Accepted", "Preparing"),
				("Ready", "Preparing", "Ready"),
				("Serve", "Ready", "Served"),
			],
		)
		self.assertTrue(all(row.actor == user and row.reason for row in actions))
		self.assertTrue(self._checkout(preview)["ok"])
		self.assertEqual(
			frappe.db.count("Kitchen Ticket Action", {"kitchen_ticket": ticket, "outcome": "Succeeded"}), 5
		)
		self.assertEqual(
			frappe.db.count(
				"Stock Entry",
				{
					"purpose": "Manufacture",
					"docstatus": 1,
					"work_order": frappe.db.get_value(
						"Kitchen Order Ticket Item", {"parent": ticket}, "work_order"
					),
				},
			),
			1,
		)

	def test_failed_payment_rolls_back_automatic_manufacture_and_kitchen_progress(self):
		self.assertTrue(self._send()["ok"])
		self._enable_billing_preparation()
		response = self._checkout(payments=[])
		self.assertFalse(response["ok"], response)
		ticket = self._tickets()[0]
		wo = frappe.db.get_value("Kitchen Order Ticket Item", {"parent": ticket}, "work_order")
		self.assertEqual(frappe.db.get_value("Kitchen Order Ticket", ticket, "status"), "Sent")
		self.assertEqual(frappe.db.get_value("Work Order", wo, "produced_qty"), 0)
		self.assertFalse(frappe.db.exists("Stock Entry", {"work_order": wo, "docstatus": 1}))
		self.assertFalse(
			frappe.db.exists("Kitchen Ticket Action", {"kitchen_ticket": ticket, "outcome": "Succeeded"})
		)
		self.assertTrue(self._checkout()["ok"])

	def test_billing_only_manufactures_remaining_quantity(self):
		from vunapos.services.kitchen_lifecycle_service import _stock_entry

		self.assertTrue(self._send()["ok"])
		ticket = self._tickets()[0]
		for action, status in (("Accept", "Sent"), ("Start", "Accepted")):
			self.assertTrue(restaurant.kitchen_action(ticket, action, str(uuid4()), status)["ok"])
		wo = frappe.get_doc(
			"Work Order", frappe.db.get_value("Kitchen Order Ticket Item", {"parent": ticket}, "work_order")
		)
		_stock_entry(wo, "Manufacture", 1)
		self._enable_billing_preparation()
		self.assertTrue(self._checkout()["ok"])
		entries = frappe.get_all(
			"Stock Entry",
			filters={"work_order": wo.name, "purpose": "Manufacture", "docstatus": 1},
			pluck="fg_completed_qty",
		)
		self.assertEqual(len(entries), 2)
		self.assertEqual(sum(entries), 2)

	def test_setting_is_taken_from_the_billing_profile_not_the_order_profile(self):
		self.assertTrue(self._send()["ok"])
		self._enable_billing_preparation()
		profile = frappe.copy_doc(frappe.get_doc("POS Profile", self.profile.name))
		profile.set("__newname", f"_Test Manual Kitchen Billing {self.token}")
		profile.vunapos_complete_preparation_on_billing = 0
		profile.insert(ignore_permissions=True)
		preview = self._preview(profile.name)
		self.assertFalse(preview["can_checkout"])
		self.assertFalse(preview["will_complete_preparation"])

	def test_automatic_preparation_does_not_bypass_station_permissions(self):
		from vunapos.services.pos_entry import create_pos_opening_entry

		self.assertTrue(self._send()["ok"])
		self._enable_billing_preparation()
		other = self._station("Other permitted station", [])
		user = f"restricted-billing-{self.token}@example.com"
		ensure_test_user(user, roles=("VunaPOS Cashier",), pos_profile=self.profile.name)
		frappe.get_doc(
			{
				"doctype": "User Permission",
				"user": user,
				"allow": "Kitchen Station",
				"for_value": other,
				"apply_to_all_doctypes": 0,
				"applicable_for": "Kitchen Station",
			}
		).insert(ignore_permissions=True)
		frappe.set_user(user)
		create_pos_opening_entry(
			self.profile.name,
			[{"mode_of_payment": row.mode_of_payment, "opening_amount": 0} for row in self.profile.payments],
			user,
		)
		preview = self._preview()
		self.assertFalse(preview["can_checkout"])
		response = self._checkout(preview)
		self.assertFalse(response["ok"], response)
		self.assertEqual(response["errors"][0]["code"], "PermissionError")
		frappe.set_user("Administrator")
		self.assertEqual(frappe.db.get_value("Kitchen Order Ticket", self._tickets()[0], "status"), "Sent")

	def test_native_production_failure_rolls_back_billing_and_preserves_retry(self):
		from vunapos.services import kitchen_lifecycle_service as kitchen

		self.assertTrue(self._send()["ok"])
		self._enable_billing_preparation()
		preview = self._preview()
		with patch.object(
			kitchen,
			"_native_stock_entry",
			side_effect=frappe.ValidationError("Complete the inspection first"),
		):
			response = self._checkout(preview)
		self.assertFalse(response["ok"], response)
		self.assertIn("inspection", response["errors"][0]["message"])
		self.assertEqual(frappe.db.get_value("Kitchen Order Ticket", self._tickets()[0], "status"), "Sent")
		self.assertFalse(frappe.db.exists("Sales Invoice", {"vunapos_restaurant_session": self.session}))
		self.assertTrue(self._checkout(preview)["ok"])

	def test_pos_invoice_can_complete_preparation_during_billing(self):
		from erpnext.accounts.doctype.pos_invoice.pos_invoice import POSInvoice

		self.assertTrue(self._send()["ok"])
		self._enable_billing_preparation()
		set_invoice_mode("POS Invoice")
		frappe.db.set_value("POS Profile", self.profile.name, "validate_stock_on_save", 1)
		frappe.clear_document_cache("POS Profile", self.profile.name)
		with patch.object(
			POSInvoice,
			"validate_stock_availablility",
			side_effect=frappe.ValidationError("Native check excludes the visit's own reserved stock"),
		):
			response = self._checkout()
		self.assertTrue(response["ok"], response)
		self.assertEqual(response["data"]["invoice"]["doctype"], "POS Invoice")
		ticket = self._tickets()[0]
		self.assertEqual(
			frappe.db.get_value(
				"Kitchen Order Ticket", ticket, ["status", "production_completed_at_billing"]
			),
			("Served", 1),
		)

	def test_submitted_bill_removes_ticket_from_active_board_but_keeps_history(self):
		self.assertTrue(self._send()["ok"])
		ticket = self._tickets()[0]
		self._enable_billing_preparation()
		self.assertEqual(self._checkout()["data"]["session"]["status"], "Settled")
		work_order = frappe.db.get_value("Kitchen Order Ticket Item", {"parent": ticket}, "work_order")
		entries = frappe.db.count("Stock Entry", {"work_order": work_order, "docstatus": 1})
		self.assertEqual(frappe.db.get_value("Work Order", work_order, "status"), "Completed")
		board = restaurant.get_kitchen_board(self.profile.name)["data"]["tickets"]
		self.assertNotIn(ticket, [row.name for row in board])
		history = restaurant.get_kitchen_board(self.profile.name, history=1)["data"]["tickets"]
		self.assertEqual(next(row.status for row in history if row.name == ticket), "Served")
		self.assertEqual(frappe.db.count("Stock Entry", {"work_order": work_order, "docstatus": 1}), entries)
		self.assertEqual(frappe.db.get_value("Kitchen Order Ticket", ticket, "status"), "Served")

	def test_final_billing_does_not_send_a_ready_alert(self):
		self.assertTrue(self._send(items=[{"item_code": self.item, "qty": 4, "line_id": "meal"}])["ok"])
		ticket = self._tickets()[0]
		self._enable_billing_preparation()
		with patch("vunapos.services.kitchen_lifecycle_service._notify_waiter_ready") as notify:
			result = self._checkout()
		notify.assert_not_called()
		self.assertTrue(result["ok"], result)
		work_order = frappe.db.get_value("Kitchen Order Ticket Item", {"parent": ticket}, "work_order")
		entries = frappe.db.count("Stock Entry", {"work_order": work_order, "docstatus": 1})
		line = restaurant.get_kitchen_ticket(ticket)["data"]["items"][0]
		self.assertEqual(
			[line[field] for field in ("waiting_qty", "preparing_qty", "ready_to_serve_qty", "served_qty")],
			[0, 0, 0, 4],
		)
		self.assertEqual(frappe.db.get_value("Work Order", work_order, "produced_qty"), 4)
		self.assertEqual(frappe.db.count("Stock Entry", {"work_order": work_order, "docstatus": 1}), entries)

	def test_waiter_order_billed_after_ready_is_served_without_new_stock_entries(self):
		self.assertTrue(self._send()["ok"])
		ticket = self._tickets()[0]
		self._enable_billing_preparation()
		for action, expected in (("Accept", "Sent"), ("Start", "Accepted"), ("Ready", "Preparing")):
			self.assertTrue(restaurant.kitchen_action(ticket, action, str(uuid4()), expected)["ok"])
		work_order = frappe.db.get_value("Kitchen Order Ticket Item", {"parent": ticket}, "work_order")
		entries = frappe.db.count("Stock Entry", {"work_order": work_order, "docstatus": 1})
		self.assertGreater(entries, 0)
		result = self._checkout()
		self.assertTrue(result["ok"], result)
		self.assertEqual(
			frappe.db.get_value(
				"Kitchen Order Ticket", ticket, ["status", "production_completed_at_billing"]
			),
			("Served", 0),
		)
		self.assertEqual(frappe.db.count("Stock Entry", {"work_order": work_order, "docstatus": 1}), entries)
		self.assertFalse(
			frappe.db.exists(
				"Kitchen Ticket Action", {"kitchen_ticket": ticket, "action": "Complete for Billing"}
			)
		)
		# Tables of every flow other than a paid-first kiosk order are freed at billing.
		self.assertTrue(all(row["released_at"] for row in result["data"]["session"]["tables"]))

	def test_pos_stock_override_does_not_apply_to_retail_or_returns(self):
		from erpnext.accounts.doctype.pos_invoice.pos_invoice import POSInvoice

		for values in ({}, {"is_return": 1, "vunapos_restaurant_session": self.session}):
			doc = frappe.new_doc("POS Invoice")
			doc.update(values)
			with patch.object(
				POSInvoice,
				"validate_stock_availablility",
				side_effect=frappe.ValidationError("Native stock validation"),
			):
				with self.assertRaisesRegex(frappe.ValidationError, "Native stock validation"):
					doc.validate_stock_availablility()

	def test_pos_bills_do_not_double_count_other_visits_live_reservations(self):
		from vunapos.services.restaurant_billing_service import validate_billing_stock

		set_invoice_mode("POS Invoice")
		self._ready()
		first = self._checkout()
		self.assertTrue(first["ok"], first)
		service = frappe.get_cached_value("Restaurant Session", self.session, "service_type")
		second_session = restaurant.open_session(self.profile.name, str(uuid4()), service_type=service)
		self.assertTrue(second_session["ok"], second_session)
		self.session = second_session["data"]["name"]
		self._ready()
		second = self._checkout()
		self.assertTrue(second["ok"], second)
		first_doc = frappe.get_doc("POS Invoice", first["data"]["invoice"]["name"])
		# A submitted bill must not subtract itself on validation/recovery.
		validate_billing_stock(first_doc)

	def test_restaurant_pos_stock_override_preserves_warehouse_permissions(self):
		doc = frappe.new_doc("POS Invoice")
		doc.vunapos_restaurant_session = self.session
		doc.pos_profile = self.profile.name
		doc.docstatus = 1
		doc.append("items", {"item_code": self.item, "warehouse": self.profile.warehouse})
		with (
			patch("vunapos.services.restaurant_billing_service.validate_billing_invoice"),
			patch("vunapos.services.restaurant_billing_service.validate_billing_stock") as stock,
			patch("frappe.permissions.get_user_permissions", return_value={"Warehouse": ["restriction"]}),
			patch("frappe.permissions.get_allowed_docs_for_doctype", return_value=["Other Warehouse"]),
		):
			with self.assertRaises(frappe.PermissionError):
				doc.validate_stock_availablility()
			stock.assert_not_called()

	def test_restaurant_pos_stock_check_rejects_foreign_source_rows_before_crediting_reservations(self):
		from vunapos.services.restaurant_billing_service import _build, _orders, _profile
		from vunapos.services.restaurant_session_service import _load

		self._ready()
		set_invoice_mode("POS Invoice")
		session = _load(self.session)
		doc = _build(session, _profile(session, self.profile.name), _orders(session))
		doc.docstatus = 1
		doc.items[0].so_detail = "Another order's line"
		with patch("vunapos.services.restaurant_billing_service.validate_billing_stock") as stock:
			with self.assertRaises(frappe.ValidationError) as error:
				doc.validate_stock_availablility()
			self.assertEqual(error.exception.vuna_error_code, "SESSION_BILL_LINES_CHANGED")
			stock.assert_not_called()

	def test_pending_pos_bill_cannot_be_sold_again_after_source_reservations_are_released(self):
		from vunapos.services.restaurant_billing_service import validate_billing_stock

		set_invoice_mode("POS Invoice")
		order = self._ready()
		first = self._checkout()
		self.assertTrue(first["ok"], first)
		for name in frappe.get_all(
			"Stock Reservation Entry",
			filters={"voucher_type": "Sales Order", "voucher_no": order, "docstatus": 1},
			pluck="name",
		):
			frappe.get_doc("Stock Reservation Entry", name).cancel()
		doc = frappe.copy_doc(frappe.get_doc("POS Invoice", first["data"]["invoice"]["name"]))
		with self.assertRaises(frappe.ValidationError) as error:
			validate_billing_stock(doc)
		self.assertEqual(error.exception.vuna_error_code, "SESSION_FINISHED_STOCK_REQUIRED")

	def test_billing_completes_wip_transfer_then_manufacture(self):
		warehouse = frappe.copy_doc(frappe.get_doc("Warehouse", self.profile.warehouse))
		warehouse.warehouse_name = f"Billing WIP {self.token}"
		warehouse.insert(ignore_permissions=True)
		station = frappe.get_doc("Kitchen Station", self.station)
		station.wip_warehouse = warehouse.name
		station.save()
		self.assertTrue(self._send()["ok"])
		self._enable_billing_preparation()
		response = self._checkout()
		self.assertTrue(response["ok"], response)
		wo = frappe.db.get_value("Kitchen Order Ticket Item", {"parent": self._tickets()[0]}, "work_order")
		purposes = frappe.get_all("Stock Entry", filters={"work_order": wo, "docstatus": 1}, pluck="purpose")
		self.assertEqual(set(purposes), {"Material Transfer for Manufacture", "Manufacture"})

	def test_cancelled_round_is_not_billed(self):
		self._ready(1)
		placed = self._send()
		self.assertTrue(placed["ok"], placed)
		ticket = self._tickets(placed["data"]["name"])[0]
		cancelled = restaurant.cancel_kitchen_order(ticket, str(uuid4()), "Sent", "Customer cancelled")
		self.assertTrue(cancelled["ok"], cancelled)
		preview = self._preview()
		self.assertEqual(len(preview["invoice"]["items"]), 1)
		self.assertTrue(self._checkout(preview)["ok"])

	def test_table_is_released_only_after_submission_not_on_preview(self):
		self._dine_in_visit()
		self._ready()
		preview = self._preview()
		self.assertFalse(preview["session"]["tables"][0]["released_at"])
		with patch("vunapos.services.workflow_service.workflow_enabled_for", return_value=True):
			response = self._checkout(preview)
		self.assertTrue(response["ok"], response)
		self.assertFalse(response["data"]["session"]["tables"][0]["released_at"])
		frappe.get_doc("Sales Invoice", response["data"]["invoice"]["name"]).submit()
		self.assertTrue(restaurant.get_session(self.session)["data"]["tables"][0]["released_at"])

	def _dine_in_visit(self):
		from vunapos.services.service_type_service import get_profile_service_types

		floor = frappe.get_doc(
			{
				"doctype": "Restaurant Floor",
				"restaurant": self.profile.vunapos_restaurant,
				"floor_name": f"Billing {self.token}",
				"branch": self.profile.vunapos_branch,
			}
		).insert()
		table = frappe.get_doc(
			{
				"doctype": "Restaurant Table",
				"floor": floor.name,
				"table_label": "1",
				"seats": 4,
				"width": 80,
				"height": 80,
				"is_active": 1,
			}
		).insert()
		session = frappe.get_doc("Restaurant Session", self.session)
		session.service_type = next(
			row["name"] for row in get_profile_service_types(self.profile) if row["requires_table"]
		)
		session.append(
			"tables",
			{"table": table.name, "assigned_at": frappe.utils.now_datetime(), "assigned_by": "Administrator"},
		)
		session.flags.restaurant_session_write = True
		session.save()

	def test_another_cashier_till_bills_source_prices_and_warehouse(self):
		from vunapos.services.pos_entry import create_pos_opening_entry

		self._ready()
		price_list = frappe.get_doc(
			{
				"doctype": "Price List",
				"price_list_name": f"Billing {self.token}",
				"enabled": 1,
				"selling": 1,
				"currency": self.profile.currency,
			}
		).insert()
		profile = frappe.copy_doc(self.profile)
		profile.set("__newname", f"_Test Billing Till {self.token}")
		# The cashier's own walk-in group must not invalidate the waiter's existing guest.
		group = frappe.get_doc(
			{
				"doctype": "Customer Group",
				"customer_group_name": f"Billing guests {self.token}",
				"parent_customer_group": "All Customer Groups",
			}
		).insert()
		profile.set("customer_groups", [{"customer_group": group.name}])
		profile.vunapos_default_customer_group = group.name
		profile.selling_price_list = price_list.name
		profile.allow_rate_change = 0
		profile.set("applicable_for_users", [])
		profile.insert(ignore_permissions=True)
		user = f"bill-cashier-{self.token}@example.com"
		ensure_test_user(user, roles=("VunaPOS Cashier",), pos_profile=profile.name)
		frappe.set_user(user)
		create_pos_opening_entry(
			profile.name,
			[{"mode_of_payment": row.mode_of_payment, "opening_amount": 0} for row in profile.payments],
			user,
		)
		response = self._checkout(profile=profile.name)
		self.assertTrue(response["ok"], response)
		doc = frappe.get_doc("Sales Invoice", response["data"]["invoice"]["name"])
		self.assertEqual(doc.owner, user)
		self.assertEqual(doc.pos_profile, profile.name)
		self.assertEqual(doc.selling_price_list, self.profile.selling_price_list)
		self.assertEqual(doc.items[0].warehouse, self.profile.warehouse)

	def test_selected_visit_price_list_and_discount_reach_the_invoice(self):
		service = frappe.db.get_value("Restaurant Session", self.session, "service_type")
		price_list = (
			frappe.get_doc(
				{
					"doctype": "Price List",
					"price_list_name": f"Dining {self.token}",
					"enabled": 1,
					"selling": 1,
					"currency": self.profile.currency,
				}
			)
			.insert()
			.name
		)
		frappe.get_doc(
			{
				"doctype": "Item Price",
				"item_code": self.item,
				"price_list": price_list,
				"price_list_rate": 200,
			}
		).insert()

		def open_visit():
			return restaurant.open_session(
				self.profile.name, str(uuid4()), service_type=service, price_list=price_list
			)

		frappe.db.set_value("POS Profile", self.profile.name, "vunapos_allow_price_list_switching", 0)
		frappe.clear_document_cache("POS Profile", self.profile.name)
		self.assertFalse(open_visit()["ok"])
		self.profile.reload()
		self.profile.vunapos_allow_price_list_switching = 1
		self.profile.set("vunapos_allowed_price_lists", [{"price_list": price_list}])
		self.profile.allow_discount_change = 0
		self.profile.vunapos_complete_preparation_on_billing = 1
		self.profile.save()
		opened = open_visit()
		self.assertTrue(opened["ok"], opened)
		self.session = opened["data"]["name"]
		self.assertEqual(opened["data"]["selling_price_list"], price_list)
		line = {
			"item_code": self.item,
			"qty": 1,
			"pricing_override": {"type": "discount_percentage", "value": 10},
		}
		result = self._send(items=[line])
		self.assertFalse(result["ok"], result)
		self.assertEqual(result["errors"][0]["code"], "DISCOUNT_CHANGE_NOT_ALLOWED")
		frappe.db.set_value("POS Profile", self.profile.name, "allow_discount_change", 1)
		frappe.clear_document_cache("POS Profile", self.profile.name)
		result = self._send(items=[line])
		self.assertTrue(result["ok"], result)
		billed = self._checkout()
		self.assertTrue(billed["ok"], billed)
		doc = frappe.get_doc("Sales Invoice", billed["data"]["invoice"]["name"])
		self.assertEqual(doc.selling_price_list, price_list)
		self.assertEqual(doc.items[0].rate, 180)

	def test_manual_rate_requires_permission_and_survives_billing(self):
		line = {"item_code": self.item, "qty": 1, "pricing_override": {"type": "rate", "value": 487}}
		frappe.db.set_value("POS Profile", self.profile.name, "allow_rate_change", 0)
		frappe.clear_document_cache("POS Profile", self.profile.name)
		result = self._send(items=[line])
		self.assertFalse(result["ok"], result)
		self.assertEqual(result["errors"][0]["code"], "RATE_CHANGE_NOT_ALLOWED")
		frappe.db.set_value(
			"POS Profile",
			self.profile.name,
			{"allow_rate_change": 1, "vunapos_complete_preparation_on_billing": 1},
		)
		frappe.clear_document_cache("POS Profile", self.profile.name)
		placed = self._send(items=[line])
		self.assertTrue(placed["ok"], placed)
		self.assertEqual(frappe.get_doc("Sales Order", placed["data"]["name"]).items[0].rate, 487)
		billed = self._checkout()
		self.assertTrue(billed["ok"], billed)
		self.assertEqual(
			frappe.get_doc("Sales Invoice", billed["data"]["invoice"]["name"]).items[0].rate, 487
		)

	def test_manual_batch_is_issued_even_when_first_batch_has_stock(self):
		self._batch_direct_sale(manual=True)

	def test_multi_batch_direct_sale_uses_its_exact_native_reservations(self):
		self._batch_direct_sale(manual=False)

	def test_selected_serial_and_its_batch_are_issued(self):
		self._batch_direct_sale(manual=True, serial=True)

	def test_background_bill_issues_the_original_serials(self):
		self._batch_direct_sale(manual=True, serial=True, queue=True)

	def _batch_direct_sale(self, manual, serial=False, queue=False):
		from erpnext.stock.doctype.stock_entry.stock_entry_utils import make_stock_entry

		from vunapos.tests.helpers import ensure_test_batch_item

		frappe.db.set_single_value("Stock Settings", "auto_reserve_serial_and_batch", 1)
		item = ensure_test_batch_item(f"_Test Bill Batch {self.token}", has_serial_no=int(serial))
		group = frappe.get_doc(
			{
				"doctype": "Item Group",
				"item_group_name": f"Direct {self.token}",
				"parent_item_group": self.root,
			}
		).insert()
		frappe.db.set_value("Item", item, "item_group", group.name)
		frappe.clear_document_cache("Item", item)
		for label, qty in (("A", 3), ("B", 4)):
			batch = frappe.get_doc(
				{
					"doctype": "Batch",
					"batch_id": f"BILL-{label}-{self.token}",
					"item": item,
					"expiry_date": frappe.utils.add_days(frappe.utils.nowdate(), 60),
				}
			).insert(ignore_permissions=True)
			units = [f"BILL-{label}-{i}-{self.token}" for i in range(qty)] if serial else []
			for unit in units:
				frappe.get_doc(
					{
						"doctype": "Serial No",
						"serial_no": unit,
						"item_code": item,
						"company": self.profile.company,
						"batch_no": batch.name,
					}
				).insert()
			make_stock_entry(
				item_code=item,
				serial_no=units or None,
				qty=qty,
				to_warehouse=self.profile.warehouse,
				rate=100,
				batch_no=batch.name,
				use_serial_batch_fields=1,
			)
		line = {"item_code": item, "qty": 2 if manual else 5}
		if serial:
			line["serial_allocations"] = [{"serial_no": unit} for unit in units[-2:]]
		elif manual:
			line["batch_allocations"] = [{"batch_no": f"BILL-B-{self.token}", "qty": 2}]
		key = str(uuid4())
		placed = self._send(items=[line], key=key)
		self.assertTrue(placed["ok"], placed)
		if serial:
			self.assertNotIn("batch_no", line["serial_allocations"][0])
			retry = self._send(items=[line], key=key)
			self.assertTrue(retry["ok"], retry)
			self.assertEqual(retry["data"]["name"], placed["data"]["name"])
			self.assertEqual(
				frappe.db.count(
					"Stock Reservation Entry",
					{"voucher_type": "Sales Order", "voucher_no": placed["data"]["name"], "docstatus": 1},
				),
				1,
			)
		if queue:
			frappe.db.set_value("POS Profile", self.profile.name, "vunapos_enable_background_submission", 1)
		with patch("frappe.enqueue"):
			response = self._checkout()
		self.assertTrue(response["ok"], response)
		name = response["data"]["invoice"]["name"]
		if queue:
			from vunapos.services.checkout_queue_service import process_queued_invoice

			self.assertTrue(response["data"]["queued_now"])
			with patch("frappe.db.commit"):
				result = process_queued_invoice("Sales Invoice", name)
			self.assertEqual(result["status"], "Submitted", result)
		doc = frappe.get_doc("Sales Invoice", name)
		bundle = frappe.get_doc("Serial and Batch Bundle", doc.items[0].serial_and_batch_bundle)
		self.assertEqual(sum(abs(row.qty) for row in bundle.entries), line["qty"])
		if serial:
			self.assertEqual({row.serial_no for row in bundle.entries}, set(units[-2:]))
		if manual:
			self.assertEqual({row.batch_no for row in bundle.entries}, {f"BILL-B-{self.token}"})
			return
		self.assertEqual(
			{row.batch_no for row in bundle.entries}, {f"BILL-A-{self.token}", f"BILL-B-{self.token}"}
		)
