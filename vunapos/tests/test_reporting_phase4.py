"""Phase 4 backend contracts: capabilities, filter discovery, shift history, slip rendering, and native outputs."""

import json
from datetime import timedelta
from pathlib import Path
from threading import Thread
from unittest import TestCase
from unittest.mock import Mock, patch

import frappe
from frappe.core.doctype.user.user import generate_keys
from frappe.tests import IntegrationTestCase
from frappe.utils import get_test_client, now_datetime

from vunapos.api import print as print_api
from vunapos.api import reports as reports_api
from vunapos.services import print_service, reporting
from vunapos.services import shift_summary_service as shifts
from vunapos.services.pos_closing import close_pos_session, get_closing_preview
from vunapos.setup.utils import KIOSK_ROLE
from vunapos.tests import test_restaurant_billing as billing_fixtures
from vunapos.tests.helpers import ensure_open_pos_opening_entry, ensure_test_user, set_invoice_mode


class TestReportingPhase4Unit(TestCase):
	def setUp(self):
		self.enterContext(patch("frappe.translate.get_all_translations", return_value={}))
		self.enterContext(patch.object(frappe, "flags", frappe._dict(mute_messages=True)))
		self.enterContext(patch.object(frappe, "session", frappe._dict(user="manager@example.com")))
		self.enterContext(patch.object(frappe, "get_roles", return_value=["VunaPOS Restaurant Manager"]))

	def test_capabilities_default_deny_and_independent_export_print(self):
		def fake_report_access(name):
			if name == "Order and Kitchen Performance":
				return frappe._dict(name=name, ref_doctype="Kitchen Order Ticket")
			if name == "Kitchen Exceptions and Waste":
				return frappe._dict(name=name, ref_doctype="Kitchen Ticket Action")
			frappe.throw("Denied", frappe.PermissionError)

		def fake_can_export(doctype, raise_exception=False):
			return doctype == "Kitchen Order Ticket"

		def fake_has_perm(doctype, ptype="read", doc=None):
			if ptype == "print":
				return doctype == "Kitchen Ticket Action"
			return doctype in ("POS Closing Entry", "POS Opening Entry", "POS Profile")

		with (
			patch("vunapos.utils.permissions.require_report_access", side_effect=fake_report_access),
			patch("frappe.permissions.can_export", side_effect=fake_can_export),
			patch.object(frappe, "has_permission", side_effect=fake_has_perm),
			patch.object(reporting, "get_system_timezone", return_value="Africa/Nairobi"),
		):
			result = reporting.get_reporting_capabilities()

		self.assertEqual(
			result["reports"],
			{
				"order_kitchen_performance": {"can_view": True, "can_export": True, "can_print": False},
				"kitchen_exceptions_waste": {"can_view": True, "can_export": False, "can_print": True},
				"restaurant_shift_summary": {"can_view": False, "can_export": False, "can_print": False},
			},
		)
		self.assertTrue(result["can_view_any_report"])
		self.assertTrue(result["can_view_own_shift_history"])
		self.assertFalse(result["can_print_shift_slip"])
		self.assertTrue(result["can_lookup_other_shift_slips"])
		self.assertEqual(result["site_timezone"], "Africa/Nairobi")
		self.assertIsNone(result["default_scope"])

	def test_guest_and_kiosk_are_denied_phase4_endpoints(self):
		frappe.session.user = "Guest"
		with self.assertRaises(frappe.PermissionError):
			reporting.get_reporting_capabilities()
		with self.assertRaises(frappe.PermissionError):
			reporting.get_reporting_filter_options("order_kitchen_performance", "company")
		with self.assertRaises(frappe.PermissionError):
			shifts.list_my_shift_closings()
		with self.assertRaises(frappe.PermissionError):
			print_service.render_shift_close_slip("POS-CLO-0001")

		frappe.session.user = "kiosk@example.com"
		with patch.object(frappe, "get_roles", return_value=[KIOSK_ROLE]):
			with self.assertRaises(frappe.PermissionError):
				reporting.get_reporting_capabilities()
			with self.assertRaises(frappe.PermissionError):
				reporting.get_reporting_filter_options("order_kitchen_performance", "company")
			with self.assertRaises(frappe.PermissionError):
				shifts.list_my_shift_closings()
			with self.assertRaises(frappe.PermissionError):
				print_service.render_shift_close_slip("POS-CLO-0001")

	def test_filter_options_rejects_arbitrary_report_fields_and_invalid_pagination(self):
		with patch.object(reporting, "require_report_access", return_value=frappe._dict()):
			with self.assertRaises(frappe.ValidationError):
				reporting.get_reporting_filter_options("unknown_report", "company")
			with self.assertRaises(frappe.ValidationError):
				reporting.get_reporting_filter_options("order_kitchen_performance", "pos_profile")
			with self.assertRaises(frappe.ValidationError):
				reporting.get_reporting_filter_options("restaurant_shift_summary", "kitchen_station")
			with self.assertRaises(frappe.ValidationError):
				reporting.get_reporting_filter_options(
					"order_kitchen_performance", "company", scope={"arbitrary": "x"}
				)
			with self.assertRaises(frappe.ValidationError):
				reporting.get_reporting_filter_options("order_kitchen_performance", "company", page_size=101)
			with self.assertRaises(frappe.ValidationError):
				reporting.get_reporting_filter_options("order_kitchen_performance", "company", cursor="-1")

	def test_filter_options_validates_parent_scope_and_bounds_pagination(self):
		cached = {
			("Restaurant", "Rest-A", "company"): "Comp-A",
			("Branch", "Branch-A", "vunapos_company"): "Comp-A",
			("Branch", "Branch-B", "vunapos_company"): "Comp-B",
		}
		rows = [
			frappe._dict(name="KS-1", station_name="Grill"),
			frappe._dict(name="KS-2", station_name="Bar"),
			frappe._dict(name="KS-3", station_name="Cold"),
		]
		with (
			patch.object(reporting, "require_report_access", return_value=frappe._dict()),
			patch.object(frappe, "has_permission", return_value=True),
			patch.object(frappe, "get_cached_value", side_effect=lambda dt, n, f: cached.get((dt, n, f))),
			patch.object(frappe, "get_list", return_value=rows) as get_list,
		):
			page = reporting.get_reporting_filter_options(
				"order_kitchen_performance",
				"kitchen_station",
				scope={"company": "Comp-A", "restaurant": "Rest-A", "branch": "Branch-A"},
				page_size=2,
			)
			self.assertEqual(
				page,
				{
					"items": [
						{"value": "KS-1", "label": "Grill"},
						{"value": "KS-2", "label": "Bar"},
					],
					"next_cursor": "2",
				},
			)
			self.assertEqual(get_list.call_args.kwargs["limit_page_length"], 3)

			with self.assertRaises(frappe.ValidationError):
				reporting.get_reporting_filter_options(
					"order_kitchen_performance",
					"kitchen_station",
					scope={"company": "Comp-A", "restaurant": "Rest-A", "branch": "Branch-B"},
				)

	def test_list_my_shift_closings_uses_session_user_and_skips_slip_calculation(self):
		profiles = [
			frappe._dict(
				name="Rest Profile",
				company="Comp-A",
				currency="USD",
				vunapos_restaurant="Rest-A",
				vunapos_branch="Branch-A",
			),
			frappe._dict(
				name="FX Profile",
				company="Comp-A",
				currency="EUR",
				vunapos_restaurant="Rest-A",
				vunapos_branch="Branch-A",
			),
		]
		closings = [
			frappe._dict(
				name="CLO-2",
				pos_profile="Rest Profile",
				pos_opening_entry="OPEN-2",
				company="Comp-A",
				period_start_date="2026-12-02 08:00:00",
				period_end_date="2026-12-02 16:00:00",
			),
			frappe._dict(
				name="CLO-1",
				pos_profile="Rest Profile",
				pos_opening_entry="OPEN-1",
				company="Comp-A",
				period_start_date="2026-12-01 08:00:00",
				period_end_date="2026-12-01 16:00:00",
			),
		]
		openings = [
			frappe._dict(
				name="OPEN-2",
				company="Comp-A",
				pos_profile="Rest Profile",
				user="manager@example.com",
				period_start_date="2026-12-02 08:00:00",
			)
		]

		def fake_get_list(doctype, **kwargs):
			if doctype == "POS Profile":
				return profiles
			if doctype == "POS Closing Entry":
				# Ensure strict session identity filtering
				self.assertIn(["user", "=", "manager@example.com"], kwargs["filters"])
				self.assertIn(["pos_profile", "in", ["Rest Profile"]], kwargs["filters"])
				return closings
			if doctype == "POS Opening Entry":
				return openings
			return []

		with (
			patch.object(frappe, "has_permission", return_value=True),
			patch.object(frappe, "get_cached_value", return_value="USD"),
			patch.object(frappe, "get_list", side_effect=fake_get_list),
			patch.object(shifts, "_shift_close_summary") as calc,
		):
			result = shifts.list_my_shift_closings(page_size=1)

		calc.assert_not_called()
		self.assertEqual(len(result["items"]), 1)
		self.assertEqual(result["items"][0]["pos_closing_entry"], "CLO-2")
		self.assertEqual(result["next_cursor"], "1")

	def test_render_shift_close_slip_enforces_slip_and_print_permissions(self):
		doc = Mock()
		with (
			patch.object(
				shifts, "get_shift_close_summary", return_value={"pos_closing_entry": "CLO-1"}
			) as slip,
			patch.object(frappe, "get_doc", return_value=doc),
			patch.object(frappe, "has_permission", return_value=True) as has_perm,
			patch.object(frappe, "get_print", return_value="<div class='shift-slip'>OK</div>") as get_print,
		):
			rendered = print_api.render_shift_close_slip("CLO-1")
			self.assertTrue(rendered["ok"])
			self.assertEqual(rendered["data"]["print_format"], "Shift Summary Slip")
			self.assertIn("shift-slip", rendered["data"]["html"])
			slip.assert_called_once_with("CLO-1")
			has_perm.assert_called_with("POS Closing Entry", "print", doc=doc)
			get_print.assert_called_once_with(
				"POS Closing Entry", "CLO-1", print_format="Shift Summary Slip", no_letterhead=1
			)

			# Independent print denial fails closed even when slip read succeeds
			has_perm.return_value = False
			denied = print_api.render_shift_close_slip("CLO-1")
			self.assertFalse(denied["ok"])
			self.assertEqual(denied["errors"][0]["code"], "PermissionError")
			self.assertIn("Not permitted to print", denied["errors"][0]["message"])


