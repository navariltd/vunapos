from uuid import uuid4

import frappe
from frappe.tests import IntegrationTestCase

from vunapos.api import pin, restaurant
from vunapos.services.pin_service import _issue_token, validate_pin_token
from vunapos.services.profile_service import resolve_pos_profile
from vunapos.setup.utils import CASHIER_ROLE, WAITER_ROLE
from vunapos.tests.helpers import (
	TEST_COUNTER_SERVICE,
	ensure_open_pos_opening_entry,
	ensure_test_item,
	ensure_test_restaurant_profile,
	ensure_test_user,
	set_invoice_mode,
)


class TestRestaurantPins(IntegrationTestCase):
	def setUp(self):
		frappe.set_user("Administrator")
		self.profile = ensure_test_restaurant_profile()
		self.item = ensure_test_item()
		set_invoice_mode("Sales Invoice")
		self.people = []
		for label in ("Waiter", "Cashier", "Manager"):
			person = frappe.get_doc(
				{"doctype": "Sales Person", "sales_person_name": f"_Test PIN {label} {uuid4().hex[:8]}"}
			)
			person.insert(ignore_permissions=True)
			self.people.append(person.name)
		profile = frappe.get_doc("POS Profile", self.profile)
		profile.vunapos_enable_salesperson_pin = 1
		profile.vunapos_require_manager_pin_item_removal = 1
		profile.vunapos_require_pin_before_every_sale = 0
		for index, person in enumerate(self.people):
			profile.append(
				"vunapos_pin_users",
				{
					"sales_person": person,
					"role": "Manager" if index == 2 else "Salesperson",
					"pin": "4821",
					"enabled": 1,
				},
			)
		profile.save(ignore_permissions=True)
		frappe.clear_document_cache("POS Profile", self.profile)
		self.waiter = f"pin-waiter-{uuid4().hex[:8]}@example.com"
		self.cashier = f"pin-cashier-{uuid4().hex[:8]}@example.com"
		ensure_test_user(self.waiter, roles=(WAITER_ROLE,), pos_profile=self.profile)
		ensure_test_user(self.cashier, roles=(CASHIER_ROLE,), pos_profile=self.profile)
		self._as(self.waiter)
		opened = restaurant.open_session(self.profile, str(uuid4()), service_type=TEST_COUNTER_SERVICE)
		self.assertTrue(opened["ok"], opened)
		self.session = opened["data"]["name"]

	def tearDown(self):
		frappe.set_user("Administrator")
		frappe.clear_document_cache("POS Profile", self.profile)

	def _as(self, user):
		frappe.set_user(user)
		ensure_open_pos_opening_entry(self.profile)

	def _credentials(self, person=0):
		result = pin.verify_salesperson(self.profile, self.people[person], "4821")
		self.assertTrue(result["ok"], result)
		return {"salesperson": self.people[person], "salesperson_token": result["data"]["token"]}

	def _place(self, **kwargs):
		return restaurant.create_session_round(
			self.session,
			[{"item_code": self.item, "qty": 1}],
			kwargs.pop("idempotency_key", str(uuid4())),
			**kwargs,
		)

	def test_waiter_cannot_place_without_pin_and_can_place_after_verification(self):
		before = frappe.db.count("Sales Order", {"vunapos_restaurant_session": self.session})
		response = self._place()
		self.assertFalse(response["ok"], response)
		self.assertEqual(response["errors"][0]["code"], "SALESPERSON_REQUIRED")
		self.assertEqual(frappe.db.count("Sales Order", {"vunapos_restaurant_session": self.session}), before)
		placed = self._place(**self._credentials())
		self.assertTrue(placed["ok"], placed)
		order = frappe.get_doc("Sales Order", placed["data"]["name"])
		self.assertEqual(order.vunapos_waiter, self.waiter)
		self.assertEqual(order.sales_team[0].sales_person, self.people[0])

	def test_open_visits_list_the_salespeople_who_sold_the_rounds(self):
		self.assertTrue(self._place(**self._credentials(0))["ok"])
		self.assertTrue(self._place(**self._credentials(1))["ok"])
		self.assertTrue(self._place(**self._credentials(0))["ok"])
		listed = restaurant.list_sessions(self.profile)
		self.assertTrue(listed["ok"], listed)
		row = next(row for row in listed["data"] if row["name"] == self.session)
		# One entry per salesperson, in the order they first sold, and never the device user.
		self.assertEqual(row["sales_person_names"], self.people[:2])
		self.assertEqual(row["waiter"], self.waiter)

	def test_expired_wrong_user_wrong_profile_and_wrong_identity_tokens_are_rejected(self):
		credentials = self._credentials()
		profile = resolve_pos_profile(self.profile)
		other_profile = frappe._dict(name="Another profile")
		wrong_profile = _issue_token(other_profile, "salesperson", self.people[0])
		wrong_identity = _issue_token(profile, "salesperson", self.people[1])
		self._as(self.cashier)
		wrong_user = self._credentials(1)["salesperson_token"]
		self._as(self.waiter)
		for token in ("expired", wrong_profile, wrong_identity, wrong_user):
			response = self._place(salesperson=self.people[0], salesperson_token=token)
			self.assertFalse(response["ok"], response)
			self.assertEqual(response["errors"][0]["code"], "PIN_TOKEN_INVALID")
		self.assertTrue(self._place(**credentials)["ok"])

	def test_per_sale_pin_is_consumed_but_original_request_retries_are_safe(self):
		frappe.db.set_value("POS Profile", self.profile, "vunapos_require_pin_before_every_sale", 1)
		frappe.clear_document_cache("POS Profile", self.profile)
		credentials = self._credentials()
		key = str(uuid4())
		first = self._place(idempotency_key=key, **credentials)
		self.assertTrue(first["ok"], first)
		retry = self._place(idempotency_key=key, **credentials)
		self.assertTrue(retry["ok"], retry)
		self.assertEqual(first["data"]["name"], retry["data"]["name"])
		next_order = self._place(**credentials)
		self.assertFalse(next_order["ok"], next_order)
		self.assertEqual(next_order["errors"][0]["code"], "PIN_TOKEN_INVALID")

	def test_per_sale_consumption_also_invalidates_older_refreshed_tokens(self):
		frappe.db.set_value("POS Profile", self.profile, "vunapos_require_pin_before_every_sale", 1)
		frappe.clear_document_cache("POS Profile", self.profile)
		original = self._credentials()
		rotated = pin.refresh_salesperson(self.profile, original["salesperson_token"])
		self.assertTrue(rotated["ok"], rotated)
		placed = self._place(salesperson=self.people[0], salesperson_token=rotated["data"]["token"])
		self.assertTrue(placed["ok"], placed)
		self.assertFalse(self._place(**original)["ok"])

	def test_cashier_requires_own_pin_without_overwriting_waiter_credit(self):
		self._assert_cashier_attribution("Sales Invoice")

	def test_pos_invoice_also_keeps_waiter_and_cashier_attribution_separate(self):
		self._assert_cashier_attribution("POS Invoice")

	def test_cashier_per_sale_token_is_consumed_without_breaking_checkout_retry(self):
		frappe.db.set_value("POS Profile", self.profile, "vunapos_require_pin_before_every_sale", 1)
		frappe.clear_document_cache("POS Profile", self.profile)
		self._assert_cashier_attribution("Sales Invoice")

	def _assert_cashier_attribution(self, invoice_type):
		set_invoice_mode(invoice_type)
		placed = self._place(**self._credentials())
		self.assertTrue(placed["ok"], placed)
		self._as(self.cashier)
		bill = restaurant.preview_session_bill(self.session, self.profile)["data"]
		amount = bill["invoice"]["totals"]["rounded_total"] or bill["invoice"]["totals"]["grand_total"]
		payments = [
			{
				"mode_of_payment": frappe.get_doc("POS Profile", self.profile).payments[0].mode_of_payment,
				"amount": amount,
			}
		]
		blocked = restaurant.checkout_session(self.session, self.profile, bill["fingerprint"], payments)
		self.assertFalse(blocked["ok"], blocked)
		self.assertEqual(blocked["errors"][0]["code"], "SALESPERSON_REQUIRED")
		credentials = self._credentials(1)
		result = restaurant.checkout_session(
			self.session, self.profile, bill["fingerprint"], payments, **credentials
		)
		self.assertTrue(result["ok"], result)
		invoice = frappe.get_doc(result["data"]["invoice"]["doctype"], result["data"]["invoice"]["name"])
		self.assertEqual(invoice.vunapos_session_cashier, self.cashier)
		self.assertEqual(invoice.doctype, invoice_type)
		self.assertEqual(invoice.vunapos_cashier_sales_person, self.people[1])
		self.assertEqual(invoice.sales_team[0].sales_person, self.people[0])
		profile = resolve_pos_profile(self.profile)
		if profile.vunapos_require_pin_before_every_sale:
			with self.assertRaises(frappe.ValidationError):
				validate_pin_token(credentials["salesperson_token"], profile, "salesperson")
			retry = restaurant.checkout_session(
				self.session, self.profile, bill["fingerprint"], payments, **credentials
			)
			self.assertTrue(retry["ok"], retry)
			self.assertEqual(retry["data"]["invoice"]["name"], invoice.name)

	def test_legacy_order_creation_cannot_bypass_salesperson_verification(self):
		params = {
			"pos_profile": self.profile,
			"service_type": TEST_COUNTER_SERVICE,
			"items": [{"item_code": self.item, "qty": 1}],
			"idempotency_key": str(uuid4()),
		}
		blocked = restaurant.create_order(**params)
		self.assertFalse(blocked["ok"], blocked)
		self.assertEqual(blocked["errors"][0]["code"], "SALESPERSON_REQUIRED")
		self.assertTrue(restaurant.create_order(**params, **self._credentials())["ok"])

	def test_disabling_pin_restores_normal_placement_without_a_token(self):
		frappe.db.set_value("POS Profile", self.profile, "vunapos_enable_salesperson_pin", 0)
		frappe.clear_document_cache("POS Profile", self.profile)
		response = self._place()
		self.assertTrue(response["ok"], response)

	def test_disabled_salesperson_and_wrong_manager_purpose_are_rejected(self):
		credentials = self._credentials()
		frappe.db.set_value(
			"VunaPOS POS PIN User", {"parent": self.profile, "sales_person": self.people[0]}, "enabled", 0
		)
		frappe.clear_document_cache("POS Profile", self.profile)
		blocked = self._place(**credentials)
		self.assertFalse(blocked["ok"], blocked)
		self.assertEqual(blocked["errors"][0]["code"], "INVALID_SALESPERSON")
		token = _issue_token(resolve_pos_profile(self.profile), "manager_order_cancel", self.people[2])
		self.assertFalse(restaurant.approve_cart_removal(self.profile, token)["ok"])

	def test_draft_removal_requires_single_use_manager_approval_even_for_admin(self):
		for user in (self.waiter, "Administrator"):
			frappe.set_user(user)
			blocked = restaurant.approve_cart_removal(self.profile)
			self.assertFalse(blocked["ok"], blocked)
			self.assertEqual(blocked["errors"][0]["code"], "PIN_TOKEN_REQUIRED")
			approval = pin.verify_manager(self.profile, "4821", "item_removal")
			self.assertTrue(approval["ok"], approval)
			token = approval["data"]["token"]
			self.assertTrue(restaurant.approve_cart_removal(self.profile, token)["ok"])
			self.assertFalse(restaurant.approve_cart_removal(self.profile, token)["ok"])

	def test_recovery_identity_cannot_be_changed_after_placement(self):
		key = str(uuid4())
		first = self._place(idempotency_key=key, **self._credentials())
		self.assertTrue(first["ok"], first)
		different = self._place(idempotency_key=key, **self._credentials(1))
		self.assertFalse(different["ok"], different)
		self.assertEqual(different["errors"][0]["code"], "IDEMPOTENCY_CONFLICT")
