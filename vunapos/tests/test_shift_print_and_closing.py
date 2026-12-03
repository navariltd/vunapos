"""Single-shift authorization, lifecycle, saved finances and print regressions."""

import json
from pathlib import Path
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch

import frappe
from jinja2.sandbox import SandboxedEnvironment

from vunapos.api import pos_closing as closing_api
from vunapos.overrides.pos_closing_entry import VunaPOSClosingEntryMixin
from vunapos.services import pos_closing
from vunapos.services import shift_summary_service as shifts


class TestShiftCloseSummary(TestCase):
	def setUp(self):
		self.enterContext(patch("frappe.translate.get_all_translations", return_value={}))
		self.enterContext(patch.object(frappe, "flags", frappe._dict(mute_messages=True)))
		self.enterContext(patch.object(frappe, "get_system_settings", return_value="Banker's Rounding"))
		self.enterContext(patch.object(frappe, "session", frappe._dict(user="staff")))
		self.enterContext(patch.object(frappe, "has_permission", return_value=True))
		self.enterContext(patch.object(frappe, "get_roles", return_value=[]))
		self.opening = frappe._dict(
			name="OPEN",
			docstatus=1,
			user="staff",
			company="Company",
			pos_profile="Profile",
			period_start_date="2026-12-01T08:00:00",
		)
		self.closing = frappe._dict(
			**{
				**self.opening,
				"name": "CLOSE",
				"status": "Submitted",
				"pos_opening_entry": "OPEN",
				"period_end_date": "2026-12-01T16:00:00",
				"net_total": 99.999,
				"payment_reconciliation": [frappe._dict(mode_of_payment="Card", expected_amount=100)],
			}
		)
		self.profile = frappe._dict(
			name="Profile",
			vunapos_pos_mode="Restaurant",
			currency="USD",
			vunapos_restaurant="Restaurant",
			vunapos_branch="Branch",
		)
		self.docs = {
			"POS Closing Entry": self.closing,
			"POS Opening Entry": self.opening,
			"POS Profile": self.profile,
		}
		self.enterContext(patch.object(frappe, "get_doc", side_effect=lambda dt, name: self.docs[dt]))
		self.enterContext(patch.object(shifts, "validate_filters", side_effect=lambda value, **kw: value))
		self.enterContext(
			patch.object(
				shifts,
				"metadata",
				return_value={
					"currency": "USD",
					"currency_precision": 2,
					"generated_at": "2026-12-01T16:00:01",
				},
			)
		)
		self.report = {
			"rows": [{"pos_opening_entry": "OPEN", "display_name": "Staff Name", "role": "Cashier"}],
			"summary": {
				"total_sessions": 2,
				"total_covers": 3,
				"total_walkouts": 1,
				"total_cancellations": 1,
			},
		}
		self.build = self.enterContext(patch.object(shifts, "_build_shift_summary", return_value=self.report))
		self.enterContext(patch.object(shifts, "read_rows", return_value=[frappe._dict(net_total=99.999)]))
		self.payments = [{"mode_of_payment": "Card", "expected": 100.005, "counted": 99, "diff": -1}]
		self.enterContext(
			patch.object(shifts, "reconciliation_map", side_effect=lambda _: {"CLOSE": self.payments})
		)

	def test_saved_finances_precision_and_role_deduplication(self):
		self.report["rows"].append(
			{"pos_opening_entry": "OPEN", "display_name": "Staff Name", "role": "Waiter"}
		)
		result = shifts.get_shift_close_summary("CLOSE")
		self.assertEqual(result["net_sales"], 100)
		self.assertEqual(result["sessions_handled"], 2)
		self.assertEqual(result["avg_spend_per_cover"], 33.33)
		self.assertEqual(result["roles"], ["Cashier", "Waiter"])
		self.assertEqual(result["total_variance"], result["payment_reconciliation"][0]["diff"])
		self.assertEqual(result["summary_state"], "finalized")

	def test_reload_ignores_forged_document_values(self):
		result = shifts.get_shift_close_summary(frappe._dict(name="CLOSE", net_total=1000000))
		self.assertEqual(result["net_sales"], 100)

	def test_draft_cancelled_queued_and_failed_are_not_finalized(self):
		for status, docstatus in [("Draft", 0), ("Cancelled", 2), ("Queued", 1), ("Failed", 1)]:
			self.closing.update(status=status, docstatus=docstatus)
			with self.assertRaises(frappe.ValidationError):
				shifts.get_shift_close_summary("CLOSE")
		self.build.assert_not_called()

	def test_guest_and_unrelated_cashier_denied(self):
		for user in ("Guest", "other"):
			frappe.session.user = user
			with self.assertRaises(frappe.PermissionError):
				shifts.get_shift_close_summary("CLOSE")
		self.build.assert_not_called()

	def test_manager_still_requires_native_read(self):
		frappe.session.user = "manager"
		with patch.object(frappe, "get_roles", return_value=["VunaPOS Restaurant Manager"]):
			self.assertEqual(shifts.get_shift_close_summary("CLOSE")["user"], "staff")
			with patch.object(frappe, "has_permission", return_value=False):
				with self.assertRaises(frappe.PermissionError):
					shifts.get_shift_close_summary("CLOSE")

	def test_opening_linkage_and_currency_mismatch_rejected(self):
		self.closing.user = "someone"
		with self.assertRaises(frappe.ValidationError):
			shifts.get_shift_close_summary("CLOSE")
		self.closing.user = "staff"
		self.profile.currency = "EUR"
		with self.assertRaises(frappe.ValidationError):
			shifts.get_shift_close_summary("CLOSE")

	def test_scope_validation_cannot_be_bypassed(self):
		with patch.object(shifts, "validate_filters", side_effect=frappe.PermissionError):
			with self.assertRaises(frappe.PermissionError):
				shifts.get_shift_close_summary("CLOSE")
		self.build.assert_not_called()

	def test_preview_has_no_fabricated_closing_or_counted_amount(self):
		self.closing.update(name=None, docstatus=0, status="Draft")
		result = shifts.get_shift_close_preview(self.closing)
		self.assertIsNone(result["pos_closing_entry"])
		self.assertEqual(result["summary_state"], "preview")
		self.assertIsNone(result["total_variance"])
		self.assertIsNone(result["payment_reconciliation"][0]["counted"])
		self.assertIsNone(result["payment_reconciliation"][0]["diff"])

	def test_zero_covers_missing_payments_and_refunds(self):
		self.report["summary"]["total_covers"] = 0
		self.payments.clear()
		with patch.object(shifts, "read_rows", return_value=[frappe._dict(net_total=-20)]):
			result = shifts.get_shift_close_summary("CLOSE")
		self.assertEqual(result["net_sales"], -20)
		self.assertIsNone(result["avg_spend_per_cover"])
		self.assertIsNone(result["total_variance"])

	def test_restricted_financial_field_fails_closed(self):
		with patch.object(shifts, "read_rows", return_value=[frappe._dict(name="CLOSE")]):
			with self.assertRaises(frappe.PermissionError):
				shifts.get_shift_close_summary("CLOSE")

	def test_native_document_method_reauthorizes_each_reprint(self):
		doc = VunaPOSClosingEntryMixin()
		doc.name = "CLOSE"
		self.assertEqual(doc.get_shift_close_summary()["summary_state"], "finalized")
		frappe.session.user = "other"
		with self.assertRaises(frappe.PermissionError):
			doc.get_shift_close_summary()

	def test_template_dynamic_tenders_currency_and_escaping(self):
		path = (
			Path(shifts.__file__).parents[1]
			/ "vunapos/print_format/shift_summary_slip/shift_summary_slip.json"
		)
		template = SandboxedEnvironment().from_string(json.loads(path.read_text())["html"])
		doc = VunaPOSClosingEntryMixin()
		doc.name = "CLOSE"
		self.profile.vunapos_branch = '<script>alert("x")</script>'
		self.payments.append(
			{"mode_of_payment": "Long <b>tender</b> " * 12, "expected": 0, "counted": 0, "diff": 0}
		)
		for currency in ("USD", "JPY", "KWD"):
			self.profile.currency = currency
			with patch.object(
				shifts,
				"metadata",
				return_value={
					"currency": currency,
					"currency_precision": 3,
					"generated_at": "2026-12-01T16:00:00",
				},
			):
				html = template.render(
					doc=doc,
					_=lambda value: value,
					frappe=SimpleNamespace(
						utils=SimpleNamespace(
							fmt_money=lambda value, currency: f"{currency} {value}",
							get_system_timezone=lambda: "Africa/Nairobi",
						)
					),
				)
			self.assertIn(currency, html)
			self.assertIn("&lt;script&gt;", html)
			self.assertNotIn("<script>", html)
			self.assertIn("&lt;b&gt;tender&lt;/b&gt;", html)
			self.assertIn("Manager signature", html)


