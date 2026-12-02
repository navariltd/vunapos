"""Contract/math tests run with Frappe's runner or unittest in a bench environment.

Database migration and permission integration still require a VunaPOS test site;
these tests deliberately do not create or modify restaurant production fixtures.
"""

import json
from datetime import datetime
from unittest import TestCase
from unittest.mock import Mock, patch

import frappe

from vunapos import restaurant_permissions
from vunapos.patches import add_reporting_indexes
from vunapos.services import kitchen_report_service as kitchen
from vunapos.services import reporting
from vunapos.services import shift_summary_service as shifts


def row(**values):
	return frappe._dict(values)


def filters(**values):
	return {
		"company": "Company",
		"restaurant": "Restaurant",
		"branch": "Branch",
		"from_datetime": "2026-11-01T00:00:00",
		"to_datetime": "2026-11-02T00:00:00",
		**values,
	}


def event(action, minute, before, after, **values):
	return row(
		name=f"{action}-{minute}",
		action=action,
		outcome="Succeeded",
		actor="chef",
		kitchen_ticket="T1",
		from_status=before,
		to_status=after,
		occurred_at=f"2026-11-01 12:{minute:02d}:00",
		**values,
	)


class TestReportingMath(TestCase):
	def setUp(self):
		self.enterContext(patch.object(frappe, "has_permission", return_value=True))

	def test_prepared_quantities_exclude_failed_and_checkout_actions(self):
		events = [
			row(action="Ready", outcome="Succeeded", item_quantities={"deltas": {"dish": 2}}),
			row(action="Ready", outcome="Failed", item_quantities={"deltas": {"dish": 3}}),
			row(action="Complete for Billing", outcome="Succeeded"),
		]
		with patch.object(frappe, "parse_json", side_effect=lambda value: value):
			self.assertEqual(kitchen.prepared_quantity(5, events), 2)
			self.assertEqual(kitchen.prepared_quantity(5, [row(action="Ready", outcome="Succeeded")]), 5)

	def test_stage_pivots_and_percentiles(self):
		events = [
			event("Accept", 2, "Sent", "Accepted"),
			event("Start", 5, "Accepted", "Preparing"),
			event("Ready", 15, "Preparing", "Ready"),
			event("Serve", 18, "Ready", "Served"),
		]
		self.assertEqual(
			kitchen.ticket_durations({"sent_at": "2026-11-01 12:00:00"}, events),
			{"accept": 2, "queue": 3, "cook": 10, "serve": 3, "prep": 15},
		)
		self.assertEqual(kitchen.percentile([None, 10, 20], 0.9), 19)
		self.assertEqual(kitchen.percentile([10, 20], 0.5), 15)

	def test_missing_failed_partial_and_checkout_events_do_not_invent_timings(self):
		failed = event("Ready", 5, "Preparing", "Ready")
		failed.outcome = "Failed"
		events = [
			failed,
			event("Ready", 7, "Preparing", "Preparing"),
			event("Complete for Billing", 8, "Preparing", "Ready"),
		]
		self.assertIsNone(kitchen.ticket_durations({"sent_at": "2026-11-01 12:00:00"}, events)["prep"])
		self.assertIsNone(kitchen.minutes("2026-11-01 12:00:00", "2026-11-01 11:00:00"))
		self.assertIsNone(kitchen.percentile([], 0.9))

	def test_repeated_transition_keeps_first_success(self):
		events = [event("Ready", 15, "Preparing", "Ready"), event("Ready", 20, "Preparing", "Ready")]
		self.assertEqual(kitchen.ticket_durations({"sent_at": "2026-11-01 12:00:00"}, events)["prep"], 15)

	def test_waste_journals_are_deduplicated_and_must_be_posted(self):
		events = [row(action="Record Waste", outcome="Succeeded", journal_entry="JE1") for _ in range(2)]
		events.append(row(action="Record Waste", outcome="Failed", journal_entry="JE2"))
		with patch.object(kitchen, "read_rows", return_value=[row(name="JE1", total_debit=125)]) as read:
			self.assertEqual(kitchen.waste_amount(events, filters()), 125)
			self.assertEqual(
				read.call_args.args[1], {"name": ["in", ["JE1"]], "docstatus": 1, "company": "Company"}
			)

	def test_invoice_modes_have_identical_session_totals(self):
		results = []
		for doctype in ("Sales Invoice", "POS Invoice"):
			session = row(
				name="S1", billing_doctype=doctype, billing_invoice="INV", guest_count=2, status="Settled"
			)
			invoice = row(name="INV", base_net_total=100, vunapos_restaurant_session="S1")
			with patch.object(shifts, "read_rows", return_value=[invoice]) as read:
				invoices = shifts.invoice_map([session], "Company")
				self.assertEqual(read.call_args.args[0], doctype)
			result = shifts.empty_row("user", "Waiter", None, None)
			shifts.session_metrics(result, [session], invoices)
			result.get("meta", {}).pop("elapsed_ms", None)
			results.append(result)
		self.assertEqual(results[0], results[1])
		self.assertEqual(results[0]["avg_spend_per_cover"], 50)

	def test_wrong_invoice_session_and_dynamic_doctype_not_followed(self):
		session = row(name="S1", billing_doctype="Sales Invoice", billing_invoice="INV")
		self.assertIsNone(
			shifts.session_invoice(session, {("Sales Invoice", "INV"): row(vunapos_restaurant_session="S2")})
		)
		with patch.object(shifts, "read_rows") as read:
			self.assertEqual(
				shifts.invoice_map([row(billing_doctype="User", billing_invoice="Administrator")], "Company"),
				{},
			)
			read.assert_not_called()

	def test_walkouts_cancellations_and_open_tabs(self):
		sessions = [
			row(name=str(i), status=status, guest_count=1)
			for i, status in enumerate(("Closed - Unpaid", "Cancelled", "Open", "Settling"))
		]
		result = shifts.empty_row("waiter", "Waiter", None, None)
		shifts.session_metrics(result, sessions, {})
		self.assertEqual(
			(result["walkouts_count"], result["cancellations_count"], result["open_unpaid_tabs"]), (1, 1, 2)
		)


