"""Bounds, cutoff, missing-field and cached-result authorization regressions."""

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
		with (
			patch.object(frappe, "session", row(user="cashier")),
			patch.object(frappe, "get_roles", return_value=["VunaPOS Cashier"]),
			patch.object(frappe, "throw", side_effect=frappe.PermissionError),
		):
			for call in (
				reports.get_order_kitchen_report,
				reports.get_kitchen_exceptions_report,
				reports.get_shift_summary_report,
				kitchen.get_order_kitchen_report,
			):
				with self.assertRaises(frappe.PermissionError):
					call({})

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

	def test_prepared_snapshots_and_attachments_are_not_shared_by_report_role(self):
		doc = row(report_name="Restaurant Shift Summary")
		self.assertIs(permissions.prepared_report_permission(doc, "manager"), False)
		self.assertIsNone(permissions.prepared_report_permission(doc, "Administrator"))
		with patch.object(frappe, "get_doc", return_value=doc):
			self.assertIs(
				permissions.prepared_file_permission(
					row(attached_to_doctype="Prepared Report", attached_to_name="P"), "manager"
				),
				False,
			)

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

	def test_custom_prepared_report_cannot_hide_restricted_reference(self):
		with patch.object(
			frappe, "db", Mock(get_value=Mock(return_value="Restaurant Shift Summary")), create=True
		):
			self.assertIs(
				permissions.prepared_report_permission(row(report_name="Custom Shift"), "manager"), False
			)

	def test_direct_download_checks_permission_before_native_owner_shortcut(self):
		from vunapos.overrides.reporting_file import RestaurantReportFileMixin

		class NativeFile:
			def is_downloadable(self):
				return True

		class ReportFile(RestaurantReportFileMixin, NativeFile):
			pass

		with patch("vunapos.overrides.reporting_file.prepared_file_permission", return_value=False):
			self.assertIs(ReportFile().is_downloadable(), False)
