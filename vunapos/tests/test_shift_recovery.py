from unittest import TestCase
from unittest.mock import Mock, patch

import frappe

from vunapos.services import checkout_queue_service as queue
from vunapos.services import pos_closing


class TestShiftRecovery(TestCase):
	def test_desk_recovery_visibility_checks_each_required_permission(self):
		from vunapos.vunapos.doctype.vunapos_checkout.vunapos_checkout import VunaPOSCheckout

		for denied in (None, "read", "write", "submit"):
			with self.subTest(denied=denied):
				doc = frappe._dict(
					reference_doctype="Sales Invoice", reference_name="INV-1", status="Failed", tenders=[]
				)
				doc.set_onload = Mock()
				with (
					patch("frappe.get_list", return_value=[frappe._dict(docstatus=0)]),
					patch(
						"frappe.has_permission",
						side_effect=lambda doctype, permission, **kwargs: permission != denied,
					),
				):
					VunaPOSCheckout.onload(doc)
				doc.set_onload.assert_any_call("can_recover_submission", denied is None)

	def test_manager_must_have_invoice_submit_permission(self):
		doc = self.recovery_context()
		doc.check_permission.side_effect = frappe.PermissionError
		with patch("frappe.set_user") as user, patch.object(queue, "_enqueue_submission_job") as enqueue:
			with self.assertRaises(frappe.PermissionError):
				queue.recover_checkout_submission("CHECK-1", "Reviewed")
			user.assert_not_called()
			enqueue.assert_not_called()

	def test_disabled_original_cashier_cannot_be_used_for_recovery(self):
		self.recovery_context()
		with (
			patch(
				"frappe.db.get_value",
				side_effect=[frappe._dict(reference_doctype="Sales Invoice", reference_name="INV-1"), 0],
			),
			patch("frappe.set_user") as user,
		):
			with self.assertRaises(frappe.ValidationError):
				queue.recover_checkout_submission("CHECK-1", "Reviewed")
			user.assert_not_called()

	def test_real_user_switch_restores_request_session_on_success_and_enqueue_failure(self):
		self.recovery_context()
		original = frappe.session.copy()
		original_form = frappe.local.form_dict
		try:
			frappe.session.sid = "qa-manager-session"
			frappe.session.data = frappe._dict(marker="original-session-data")
			frappe.local.form_dict = frappe._dict(marker="original-request")
			request_session = frappe.session.copy()
			request_form = frappe.local.form_dict
			for fail in (False, True):
				with self.subTest(enqueue_failure=fail):

					def enqueue(doc):
						self.assertEqual(frappe.session.user, "cashier@test")
						if fail:
							raise RuntimeError("Queue unavailable")

					with (
						patch.object(queue, "_validate_queue_stock"),
						patch.object(queue, "transition_invoice_queue"),
						patch.object(queue, "_publish_queue_update"),
						patch.object(queue, "_enqueue_submission_job", side_effect=enqueue),
						patch(
							"frappe.db.get_value",
							side_effect=[
								frappe._dict(reference_doctype="Sales Invoice", reference_name="INV-1"),
								1,
							],
						),
					):
						if fail:
							with self.assertRaises(RuntimeError):
								queue.recover_checkout_submission("CHECK-1", "Reviewed")
						else:
							queue.recover_checkout_submission("CHECK-1", "Reviewed")
					self.assertEqual(frappe.session, request_session)
					self.assertIs(frappe.local.form_dict, request_form)
		finally:
			frappe.session.update(original)
			frappe.local.form_dict = original_form

	def test_only_actual_close_enforces_queue_drain(self):
		with (
			patch.object(pos_closing, "require_open_pos_session", return_value=frappe._dict(name="OPEN-1")),
			patch.object(pos_closing, "require_read"),
			patch.object(pos_closing, "lock_shift"),
			patch.object(pos_closing, "_require_checkout_queue_drained") as drain,
			patch("frappe.new_doc", side_effect=RuntimeError("stop before building totals")),
		):
			with self.assertRaises(RuntimeError):
				pos_closing._prepare_closing_entry("POS-1")
			drain.assert_not_called()
			with self.assertRaises(RuntimeError):
				pos_closing._prepare_closing_entry("POS-1", lock=True)
			drain.assert_called_once()

	def test_recovery_requires_desk_permission(self):
		with (
			patch("vunapos.utils.permissions.require_read", side_effect=frappe.PermissionError),
			patch.object(queue, "_enqueue_submission_job") as enqueue,
		):
			with self.assertRaises(frappe.PermissionError):
				queue.recover_checkout_submission("CHECK-1", "Reviewed")
			enqueue.assert_not_called()

	def test_recovery_requires_a_reason(self):
		with (
			patch("vunapos.utils.permissions.require_read"),
			patch.object(queue, "_enqueue_submission_job") as enqueue,
		):
			with self.assertRaises(frappe.ValidationError):
				queue.recover_checkout_submission("CHECK-1", " ")
			enqueue.assert_not_called()

	def test_recovery_cannot_move_invoice_to_new_shift(self):
		self.recovery_context()
		with (
			patch(
				"vunapos.services.profile_service.require_open_pos_session",
				return_value=frappe._dict(name="OPEN-OTHER"),
			),
			patch.object(queue, "_enqueue_submission_job") as enqueue,
		):
			with self.assertRaises(frappe.ValidationError):
				queue.recover_checkout_submission("CHECK-1", "Reviewed")
			enqueue.assert_not_called()

	def test_preview_reports_failure_without_rejecting_overview(self):
		row = frappe._dict(
			name="INV-1", checkout="CHECK-1", queue_status="Failed", queue_error="<b>Missing batch</b>"
		)
		with (
			patch.object(pos_closing, "_prepare_closing_entry") as prepare,
			patch.object(pos_closing, "_closing_summary", return_value={"opening_entry": "OPEN-1"}),
			patch.object(pos_closing.queue_state, "active_rows", return_value=[row]),
			patch("frappe.has_permission", return_value=True),
		):
			result = pos_closing.get_closing_preview("POS-1")
			prepare.assert_called_once_with("POS-1")
			self.assertFalse(result["can_close"])
			self.assertEqual(result["checkout_blockers"][0]["error"], "Missing batch")
			self.assertEqual(result["checkout_blockers"][0]["checkout"], "CHECK-1")

	def test_hidden_invoice_still_blocks_close_without_disclosing_details(self):
		with (
			patch.object(pos_closing, "_prepare_closing_entry"),
			patch.object(pos_closing, "_closing_summary", return_value={"opening_entry": "OPEN-1"}),
			patch.object(pos_closing.queue_state, "active_rows", return_value=[frappe._dict(name="SECRET")]),
			patch("frappe.has_permission", return_value=False),
		):
			result = pos_closing.get_closing_preview("POS-1")
			self.assertFalse(result["can_close"])
			self.assertTrue(result["checkout_blockers_restricted"])
			self.assertEqual(result["checkout_blockers"], [])

	def test_pending_sales_still_prevent_closing(self):
		with patch.object(
			pos_closing.queue_state,
			"active_rows",
			return_value=[frappe._dict(name="INV-1", queue_status="Failed")],
		):
			with self.assertRaises(frappe.ValidationError):
				pos_closing._require_checkout_queue_drained(frappe._dict(name="OPEN-1"))

	def recovery_context(self, status="Requires Review"):
		doc = frappe._dict(
			name="INV-1",
			docstatus=0,
			vunapos_invoice=1,
			vunapos_session_cashier="cashier@test",
			vunapos_opening_entry="OPEN-1",
		)
		doc.check_permission = Mock()
		doc.add_comment = Mock()
		self.enterContext(patch("vunapos.utils.permissions.require_read"))
		self.enterContext(patch("vunapos.utils.permissions.require_write"))
		self.enterContext(
			patch(
				"frappe.db.get_value",
				side_effect=[frappe._dict(reference_doctype="Sales Invoice", reference_name="INV-1"), 1],
			)
		)
		self.enterContext(patch("frappe.get_doc", return_value=doc))
		self.enterContext(
			patch.object(
				queue.queue_state,
				"read",
				return_value=frappe._dict(status=status, attempts=8, last_error="Stock unavailable"),
			)
		)
		self.enterContext(patch.object(queue, "_get_worker_profile", return_value=frappe._dict(name="POS-1")))
		self.enterContext(
			patch(
				"vunapos.services.profile_service.require_open_pos_session",
				return_value=frappe._dict(name="OPEN-1"),
			)
		)
		return doc

	def test_manager_retry_preserves_original_context_and_attempt_history(self):
		doc = self.recovery_context()
		manager = frappe.session.user
		with (
			patch("frappe.set_user") as user,
			patch.object(queue, "_validate_queue_stock") as stock,
			patch.object(queue, "transition_invoice_queue") as transition,
			patch.object(queue, "_enqueue_submission_job") as enqueue,
			patch.object(queue, "_publish_queue_update"),
		):
			result = queue.recover_checkout_submission("CHECK-1", "Corrected stock allocation")
			self.assertEqual(result["status"], "Queued")
			self.assertEqual([call.args[0] for call in user.call_args_list], ["cashier@test", manager])
			stock.assert_called_once_with(doc)
			transition.assert_called_once_with(doc, "Queued")
			enqueue.assert_called_once_with(doc)
			doc.check_permission.assert_called_once_with("submit")
			doc.add_comment.assert_called_once()

	def test_failed_validation_restores_manager_and_does_not_enqueue(self):
		self.recovery_context()
		manager = frappe.session.user
		with (
			patch("frappe.set_user") as user,
			patch.object(
				queue, "_validate_queue_stock", side_effect=frappe.ValidationError("Stock unavailable")
			),
			patch.object(queue, "_enqueue_submission_job") as enqueue,
		):
			with self.assertRaises(frappe.ValidationError):
				queue.recover_checkout_submission("CHECK-1", "Reviewed")
			enqueue.assert_not_called()
			self.assertEqual(user.call_args.args, (manager,))

	def test_duplicate_retry_cannot_requeue_an_active_attempt(self):
		self.recovery_context(status="Queued")
		with patch.object(queue, "_enqueue_submission_job") as enqueue:
			with self.assertRaises(frappe.ValidationError):
				queue.recover_checkout_submission("CHECK-1", "Reviewed")
			enqueue.assert_not_called()