class TestReportingPhase4Integration(IntegrationTestCase):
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

	def _create_closed_shift_for(self, user):
		set_invoice_mode("Sales Invoice")
		frappe.set_user(user)
		opening = ensure_open_pos_opening_entry(self.profile.name, self.start)
		frappe.set_user("Administrator")
		frappe.db.set_value("Restaurant Session", self.session, {"waiter": user, "guest_count": 2})
		self._ready(2)
		frappe.set_user(user)
		preview = get_closing_preview(self.profile.name)
		closing = close_pos_session(
			self.profile.name,
			[
				{"mode_of_payment": p["mode_of_payment"], "closing_amount": p["expected_amount"]}
				for p in preview["payments"]
			],
		)
		return opening, closing["name"]

	def test_capabilities_custom_role_disabled_and_filter_discovery_on_real_db(self):
		bare_manager = ensure_test_user(
			f"p4-bare-mgr-{self.token}@example.com",
			roles=["VunaPOS Restaurant Manager"],
			pos_profile=self.profile.name,
		)
		manager = ensure_test_user(
			f"p4-mgr-{self.token}@example.com",
			roles=["VunaPOS Restaurant Manager", "Accounts User"],
			pos_profile=self.profile.name,
		)
		waiter = ensure_test_user(
			f"p4-waiter-{self.token}@example.com",
			roles=["VunaPOS Waiter"],
			pos_profile=self.profile.name,
		)
		kiosk = ensure_test_user(
			f"p4-kiosk-{self.token}@example.com",
			roles=[KIOSK_ROLE],
			pos_profile=self.profile.name,
		)

		# Bare manager without Company / POS Opening Entry report permission fails closed on shift report & scope
		frappe.set_user(bare_manager)
		bare_caps = reports_api.get_reporting_capabilities(pos_profile=self.profile.name)
		self.assertTrue(bare_caps["reports"]["order_kitchen_performance"]["can_view"])
		self.assertFalse(bare_caps["reports"]["restaurant_shift_summary"]["can_view"])
		self.assertIsNone(bare_caps["default_scope"])

		# Provisioned manager has access to reports and scoped filter discovery
		frappe.set_user(manager)
		mgr_caps = reports_api.get_reporting_capabilities(pos_profile=self.profile.name)
		self.assertTrue(mgr_caps["reports"]["order_kitchen_performance"]["can_view"])
		self.assertTrue(mgr_caps["reports"]["kitchen_exceptions_waste"]["can_view"])
		self.assertTrue(mgr_caps["can_view_any_report"])
		self.assertEqual(
			mgr_caps["default_scope"],
			{
				"company": self.profile.company,
				"restaurant": self.profile.vunapos_restaurant,
				"branch": self.profile.vunapos_branch,
			},
		)

		stations = reports_api.get_reporting_filter_options(
			"order_kitchen_performance",
			"kitchen_station",
			scope=json.dumps(mgr_caps["default_scope"]),
		)
		self.assertIn(self.station, [item["value"] for item in stations["items"]])

		# Waiter gets all report capabilities False and cannot probe filter options
		frappe.set_user(waiter)
		waiter_caps = reports_api.get_reporting_capabilities(pos_profile=self.profile.name)
		self.assertFalse(waiter_caps["can_view_any_report"])
		for cap in waiter_caps["reports"].values():
			self.assertEqual(cap, {"can_view": False, "can_export": False, "can_print": False})
		with self.assertRaises(frappe.PermissionError):
			reports_api.get_reporting_filter_options("order_kitchen_performance", "company")

		# Kiosk is strictly denied
		frappe.set_user(kiosk)
		with self.assertRaises(frappe.PermissionError):
			reports_api.get_reporting_capabilities()

		# Custom Role overrides report access cleanly (granting Waiter only one report)
		frappe.set_user("Administrator")
		custom_role = frappe.get_doc(
			{
				"doctype": "Custom Role",
				"report": "Order and Kitchen Performance",
				"roles": [{"role": "VunaPOS Waiter"}],
			}
		).insert(ignore_permissions=True)
		self.addCleanup(frappe.delete_doc, "Custom Role", custom_role.name, force=True)

		# Waiter still needs report permission on ref_doctype (Kitchen Order Ticket)
		frappe.set_user(waiter)
		waiter_caps_with_custom = reports_api.get_reporting_capabilities()
		self.assertEqual(
			waiter_caps_with_custom["reports"]["order_kitchen_performance"]["can_view"],
			bool(frappe.has_permission("Kitchen Order Ticket", "report")),
		)
		# Manager loses Order and Kitchen Performance because Custom Role replaced its roles
		frappe.set_user(manager)
		mgr_caps_after_custom = reports_api.get_reporting_capabilities()
		self.assertFalse(mgr_caps_after_custom["reports"]["order_kitchen_performance"]["can_view"])
		self.assertTrue(mgr_caps_after_custom["reports"]["kitchen_exceptions_waste"]["can_view"])

		# Disabling a report turns its capability False immediately
		frappe.set_user("Administrator")
		frappe.db.set_value("Report", "Kitchen Exceptions and Waste", "disabled", 1)
		self.addCleanup(frappe.db.set_value, "Report", "Kitchen Exceptions and Waste", "disabled", 0)
		frappe.set_user(manager)
		mgr_caps_disabled = reports_api.get_reporting_capabilities()
		self.assertFalse(mgr_caps_disabled["reports"]["kitchen_exceptions_waste"]["can_view"])

	def test_personal_shift_history_and_authorized_slip_rendering(self):
		cashier = ensure_test_user(
			f"p4-cashier-{self.token}@example.com",
			roles=["VunaPOS Cashier", "Sales User"],
			pos_profile=self.profile.name,
		)
		other_cashier = ensure_test_user(
			f"p4-other-{self.token}@example.com",
			roles=["VunaPOS Cashier", "Sales User"],
			pos_profile=self.profile.name,
		)
		manager = ensure_test_user(
			f"p4-shift-mgr-{self.token}@example.com",
			roles=["VunaPOS Restaurant Manager", "Accounts User"],
			pos_profile=self.profile.name,
		)

		opening, closing_name = self._create_closed_shift_for(cashier)

		# Own cashier sees closing in personal history and can read slip;
		# print permission is enforced independently of read access.
		frappe.set_user(cashier)
		history = reports_api.list_my_shift_closings()
		self.assertIn(closing_name, [item["pos_closing_entry"] for item in history["items"]])
		slip = reports_api.get_shift_close_slip(closing_name)
		self.assertEqual(slip["pos_opening_entry"], opening)
		cashier_caps = reports_api.get_reporting_capabilities()
		self.assertTrue(cashier_caps["can_view_own_shift_history"])
		rendered_without_print = print_api.render_shift_close_slip(closing_name)
		if cashier_caps["can_print_shift_slip"]:
			self.assertTrue(rendered_without_print["ok"], rendered_without_print)
		else:
			self.assertFalse(rendered_without_print["ok"])
			self.assertEqual(rendered_without_print["errors"][0]["code"], "PermissionError")
			self.assertIn("Not permitted to print", rendered_without_print["errors"][0]["message"])

		# Another cashier does NOT see it in personal history and cannot read or print it
		frappe.set_user(other_cashier)
		other_history = reports_api.list_my_shift_closings()
		self.assertNotIn(closing_name, [item["pos_closing_entry"] for item in other_history["items"]])
		with self.assertRaises(frappe.PermissionError):
			reports_api.get_shift_close_slip(closing_name)
		denied_render = print_api.render_shift_close_slip(closing_name)
		self.assertFalse(denied_render["ok"])
		self.assertEqual(denied_render["errors"][0]["code"], "PermissionError")

		# Authorized manager does NOT see other user's shift in personal history,
		# but CAN retrieve the saved slip directly; print requires native print permission.
		frappe.set_user(manager)
		mgr_history = reports_api.list_my_shift_closings()
		self.assertNotIn(closing_name, [item["pos_closing_entry"] for item in mgr_history["items"]])
		mgr_slip = reports_api.get_shift_close_slip(closing_name)
		self.assertEqual(mgr_slip["pos_closing_entry"], closing_name)
		mgr_render = print_api.render_shift_close_slip(closing_name)
		if frappe.has_permission("POS Closing Entry", "print"):
			self.assertTrue(mgr_render["ok"], mgr_render)
			self.assertIn(closing_name, mgr_render["data"]["html"])
		else:
			self.assertFalse(mgr_render["ok"])
			self.assertEqual(mgr_render["errors"][0]["code"], "PermissionError")

		# System Manager / Administrator with print permission renders the fixed Shift Summary Slip
		frappe.set_user("Administrator")
		admin_render = print_api.render_shift_close_slip(closing_name)
		self.assertTrue(admin_render["ok"], admin_render)
		self.assertEqual(admin_render["data"]["print_format"], "Shift Summary Slip")
		self.assertIn(closing_name, admin_render["data"]["html"])

	def test_native_csv_and_excel_export_respects_permissions_and_live_scope(self):
		from frappe.desk.query_report import export_query

		self._ready(2)
		frappe.set_user("Administrator")

		for fmt, expected_ext in (("CSV", "csv"), ("Excel", "xlsx")):
			frappe.local.form_dict = frappe._dict(
				report_name="Order and Kitchen Performance",
				file_format_type=fmt,
				filters=json.dumps(self.filters),
				export_in_background=0,
				ignore_visible_idx=1,
				include_filters=1,
			)
			frappe.local.response = frappe._dict()
			export_query()
			self.assertEqual(frappe.local.response.get("type"), "binary")
			self.assertTrue(
				str(frappe.local.response.get("filename", "")).lower().endswith(f".{expected_ext}")
			)
			self.assertTrue(frappe.local.response.get("filecontent"))

		# Waiter without export permission is rejected by native export_query
		waiter = ensure_test_user(
			f"p4-noexport-{self.token}@example.com",
			roles=["VunaPOS Waiter"],
			pos_profile=self.profile.name,
		)
		frappe.set_user(waiter)
		frappe.local.form_dict = frappe._dict(
			report_name="Order and Kitchen Performance",
			file_format_type="CSV",
			filters=json.dumps(self.filters),
			export_in_background=0,
			ignore_visible_idx=1,
		)
		with self.assertRaises(frappe.PermissionError):
			export_query()

	def test_desk_sidebar_preserves_erpnext_reports_and_adds_restaurant_reports(self):
		sidebar_path = (
			Path(__file__).resolve().parents[1] / "vunapos" / "sidebar" / "vunapos" / "vunapos.json"
		)
		sidebar = json.loads(sidebar_path.read_text())
		report_links = [item["link_to"] for item in sidebar["items"] if item.get("link_type") == "Report"]
		expected = [
			"POS Register",
			"Sales Payment Summary",
			"Item-wise Sales Register",
			"Sales Analytics",
			"Gross Profit",
			"Order and Kitchen Performance",
			"Kitchen Exceptions and Waste",
			"Restaurant Shift Summary",
		]
		self.assertEqual(report_links, expected)

	def test_close_vs_close_and_close_vs_checkout_interleavings(self):
		set_invoice_mode("Sales Invoice")
		cashier = ensure_test_user(
			f"p4-race-{self.token}@example.com",
			roles=["VunaPOS Cashier", "Sales User"],
			pos_profile=self.profile.name,
		)
		frappe.set_user(cashier)
		opening = ensure_open_pos_opening_entry(self.profile.name, self.start)
		preview = get_closing_preview(self.profile.name)
		balances = [
			{"mode_of_payment": p["mode_of_payment"], "closing_amount": p["expected_amount"]}
			for p in preview["payments"]
		]
		first = close_pos_session(self.profile.name, balances)
		self.assertEqual(first["status"], "Submitted")

		# Second close attempt against the same already-closed shift fails cleanly without duplicate closing
		with self.assertRaises(frappe.ValidationError):
			close_pos_session(self.profile.name, balances)
		closings = frappe.get_all("POS Closing Entry", filters={"pos_opening_entry": opening})
		self.assertEqual(len(closings), 1)

		# Checkout after shift closure fails cleanly (no new invoice attached to closed shift)
		frappe.set_user("Administrator")
		self._ready(2)
		frappe.set_user(cashier)
		checkout_after_close = self._checkout()
		self.assertFalse(checkout_after_close["ok"])

	def test_http_permission_matrix_for_phase4_endpoints(self):
		site = frappe.local.site

		def _http(method, path, *, headers=None, query_string=None, data=None):
			result = {}

			def _run():
				client = get_test_client()
				fn = getattr(client, method.lower())
				kwargs = {"base_url": f"http://{site}", "headers": headers or {}}
				if query_string is not None:
					kwargs["query_string"] = query_string
				if data is not None:
					kwargs["data"] = data
				result["response"] = fn(path, **kwargs)

			thread = Thread(target=_run)
			thread.start()
			thread.join()
			return result["response"]

		def _auth_header(user):
			frappe.set_user("Administrator")
			keys = generate_keys(user)
			api_key = frappe.db.get_value("User", user, "api_key")
			frappe.db.commit()
			return {"Authorization": f"token {api_key}:{keys['api_secret']}"}

		manager = ensure_test_user(
			f"p4-http-mgr-{self.token}@example.com",
			roles=["VunaPOS Restaurant Manager", "Accounts User"],
			pos_profile=self.profile.name,
		)
		waiter = ensure_test_user(
			f"p4-http-waiter-{self.token}@example.com",
			roles=["VunaPOS Waiter"],
			pos_profile=self.profile.name,
		)
		kiosk = ensure_test_user(
			f"p4-http-kiosk-{self.token}@example.com",
			roles=[KIOSK_ROLE],
			pos_profile=self.profile.name,
		)
		mgr_headers = _auth_header(manager)
		waiter_headers = _auth_header(waiter)
		kiosk_headers = _auth_header(kiosk)

		# Guest (unauthenticated) is denied with HTTP 403 on all reporting endpoints
		for path in (
			"/api/method/vunapos.api.reports.get_reporting_capabilities",
			"/api/method/vunapos.api.reports.list_my_shift_closings",
			"/api/method/vunapos.api.reports.get_order_kitchen_report",
		):
			resp = _http("GET", path)
			self.assertEqual(
				resp.status_code, 403, f"Expected 403 for Guest on {path}, got {resp.status_code}"
			)

		# Kiosk user is denied with HTTP 403
		kiosk_resp = _http(
			"GET",
			"/api/method/vunapos.api.reports.get_reporting_capabilities",
			headers=kiosk_headers,
		)
		self.assertEqual(kiosk_resp.status_code, 403)

		# Waiter gets HTTP 200 capabilities with all reports False, and 403 on report execution & options
		waiter_caps_resp = _http(
			"GET",
			"/api/method/vunapos.api.reports.get_reporting_capabilities",
			headers=waiter_headers,
		)
		self.assertEqual(waiter_caps_resp.status_code, 200)
		waiter_caps_msg = waiter_caps_resp.get_json()["message"]
		self.assertFalse(waiter_caps_msg["can_view_any_report"])

		waiter_run = _http(
			"POST",
			"/api/method/vunapos.api.reports.get_order_kitchen_report",
			headers=waiter_headers,
			data={"filters": json.dumps(self.filters)},
		)
		self.assertEqual(waiter_run.status_code, 403)

		waiter_opts = _http(
			"GET",
			"/api/method/vunapos.api.reports.get_reporting_filter_options",
			headers=waiter_headers,
			query_string={"report_key": "order_kitchen_performance", "field": "company"},
		)
		self.assertEqual(waiter_opts.status_code, 403)

		# Provisioned Manager gets HTTP 200 on capabilities, filter options, and report execution
		mgr_caps_resp = _http(
			"GET",
			"/api/method/vunapos.api.reports.get_reporting_capabilities",
			headers=mgr_headers,
			query_string={"pos_profile": self.profile.name},
		)
		self.assertEqual(mgr_caps_resp.status_code, 200)
		mgr_caps_msg = mgr_caps_resp.get_json()["message"]
		self.assertTrue(mgr_caps_msg["reports"]["order_kitchen_performance"]["can_view"])
		self.assertEqual(mgr_caps_msg["default_scope"]["company"], self.profile.company)

		mgr_run = _http(
			"POST",
			"/api/method/vunapos.api.reports.get_order_kitchen_report",
			headers=mgr_headers,
			data={"filters": json.dumps(self.filters)},
		)
		self.assertEqual(mgr_run.status_code, 200)
		mgr_payload = mgr_run.get_json()["message"]
		self.assertIn("summary", mgr_payload)
		self.assertIn("rows", mgr_payload)
		self.assertIn("meta", mgr_payload)

		# Native download_report_pdf denies user without print permission via HTTP 403
		waiter_pdf = _http(
			"POST",
			"/api/method/frappe.utils.print_format.download_report_pdf",
			headers=waiter_headers,
			data={
				"report_name": "Order and Kitchen Performance",
				"filters": json.dumps(self.filters),
				"ignore_prepared_report": "1",
			},
		)
		self.assertEqual(waiter_pdf.status_code, 403)

		# Native export_query denies user without export permission via HTTP 403
		waiter_csv = _http(
			"POST",
			"/api/method/frappe.desk.query_report.export_query",
			headers=waiter_headers,
			data={
				"report_name": "Order and Kitchen Performance",
				"file_format_type": "CSV",
				"filters": json.dumps(self.filters),
				"export_in_background": "0",
				"ignore_visible_idx": "1",
			},
		)
		self.assertEqual(waiter_csv.status_code, 403)
