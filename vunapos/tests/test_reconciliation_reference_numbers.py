from unittest import TestCase
from unittest.mock import patch

import frappe

from vunapos.services.payment_service import get_reconciliation_candidates


class TestReconciliationReferenceNumbers(TestCase):
	def setUp(self):
		self.enterContext(patch("vunapos.services.payment_service._", side_effect=lambda value: value))

	def test_returns_reference_numbers_only_for_authorized_candidates(self):
		payment = frappe._dict(
			reference_name="PAY-001", posting_date="2026-09-12", amount=10, currency="KES", remarks=None
		)
		with (
			patch("vunapos.services.payment_service.resolve_pos_profile", return_value=frappe._dict()),
			patch("vunapos.services.payment_service._require_profile_feature"),
			patch("vunapos.services.payment_service._native_candidates", return_value=(None, [payment], [])),
			patch(
				"frappe.get_list", return_value=[frappe._dict(name="PAY-001", reference_no="CHEQUE-42")]
			) as lookup,
		):
			result = get_reconciliation_candidates(customer="CUSTOMER-001")
		self.assertEqual(result["payments"][0]["reference_no"], "CHEQUE-42")
		lookup.assert_called_once_with(
			"Payment Entry",
			filters={"name": ["in", ["PAY-001"]]},
			fields=["name", "reference_no"],
			limit_page_length=1,
		)

	def test_no_reference_lookup_for_empty_candidates(self):
		with (
			patch("vunapos.services.payment_service.resolve_pos_profile", return_value=frappe._dict()),
			patch("vunapos.services.payment_service._require_profile_feature"),
			patch("vunapos.services.payment_service._native_candidates", return_value=(None, [], [])),
			patch("frappe.get_list") as lookup,
		):
			self.assertEqual(
				get_reconciliation_candidates(customer="CUSTOMER-001"), {"payments": [], "invoices": []}
			)
		lookup.assert_not_called()
