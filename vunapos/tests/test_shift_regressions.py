"""Historical attribution, missing finance and reconciliation coverage regressions."""

from datetime import datetime
from unittest import TestCase
from unittest.mock import patch

import frappe

from vunapos.services import shift_summary_service as shifts
from vunapos.tests.test_reporting_services import filters, row


class TestShiftRegressions(TestCase):
	def test_missing_settled_invoice_is_not_zero(self):
		result = shifts.empty_row("waiter", "Waiter", None, None)
		shifts.session_metrics(result, [row(name="S", status="Settled", guest_count=2)], {})
		self.assertIsNone(result["net_sales"])
		self.assertIsNone(result["avg_spend_per_cover"])
		self.assertEqual(result["sales_status"], "restricted_or_unavailable")

	def test_reconciliation_coverage_and_offsetting_variances(self):
		missing = {"pos_opening_entry": "O1", "payment_reconciliation": []}
		self.assertIsNone(shifts.reconciliation_summary([missing])["total_variance"])
		closed = {
			"pos_opening_entry": "O2",
			"payment_reconciliation": [{"diff": -10}, {"diff": 10}],
		}
		result = shifts.reconciliation_summary([missing, closed, closed])
		self.assertEqual(
			result,
			{
				"total_variance": 0,
				"total_shortages": 10,
				"total_overages": 10,
				"reconciled_shifts": 1,
				"unreconciled_shifts": 1,
			},
		)

	def test_child_projection_retains_parent_permissions(self):
		with patch.object(
			shifts,
			"read_rows",
			return_value=[
				row(name="C1", mode_of_payment="Cash", expected_amount=10, closing_amount=9, difference=-1)
			],
		) as read:
			result = shifts.reconciliation_map({"O1": row(name="C1")})
		self.assertEqual(result["C1"][0]["diff"], -1)
		self.assertEqual(read.call_args.args[0], "POS Closing Entry")
		self.assertEqual(read.call_args.args[1]["name"], ["in", ["C1"]])
		self.assertEqual(
			read.call_args.args[1]["payment_reconciliation.parentfield"], "payment_reconciliation"
		)

	def run_report(self, sessions, invoices=(), denied=()):
		def read(doctype, conditions, *args, **kwargs):
			return {
				"POS Profile": [row(name="P", vunapos_enable_salesperson_pin=0)],
				"POS Opening Entry": [
					row(
						name="O",
						user="former-waiter",
						pos_profile="P",
						period_start_date="2026-11-03 08:00:00",
						status="Open",
					)
				],
				shifts.SESSION: sessions,
				"Sales Invoice": list(invoices),
			}.get(doctype, [])

		with (
			patch.object(
				shifts, "validate_filters", return_value=filters(employee_role="All", pos_opening_entry="O")
			),
			patch.object(shifts, "read_rows", side_effect=read),
			patch.object(shifts, "metadata", return_value={}),
			patch.object(shifts, "now_datetime", return_value=datetime(2026, 11, 3, 15)),
			patch.object(frappe, "has_permission", side_effect=lambda kind, *_: kind not in denied),
			patch.object(
				frappe, "get_roles", side_effect=AssertionError("Current roles must not be consulted")
			),
		):
			return shifts.get_shift_summary_report.__wrapped__({})

	def test_historical_role_and_explicit_open_shift_outside_window(self):
		session = row(
			name="S",
			waiter="former-waiter",
			pos_profile="P",
			opened_at="2026-11-03 09:00:00",
			status="Open",
			guest_count=2,
		)
		result = self.run_report([session])
		self.assertEqual([entry["role"] for entry in result["rows"]], ["Waiter"])
		self.assertEqual(result["summary"]["total_sessions"], 1)

	def test_idle_shift_is_retained_without_guessing_role(self):
		result = self.run_report([])
		self.assertEqual(result["rows"][0]["role"], "Unattributed")
		self.assertIsNone(result["summary"]["total_variance"])
		self.assertEqual(result["summary"]["unreconciled_shifts"], 1)

	def test_both_roles_are_evidence_based(self):
		session = row(
			name="S",
			waiter="former-waiter",
			pos_profile="P",
			opened_at="2026-11-03 09:00:00",
			status="Settled",
			guest_count=2,
			billing_doctype="Sales Invoice",
			billing_invoice="I",
		)
		invoice = row(name="I", vunapos_opening_entry="O", vunapos_restaurant_session="S", base_net_total=100)
		result = self.run_report([session], [invoice])
		self.assertEqual([entry["role"] for entry in result["rows"]], ["Waiter", "Cashier"])
		self.assertEqual(result["summary"]["total_sessions"], 1)
		self.assertEqual(result["summary"]["total_net_sales"], 100)

	def test_restricted_invoice_discovery_is_unavailable(self):
		result = self.run_report([], denied=["Sales Invoice", "POS Invoice"])
		self.assertIsNone(result["summary"]["total_net_sales"])
		self.assertIsNone(result["rows"][0]["net_sales"])
		self.assertEqual(result["summary"]["sales_status"], "restricted_or_unavailable")
