from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import patch

from vunapos.utils.checkout_timing import checkout_preview_timing


class TestCheckoutTiming(TestCase):
	def test_reports_stage_and_total_durations_without_replacing_other_metrics(self):
		headers = {"Server-Timing": "existing;dur=1"}
		with (
			patch(
				"vunapos.utils.checkout_timing.frappe",
				SimpleNamespace(local=SimpleNamespace(response_headers=headers)),
			),
			patch("vunapos.utils.checkout_timing.perf_counter", side_effect=[0, 0.01, 0.03, 0.05]),
		):
			with checkout_preview_timing() as phase:
				with phase("totals"):
					pass
		self.assertEqual(
			headers["Server-Timing"],
			"existing;dur=1, pos_preview_totals;dur=20.00, pos_preview_total;dur=50.00",
		)

	def test_failed_stage_is_measured_without_swallowing_validation_error(self):
		headers = {}
		with patch(
			"vunapos.utils.checkout_timing.frappe",
			SimpleNamespace(local=SimpleNamespace(response_headers=headers)),
		):
			with self.assertRaisesRegex(ValueError, "validation failed"):
				with checkout_preview_timing() as phase:
					with phase("stock_eligibility"):
						raise ValueError("validation failed")
		self.assertIn("pos_preview_stock_eligibility;dur=", headers["Server-Timing"])
		self.assertNotIn("validation failed", headers["Server-Timing"])

	def test_works_without_an_http_response(self):
		with patch("vunapos.utils.checkout_timing.frappe", SimpleNamespace(local=SimpleNamespace())):
			with checkout_preview_timing() as phase:
				with phase("context"):
					pass
