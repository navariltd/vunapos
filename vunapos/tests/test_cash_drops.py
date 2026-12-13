from uuid import uuid4

import frappe
from frappe.tests import IntegrationTestCase

from vunapos.services.cash_drop_service import available_drops, record_deposit, record_drop
from vunapos.services.pos_closing import close_pos_session, get_closing_preview
from vunapos.tests.helpers import ensure_open_pos_opening_entry, ensure_test_pos_profile, ensure_test_user


class TestCashDrops(IntegrationTestCase):
	def setUp(self):
		self.profile = ensure_test_pos_profile()
		profile = frappe.get_doc("POS Profile", self.profile)
		self.mode = "Cash"
		account = frappe.db.get_value(
			"Mode of Payment Account", {"company": profile.company, "parent": self.mode}, "default_account"
		)
		parent = frappe.db.get_value("Account", account, "parent_account")

		def ledger(kind):
			return (
				frappe.get_doc(
					dict(
						doctype="Account",
						account_name=f"Test {kind} {uuid4().hex[:8]}",
						parent_account=parent,
						company=profile.company,
						account_type=kind,
						account_currency=profile.currency,
					)
				)
				.insert()
				.name
			)

		self.safe, self.bank = ledger("Cash"), ledger("Bank")
		profile.update(
			dict(
				vunapos_enable_cash_drops=1,
				vunapos_drop_cash_mode=self.mode,
				vunapos_drop_safe=self.safe,
				vunapos_drop_bank=self.bank,
			)
		)
		profile.save()
		self.opening = self.open_with_float()

	def open_with_float(self):
		name = ensure_open_pos_opening_entry(self.profile)
		opening = frappe.get_doc("POS Opening Entry", name)
		next(row for row in opening.balance_details if row.mode_of_payment == self.mode).db_set(
			"opening_amount", 100
		)
		return name

	def drop(self, amount, key, opening=None):
		return record_drop(self.profile, opening or self.opening, amount, "Safe custodian", "bag", key, None)

	def expected(self):
		return next(
			row["expected_amount"]
			for row in get_closing_preview(self.profile)["payments"]
			if row["mode_of_payment"] == self.mode
		)

	def test_multiple_cashiers_one_bank_deposit_and_reversals(self):
		before = self.expected()
		key = str(uuid4())
		first = self.drop(40, key)
		self.assertEqual(self.drop(40, key), first)
		self.assertEqual(self.expected(), before - 40)
		with self.assertRaises(frappe.ValidationError):
			self.drop(41, key)

		cashier = "cash-drop-test@example.com"
		ensure_test_user(cashier, roles=["Accounts User", "Sales Manager"], pos_profile=self.profile)
		frappe.set_user(cashier)
		try:
			second_shift = self.open_with_float()
			second = self.drop(25, str(uuid4()), second_shift)
			self.assertEqual(self.expected(), 75)
			with self.assertRaises(frappe.PermissionError):
				record_deposit(self.profile, [second], "unauthorized", str(uuid4()))
		finally:
			frappe.set_user("Administrator")
		self.assertEqual(self.expected(), before - 40)
		self.assertTrue({first, second} <= {r.name for r in available_drops(self.profile)})
		key = str(uuid4())
		entry = record_deposit(self.profile, [first, second], "bank-slip", key)
		self.assertEqual(record_deposit(self.profile, [second, first], "bank-slip", key), entry)
		pe = frappe.get_doc("Payment Entry", entry)
		self.assertEqual(
			(pe.docstatus, pe.paid_from, pe.paid_to, pe.paid_amount), (1, self.safe, self.bank, 65)
		)
		self.assertEqual(self.expected(), before - 40)
		self.assertFalse({first, second} & {r.name for r in available_drops(self.profile)})
		with self.assertRaises(frappe.ValidationError):
			record_deposit(self.profile, [first], "another slip", str(uuid4()))
		pe.cancel()
		self.assertTrue({first, second} <= {r.name for r in available_drops(self.profile)})
		handover = frappe.db.get_value("POS Cash Drop", first, "transfer_entry")
		frappe.get_doc("Payment Entry", handover).cancel()
		self.assertEqual(self.expected(), before)

	def test_reject_excess_and_require_manager_pin(self):
		with self.assertRaisesRegex(frappe.ValidationError, "available"):
			self.drop(self.expected() + 1, str(uuid4()))
		frappe.db.set_value("POS Profile", self.profile, "vunapos_drop_manager_pin", 1)
		frappe.clear_cache(doctype="POS Profile")
		with self.assertRaises(frappe.ValidationError):
			self.drop(1, str(uuid4()))

	def test_bank_after_shift_closed(self):
		name = self.drop(30, str(uuid4()))
		desk_entry = frappe.new_doc("POS Closing Entry")
		desk_entry.pos_opening_entry = self.opening
		with self.assertRaisesRegex(frappe.ValidationError, "Close this shift in VunaPOS"):
			desk_entry.before_submit()
		preview = get_closing_preview(self.profile)
		balances = [
			{"mode_of_payment": row["mode_of_payment"], "closing_amount": row["expected_amount"]}
			for row in preview["payments"]
		]
		result = close_pos_session(self.profile, balances, self.opening)
		row = next(
			r
			for r in frappe.get_doc("POS Closing Entry", result["name"]).payment_reconciliation
			if r.mode_of_payment == self.mode
		)
		self.assertEqual((row.expected_amount, row.difference), (70, 0))
		entry = record_deposit(self.profile, [name], "after close", str(uuid4()))
		self.assertEqual(frappe.db.get_value("Payment Entry", entry, "paid_amount"), 30)
