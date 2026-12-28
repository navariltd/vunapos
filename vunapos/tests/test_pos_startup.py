from unittest import TestCase
from unittest.mock import patch

import frappe

from vunapos.api.profile import get_pos_session_status


class TestPOSStartup(TestCase):
	def test_shift_check_does_not_rebuild_the_profile(self):
		with (
			patch(
				"vunapos.api.profile.resolve_pos_profile", return_value=frappe._dict(name="Till")
			) as resolve,
			patch("vunapos.api.profile.get_pos_session", return_value={"ready": True}) as session,
			patch("vunapos.api.profile.frappe.get_cached_value", return_value="Test Cashier") as full_name,
			patch("vunapos.services.profile_service.profile_to_dict") as serialize,
		):
			response = get_pos_session_status("Till")
			self.assertTrue(response["ok"])
			self.assertEqual(
				response["data"], {"session": {"ready": True, "cashier_full_name": "Test Cashier"}}
			)
			full_name.assert_called_once_with("User", frappe.session.user, "full_name")
			resolve.assert_called_once_with("Till")
			self.assertEqual(session.call_args.args[:2], (frappe.session.user, "Till"))
			serialize.assert_not_called()

	def test_shift_check_rejects_an_unassigned_profile(self):
		with (
			patch("vunapos.api.profile.resolve_pos_profile", side_effect=frappe.PermissionError("Denied")),
			patch("vunapos.api.profile.get_pos_session") as session,
		):
			response = get_pos_session_status("Other Till")
			self.assertFalse(response["ok"])
			session.assert_not_called()
