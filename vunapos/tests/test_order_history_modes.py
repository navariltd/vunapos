from unittest import TestCase
from unittest.mock import MagicMock, patch

import frappe

from vunapos.services import invoice_history_service as service


class TestOrderHistoryModes(TestCase):
	def setUp(self):
		self.profile = frappe._dict(name="Till", company="Company")
		self.rows = [
			frappe._dict(
				name=name,
				docstatus=state,
				status=status,
				transaction_date="2027-01-02",
				creation=f"2027-01-02 10:0{index}:00",
				customer="Customer",
				customer_name="Customer",
				currency="KES",
				grand_total=total,
				rounded_total=total,
				advance_paid=0,
				total_qty=1,
				delivery_date="2027-01-03",
			)
			for index, (name, state, status, total) in enumerate(
				[
					("ORDER-DRAFT", 0, "Draft", 1000),
					("ORDER-SUBMITTED", 1, "To Deliver and Bill", 100),
					("ORDER-CANCELLED", 2, "Cancelled", 300),
				]
			)
		]
		self.enterContext(patch.object(service, "resolve_pos_profile", return_value=self.profile))
		self.enterContext(patch.object(service, "workflow_enabled_for", return_value=False))
		self.enterContext(
			patch.object(service.frappe, "get_meta", return_value=MagicMock(has_field=lambda _: True))
		)
		self.enterContext(patch.object(service.frappe, "get_all", return_value=[]))
		self.summary = self.enterContext(
			patch.object(
				service,
				"_history_summary",
				return_value={
					"invoice_count": 3,
					"gross_sales": 100,
				},
			)
		)
		self.query = self.enterContext(patch.object(service.frappe, "get_list", side_effect=self._query))

	def _query(self, doctype, *, filters, offset, limit, **kwargs):
		self.assertEqual(doctype, "Sales Order")
		states = filters["docstatus"]
		states = states[1] if isinstance(states, list) else [states]
		return [row for row in self.rows if row.docstatus in states][offset : offset + limit]

	def test_combined_mode_keeps_legacy_modes_compatible(self):
		for mode, states in (("Order", [1, 2]), ("Draft Order", [0]), ("All Orders", [0, 1, 2])):
			with self.subTest(mode=mode):
				result = service.get_invoice_history(pos_profile="Till", document_type=mode, current_shift=0)
				self.assertEqual([row["docstatus"] for row in result["invoices"]], states)
				filters = self.query.call_args.kwargs["filters"]
				self.assertEqual(filters["company"], "Company")
				self.assertEqual(filters["vunapos_pos_profile"], "Till")
				self.assertEqual(filters["vunapos_invoice"], 1)

	def test_document_status_filters_are_authoritative_and_database_paged(self):
		for status, state in (("Draft", 0), ("Submitted", 1), ("Cancelled", 2)):
			with self.subTest(status=status):
				result = service.get_invoice_history(
					document_type="All Orders", current_shift=0, status=status
				)
				self.assertEqual([row["docstatus"] for row in result["invoices"]], [state])
				self.assertEqual(self.query.call_args.kwargs["filters"]["docstatus"], state)
				self.assertEqual(self.query.call_args.kwargs["limit"], 51)
				self.assertEqual(self.query.call_args.kwargs["offset"], 0)

	def test_business_status_filters_still_match_native_status(self):
		result = service.get_invoice_history(
			document_type="All Orders", current_shift=0, status="To Deliver and Bill"
		)
		self.assertEqual([row["name"] for row in result["invoices"]], ["ORDER-SUBMITTED"])

	def test_drafts_do_not_inflate_authoritative_submitted_totals(self):
		result = service.get_invoice_history(document_type="All Orders", current_shift=0)
		self.assertEqual(result["summary"]["invoice_count"], 3)
		self.assertEqual(result["summary"]["gross_sales"], 100)
		self.assertEqual(result["summary"]["outstanding"], 100)

	def test_combined_history_keeps_one_ordered_incremental_query(self):
		result = service.get_invoice_history(
			document_type="All Orders",
			current_shift=0,
			start=1,
			page_length=1,
			search="Customer",
			customer="Customer",
			from_date="2027-01-01",
			to_date="2027-01-03",
		)
		self.assertEqual([row["name"] for row in result["invoices"]], ["ORDER-SUBMITTED"])
		self.assertTrue(result["has_more"])
		self.assertEqual(self.query.call_args.kwargs["offset"], 1)
		self.assertEqual(self.query.call_args.kwargs["limit"], 2)
		self.assertEqual(
			self.query.call_args.kwargs["order_by"], "transaction_date desc, creation desc, name desc"
		)
		self.assertEqual(self.query.call_args.kwargs["filters"]["customer"], "Customer")
		self.assertIn("customer_name", self.query.call_args.kwargs["or_filters"])

	def test_current_shift_scope_is_kept(self):
		with patch.object(service, "require_open_pos_session", return_value=frappe._dict(name="OPEN-1")):
			service.get_invoice_history(document_type="All Orders", current_shift=1)
		filters = self.query.call_args.kwargs["filters"]
		self.assertEqual(filters["vunapos_opening_entry"], "OPEN-1")
		self.assertEqual(filters["vunapos_session_cashier"], frappe.session.user)

	def test_permission_denial_is_not_bypassed(self):
		self.query.side_effect = frappe.PermissionError
		with self.assertRaises(frappe.PermissionError):
			service.get_invoice_history(document_type="All Orders", current_shift=0)

	def test_legacy_submitted_mode_cannot_expose_drafts_via_status(self):
		result = service.get_invoice_history(document_type="Order", current_shift=0, status="Draft")
		self.assertEqual(result["invoices"], [])
		self.assertEqual(self.query.call_args.kwargs["filters"]["docstatus"], -1)