class TestReportingValidation(TestCase):
	def setUp(self):
		self.enterContext(patch.object(reporting, "require_read"))
		self.enterContext(patch.object(frappe, "get_cached_value", return_value="Company"))
		self.enterContext(patch.object(reporting, "get_system_timezone", return_value="Africa/Nairobi"))
		self.enterContext(patch.object(frappe, "parse_json", side_effect=json.loads))
		self.enterContext(patch.object(frappe, "throw", side_effect=ValueError))

	def test_timezone_normalisation_and_default_sla(self):
		result = kitchen.validate_filters(filters(from_datetime="2026-11-01T00:00:00Z"))
		self.assertEqual(result["from_datetime"], "2026-11-01T03:00:00")
		self.assertEqual(result["sla_target_mins"], 15)

	def test_rejects_unsafe_or_invalid_inputs(self):
		for invalid in (
			[],
			"[]",
			filters(ignore_permissions=True),
			filters(sla_target_mins="nan"),
			filters(sla_target_mins=-1),
			filters(sla_target_mins=True),
			filters(branch=["!=", ""]),
			filters(from_datetime="bad"),
			filters(to_datetime="2026-10-01"),
		):
			with self.subTest(invalid=invalid), self.assertRaises(ValueError):
				kitchen.validate_filters(invalid)

	def test_shift_role_and_pin_validation(self):
		for extra in ({"employee_role": "Administrator"}, {"include_pin_attribution": "yes"}):
			with self.assertRaises(ValueError):
				kitchen.validate_filters(filters(**extra), shift=True)