class TestClosingEnrichment(TestCase):
	def test_retail_is_unchanged_and_skips_reporting(self):
		result = {"name": "CLOSE", "pos_profile": "Retail"}
		with (
			patch.object(frappe, "get_cached_value", return_value="Retail"),
			patch.object(shifts, "get_shift_close_summary") as summary,
		):
			self.assertEqual(
				pos_closing.enrich_shift_summary(result), {"name": "CLOSE", "pos_profile": "Retail"}
			)
			summary.assert_not_called()

	def test_optional_failure_preserves_completed_result(self):
		with (
			patch.object(frappe, "get_cached_value", return_value="Restaurant"),
			patch.object(shifts, "get_shift_close_summary", side_effect=RuntimeError),
		):
			result = pos_closing.enrich_shift_summary({"name": "CLOSE", "pos_profile": "Restaurant"})
		self.assertEqual(result["name"], "CLOSE")
		self.assertIsNone(result["shift_summary"])
		self.assertEqual(result["shift_summary_status"], "unavailable")

	def test_commit_precedes_enrichment_and_close_failure_does_not_enrich(self):
		events = []
		db = Mock()
		db.commit.side_effect = lambda: events.append("commit")
		with (
			patch.object(frappe, "db", db),
			patch.object(frappe, "request", Mock(get_json=lambda: {})),
			patch.object(closing_api, "close_pos_session", return_value={"name": "CLOSE"}) as close,
			patch.object(
				closing_api,
				"enrich_shift_summary",
				side_effect=lambda value: events.append("enrich") or value,
			) as enrich,
			patch.object(closing_api, "success", side_effect=lambda value: value),
			patch.object(closing_api, "failure", return_value={"ok": False}),
		):
			self.assertEqual(closing_api.close_session()["name"], "CLOSE")
			self.assertEqual(events, ["commit", "enrich"])
			db.rollback.assert_not_called()
			close.side_effect = RuntimeError("failed close")
			self.assertFalse(closing_api.close_session()["ok"])
			db.rollback.assert_called_once()
			self.assertEqual(enrich.call_count, 1)
