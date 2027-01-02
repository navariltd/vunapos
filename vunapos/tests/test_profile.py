from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase

from vunapos.api.profile import get_bootstrap_data
from vunapos.dto.profile import navigation_access
from vunapos.services.checkout_field_service import (
	get_global_checkout_fields,
	validate_global_checkout_fields,
)
from vunapos.services.profile_service import require_restaurant_staff_shift, resolve_pos_profile
from vunapos.services.workflow_service import get_pos_workflow_metadata
from vunapos.setup.utils import ensure_vunapos_custom_fields
from vunapos.tests.helpers import ensure_test_pos_profile, set_invoice_mode


class TestVunaPOSProfile(IntegrationTestCase):
	def test_navigation_uses_effective_document_permissions(self):
		grants = {("Payment Entry", "read"), ("Sales Order", "read")}
		with patch("frappe.has_permission", side_effect=lambda dt, op: (dt, op) in grants):
			self.assertEqual(
				navigation_access("POS Invoice", "Retail"),
				{
					"kitchen": False,
					"customers": False,
					"sales": True,
					"receive": False,
					"history": True,
					"reconcile": False,
				},
			)
			grants.update({("Customer", "read"), ("Payment Entry", "create"), ("Payment Entry", "submit")})
			self.assertTrue(navigation_access("POS Invoice", "Retail")["receive"])
			self.assertFalse(navigation_access("POS Invoice", "Retail")["reconcile"])

	def test_material_requests_use_existing_profile_workflow_configuration(self):
		profile = frappe._dict(
			vunapos_workflow_configuration=[
				frappe._dict(transaction_doctype="Material Request", apply_workflow=1)
			]
		)
		workflow = frappe._dict(
			name="Request approval", workflow_state_field="workflow_state", states=[], transitions=[]
		)
		with (
			patch("vunapos.services.workflow_service.frappe.db.get_value", return_value=workflow),
			patch("vunapos.services.workflow_service.frappe.get_cached_doc", return_value=workflow),
		):
			metadata = get_pos_workflow_metadata(profile)
		self.assertIn("Material Request", metadata["workflows"])
		profile.vunapos_workflow_configuration[0].apply_workflow = 0
		self.assertFalse(get_pos_workflow_metadata(profile)["enabled"])

	def test_restaurant_selling_shift_is_not_limited_to_restaurant_roles(self):
		for roles in (
			["Sales User"],
			[],
			["VunaPOS Waiter"],
			["VunaPOS Cashier"],
			["VunaPOS Restaurant Manager"],
			["System Manager", "VunaPOS Kitchen User"],
		):
			with (
				patch("vunapos.services.profile_service.frappe.get_roles", return_value=roles),
				patch("vunapos.services.profile_service.require_open_pos_session") as opening,
			):
				require_restaurant_staff_shift("Counter 1")
				opening.assert_called_once_with("Counter 1")
		with (
			patch("vunapos.services.profile_service.frappe.get_roles", return_value=["VunaPOS Kitchen User"]),
			patch("vunapos.services.profile_service.require_open_pos_session") as opening,
		):
			require_restaurant_staff_shift("Counter 1")
			opening.assert_not_called()

	def test_unconfigured_checkout_and_workflow_tables_are_empty(self):
		"""A newly introduced child table may be NULL on an existing POS site."""
		settings = frappe._dict(vunapos_checkout_fields=None)
		profile = frappe._dict(
			vunapos_checkout_fields=None,
			vunapos_workflow_configuration=None,
		)

		with patch(
			"vunapos.services.checkout_field_service.frappe.get_single",
			return_value=settings,
		):
			self.assertEqual(get_global_checkout_fields(profile), [])

		self.assertEqual(get_pos_workflow_metadata(profile), {"enabled": False, "workflows": {}})

	def test_workflow_configuration_rejects_duplicate_transaction_doctypes(self):
		profile = frappe.get_doc("POS Profile", ensure_test_pos_profile())
		profile.set(
			"vunapos_workflow_configuration",
			[
				{"doctype": "VunaPOS Workflow Configuration", "transaction_doctype": "Sales Order"},
				{"doctype": "VunaPOS Workflow Configuration", "transaction_doctype": "Sales Order"},
			],
		)

		with self.assertRaises(frappe.ValidationError):
			validate_global_checkout_fields(profile)

	def test_default_profile_prefers_the_cashiers_open_session(self):
		with (
			patch(
				"vunapos.services.profile_service.frappe.get_all",
				side_effect=[
					["Counter 2", "Counter 1"],
					["Counter 1", "Counter 2"],
				],
			),
			patch(
				"vunapos.services.profile_service.frappe.db.get_value",
				return_value="Counter 1",
			) as get_value,
			patch("vunapos.services.profile_service._require_profile_read"),
			patch(
				"vunapos.services.profile_service.frappe.get_cached_doc",
				return_value=frappe._dict(name="Counter 1", disabled=0),
			),
		):
			profile = resolve_pos_profile()

		self.assertEqual(profile.name, "Counter 1")
		get_value.assert_called_once_with(
			"POS Opening Entry",
			{
				"user": frappe.session.user,
				"pos_profile": ["in", ["Counter 1", "Counter 2"]],
				"status": "Open",
				"docstatus": 1,
			},
			"pos_profile",
			order_by="period_start_date desc",
		)

	def test_bootstrap_returns_pos_profile_defaults(self):
		profile = ensure_test_pos_profile()
		set_invoice_mode("Sales Invoice")

		response = get_bootstrap_data(pos_profile=profile)

		self.assertTrue(response["ok"], response)
		self.assertEqual(response["data"]["pos_profile"], profile)
		self.assertEqual(response["data"]["invoice_mode"], "Sales Invoice")
		self.assertTrue(response["data"]["company"])
		self.assertTrue(response["data"]["warehouse"])
		self.assertTrue(response["data"]["price_list"])
		self.assertIsInstance(response["data"]["allow_price_list_switching"], bool)
		self.assertIsInstance(response["data"]["allowed_price_lists"], list)
		self.assertTrue(response["data"]["modes_of_payment"])
		self.assertIsInstance(response["data"]["currency_precision"], int)
		self.assertGreaterEqual(response["data"]["currency_precision"], 0)
		self.assertIsInstance(response["data"]["allow_partial_payment"], bool)
		self.assertIsInstance(response["data"]["allow_credit_sales"], bool)
		self.assertIsInstance(response["data"]["lock_sale_type"], bool)
		self.assertIn(response["data"]["default_sale_type"], ("Cash Sale", "Credit Sale"))
		self.assertIsInstance(response["data"]["item_prices_include_tax"], bool)
		self.assertIn(response["data"]["modes_of_payment"][0]["type"], {"Cash", "Bank", "General", "Phone"})
		self.assertEqual(response["data"]["session"]["cashier"], frappe.session.user)
		self.assertEqual(response["data"]["session"]["pos_profile"], profile)

	def test_vunapos_pos_profile_fields_live_in_vunapos_tab(self):
		ensure_vunapos_custom_fields()
		fields = {
			row.fieldname: row
			for row in frappe.get_all(
				"Custom Field",
				filters={"dt": "POS Profile", "fieldname": ["like", "vunapos_%"]},
				fields=["fieldname", "label", "fieldtype", "insert_after"],
			)
		}
		payment_fields = {
			row.fieldname: row
			for row in frappe.get_all(
				"Custom Field",
				filters={"dt": "POS Payment Method", "fieldname": "payment_gateway"},
				fields=["fieldname", "label", "fieldtype", "options", "insert_after"],
			)
		}

		self.assertEqual(fields["vunapos_tab"].fieldtype, "Tab Break")
		self.assertEqual(payment_fields["payment_gateway"].fieldtype, "Link")
		self.assertEqual(payment_fields["payment_gateway"].options, "Payment Gateway Account")
		self.assertEqual(payment_fields["payment_gateway"].insert_after, "mode_of_payment")
		self.assertEqual(fields["vunapos_tab"].label, "VunaPOS")
		self.assertEqual(fields["vunapos_pos_mode_section"].insert_after, "vunapos_tab")
		self.assertEqual(fields["vunapos_pos_mode"].insert_after, "vunapos_pos_mode_section")
		self.assertEqual(fields["vunapos_sales_section"].insert_after, "vunapos_restaurant")
		self.assertEqual(fields["vunapos_home_screen_section"].fieldtype, "Section Break")
		self.assertEqual(fields["vunapos_home_screen_section"].label, "Mobile Settings")
		self.assertEqual(fields["vunapos_home_screen_section"].insert_after, "vunapos_operations_section")
		self.assertEqual(
			fields["vunapos_enable_home_customer_selection"].insert_after,
			"vunapos_home_screen_section",
		)
		profile_fields = frappe.get_meta("POS Profile").fields
		positions = {field.fieldname: index for index, field in enumerate(profile_fields)}
		vunapos_tab = positions["vunapos_tab"]
		next_tab = next(
			index
			for index, field in enumerate(profile_fields[vunapos_tab + 1 :], vunapos_tab + 1)
			if field.fieldtype == "Tab Break"
		)
		self.assertLess(positions["vunapos_operations_section"], positions["vunapos_home_screen_section"])
		self.assertLess(positions["vunapos_home_screen_section"], positions["vunapos_pin_security_section"])
		self.assertLess(positions["vunapos_enable_home_customer_selection"], next_tab)
		self.assertEqual(fields["vunapos_item_prices_include_tax"].insert_after, "vunapos_sales_section")
		self.assertEqual(fields["vunapos_allow_credit_sales"].insert_after, "vunapos_item_prices_include_tax")
		self.assertEqual(
			fields["vunapos_enable_background_submission"].insert_after, "vunapos_queue_column_break"
		)
		self.assertEqual(
			fields["vunapos_operations_section"].insert_after, "vunapos_queue_processing_timeout_minutes"
		)
		self.assertEqual(fields["vunapos_default_order_type"].insert_after, "vunapos_operations_section")
		self.assertEqual(
			fields["vunapos_allow_customer_management"].insert_after, "vunapos_allow_order_type_change"
		)
		self.assertEqual(
			fields["vunapos_allow_customer_payments"].insert_after, "vunapos_operations_column_break"
		)
		self.assertEqual(
			fields["vunapos_allow_payment_reconciliation"].insert_after,
			"vunapos_allow_customer_payments",
		)

	def test_explicit_profile_must_be_assigned_to_current_user(self):
		profile_name = ensure_test_pos_profile()
		profile = frappe.get_doc("POS Profile", profile_name)
		profile.set(
			"applicable_for_users",
			[row for row in profile.get("applicable_for_users", []) if row.user != frappe.session.user],
		)
		profile.save(ignore_permissions=True)

		with self.assertRaises(frappe.PermissionError):
			resolve_pos_profile(profile_name)

	def test_pin_users_show_for_every_pin_feature_but_the_lock_stays_salesperson_only(self):
		meta = frappe.get_meta("POS Profile")
		pin_users = meta.get_field("vunapos_pin_users").depends_on
		for fieldname in (
			"vunapos_enable_salesperson_pin",
			"vunapos_require_manager_pin_item_removal",
			"vunapos_require_manager_pin_order_cancel",
			"vunapos_kiosk_mode",
		):
			self.assertIn(f"doc.{fieldname}", pin_users)
		self.assertEqual(
			meta.get_field("vunapos_require_pin_before_every_sale").depends_on,
			"eval:doc.vunapos_enable_salesperson_pin",
		)

	def test_a_new_profile_saves_with_a_pin_row(self):
		manager = frappe.get_doc(
			{
				"doctype": "Sales Person",
				"sales_person_name": f"_Test PIN Manager {frappe.generate_hash(length=6)}",
			}
		).insert(ignore_permissions=True)
		profile = frappe.copy_doc(frappe.get_doc("POS Profile", ensure_test_pos_profile()))
		profile.set("__newname", f"_Test PIN Profile {frappe.generate_hash(length=6)}")
		profile.set(
			"vunapos_pin_users",
			[{"sales_person": manager.name, "role": "Manager", "pin": "4821", "enabled": 1}],
		)
		profile.insert(ignore_permissions=True)
		row = frappe.get_doc("POS Profile", profile.name).vunapos_pin_users[0]
		self.assertEqual(row.get_password("pin"), "4821")

	def test_missing_explicit_assignment_has_stable_denial_code(self):
		with patch("vunapos.services.profile_service.frappe.db.exists", return_value=False):
			with self.assertRaises(frappe.PermissionError) as raised:
				resolve_pos_profile("POS-REVOKED")
		self.assertEqual(raised.exception.vuna_error_code, "POS_PROFILE_NOT_ASSIGNED")

	def test_disabled_profile_exposes_a_stable_access_denial_code(self):
		with (
			patch("vunapos.services.profile_service.require_pos_profile_assignment"),
			patch("vunapos.services.profile_service._require_profile_read"),
			patch(
				"vunapos.services.profile_service.frappe.get_cached_doc",
				return_value=frappe._dict(name="POS-DISABLED", disabled=1),
			),
		):
			with self.assertRaises(frappe.ValidationError) as raised:
				resolve_pos_profile("POS-DISABLED")
		self.assertEqual(raised.exception.vuna_error_code, "POS_PROFILE_DISABLED")

	def test_credit_sale_default_is_exposed_only_when_credit_sales_are_allowed(self):
		profile = ensure_test_pos_profile()
		frappe.db.set_value(
			"POS Profile",
			profile,
			{
				"vunapos_allow_credit_sales": 0,
				"vunapos_default_sale_type": "Credit Sale",
			},
			update_modified=False,
		)
		frappe.clear_cache(doctype="POS Profile")

		disabled = get_bootstrap_data(pos_profile=profile)
		self.assertFalse(disabled["data"]["allow_credit_sales"])
		self.assertEqual(disabled["data"]["default_sale_type"], "Cash Sale")

		frappe.db.set_value("POS Profile", profile, "vunapos_allow_credit_sales", 1, update_modified=False)
		frappe.clear_cache(doctype="POS Profile")
		enabled = get_bootstrap_data(pos_profile=profile)
		self.assertTrue(enabled["data"]["allow_credit_sales"])
		self.assertEqual(enabled["data"]["default_sale_type"], "Credit Sale")

	def test_bootstrap_exposes_profile_operation_controls(self):
		profile = ensure_test_pos_profile()
		frappe.db.set_value(
			"POS Profile",
			profile,
			{
				"vunapos_default_order_type": "Sales Order",
				"vunapos_allow_order_type_change": 0,
				"vunapos_allow_customer_management": 0,
				"vunapos_allow_customer_creation": 0,
				"vunapos_allow_customer_payments": 0,
				"vunapos_allow_payment_reconciliation": 1,
				"vunapos_allow_payment_history": 1,
			},
			update_modified=False,
		)
		frappe.clear_cache(doctype="POS Profile")

		response = get_bootstrap_data(pos_profile=profile)

		self.assertTrue(response["ok"], response)
		self.assertEqual(response["data"]["default_order_type"], "Sales Order")
		self.assertFalse(response["data"]["allow_order_type_change"])
		self.assertFalse(response["data"]["allow_customer_management"])
		self.assertFalse(response["data"]["allow_customer_creation"])
		self.assertFalse(response["data"]["allow_customer_payments"])
		self.assertFalse(response["data"]["allow_payment_reconciliation"])
		self.assertFalse(response["data"]["allow_payment_history"])

	def test_bootstrap_exposes_home_customer_selection_setting(self):
		ensure_vunapos_custom_fields()
		profile = ensure_test_pos_profile()
		frappe.db.set_value(
			"POS Profile", profile, "vunapos_enable_home_customer_selection", 0, update_modified=False
		)
		frappe.clear_cache(doctype="POS Profile")
		self.assertFalse(get_bootstrap_data(pos_profile=profile)["data"]["enable_home_customer_selection"])

		frappe.db.set_value(
			"POS Profile", profile, "vunapos_enable_home_customer_selection", 1, update_modified=False
		)
		frappe.clear_cache(doctype="POS Profile")
		self.assertTrue(get_bootstrap_data(pos_profile=profile)["data"]["enable_home_customer_selection"])