class TestReportingPermissions(TestCase):
	def test_reads_use_native_permissions_and_do_not_truncate(self):
		with (
			patch.object(reporting, "require_read") as require,
			patch.object(frappe, "get_list", return_value=[]) as get_list,
		):
			kitchen.read_rows(kitchen.TICKET, {"branch": "B1"})
			require.assert_called_once_with(kitchen.TICKET)
			self.assertEqual(get_list.call_args.kwargs["limit_page_length"], 10001)
			self.assertNotIn("ignore_permissions", get_list.call_args.kwargs)

	def test_denied_doctype_stops_query(self):
		with (
			patch.object(reporting, "require_read", side_effect=frappe.PermissionError),
			patch.object(frappe, "get_list") as read,
		):
			with self.assertRaises(frappe.PermissionError):
				kitchen.read_rows(kitchen.TICKET, {})
			read.assert_not_called()

	def test_children_use_permission_aware_parent_aggregate(self):
		query = Mock()
		query.run.return_value = [row(name="T1", qty=3)]
		with (
			patch.object(kitchen, "require_read") as require,
			patch.object(frappe.qb, "get_query", return_value=query) as get_query,
		):
			self.assertEqual(kitchen.item_quantities([row(name="T1")]), {"T1": 3})
			require.assert_called_once_with(kitchen.TICKET)
			self.assertEqual(get_query.call_args.args, (kitchen.TICKET,))
			self.assertIs(get_query.call_args.kwargs["ignore_permissions"], False)
			self.assertIn(["name", "in", ["T1"]], get_query.call_args.kwargs["filters"])
			self.assertEqual(get_query.call_args.kwargs["group_by"], "name")

	def test_branch_and_station_conditions_are_intersected(self):
		database = Mock()
		database.escape.side_effect = lambda value: "'" + value + "'"

		def allowed(doctype, **kwargs):
			return {"Restaurant": ["R1"], "Branch": ["B1"], "Kitchen Station": ["K1"]}[doctype]

		with (
			patch.object(frappe, "db", database, create=True),
			patch.object(frappe, "get_list", side_effect=allowed),
		):
			condition = restaurant_permissions.ticket_conditions(user="restricted")
			for part in ("`branch` in ('B1')", "`kitchen_station` in ('K1')", "`restaurant` in ('R1')"):
				self.assertIn(part, condition)
		with patch.object(frappe, "get_list", return_value=[]):
			self.assertEqual(restaurant_permissions.ticket_conditions(user="restricted"), "1=0")

	def test_index_patch_uses_idempotent_database_api(self):
		database = Mock()
		with patch.object(frappe, "db", database, create=True):
			add_reporting_indexes.execute()
			add_reporting_indexes.execute()
		self.assertEqual(database.add_index.call_args_list[:5], database.add_index.call_args_list[5:])
		self.assertEqual(len(database.add_index.call_args_list), 10)


