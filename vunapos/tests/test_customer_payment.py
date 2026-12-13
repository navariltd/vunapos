from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase

from vunapos.api.payment import receive_customer_payment
from vunapos.api.sales import checkout_invoice, create_and_submit_invoice
from vunapos.services.payment_service import (
	allocate_customer_payments,
	get_payment_history,
	reconcile_customer_payment,
	render_payment_receipt,
)
from vunapos.services.payment_service import (
	receive_customer_payment as receive_customer_payment_service,
)
from vunapos.tests.helpers import (
	create_invoice_with_item,
	ensure_open_pos_opening_entry,
	ensure_test_customer,
	ensure_test_item,
	ensure_test_payment_mode,
	ensure_test_pos_profile,
)


class TestVunaPOSCustomerPayment(IntegrationTestCase):
	def setUp(self):
		self.profile = ensure_test_pos_profile()
		frappe.db.set_value(
			"POS Profile",
			self.profile,
			{
				"vunapos_checkout_payment_entries": 0,
				"vunapos_allow_customer_payments": 1,
				"vunapos_allow_payment_reconciliation": 1,
				"vunapos_allow_payment_history": 1,
			},
			update_modified=False,
		)
		profile_doc = frappe.get_doc("POS Profile", self.profile)
		for row in profile_doc.get("payments", []):
			row.payment_gateway = None
		profile_doc.save(ignore_permissions=True)
		frappe.clear_cache(doctype="POS Profile")
		self.customer = ensure_test_customer()
		self.opening_entry = ensure_open_pos_opening_entry(self.profile)
		self.mode = frappe.get_doc("POS Profile", self.profile).get("payments")[0].mode_of_payment

	def _entry_checkout(self):
		invoice = create_invoice_with_item("Sales Invoice")
		profile = frappe.get_doc("POS Profile", self.profile)
		self.addCleanup(frappe.clear_document_cache, "POS Profile", self.profile)
		self.addCleanup(
			frappe.db.set_value, "POS Profile", self.profile, "vunapos_checkout_payment_entries", 0
		)
		second = ensure_test_payment_mode()
		if second not in [row.mode_of_payment for row in profile.payments]:
			profile.append("payments", {"mode_of_payment": second})
		profile.vunapos_checkout_payment_entries = 1
		profile.vunapos_allow_returns = 1
		profile.vunapos_enable_background_submission = 0
		profile.save()
		total = invoice["totals"]["rounded_total"] or invoice["totals"]["grand_total"]
		tenders = [
			{"mode_of_payment": self.mode, "amount": total - 10},
			{"mode_of_payment": second, "amount": 10, "reference_no": "TEST-BANK"},
		]
		return invoice, total, tenders

	def _check_checkout_cancellation_display(self, *, invoice_first):
		from frappe.desk.form.load import run_onload

		invoice, total, tenders = self._entry_checkout()
		key = ("Sales Invoice", invoice["name"])
		result = checkout_invoice(*key, payments=tenders)
		self.assertTrue(result["ok"], result)
		checkout = frappe.get_doc("VunaPOS Checkout", {"reference_doctype": key[0], "reference_name": key[1]})
		entries = [r.payment_entry for r in checkout.tenders]

		def verify(invoice_status, entry_statuses, notice=None):
			checkout.reload()
			run_onload(checkout)
			view = checkout.as_dict()
			self.assertEqual(view.status, "Submitted")
			self.assertEqual(view.invoice_status, invoice_status)
			self.assertEqual([r.payment_entry_status for r in view.tenders], entry_statuses)
			self.assertEqual([r.payment_entry for r in view.tenders], entries)
			self.assertEqual([r.amount for r in view.tenders], [p["amount"] for p in tenders])
			if notice:
				self.assertIn(notice, checkout.get_onload("cancellation_notice"))
			else:
				self.assertFalse(checkout.get_onload("cancellation_notice"))

		verify("Submitted", ["Submitted", "Submitted"])
		if invoice_first:
			frappe.get_doc(*key).cancel()
			verify("Cancelled", ["Submitted", "Submitted"], "still submitted")
		for i, name in enumerate(entries, 1):
			frappe.get_doc("Payment Entry", name).cancel()
			verify(
				"Cancelled" if invoice_first else "Submitted",
				["Cancelled"] * i + ["Submitted"] * (2 - i),
				("still submitted" if i == 1 else None) if invoice_first else "outstanding balance",
			)
		if not invoice_first:
			self.assertEqual(frappe.db.get_value(*key, "outstanding_amount"), total)
			frappe.get_doc(*key).cancel()
			verify("Cancelled", ["Cancelled", "Cancelled"])

	def test_checkout_displays_cancelled_invoice_with_submitted_receipts(self):
		self._check_checkout_cancellation_display(invoice_first=True)

	def test_checkout_displays_cancelled_payments_on_submitted_invoice(self):
		self._check_checkout_cancellation_display(invoice_first=False)

	def test_split_checkout_entries_reconcile_once_and_refund(self):
		from vunapos.services.invoice_history_service import get_invoice_history
		from vunapos.services.invoice_return_service import create_invoice_return
		from vunapos.services.pos_closing import get_closing_preview

		invoice, total, tenders = self._entry_checkout()
		key = ("Sales Invoice", invoice["name"])
		before = get_closing_preview(self.profile)["payment_activity"]
		result = checkout_invoice(*key, payments=tenders)
		self.assertTrue(result["ok"], result)
		self.assertEqual(result["data"]["totals"]["outstanding_amount"], 0)
		self.assertEqual(result["data"]["totals"]["paid_amount"], total)
		doc = frappe.get_doc(*key)
		self.assertFalse(doc.vunapos_credit_sale)
		self.assertEqual(doc.paid_amount, 0)
		self.assertFalse(any(row.amount for row in doc.payments))
		retry = checkout_invoice(*key, payments=tenders)
		self.assertTrue(retry["ok"], retry)
		self.assertEqual(len(retry["data"]["payments"]), 2)
		history = get_invoice_history(
			self.profile, invoice=doc.name, payment_mode=tenders[1]["mode_of_payment"]
		)
		self.assertEqual(history["invoices"][0]["paid_amount"], total)
		print_format = frappe.get_doc(
			{
				"doctype": "Print Format",
				"name": "_Test Checkout Receipt " + frappe.generate_hash(length=8),
				"doc_type": "Sales Invoice",
				"custom_format": 1,
				"print_format_type": "Jinja",
				"html": "{% for p in doc.payments %}Tender:{{ p.mode_of_payment }}{% endfor %}",
			}
		).insert()
		html = frappe.get_print("Sales Invoice", doc.name, print_format=print_format.name)
		for tender in tenders:
			self.assertIn("Tender:" + tender["mode_of_payment"], html)
		after = get_closing_preview(self.profile)["payment_activity"]
		self.assertEqual(after["sales_collected"] - before["sales_collected"], total)
		self.assertEqual(after["cash_received"] - before["cash_received"], total)
		self.assertEqual(after["outstanding_invoice_payments"], before["outstanding_invoice_payments"])
		refund = create_invoice_return(
			self.profile,
			doc.name,
			[{"row_name": doc.items[0].name, "qty": 1}],
			"Test refund",
			frappe.generate_hash(length=20),
		)
		self.assertEqual(refund["invoice"]["totals"]["paid_amount"], -total)
		self.assertEqual(
			get_closing_preview(self.profile)["payment_activity"]["sales_collected"],
			before["sales_collected"],
		)

	def test_entry_checkout_rejects_change_and_missing_bank_reference(self):
		invoice, _, tenders = self._entry_checkout()
		key = ("Sales Invoice", invoice["name"])
		tenders[0]["amount"] += 1
		response = checkout_invoice(*key, payments=tenders)
		self.assertFalse(response["ok"], response)
		self.assertIn("exact invoice balance", response["errors"][0]["message"])
		tenders[0]["amount"] -= 1
		tenders[1].pop("reference_no")
		with patch(
			"vunapos.services.invoice_service._payment_mode_requires_reference",
			side_effect=lambda _profile, mode: mode == tenders[1]["mode_of_payment"],
		):
			response = checkout_invoice(*key, payments=tenders)
		self.assertFalse(response["ok"], response)
		self.assertEqual(response["errors"][0]["code"], "PAYMENT_REFERENCE_REQUIRED")
		self.assertEqual(frappe.db.get_value(*key, "docstatus"), 0)

	def test_second_receipt_failure_rolls_back_invoice_and_first_receipt(self):
		invoice, _, tenders = self._entry_checkout()
		count = frappe.db.count("Payment Entry")
		with patch(
			"vunapos.services.payment_service.receive_customer_payment",
			side_effect=lambda **kw: receive_customer_payment_service(**kw)
			if kw["mode_of_payment"] == self.mode
			else frappe.throw("Test failure"),
		):
			result = checkout_invoice("Sales Invoice", invoice["name"], payments=tenders)
		self.assertFalse(result["ok"])
		self.assertIn("Test failure", result["errors"][0]["message"])
		self.assertEqual(frappe.db.count("Payment Entry"), count)
		self.assertEqual(frappe.db.get_value("Sales Invoice", invoice["name"], "docstatus"), 0)

	def test_new_checkout_retry_uses_original_entries(self):
		_, total, tenders = self._entry_checkout()
		args = dict(
			pos_profile=self.profile,
			customer=self.customer,
			items=[{"item_code": ensure_test_item(), "qty": 1}],
			payments=tenders,
			idempotency_key=frappe.generate_hash(length=24),
		)
		first = create_and_submit_invoice(**args)
		self.assertTrue(first["ok"], first)
		second = create_and_submit_invoice(**args)
		self.assertTrue(second["ok"], second)
		self.assertEqual(second["data"]["name"], first["data"]["name"])
		self.assertEqual(second["data"]["payments"], first["data"]["payments"])
		self.assertEqual(second["data"]["totals"]["paid_amount"], total)

	def test_entry_checkout_still_requires_workflow_to_be_disabled(self):
		invoice, _, tenders = self._entry_checkout()
		profile = frappe.get_doc("POS Profile", self.profile)
		profile.vunapos_enable_background_submission = 1
		with (
			patch("vunapos.services.workflow_service.workflow_enabled_for", return_value=True),
			self.assertRaisesRegex(frappe.ValidationError, "Sales Invoice workflow"),
		):
			profile.save()
		with patch("vunapos.services.invoice_service.workflow_enabled_for", return_value=True):
			response = checkout_invoice("Sales Invoice", invoice["name"], payments=tenders)
			self.assertFalse(response["ok"], response)
			self.assertIn("Sales Invoice workflow", response["errors"][0]["message"])

	def test_queued_split_payment_failure_and_retry_are_atomic(self):
		from vunapos.services.checkout_queue_service import process_queued_invoice, retry_queued_invoice
		from vunapos.services.checkout_receipt_service import checkout_receipts

		invoice, total, tenders = self._entry_checkout()
		profile = frappe.get_doc("POS Profile", self.profile)
		profile.vunapos_enable_background_submission = 1
		profile.vunapos_queue_max_attempts = 3
		profile.save()
		frappe.db.set_single_value("Stock Settings", "enable_stock_reservation", 1)
		name = invoice["name"]
		key = ("Sales Invoice", name)
		with patch("frappe.enqueue"):
			response = checkout_invoice(*key, payments=tenders)
			self.assertTrue(response["ok"], response)
			self.assertEqual(response["data"]["queue_status"], "Queued")
			self.assertEqual(checkout_receipts([name]), {})
			with self.assertRaisesRegex(frappe.ValidationError, "checkout queue"):
				frappe.get_doc(*key).submit()

			# Model the worker's transaction boundaries with real DB savepoints
			# so a failed second receipt rolls back without committing test fixtures.
			rollback = frappe.db.rollback
			with (
				patch.object(frappe.db, "commit", side_effect=lambda: frappe.db.savepoint("worker_boundary")),
				patch.object(
					frappe.db, "rollback", side_effect=lambda: rollback(save_point="worker_boundary")
				),
			):
				with patch(
					"vunapos.services.payment_service.receive_customer_payment",
					side_effect=lambda **kw: receive_customer_payment_service(**kw)
					if kw["mode_of_payment"] == self.mode
					else frappe.throw("Second receipt failed"),
				):
					result = process_queued_invoice(*key)
				self.assertEqual(result["status"], "Failed", result)
				self.assertIn("Second receipt failed", result["error"])
				self.assertEqual(frappe.db.get_value(*key, "docstatus"), 0)
				self.assertEqual(checkout_receipts([name]), {})
				from vunapos.services.checkout_receipt_service import checkout_name

				checkout = frappe.get_doc("VunaPOS Checkout", checkout_name(frappe.get_doc(*key)))
				self.assertEqual(checkout.status, "Failed")
				self.assertTrue(all(not row.payment_entry for row in checkout.tenders))
				retry_queued_invoice(self.profile, name)
				for _attempt in range(2):
					result = process_queued_invoice(*key)
					self.assertEqual(result["status"], "Submitted", result)
					rows = checkout_receipts([name])[name]
					self.assertEqual(len(rows), 2)
					self.assertEqual(sum(row.amount for row in rows), total)
					self.assertEqual(frappe.db.get_value(*key, "outstanding_amount"), 0)
					checkout.reload()
					self.assertEqual(checkout.status, "Submitted")
					self.assertEqual({r.payment_entry for r in checkout.tenders}, {r.name for r in rows})

	def test_retrying_new_queued_checkout_keeps_original_split(self):
		_, _, tenders = self._entry_checkout()
		profile = frappe.get_doc("POS Profile", self.profile)
		profile.vunapos_enable_background_submission = 1
		profile.save()
		frappe.db.set_single_value("Stock Settings", "enable_stock_reservation", 1)
		args = dict(
			pos_profile=self.profile,
			customer=self.customer,
			items=[{"item_code": ensure_test_item(), "qty": 1}],
			idempotency_key=frappe.generate_hash(length=24),
		)
		with patch("frappe.enqueue"):
			first = create_and_submit_invoice(**args, payments=tenders)
			self.assertTrue(first["ok"], first)
			self.assertEqual(first["data"]["queue_status"], "Queued")
			repeated = create_and_submit_invoice(**args, payments=[])
			self.assertTrue(repeated["ok"], repeated)
			self.assertEqual(first["data"]["name"], repeated["data"]["name"])
			doc = frappe.get_doc("Sales Invoice", first["data"]["name"])
			checkout = frappe.get_doc(
				"VunaPOS Checkout", {"reference_doctype": doc.doctype, "reference_name": doc.name}
			)
			self.assertEqual([row.amount for row in checkout.tenders], [row["amount"] for row in tenders])
			checkout.tenders[0].amount = 1
			with self.assertRaisesRegex(frappe.ValidationError, "cannot be edited"):
				checkout.save()
			from vunapos.services.checkout_queue_service import process_queued_invoice

			with patch.object(frappe.db, "commit"):
				result = process_queued_invoice(doc.doctype, doc.name)
			self.assertEqual(result["status"], "Submitted", result)

	def test_creates_submitted_unallocated_customer_payment(self):
		key = frappe.generate_hash(length=20)
		response = receive_customer_payment(
			pos_profile=self.profile,
			customer=self.customer,
			amount=100,
			mode_of_payment=self.mode,
			idempotency_key=key,
		)

		self.assertTrue(response["ok"], response)
		payment = frappe.get_doc("Payment Entry", response["data"]["name"])
		self.assertEqual(payment.docstatus, 1)
		self.assertEqual(payment.payment_type, "Receive")
		self.assertEqual(payment.party, self.customer)
		self.assertEqual(payment.vunapos_opening_entry, self.opening_entry)
		self.assertEqual(payment.vunapos_session_cashier, frappe.session.user)
		self.assertEqual(payment.vunapos_idempotency_key, key)
		self.assertEqual(payment.unallocated_amount, 100)
		self.assertEqual(payment.vunapos_receipt_type, "Customer Advance")
		history = get_payment_history(pos_profile=self.profile, customer=self.customer)
		self.assertIn(payment.name, [row["name"] for row in history["payments"]])
		self.assertIn("<html", render_payment_receipt(payment.name)["html"].lower())

	def test_gateway_controlled_customer_payment_requires_verified_link(self):
		payment_row = next(
			row
			for row in frappe.get_doc("POS Profile", self.profile).get("payments", [])
			if row.mode_of_payment == self.mode
		)
		frappe.db.set_value(
			"POS Payment Method",
			payment_row.name,
			"payment_gateway",
			"_Test VunaPOS Gateway Account",
			update_modified=False,
		)
		frappe.clear_cache(doctype="POS Profile")

		response = receive_customer_payment(
			pos_profile=self.profile,
			customer=self.customer,
			amount=100,
			mode_of_payment=self.mode,
			idempotency_key=frappe.generate_hash(length=20),
		)

		self.assertFalse(response["ok"], response)
		self.assertEqual(response["errors"][0]["code"], "GATEWAY_PAYMENT_REQUIRED")

	def test_receive_payment_respects_profile_operation_setting(self):
		frappe.db.set_value(
			"POS Profile", self.profile, "vunapos_allow_customer_payments", 0, update_modified=False
		)
		frappe.clear_cache(doctype="POS Profile")

		response = receive_customer_payment(
			pos_profile=self.profile,
			customer=self.customer,
			amount=100,
			mode_of_payment=self.mode,
			idempotency_key=frappe.generate_hash(length=20),
		)

		self.assertFalse(response["ok"], response)
		self.assertEqual(response["errors"][0]["code"], "CUSTOMER_PAYMENTS_DISABLED")

	def test_repeated_idempotency_key_returns_the_same_payment(self):
		key = frappe.generate_hash(length=20)
		params = {
			"pos_profile": self.profile,
			"customer": self.customer,
			"amount": 25,
			"mode_of_payment": self.mode,
			"idempotency_key": key,
		}

		first = receive_customer_payment(**params)
		second = receive_customer_payment(**params)

		self.assertTrue(first["ok"], first)
		self.assertTrue(second["ok"], second)
		self.assertEqual(first["data"]["name"], second["data"]["name"])
		self.assertTrue(second["data"]["duplicate"])
		self.assertEqual(frappe.db.count("Payment Entry", {"vunapos_idempotency_key": key}), 1)

	def test_requires_an_open_cashier_session(self):
		frappe.db.set_value("POS Opening Entry", self.opening_entry, "status", "Closed")
		response = receive_customer_payment(
			pos_profile=self.profile,
			customer=self.customer,
			amount=10,
			mode_of_payment=self.mode,
			idempotency_key=frappe.generate_hash(length=20),
		)

		self.assertFalse(response["ok"], response)
		self.assertEqual(response["errors"][0]["code"], "POS_OPENING_REQUIRED")

	def test_bank_payment_requires_reference_number_and_date(self):
		company = frappe.db.get_value("POS Profile", self.profile, "company")
		bank_account = frappe.db.get_value(
			"Account", {"company": company, "account_type": "Bank", "is_group": 0}, "name"
		)
		if not bank_account:
			parent = frappe.db.get_value(
				"Account", {"company": company, "root_type": "Asset", "is_group": 1}, "name"
			)
			bank_account = (
				frappe.get_doc(
					{
						"doctype": "Account",
						"account_name": "_Test VunaPOS Reference Bank",
						"company": company,
						"parent_account": parent,
						"account_type": "Bank",
						"is_group": 0,
					}
				)
				.insert(ignore_permissions=True)
				.name
			)
		previous = frappe.db.get_single_value("POS Settings", "vunapos_require_bank_payment_reference")
		self.addCleanup(
			frappe.db.set_single_value, "POS Settings", "vunapos_require_bank_payment_reference", previous
		)
		frappe.db.set_single_value("POS Settings", "vunapos_require_bank_payment_reference", 0)
		with patch("vunapos.services.payment_service._mode_account", return_value=bank_account):
			with self.assertRaises(frappe.ValidationError):
				receive_customer_payment_service(
					pos_profile=self.profile,
					customer=self.customer,
					amount=10,
					mode_of_payment=self.mode,
					idempotency_key=frappe.generate_hash(length=20),
				)
			with self.assertRaises(frappe.ValidationError):
				receive_customer_payment_service(
					pos_profile=self.profile,
					customer=self.customer,
					amount=10,
					mode_of_payment=self.mode,
					reference_no="BANK-123",
					idempotency_key=frappe.generate_hash(length=20),
				)

	def test_reconciles_one_advance_across_an_outstanding_invoice(self):
		invoice = create_invoice_with_item("Sales Invoice")
		total = invoice["totals"]["rounded_total"] or invoice["totals"]["grand_total"]
		frappe.db.set_value("POS Profile", self.profile, "allow_partial_payment", 1, update_modified=False)
		try:
			checkout = checkout_invoice(
				invoice["doctype"],
				invoice["name"],
				payments=[{"mode_of_payment": self.mode, "amount": total - 10}],
			)
		finally:
			frappe.db.set_value(
				"POS Profile", self.profile, "allow_partial_payment", 0, update_modified=False
			)
		self.assertTrue(checkout["ok"], checkout)

		advance = receive_customer_payment(
			pos_profile=self.profile,
			customer=self.customer,
			amount=10,
			mode_of_payment=self.mode,
			idempotency_key=frappe.generate_hash(length=20),
		)
		self.assertTrue(advance["ok"], advance)
		preview = allocate_customer_payments(
			pos_profile=self.profile,
			customer=self.customer,
			payment_entries=[advance["data"]["name"]],
			invoices=[invoice["name"]],
		)
		self.assertEqual(preview["allocations"][0]["allocated_amount"], 10)
		self.assertEqual(preview["allocations"][0]["outstanding_amount"], 10)
		result = reconcile_customer_payment(
			pos_profile=self.profile,
			customer=self.customer,
			payment_entries=[advance["data"]["name"]],
			invoices=[invoice["name"]],
		)

		self.assertEqual(result["allocated_amount"], 10)
		self.assertEqual(
			frappe.db.get_value("Payment Entry", advance["data"]["name"], "vunapos_reconciled_opening_entry"),
			self.opening_entry,
		)
		self.assertEqual(
			frappe.db.get_value("Payment Entry", advance["data"]["name"], "unallocated_amount"), 0
		)
		self.assertEqual(frappe.db.get_value("Sales Invoice", invoice["name"], "outstanding_amount"), 0)
		self.assertTrue(
			frappe.db.exists(
				"Comment", {"reference_doctype": "Payment Entry", "reference_name": advance["data"]["name"]}
			)
		)

	def test_reconciliation_respects_profile_operation_setting(self):
		frappe.db.set_value(
			"POS Profile", self.profile, "vunapos_allow_payment_reconciliation", 0, update_modified=False
		)
		frappe.clear_cache(doctype="POS Profile")

		with self.assertRaises(frappe.ValidationError) as context:
			allocate_customer_payments(
				pos_profile=self.profile,
				customer=self.customer,
				payment_entries=["PAYMENT-1"],
				invoices=["SINV-1"],
			)

		self.assertEqual(
			getattr(context.exception, "vuna_error_code", None), "PAYMENT_RECONCILIATION_DISABLED"
		)

	def test_payment_history_respects_profile_operation_setting(self):
		frappe.db.set_value(
			"POS Profile", self.profile, "vunapos_allow_payment_history", 0, update_modified=False
		)
		frappe.clear_cache(doctype="POS Profile")

		with self.assertRaises(frappe.ValidationError) as context:
			get_payment_history(pos_profile=self.profile, customer=self.customer)

		self.assertEqual(getattr(context.exception, "vuna_error_code", None), "PAYMENT_HISTORY_DISABLED")
