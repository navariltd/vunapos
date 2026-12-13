from uuid import uuid4

import frappe
from frappe.tests import IntegrationTestCase

from vunapos.api import restaurant
from vunapos.services.floor_plan_service import get_floor_plan_version, save_floor_plan
from vunapos.services.restaurant_order_service import _require_editable_round
from vunapos.tests.helpers import (
	ensure_open_pos_opening_entry,
	ensure_test_item,
	ensure_test_restaurant_profile,
)


class TestRestaurantSessions(IntegrationTestCase):
	def setUp(self):
		frappe.set_user("Administrator")
		self.profile = ensure_test_restaurant_profile()
		ensure_open_pos_opening_entry(self.profile)
		self.item = ensure_test_item()
		# Use a fresh floor/table so existing fixture sessions cannot affect occupancy.
		from vunapos.services.floor_plan_service import get_floor_plan

		plan = get_floor_plan(self.profile)
		payload = plan["floors"] + [
			{
				"client_id": "session-floor",
				"floor_name": f"Session {uuid4().hex[:8]}",
				"elements": [],
				"tables": [
					{
						"client_id": "session-table",
						"table_label": uuid4().hex[:8],
						"seats": 4,
						"shape": "Square",
						"x": 10,
						"y": 10,
						"width": 80,
						"height": 80,
					}
				],
			}
		]
		result = save_floor_plan(
			self.profile, {"version": get_floor_plan_version(self.profile), "floors": payload}
		)
		self.table = result["id_map"]["tables"]["session-table"]

	def _open(self, key=None):
		response = restaurant.open_session(
			self.profile, key or str(uuid4()), tables=[self.table], guest_count=2
		)
		self.assertTrue(response["ok"], response)
		return response["data"]

	def test_walkin_pin_follows_the_visit_not_the_customer(self):
		profile = frappe.get_doc("POS Profile", self.profile)
		frappe.db.set_value("POS Profile", self.profile, "vunapos_ask_walkin_kra_pin", 1)
		frappe.db.set_value("Customer", profile.customer, "is_walkin", 1)
		original = frappe.db.get_value("Customer", profile.customer, "tax_id")
		session = self._open()
		updated = restaurant.update_session(
			session["name"], receipt_kra_pin="p051234567a", expected_modified=session["modified"]
		)
		self.assertTrue(updated["ok"], updated)
		visit = restaurant.get_session(session["name"])["data"]
		self.assertTrue(visit["customer_is_walkin"])
		self.assertEqual(visit["receipt_kra_pin"], "P051234567A")
		self.assertEqual(frappe.db.get_value("Customer", profile.customer, "tax_id"), original)

	def test_retry_returns_same_session(self):
		key = str(uuid4())
		first = self._open(key)
		self.assertEqual(self._open(key)["name"], first["name"])

	def test_profile_cannot_leave_restaurant_mode_until_visit_is_finished(self):
		profile = frappe.copy_doc(frappe.get_doc("POS Profile", self.profile))
		profile.set("__newname", f"_Test Mode Switch {uuid4().hex[:8]}")
		profile.insert()
		self.profile = profile.name
		opening = ensure_open_pos_opening_entry(self.profile)
		session = self._open()
		profile = frappe.get_doc("POS Profile", self.profile)
		profile.vunapos_pos_mode = "Retail"
		with self.assertRaisesRegex(frappe.ValidationError, session["name"]):
			profile.save()
		self.assertEqual(frappe.db.get_value("POS Profile", self.profile, "vunapos_pos_mode"), "Restaurant")
		cancelled = restaurant.cancel_empty_session(session["name"])
		self.assertTrue(cancelled["ok"], cancelled)
		profile.reload()
		profile.vunapos_pos_mode = "Retail"
		with self.assertRaisesRegex(frappe.ValidationError, opening):
			profile.save()
		frappe.db.set_value("POS Opening Entry", opening, "status", "Closed")
		profile.reload()
		profile.vunapos_pos_mode = "Retail"
		profile.save()
		self.assertEqual(frappe.db.get_value("POS Profile", self.profile, "vunapos_pos_mode"), "Retail")

		retail_shift = ensure_open_pos_opening_entry(self.profile)
		profile.reload()
		profile.save()  # An open shift must not block ordinary profile edits.
		profile.vunapos_pos_mode = "Restaurant"
		with self.assertRaisesRegex(frappe.ValidationError, retail_shift):
			profile.save()
		frappe.db.set_value("POS Opening Entry", retail_shift, "status", "Closed")
		profile.reload()
		profile.vunapos_pos_mode = "Restaurant"
		profile.save()
		self.assertEqual(frappe.db.get_value("POS Profile", self.profile, "vunapos_pos_mode"), "Restaurant")

	def test_generic_fixture_disables_stale_qsr_routes_without_deleting_their_history(self):
		profile = frappe.get_doc("POS Profile", self.profile)
		station = frappe.get_doc(
			{
				"doctype": "Kitchen Station",
				"station_name": f"Kitchen stale {uuid4().hex[:8]}",
				"restaurant": profile.vunapos_restaurant,
				"branch": profile.vunapos_branch,
				"raw_material_warehouse": profile.warehouse,
				"enabled": 1,
				"item_groups": [{"item_group": frappe.db.get_value("Item", self.item, "item_group")}],
			}
		).insert(ignore_permissions=True)
		ensure_test_restaurant_profile()
		self.assertEqual(frappe.db.get_value("Kitchen Station", station.name, "enabled"), 0)
		self.assertTrue(frappe.db.exists("Kitchen Station Item Group", {"parent": station.name}))
		session = self._open()
		response = restaurant.create_session_round(
			session["name"], [{"item_code": self.item, "qty": 1}], str(uuid4())
		)
		self.assertTrue(response["ok"], response)

	def test_second_session_cannot_claim_occupied_table(self):
		self._open()
		response = restaurant.open_session(self.profile, str(uuid4()), tables=[self.table])
		self.assertFalse(response["ok"])
		self.assertEqual(response["errors"][0]["code"], "TABLE_OCCUPIED")

	def test_session_key_cannot_be_reused_with_a_different_payload(self):
		key = str(uuid4())
		self._open(key)
		response = restaurant.open_session(self.profile, key, tables=[self.table], guest_count=3)
		self.assertFalse(response["ok"], response)
		self.assertEqual(response["errors"][0]["code"], "IDEMPOTENCY_CONFLICT")

	def test_round_payload_conflict_and_recovery_after_visit_changes(self):
		session = self._open()
		key = str(uuid4())
		items = [{"item_code": self.item, "qty": 1, "line_id": "original-line"}]
		first = restaurant.create_session_round(session["name"], items, key)
		self.assertTrue(first["ok"], first)
		changed = restaurant.create_session_round(session["name"], [{**items[0], "qty": 2}], key)
		self.assertFalse(changed["ok"], changed)
		self.assertEqual(changed["errors"][0]["code"], "IDEMPOTENCY_CONFLICT")
		# Recovery is about the original request, not the visit's current state.
		frappe.db.set_value("Restaurant Session", session["name"], "status", "Settling")
		retry = restaurant.create_session_round(session["name"], frappe.as_json(items), key)
		self.assertTrue(retry["ok"], retry)
		self.assertEqual(retry["data"]["name"], first["data"]["name"])
		recovered = restaurant.recover_session_round(self.profile, key, items)
		self.assertTrue(recovered["ok"], recovered)
		self.assertEqual(recovered["data"]["order"]["name"], first["data"]["name"])
		self.assertEqual(recovered["data"]["session"]["status"], "Settling")
		self.assertEqual(frappe.db.count("Sales Order", {"vunapos_idempotency_key": key}), 1)

	def test_recovery_checks_payload_and_returns_none_for_an_unknown_request(self):
		unknown = restaurant.recover_session_round(self.profile, str(uuid4()), [])
		self.assertTrue(unknown["ok"], unknown)
		self.assertEqual(unknown["data"], {"session": None, "order": None})
		session = self._open()
		key = str(uuid4())
		items = [{"item_code": self.item, "qty": 1}]
		self.assertTrue(restaurant.create_session_round(session["name"], items, key)["ok"])
		response = restaurant.recover_session_round(self.profile, key, [{"item_code": self.item, "qty": 2}])
		self.assertFalse(response["ok"], response)
		self.assertEqual(response["errors"][0]["code"], "IDEMPOTENCY_CONFLICT")

	def test_receipt_failure_rolls_back_order_and_can_be_retried(self):
		from unittest.mock import patch

		session = self._open()
		key = str(uuid4())
		items = [{"item_code": self.item, "qty": 1}]
		with patch(
			"vunapos.services.restaurant_request_service.record",
			side_effect=RuntimeError("Receipt unavailable"),
		):
			response = restaurant.create_session_round(session["name"], items, key)
		self.assertFalse(response["ok"], response)
		self.assertFalse(frappe.db.exists("Sales Order", {"vunapos_idempotency_key": key}))
		self.assertTrue(restaurant.create_session_round(session["name"], items, key)["ok"])

	def test_legacy_order_retries_also_check_the_original_payload(self):
		from vunapos.services.service_type_service import get_profile_service_types

		profile = frappe.get_doc("POS Profile", self.profile)
		service = next(row["name"] for row in get_profile_service_types(profile) if not row["requires_table"])
		key = str(uuid4())
		items = [{"item_code": self.item, "qty": 1}]
		first = restaurant.create_order(self.profile, service_type=service, items=items, idempotency_key=key)
		self.assertTrue(first["ok"], first)
		retry = restaurant.create_order(
			self.profile, service_type=service, items=frappe.as_json(items), idempotency_key=key
		)
		self.assertTrue(retry["ok"], retry)
		self.assertEqual(first["data"]["name"], retry["data"]["name"])
		conflict = restaurant.create_order(
			self.profile,
			service_type=service,
			items=[{"item_code": self.item, "qty": 2}],
			idempotency_key=key,
		)
		self.assertFalse(conflict["ok"], conflict)
		self.assertEqual(conflict["errors"][0]["code"], "IDEMPOTENCY_CONFLICT")

	def test_receipts_are_immutable_and_not_exposed_to_another_user(self):
		from vunapos.services.restaurant_request_service import receipt_name
		from vunapos.tests.helpers import ensure_test_user

		session = self._open()
		key = str(uuid4())
		items = [{"item_code": self.item, "qty": 1}]
		self.assertTrue(restaurant.create_session_round(session["name"], items, key)["ok"])
		receipt = frappe.get_doc("Restaurant Request", receipt_name("Place Order", key))
		receipt.fingerprint = "changed"
		with self.assertRaises(frappe.PermissionError):
			receipt.save()
		user = f"receipt-{uuid4().hex[:8]}@example.com"
		ensure_test_user(user, roles=("VunaPOS Waiter",), pos_profile=self.profile)
		frappe.set_user(user)
		try:
			result = restaurant.recover_session_round(self.profile, key, items)
			self.assertFalse(result["ok"], result)
			self.assertEqual(result["errors"][0]["code"], "PermissionError")
		finally:
			frappe.set_user("Administrator")

	def test_rounds_are_distinct_sales_orders_and_retry_is_safe(self):
		session = self._open()
		key = str(uuid4())
		items = [{"item_code": self.item, "qty": 1}]
		first = restaurant.create_session_round(session["name"], items, key)
		self.assertTrue(first["ok"], first)
		retry = restaurant.create_session_round(session["name"], items, key)
		self.assertEqual(retry["data"]["name"], first["data"]["name"])
		second = restaurant.create_session_round(session["name"], items, str(uuid4()))
		self.assertTrue(second["ok"], second)
		self.assertNotEqual(first["data"]["name"], second["data"]["name"])
		self.assertEqual(len(restaurant.get_session(session["name"])["data"]["rounds"]), 2)
		response = restaurant.add_order_items(first["data"]["name"], items)
		self.assertFalse(response["ok"])
		self.assertEqual(response["errors"][0]["code"], "ROUND_ALREADY_COMMITTED")
		doc = frappe.get_doc("Sales Order", first["data"]["name"])
		doc.items[0].qty = 3
		doc.flags.ignore_validate_update_after_submit = True
		with self.assertRaises(frappe.ValidationError) as error:
			doc.save()
		self.assertEqual(error.exception.vuna_error_code, "ROUND_ALREADY_COMMITTED")

	def test_legacy_order_cannot_take_session_table(self):
		self._open()
		response = restaurant.create_order(self.profile, table=self.table, items=[{"item_code": self.item}])
		self.assertFalse(response["ok"])
		self.assertEqual(response["errors"][0]["code"], "TABLE_OCCUPIED")

	def test_legacy_orders_remain_editable(self):
		_require_editable_round(frappe._dict(docstatus=1))

	def test_empty_session_can_release_table(self):
		session = self._open()
		response = restaurant.cancel_empty_session(session["name"])
		self.assertTrue(response["ok"], response)
		self.assertEqual(response["data"]["status"], "Cancelled")
		self.assertTrue(response["data"]["tables"][0]["released_at"])
		self._open()

	def test_floor_and_order_list_expose_session_before_round(self):
		session = self._open()
		rows = restaurant.get_table_status(self.profile)["data"]
		row = next(row for row in rows if row["table"] == self.table)
		self.assertEqual(row["status"], "Occupied")
		self.assertEqual(row["session"]["name"], session["name"])
		self.assertIn(
			session["name"], [row["name"] for row in restaurant.list_sessions(self.profile)["data"]]
		)

	def test_guest_count_updates_and_duplicate_table_rejected(self):
		session = self._open()
		updated = restaurant.update_session(session["name"], guest_count=5)
		self.assertTrue(updated["ok"], updated)
		self.assertEqual(updated["data"]["guest_count"], 5)
		response = restaurant.update_session(session["name"], tables=[self.table, self.table])
		self.assertFalse(response["ok"])

	def test_stale_visit_edits_do_not_overwrite_another_terminal(self):
		session = self._open()
		first = restaurant.update_session(
			session["name"], guest_count=5, expected_modified=session["modified"]
		)
		self.assertTrue(first["ok"], first)
		stale = restaurant.update_session(
			session["name"], guest_count=3, expected_modified=session["modified"]
		)
		self.assertFalse(stale["ok"], stale)
		self.assertEqual(stale["errors"][0]["code"], "SESSION_CHANGED")
		self.assertEqual(frappe.db.get_value("Restaurant Session", session["name"], "guest_count"), 5)

	def test_join_and_move_tables_preserve_history(self):
		session = self._open()
		table = frappe.copy_doc(frappe.get_doc("Restaurant Table", self.table))
		table.table_label = uuid4().hex[:8]
		table.insert(ignore_permissions=True)
		joined = restaurant.update_session(session["name"], tables=[self.table, table.name])
		self.assertTrue(joined["ok"], joined)
		self.assertEqual(len([row for row in joined["data"]["tables"] if not row["released_at"]]), 2)
		moved = restaurant.update_session(session["name"], tables=[table.name])
		self.assertTrue(moved["ok"], moved)
		self.assertTrue(
			next(row for row in moved["data"]["tables"] if row["table"] == self.table)["released_at"]
		)
		self._open()  # Previous table is genuinely available again.

	def test_nonempty_session_cannot_be_cancelled_as_empty(self):
		session = self._open()
		created = restaurant.create_session_round(
			session["name"], [{"item_code": self.item, "qty": 1}], str(uuid4())
		)
		self.assertTrue(created["ok"], created)
		response = restaurant.cancel_empty_session(session["name"])
		self.assertFalse(response["ok"])
		self.assertEqual(response["errors"][0]["code"], "SESSION_HAS_ROUNDS")

	def test_customer_is_locked_after_submission(self):
		session = self._open()
		created = restaurant.create_session_round(
			session["name"], [{"item_code": self.item, "qty": 1}], str(uuid4())
		)
		self.assertTrue(created["ok"], created)
		response = restaurant.update_session(session["name"], customer="Different customer")
		self.assertFalse(response["ok"])
		self.assertEqual(response["errors"][0]["code"], "SESSION_CUSTOMER_LOCKED")

	def test_staff_can_add_round_from_another_till_in_same_restaurant(self):
		from vunapos.setup.utils import WAITER_ROLE
		from vunapos.tests.helpers import ensure_test_user

		session = self._open()
		profile = frappe.copy_doc(frappe.get_doc("POS Profile", self.profile))
		profile.set("__newname", f"_Test Session Till {uuid4().hex[:8]}")
		profile.set("applicable_for_users", [])
		profile.insert(ignore_permissions=True)
		user = "_test_session_second_till@example.com"
		ensure_test_user(user, roles=(WAITER_ROLE,), pos_profile=profile.name)
		try:
			frappe.set_user(user)
			from vunapos.services.pos_entry import create_pos_opening_entry

			create_pos_opening_entry(
				profile.name,
				[{"mode_of_payment": row.mode_of_payment, "opening_amount": 0} for row in profile.payments],
				user,
			)
			response = restaurant.create_session_round(
				session["name"], [{"item_code": self.item, "qty": 1}], str(uuid4()), pos_profile=profile.name
			)
			self.assertTrue(response["ok"], response)
			self.assertEqual(response["data"]["pos_profile"], profile.name)
		finally:
			frappe.set_user("Administrator")

	def test_price_list_snapshot_is_used_for_later_rounds(self):
		session = self._open()
		stored = frappe.get_doc("Restaurant Session", session["name"])
		self.assertTrue(stored.selling_price_list)
		response = restaurant.create_session_round(
			session["name"], [{"item_code": self.item, "qty": 1}], str(uuid4())
		)
		self.assertTrue(response["ok"], response)
		self.assertEqual(
			frappe.db.get_value("Sales Order", response["data"]["name"], "selling_price_list"),
			stored.selling_price_list,
		)