class TestReportContracts(TestCase):
	def setUp(self):
		self.enterContext(patch.object(reporting, "require_report_access"))
		self.enterContext(patch.object(frappe, "get_system_settings", return_value="Banker's Rounding"))
		self.enterContext(patch.object(frappe, "logger", return_value=Mock()))
		self.enterContext(patch.object(shifts, "now_datetime", return_value=datetime(2026, 11, 30, 16)))

	def test_kitchen_sla_remakes_errors_and_checkout_flags(self):
		tickets = [
			row(
				name="T1",
				kitchen_station="K1",
				station_label="Grill",
				service_type="Dine In",
				restaurant="Restaurant",
				branch="Branch",
				restaurant_session="S1",
				remake_of="T0",
				status="Ready",
				production_completed_at_billing=1,
				sent_at="2026-11-01 12:00:00",
			),
			row(
				name="T2",
				kitchen_station="K1",
				station_label="Grill",
				service_type="Dine In",
				restaurant="Restaurant",
				branch="Branch",
				restaurant_session="S1",
				status="Cancelled",
			),
		]
		events = [event("Ready", 15, "Preparing", "Ready")]
		failed = event("Start", 3, "Accepted", "Preparing")
		failed.outcome = "Failed"
		events.append(failed)
		with (
			patch.object(kitchen, "validate_filters", return_value=filters(sla_target_mins=15)),
			patch.object(kitchen, "load_kitchen", return_value=(tickets, events)),
			patch.object(kitchen, "item_quantities", return_value={"T1": 2, "T2": 1}),
			patch.object(kitchen, "read_rows", return_value=[]),
			patch.object(kitchen, "metadata", return_value={}),
		):
			result = kitchen.get_order_kitchen_report({})
		self.assertEqual(result["summary"]["sla_compliance_pct"], 100)
		self.assertEqual(result["summary"]["sla_sample_count"], 1)
		for key in ("remake_count", "cancelled_count", "prod_error_count", "billed_at_checkout_count"):
			self.assertEqual(result["summary"][key], 1)
		json.dumps(result)

	def test_chef_uses_actor_window_without_selling_shift(self):
		ready = event("Ready", 15, "Preparing", "Ready")
		start = event("Start", 5, "Accepted", "Preparing")
		reads = []

		def read(doctype, conditions, **kwargs):
			reads.append((doctype, conditions))
			if doctype == kitchen.TICKET:
				return [row(name="T1", remake_of="T0")]
			return [ready] if len(reads) == 1 else [start, ready]

		with patch.object(shifts, "read_rows", side_effect=read):
			result = shifts.chef_rows(filters(user="chef"))
		self.assertEqual(
			result[0]["kitchen_metrics"],
			{"tickets_processed": 1, "avg_cook_mins": 10, "remakes": 1, "errors": 0},
		)
		self.assertIn(["actor", "=", "chef"], reads[0][1])
		self.assertIn(["occurred_at", "<", filters()["to_datetime"]], reads[0][1])
		self.assertNotIn("POS Opening Entry", [doctype for doctype, _ in reads])

	def test_split_waiter_cashier_shifts_and_deduplicated_summary_in_both_modes(self):
		results = []
		for doctype in ("Sales Invoice", "POS Invoice"):
			profiles = [
				row(name="Waiter Profile", vunapos_enable_salesperson_pin=0),
				row(name="Till Profile", vunapos_enable_salesperson_pin=1),
			]
			openings = [
				row(
					name="WO",
					user="waiter",
					pos_profile="Waiter Profile",
					period_start_date="2026-11-01 10:00:00",
				),
				row(
					name="CO",
					user="cashier",
					pos_profile="Till Profile",
					period_start_date="2026-11-01 11:00:00",
				),
			]
			closings = [
				row(name="WC", pos_opening_entry="WO", period_end_date="2026-11-01 18:00:00"),
				row(name="CC", pos_opening_entry="CO", period_end_date="2026-11-01 19:00:00"),
			]
			sessions = [
				row(
					name="S1",
					waiter="waiter",
					pos_profile="Waiter Profile",
					guest_count=2,
					opened_at="2026-11-01 12:00:00",
					status="Settled",
					billing_doctype=doctype,
					billing_invoice="INV",
				),
				row(
					name="S2",
					waiter="waiter",
					pos_profile="Waiter Profile",
					guest_count=1,
					opened_at="2026-11-01 13:00:00",
					status="Closed - Unpaid",
				),
			]
			invoice = row(
				name="INV",
				vunapos_restaurant_session="S1",
				vunapos_opening_entry="CO",
				base_net_total=100,
				vunapos_cashier_sales_person="Staff 1",
			)
			doc = Mock(
				payment_reconciliation=[
					row(mode_of_payment="M-Pesa", expected_amount=100, closing_amount=95, difference=-5)
				]
			)

			def read(kind, conditions, *args, **kwargs):
				if kind == "POS Closing Entry" and isinstance(conditions, dict) and "name" in conditions:
					return [
						row(
							name="CC",
							mode_of_payment="M-Pesa",
							expected_amount=100,
							closing_amount=95,
							difference=-5,
						)
					]
				return {
					"POS Profile": profiles,
					"POS Opening Entry": openings,
					"POS Closing Entry": closings,
					kitchen.SESSION: sessions,
					doctype: [invoice],
				}.get(kind, [])

			with (
				patch.object(
					shifts,
					"validate_filters",
					return_value=filters(employee_role="All", include_pin_attribution=True),
				),
				patch.object(shifts, "read_rows", side_effect=read),
				patch.object(shifts, "chef_rows", return_value=[]),
				patch.object(shifts, "metadata", return_value={}),
				patch.object(
					frappe,
					"get_roles",
					side_effect=lambda user: [
						shifts.WAITER_ROLE if user == "waiter" else shifts.CASHIER_ROLE
					],
				),
				patch.object(frappe, "has_permission", return_value=True),
				patch.object(frappe, "get_doc", return_value=doc),
			):
				result = shifts.get_shift_summary_report({})
			waiter, cashier = result["rows"]
			self.assertEqual((waiter["shift_ref"], cashier["shift_ref"]), ("WC", "CC"))
			self.assertEqual((waiter["sessions_handled"], cashier["sessions_handled"]), (2, 1))
			self.assertEqual(cashier["sales_person"], "Staff 1")
			self.assertEqual(
				result["summary"],
				{
					"employee_count": 2,
					"total_sessions": 2,
					"total_covers": 3,
					"total_net_sales": 100,
					"total_walkouts": 1,
					"total_cancellations": 0,
					"total_variance": -5,
					"sales_status": "complete",
					"total_shortages": 5,
					"total_overages": 0,
					"reconciled_shifts": 1,
					"unreconciled_shifts": 1,
				},
			)
			json.dumps(result)
			result.get("meta", {}).pop("elapsed_ms", None)
			results.append(result)
		self.assertEqual(results[0], results[1])

	def test_manager_operated_shift_uses_activity_fallback(self):
		manager_doc = frappe._dict(
			check_permission=lambda *_args, **_kwargs: None,
			payment_reconciliation=[
				frappe._dict(mode_of_payment="Cash", expected_amount=100, closing_amount=100, difference=0)
			],
		)

		def read(doctype, *_args, **_kwargs):
			if doctype == "POS Closing Entry" and isinstance(_args[0], dict) and "name" in _args[0]:
				return [
					row(
						name="MC1",
						mode_of_payment="Cash",
						expected_amount=100,
						closing_amount=100,
						difference=0,
					)
				]
			if doctype == "POS Profile":
				return [frappe._dict(name="P1", vunapos_enable_salesperson_pin=0)]
			if doctype == "POS Opening Entry":
				return [
					frappe._dict(
						name="MO1",
						user="manager",
						pos_profile="P1",
						period_start_date="2026-11-30 08:00:00",
					)
				]
			if doctype == "POS Closing Entry":
				return [
					frappe._dict(
						name="MC1",
						pos_opening_entry="MO1",
						period_end_date="2026-11-30 16:00:00",
					)
				]
			if doctype == shifts.SESSION:
				return [
					frappe._dict(
						name="S1",
						waiter="manager",
						pos_profile="P1",
						opened_at="2026-11-30 09:00:00",
						closed_at="2026-11-30 09:30:00",
						guest_count=2,
						status="Settled",
						billing_doctype="Sales Invoice",
						billing_invoice="SI-1",
					)
				]
			if doctype == "Sales Invoice":
				return [
					frappe._dict(
						name="SI-1",
						vunapos_restaurant_session="S1",
						vunapos_opening_entry="MO1",
						base_net_total=100,
						net_total=100,
					)
				]
			return []

		with (
			patch.object(shifts, "validate_filters", return_value=filters(employee_role="All")),
			patch.object(shifts, "read_rows", side_effect=read),
			patch.object(shifts, "chef_rows", return_value=[]),
			patch.object(shifts, "metadata", return_value={}),
			patch.object(frappe, "get_roles", return_value=[shifts.RESTAURANT_MANAGER_ROLE]),
			patch.object(frappe, "has_permission", return_value=True),
			patch.object(frappe, "get_doc", return_value=manager_doc),
		):
			result = shifts.get_shift_summary_report({})

		self.assertEqual([row["role"] for row in result["rows"]], ["Waiter", "Cashier"])
		self.assertEqual(result["summary"]["employee_count"], 1)
		self.assertEqual(result["summary"]["total_sessions"], 1)
		self.assertEqual(result["summary"]["total_net_sales"], 100)

	def test_chef_rows_filter_to_prep_actions_only(self):
		seen_conditions = []

		def read(doctype, conditions, *_args, **_kwargs):
			seen_conditions.append((doctype, conditions))
			return []

		with patch.object(shifts, "read_rows", side_effect=read):
			rows = shifts.chef_rows(filters(employee_role="Chef"))

		self.assertEqual(rows, [])
		self.assertIn(["action", "in", list(shifts.CHEF_ACTIONS)], seen_conditions[0][1])
