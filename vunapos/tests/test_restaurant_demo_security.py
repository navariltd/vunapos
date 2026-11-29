from unittest import TestCase
from unittest.mock import Mock, patch

import frappe

from vunapos.setup.restaurant_demo import _as, create_restaurant_demo


class TestRestaurantDemoSecurity(TestCase):
	def test_demo_setup_checks_operator_permission_before_reading_or_writing(self):
		with (
			patch("vunapos.setup.restaurant_demo.frappe.only_for", side_effect=frappe.PermissionError),
			patch("vunapos.setup.restaurant_demo.frappe.get_doc") as get_doc,
			patch("vunapos.setup.restaurant_demo.frappe.set_user") as set_user,
		):
			with self.assertRaises(frappe.PermissionError):
				create_restaurant_demo()
			get_doc.assert_not_called()
			set_user.assert_not_called()

	def test_demo_impersonation_is_operator_only(self):
		function = Mock()
		with (
			patch("vunapos.setup.restaurant_demo.frappe.only_for", side_effect=frappe.PermissionError),
			patch("vunapos.setup.restaurant_demo.frappe.set_user") as set_user,
		):
			with self.assertRaises(frappe.PermissionError):
				_as("demo-waiter@example.com", function)
			function.assert_not_called()
			set_user.assert_not_called()

	def test_demo_impersonation_restores_the_operator_after_failure(self):
		previous = frappe.session.user
		with (
			patch("vunapos.setup.restaurant_demo.frappe.only_for") as permission,
			patch("vunapos.setup.restaurant_demo.frappe.set_user") as set_user,
		):
			with self.assertRaisesRegex(ValueError, "Demo failure"):
				_as("demo-waiter@example.com", Mock(side_effect=ValueError("Demo failure")))
			permission.assert_called_once_with("System Manager")
			self.assertEqual(
				[call.args[0] for call in set_user.call_args_list],
				["demo-waiter@example.com", previous],
			)
