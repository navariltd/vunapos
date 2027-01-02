from unittest import TestCase
from unittest.mock import patch

from vunapos.services.invoice_service import _validate_credit_sale_request


class TestSaleTypePolicy(TestCase):
	def test_unlocked_profile_allows_both_sale_types(self):
		profile = {"vunapos_allow_credit_sales": 1, "vunapos_default_sale_type": "Credit Sale"}
		for credit in (False, True):
			self.assertEqual(_validate_credit_sale_request(profile, credit, "Customer"), credit)

	def test_locked_profile_rejects_either_direction_of_change(self):
		for default in ("Cash Sale", "Credit Sale"):
			profile = {
				"vunapos_allow_credit_sales": 1,
				"vunapos_default_sale_type": default,
				"vunapos_lock_sale_type": 1,
			}
			credit = default == "Credit Sale"
			self.assertEqual(_validate_credit_sale_request(profile, credit, "Customer"), credit)
			with patch("vunapos.services.invoice_service._throw", side_effect=ValueError) as fail:
				with self.assertRaises(ValueError):
					_validate_credit_sale_request(profile, not credit, "Customer")
				self.assertEqual(fail.call_args.args[0], "SALE_TYPE_LOCKED")

	def test_disabled_credit_ignores_stale_lock_configuration(self):
		profile = {
			"vunapos_allow_credit_sales": 0,
			"vunapos_default_sale_type": "Credit Sale",
			"vunapos_lock_sale_type": 1,
		}
		self.assertFalse(_validate_credit_sale_request(profile, False, "Customer"))

	def test_lock_keeps_manager_approved_walkout_exception(self):
		profile = {
			"vunapos_allow_credit_sales": 1,
			"vunapos_default_sale_type": "Cash Sale",
			"vunapos_lock_sale_type": 1,
		}
		with patch("vunapos.services.restaurant_walkout_service.authorized", return_value=True):
			self.assertTrue(_validate_credit_sale_request(profile, True, "Customer", doc=object()))
