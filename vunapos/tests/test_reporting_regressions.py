"""Bounds, cutoff, missing fields and native live-report access regressions."""

import json
from pathlib import Path
from unittest import TestCase
from unittest.mock import Mock, patch

import frappe

from vunapos.api import reports
from vunapos.services import kitchen_report_service as kitchen
from vunapos.services import reporting
from vunapos.services import shift_summary_service as shifts
from vunapos.tests.test_reporting_services import filters, row
from vunapos.utils import permissions


class TestReportingRegressions(TestCase):
	def test_direct_api_and_service_require_reporting_role(self):
		with patch("frappe.desk.query_report.get_report_doc", side_effect=frappe.PermissionError) as access:
			for call, report_name in (
				(reports.get_order_kitchen_report, "Order and Kitchen Performance"),
				(reports.get_kitchen_exceptions_report, "Kitchen Exceptions and Waste"),
				(reports.get_shift_summary_report, "Restaurant Shift Summary"),
				(kitchen.get_order_kitchen_report, "Order and Kitchen Performance"),
			):
				with self.assertRaises(frappe.PermissionError):
					call({})
				access.assert_called_with(report_name)

	def test_native_report_roles_reference_permissions_and_disabled_state(self):
		for allowed, reference_allowed, disabled in (
			(True, True, False),
			(False, True, False),
			(True, False, False),
			(True, True, True),
		):
			doc = Mock(
				name="Report",
				report_type="Script Report",
				ref_doctype="Kitchen Order Ticket",
				disabled=disabled,
			)
			doc.is_permitted.return_value = allowed
			with (
				patch.object(frappe, "get_doc", return_value=doc),
				patch.object(frappe, "has_permission", return_value=reference_allowed) as reference,
				patch.object(frappe, "throw", side_effect=frappe.PermissionError),
			):
				if allowed and reference_allowed and not disabled:
					self.assertIs(permissions.require_report_access("Order and Kitchen Performance"), doc)
					reference.assert_called_with("Kitchen Order Ticket", "report")
				else:
					with self.assertRaises(frappe.PermissionError):
						permissions.require_report_access("Order and Kitchen Performance")

	def test_background_execution_is_rejected_for_all_users_and_custom_reports(self):
		with (
			patch.object(reporting, "require_report_access"),
			patch.object(reporting, "_", side_effect=lambda value: value),
			patch.object(frappe, "throw", side_effect=frappe.PermissionError),
		):
			for user in ("Administrator", "manager"):
				for report_name in ("Restaurant Shift Summary", "Custom Shift"):
					with (
						patch.object(frappe, "session", row(user=user)),
						patch.object(
							frappe.local,
							"job",
							row(
								method="frappe.core.doctype.prepared_report.prepared_report.generate_report",
								kwargs={"prepared_report": report_name},
							),
							create=True,
						),
					):
						for call in (
							reports.get_order_kitchen_report,
							reports.get_kitchen_exceptions_report,
							reports.get_shift_summary_report,
						):
							with self.assertRaises(frappe.PermissionError):
								call({})

	def test_native_live_configuration_and_no_global_overrides(self):
		from vunapos import hooks

		root = Path(__file__).resolve().parents[1]
		for name in permissions.RESTAURANT_REPORTS.values():
			slug = name.lower().replace(" ", "_")
			doc = json.loads((root / "vunapos" / "report" / slug / f"{slug}.json").read_text())
			self.assertEqual(doc["prepared_report"], 0)
			self.assertEqual(doc["disable_prepared_report_automation"], 1)
		self.assertNotIn("File", hooks.has_permission)
		self.assertNotIn("Prepared Report", hooks.has_permission)
		self.assertNotIn("File", hooks.extend_doctype_class)
		self.assertFalse(hasattr(reports, "prepare_restaurant_report"))

	def test_bounds_and_no_partial_result(self):
		with (
			patch.object(reporting, "require_read"),
			patch.object(reporting, "background_report", return_value=False),
			patch.object(frappe, "get_cached_value", return_value="Company"),
			patch.object(frappe, "throw", side_effect=ValueError),
		):
			with self.assertRaises(ValueError):
				reporting.validate_filters(filters(to_datetime="2027-01-01"))
			with patch.object(frappe, "get_list", return_value=[row(name=str(i)) for i in range(10001)]):
				with self.assertRaises(ValueError):
					reporting.read_rows(kitchen.TICKET, {})

	def test_duplicate_in_ids_do_not_cross_batches(self):
		with (
			patch.object(reporting, "require_read"),
			patch.object(frappe, "get_list", return_value=[row(name="S")]) as read,
		):
			self.assertEqual(len(reporting.read_rows(kitchen.SESSION, [["name", "in", ["S"] * 1001]])), 1)
			self.assertEqual(read.call_args.kwargs["filters"], [["name", "in", ["S"]]])
			read.assert_called_once()

	def test_current_cancellation_and_checkout_do_not_leak_before_cutoff(self):
		ticket = row(name="T", status="Cancelled", production_completed_at_billing=1)
		with patch.object(kitchen, "read_rows", side_effect=[[ticket], []]) as read:
			tickets, _ = kitchen.load_kitchen(filters())
		self.assertEqual(tickets[0].status, "Sent")
		self.assertEqual(tickets[0].production_completed_at_billing, 0)
		self.assertIn(["occurred_at", "<", filters()["to_datetime"]], read.call_args.args[1])

	def test_overnight_and_later_closed_visits(self):
		visit = row(opened_at="2026-10-31 23:00:00", closed_at="2026-11-01 01:00:00")
		self.assertEqual(kitchen.visit_minutes(visit, filters()), 120)
		visit.closed_at = "2026-11-02 00:00:00"
		self.assertIsNone(kitchen.visit_minutes(visit, filters()))

	def test_malformed_ready_payloads_do_not_crash_or_invent_quantities(self):
		for value in ("{bad", [], {"deltas": []}, {"deltas": {"x": "nan"}}, {"deltas": {"x": -2}}):
			with self.subTest(value=value):
				self.assertEqual(
					kitchen.prepared_quantity(
						5, [row(action="Ready", outcome="Succeeded", item_quantities=value)]
					),
					0,
				)

	def test_successful_rejection_and_cancelled_remake_taxonomy(self):
		with (
			patch.object(kitchen, "validate_filters", return_value=filters()),
			patch.object(
				kitchen,
				"load_kitchen",
				return_value=(
					[row(name="T", remake_of="T0", status="Cancelled")],
					[row(action="Reject Items", outcome="Succeeded")],
				),
			),
			patch.object(kitchen, "metadata", return_value={}),
		):
			result = kitchen.get_kitchen_exceptions_report.__wrapped__({})
		self.assertEqual(
			[kitchen.exception_type(r["kind"]) for r in result["rows"]], ["Cancelled Remake", "Rejection"]
		)

	def test_restricted_amounts_are_not_zero(self):
		events = [row(action="Record Waste", outcome="Succeeded", journal_entry="J")]
		with (
			patch.object(frappe, "has_permission", return_value=True),
			patch.object(kitchen, "read_rows", return_value=[row(name="J")]),
		):
			self.assertIsNone(kitchen.waste_amount(events, filters()))
		result = shifts.empty_row("u", "Waiter", None, None)
		shifts.session_metrics(
			result,
			[
				row(
					name="S",
					status="Settled",
					billing_doctype="Sales Invoice",
					billing_invoice="I",
					guest_count=1,
				)
			],
			{("Sales Invoice", "I"): row(name="I", vunapos_restaurant_session="S")},
		)
		self.assertIsNone(result["net_sales"])
		with (
			patch.object(shifts, "read_rows", return_value=[row(name="C", mode_of_payment="Cash")]),
			patch.object(frappe, "throw", side_effect=frappe.PermissionError),
			self.assertRaises(frappe.PermissionError),
		):
			shifts.reconciliation_map({"O": row(name="C")})

	def test_currency_precision_preserves_missing(self):
		payload = {
			"meta": {"currency_precision": 3},
			"rows": [{"net_sales": 1.23456}],
			"summary": {"total_net_sales": None},
		}
		with patch.object(frappe, "get_system_settings", return_value="Banker's Rounding"):
			reporting.round_currency_values(payload)
		self.assertEqual(payload["rows"][0]["net_sales"], 1.235)
		self.assertIsNone(payload["summary"]["total_net_sales"])

	def test_kitchen_report_roles_have_native_report_permission(self):
		root = Path(__file__).resolve().parents[1]
		for name in ("kitchen_order_ticket", "kitchen_ticket_action"):
			doc = json.loads((root / "vunapos" / "doctype" / name / f"{name}.json").read_text())
			for permission in doc["permissions"]:
				if permission["role"] in ("System Manager", "VunaPOS Restaurant Manager"):
					self.assertEqual(permission.get("report"), 1)
					self.assertEqual(permission.get("read"), 1)
				else:
					self.assertFalse(permission.get("report"))
