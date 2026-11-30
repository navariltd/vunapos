"""Desk adapters preserve service totals, scope, missing values and dynamic currencies."""

from copy import deepcopy
from unittest import TestCase
from unittest.mock import patch

import frappe

from vunapos.vunapos.report.kitchen_exceptions_and_waste import kitchen_exceptions_and_waste as exceptions
from vunapos.vunapos.report.order_and_kitchen_performance import order_and_kitchen_performance as kitchen
from vunapos.vunapos.report.restaurant_shift_summary import restaurant_shift_summary as shifts


class TestDeskReports(TestCase):
	def payload(self, rows=None, summary=None):
		return {"rows": rows or [], "summary": summary or {}, "meta": {"currency": "EUR"}}

	def test_empty_reports_and_service_delegation(self):
		for module, service, method in (
			(kitchen, kitchen.kitchen_report_service, "get_order_kitchen_report"),
			(exceptions, exceptions.kitchen_report_service, "get_kitchen_exceptions_report"),
			(shifts, shifts.shift_summary_service, "get_shift_summary_report"),
		):
			with (
				self.subTest(report=module.__name__),
				patch.object(service, method, return_value=self.payload()) as call,
			):
				filters = {"company": "Example", "branch": "Branch A"}
				result = module.execute(filters)
				call.assert_called_once_with(filters)
				self.assertEqual(len(result), 5)
				self.assertTrue(result[0])
				self.assertEqual(result[1], [])
				self.assertEqual(result[3]["data"]["labels"], [])
				self.assertTrue(result[4])

	def test_permission_errors_propagate(self):
		for module, service, method in (
			(kitchen, kitchen.kitchen_report_service, "get_order_kitchen_report"),
			(exceptions, exceptions.kitchen_report_service, "get_kitchen_exceptions_report"),
			(shifts, shifts.shift_summary_service, "get_shift_summary_report"),
		):
			with patch.object(service, method, side_effect=frappe.PermissionError):
				with self.assertRaises(frappe.PermissionError):
					module.execute({"branch": "Forbidden"})

	def test_kitchen_sla_boundaries_and_unknown_durations(self):
		for value, color in ((None, "Gray"), (69.9, "Red"), (70, "Orange"), (84.9, "Orange"), (85, "Green")):
			payload = self.payload(
				[{"kitchen_station": "Station", "avg_cook_mins": None}], {"sla_compliance_pct": value}
			)
			with patch.object(
				kitchen.kitchen_report_service, "get_order_kitchen_report", return_value=payload
			):
				result = kitchen.execute({})
				self.assertEqual(result[4][3]["indicator"], color)
				self.assertIsNone(result[1][0]["avg_cook_mins"])
				self.assertEqual(result[1][0]["currency"], "EUR")
				self.assertFalse(result[3]["barOptions"]["stacked"])
				self.assertEqual(len(result[3]["data"]["datasets"]), 4)

	def test_exception_mapping_does_not_invent_waste_amounts(self):
		payload = self.payload(
			[
				{"kind": "Record Waste", "journal_entry": "JV-1", "outcome": "Succeeded"},
				{"kind": "Remake", "remake_reason": "Too cold"},
				{"kind": "Cancel Order"},
				{"kind": "Error", "error_message": "Failed action"},
			],
			{"waste_cost_amount": 123},
		)
		before = deepcopy(payload)
		with patch.object(
			exceptions.kitchen_report_service, "get_kitchen_exceptions_report", return_value=payload
		):
			_columns, rows, _message, _chart, cards = exceptions.execute({})
		self.assertEqual(
			[row["exception_type"] for row in rows], ["Waste", "Remake", "Cancellation", "Error"]
		)
		self.assertIsNone(rows[0]["waste_amount"])
		self.assertEqual(rows[1]["reason"], "Too cold")
		self.assertEqual(cards[-1]["value"], 123)
		self.assertEqual(cards[-1]["currency"], "EUR")
		self.assertEqual(payload, before)

	def test_dynamic_payment_columns_and_deduplicated_totals(self):
		base = {
			"user": "employee@example.com",
			"display_name": "Employee",
			"role": "Cashier",
			"shift_start": "2026-11-30T07:00:00",
			"net_sales": 100,
			"kitchen_metrics": {"tickets_processed": 2, "avg_cook_mins": None},
			"payment_reconciliation": [
				{"mode_of_payment": "Card / A", "counted": 90, "diff": -10},
				{"mode_of_payment": "Card - A", "counted": 0, "diff": 0},
			],
		}
		payload = self.payload(
			[base, {**base, "role": "Waiter", "payment_reconciliation": []}],
			{"total_net_sales": 100, "total_variance": -10},
		)
		before = deepcopy(payload)
		with patch.object(shifts.shift_summary_service, "get_shift_summary_report", return_value=payload):
			columns, rows, _message, _chart, cards = shifts.execute({})
		payment_columns = [col for col in columns if col["fieldname"].startswith("payment_")]
		self.assertEqual(len(payment_columns), 4)
		self.assertEqual(len({col["fieldname"] for col in payment_columns}), 4)
		self.assertTrue(all(col["options"] == "currency" for col in payment_columns))
		self.assertEqual(rows[0]["total_variance"], -10)
		self.assertIsNone(rows[1]["total_variance"])
		self.assertEqual(cards[3]["value"], 100)
		self.assertEqual(cards[5]["indicator"], "Red")
		self.assertEqual(payload, before)

	def test_chef_chart_uses_kitchen_metrics(self):
		payload = self.payload(
			[
				{
					"user": "chef",
					"display_name": "Chef",
					"role": "Chef",
					"shift_start": "2026-11-30",
					"net_sales": 0,
					"payment_reconciliation": [],
					"kitchen_metrics": {"tickets_processed": 7},
				}
			]
		)
		with patch.object(shifts.shift_summary_service, "get_shift_summary_report", return_value=payload):
			result = shifts.execute({"employee_role": "Chef"})
		self.assertEqual(result[3]["data"]["datasets"][0]["values"], [7])

	def test_offsetting_discrepancies_are_not_green(self):
		payload = self.payload(summary={"total_variance": 0, "total_shortages": 10, "total_overages": 10})
		with patch.object(shifts.shift_summary_service, "get_shift_summary_report", return_value=payload):
			self.assertEqual(shifts.execute({})[4][5]["indicator"], "Red")
		payload = self.payload(summary={"total_variance": None})
		with patch.object(shifts.shift_summary_service, "get_shift_summary_report", return_value=payload):
			card = shifts.execute({})[4][5]
			self.assertEqual((card["value"], card["indicator"]), ("N/A", "Gray"))
