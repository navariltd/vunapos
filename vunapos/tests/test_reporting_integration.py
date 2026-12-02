"""Database-backed acceptance checks for the phase-one reporting contracts."""

from datetime import timedelta
from uuid import uuid4

import frappe
from frappe.tests import IntegrationTestCase
from frappe.utils import now_datetime

from vunapos.api import reports
from vunapos.services import kitchen_report_service as kitchen
from vunapos.services.pos_closing import close_pos_session, get_closing_preview
from vunapos.tests import test_restaurant_billing as billing_fixtures
from vunapos.tests.helpers import ensure_open_pos_opening_entry, ensure_test_user, set_invoice_mode


class TestReportingIntegration(IntegrationTestCase):
	tearDown = billing_fixtures.TestRestaurantBilling.tearDown
	_item = billing_fixtures.TestRestaurantBilling._item
	_raw_item = billing_fixtures.TestRestaurantBilling._raw_item
	_station = billing_fixtures.TestRestaurantBilling._station
	_send = billing_fixtures.TestRestaurantBilling._send
	_tickets = billing_fixtures.TestRestaurantBilling._tickets
	_ready = billing_fixtures.TestRestaurantBilling._ready
	_preview = billing_fixtures.TestRestaurantBilling._preview
	_checkout = billing_fixtures.TestRestaurantBilling._checkout

	def setUp(self):
		billing_fixtures.TestRestaurantBilling.setUp(self)
		self.start = now_datetime() - timedelta(hours=1)
		self.filters = {
			"company": self.profile.company,
			"restaurant": self.profile.vunapos_restaurant,
			"branch": self.profile.vunapos_branch,
			"from_datetime": self.start.isoformat(),
			"to_datetime": (now_datetime() + timedelta(hours=1)).isoformat(),
		}
		self.addCleanup(frappe.set_user, "Administrator")

	def test_direct_api_denies_operational_role_even_with_document_access(self):
		user = ensure_test_user(
			f"report-denied-{self.token}@example.com", roles=["VunaPOS Waiter"], pos_profile=self.profile.name
		)
		frappe.set_user(user)
		for method in (
			reports.get_order_kitchen_report,
			reports.get_kitchen_exceptions_report,
			reports.get_shift_summary_report,
		):
			with self.assertRaises(frappe.PermissionError):
				method(self.filters)

	def _check_invoice_mode(self, mode):
		set_invoice_mode(mode)
		waiter = ensure_test_user(
			f"report-waiter-{self.token}@example.com", roles=["VunaPOS Waiter"], pos_profile=self.profile.name
		)
		frappe.set_user(waiter)
		waiter_opening = ensure_open_pos_opening_entry(self.profile.name, self.start)
		frappe.set_user("Administrator")
		cashier_opening = ensure_open_pos_opening_entry(self.profile.name, self.start)
		frappe.db.set_value("Restaurant Session", self.session, {"waiter": waiter, "guest_count": 2})
		self._ready(2)
		billed = self._checkout()
		self.assertTrue(billed["ok"], billed)
		invoice = frappe.get_doc(mode, billed["data"]["invoice"]["name"])
		self.assertEqual(invoice.docstatus, 1)
		preview = get_closing_preview(self.profile.name)
		closing = close_pos_session(
			self.profile.name,
			[
				{"mode_of_payment": payment["mode_of_payment"], "closing_amount": payment["expected_amount"]}
				for payment in preview["payments"]
			],
		)
		slip = reports.get_shift_close_slip(closing["name"])
		self.assertEqual(slip["summary_state"], "finalized")
		self.assertEqual(slip["pos_opening_entry"], cashier_opening)
		self.assertEqual(slip["guest_covers"], 2)
		self.assertAlmostEqual(
			slip["net_sales"], frappe.get_doc("POS Closing Entry", closing["name"]).net_total
		)
		self.assertEqual(slip["total_variance"], 0)
		printed = frappe.get_print("POS Closing Entry", closing["name"], "Shift Summary Slip")
		self.assertIn("Manager signature", printed)
		self.assertIn(closing["name"], printed)
		# Reprints are reads, and direct native rendering must apply the same scope.
		self.assertEqual(
			reports.get_shift_close_slip(closing["name"])["payment_reconciliation"],
			slip["payment_reconciliation"],
		)
		frappe.set_user(waiter)
		try:
			with self.assertRaises(frappe.PermissionError):
				reports.get_shift_close_slip(closing["name"])
			with self.assertRaisesRegex((frappe.PermissionError, frappe.PrintFormatError), "Not permitted"):
				frappe.get_print("POS Closing Entry", closing["name"], "Shift Summary Slip")
		finally:
			frappe.set_user("Administrator")
		cashier_report = reports.get_shift_summary_report(
			{**self.filters, "employee_role": "Cashier", "pos_opening_entry": cashier_opening}
		)
		self.assertEqual(len(cashier_report["rows"]), 1)
		cashier = cashier_report["rows"][0]
		self.assertEqual(cashier["shift_ref"], closing["name"])
		self.assertAlmostEqual(cashier["net_sales"], invoice.base_net_total)
		self.assertEqual(cashier["sessions_handled"], 1)
		self.assertTrue(cashier["payment_reconciliation"])
		self.assertTrue(all(payment["diff"] == 0 for payment in cashier["payment_reconciliation"]))
		waiter_report = reports.get_shift_summary_report(
			{**self.filters, "employee_role": "Waiter", "pos_opening_entry": waiter_opening}
		)
		self.assertEqual(len(waiter_report["rows"]), 1)
		self.assertEqual(waiter_report["rows"][0]["guest_covers"], 2)
		self.assertAlmostEqual(waiter_report["rows"][0]["net_sales"], invoice.base_net_total)
		kitchen_report = reports.get_order_kitchen_report({**self.filters, "kitchen_station": self.station})
		self.assertEqual(kitchen_report["summary"]["total_tickets"], 1)
		self.assertEqual(kitchen_report["summary"]["prepared_items_qty"], 2)

	def test_sales_invoice_and_separate_selling_shifts(self):
		self._check_invoice_mode("Sales Invoice")

	def test_pos_invoice_and_separate_selling_shifts(self):
		self._check_invoice_mode("POS Invoice")

	def test_branch_and_station_permissions_on_real_queries(self):
		self._ready(2)
		allowed_ticket = self._tickets()[0]
		other_station = self._station("Other", [])
		# Stored read-model fixtures isolate report querying from kitchen lifecycle
		# validation. They are never submitted to accounting or committed here.
		other = frappe.copy_doc(frappe.get_doc("Kitchen Order Ticket", allowed_ticket))
		other.name = f"report-hidden-{uuid4().hex[:12]}"
		other.kitchen_station = other_station
		other.event_key = str(uuid4())
		other.db_insert()
		for item in other.items:
			item.name = str(uuid4())
			item.parent = other.name
			item.parenttype = "Kitchen Order Ticket"
			item.parentfield = "items"
			item.db_insert()
		self.assertEqual(kitchen.item_quantities([other]), {other.name: 2})
		user = ensure_test_user(
			f"report-reader-{self.token}@example.com",
			roles=["VunaPOS Restaurant Manager", "Accounts User"],
			pos_profile=self.profile.name,
		)
		for doctype, value in (("Branch", self.profile.vunapos_branch), ("Kitchen Station", self.station)):
			frappe.get_doc(
				{
					"doctype": "User Permission",
					"user": user,
					"allow": doctype,
					"for_value": value,
					"apply_to_all_doctypes": 1,
				}
			).insert(ignore_permissions=True)
		frappe.set_user(user)
		visible = kitchen.read_rows(
			"Kitchen Order Ticket", {"name": ["in", [allowed_ticket, other.name]]}, ["name"]
		)
		self.assertEqual([ticket.name for ticket in visible], [allowed_ticket])
		self.assertEqual(kitchen.item_quantities([frappe._dict(name=other.name)]), {})
		for doctype in ("Kitchen Order Ticket", "Kitchen Ticket Action"):
			self.assertTrue(frappe.has_permission(doctype, "report"))
		result = reports.get_order_kitchen_report(self.filters)
		self.assertEqual({r["kitchen_station"] for r in result["rows"]}, {self.station})
		exceptions = reports.get_kitchen_exceptions_report(self.filters)
		self.assertTrue(all(r["kitchen_station"] == self.station for r in exceptions["rows"]))
		with self.assertRaises(frappe.PermissionError):
			reports.get_order_kitchen_report({**self.filters, "kitchen_station": other_station})
		frappe.set_user("Administrator")
		# Move the hidden snapshot to a genuinely different branch, keeping the
		# permitted station to prove the branch clause independently.
		branch = frappe.get_doc(
			{
				"doctype": "Branch",
				"branch": f"Report Other {self.token}",
				"vunapos_company": self.profile.company,
			}
		).insert(ignore_permissions=True)
		frappe.db.set_value(
			"Kitchen Order Ticket", other.name, {"branch": branch.name, "kitchen_station": self.station}
		)
		frappe.set_user(user)
		visible = kitchen.read_rows(
			"Kitchen Order Ticket", {"name": ["in", [allowed_ticket, other.name]]}, ["name"]
		)
		self.assertEqual([ticket.name for ticket in visible], [allowed_ticket])
		self.assertEqual(kitchen.item_quantities([frappe._dict(name=other.name)]), {})
		with self.assertRaises(frappe.PermissionError):
			reports.get_order_kitchen_report({**self.filters, "branch": branch.name})
