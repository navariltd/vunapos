from contextlib import ExitStack
from unittest import TestCase
from unittest.mock import MagicMock, patch

import frappe

from vunapos.services import invoice_service as service


class TestClearSavedDraft(TestCase):
	def setUp(self):
		stack = self.enterContext(ExitStack())
		stack.enter_context(
			patch.object(service.frappe, "session", new=frappe._dict(user="cashier@example.com"))
		)
		self.doc = MagicMock(doctype="Sales Invoice", name="DRAFT-1")
		self.doc.doctype = "Sales Invoice"
		self.doc.name = "DRAFT-1"
		self.doc.docstatus = 0
		self.fields = {"items": ["item"], "pos_profile": "Till"}
		self.doc.get.side_effect = self.fields.get
		self.doc.set.side_effect = self.fields.__setitem__
		self.profile = frappe._dict(name="Till", vunapos_require_manager_pin_item_removal=0)
		self.db = stack.enter_context(patch.object(service.frappe, "db", new=MagicMock()))
		self.db.exists.return_value = False
		self.load = stack.enter_context(patch.object(service, "_load_draft_invoice", return_value=self.doc))
		stack.enter_context(patch.object(service, "resolve_pos_profile", return_value=self.profile))
		self.workflow = stack.enter_context(patch.object(service, "assert_pos_workflow_editable"))
		self.delete = stack.enter_context(patch.object(service.frappe, "delete_doc"))
		self.static_links = stack.enter_context(patch.object(service, "check_if_doc_is_linked"))
		self.dynamic_links = stack.enter_context(patch.object(service, "check_if_doc_is_dynamically_linked"))
		self.pin = stack.enter_context(patch.object(service, "consume_pin_token"))
		self.rollback = stack.enter_context(patch.object(service, "rollback_savepoint"))
		stack.enter_context(patch.object(service, "_has_field", return_value=True))
		stack.enter_context(
			patch.object(service, "invoice_to_dict", return_value={"items": [], "totals": {"grand_total": 0}})
		)

	def test_deletes_with_normal_frappe_checks_and_never_saves_an_empty_draft(self):
		result = service.clear_invoice("Sales Invoice", "DRAFT-1")
		self.load.assert_called_once_with("Sales Invoice", "DRAFT-1", allow_sales_order=True, for_update=True)
		self.doc.check_permission.assert_called_once_with("delete")
		self.delete.assert_called_once_with("Sales Invoice", "DRAFT-1", ignore_permissions=False)
		self.doc.save.assert_not_called()
		self.assertTrue(result["deleted"])
		self.assertEqual(result["items"], [])
		self.rollback.assert_not_called()

	def test_delete_permission_failure_keeps_the_draft(self):
		self.doc.check_permission.side_effect = frappe.PermissionError
		with self.assertRaises(frappe.PermissionError):
			service.clear_invoice("Sales Invoice", "DRAFT-1")
		self.delete.assert_not_called()
		self.doc.set.assert_not_called()
		self.rollback.assert_called_once()

	def _own_pos_draft(self):
		self.fields.update({"vunapos_invoice": 1, "owner": frappe.session.user})

	def test_own_pos_draft_does_not_require_general_delete_permission(self):
		self._own_pos_draft()
		self.doc.check_permission.side_effect = frappe.PermissionError
		self.assertTrue(service.clear_invoice("Sales Invoice", "DRAFT-1")["deleted"])
		self.doc.check_permission.assert_not_called()
		self.delete.assert_called_once_with("Sales Invoice", "DRAFT-1", ignore_permissions=True)
		self.static_links.assert_called_once_with(self.doc)
		self.dynamic_links.assert_called_once_with(self.doc)

	def test_static_and_dynamic_links_block_scoped_cleanup_before_delete_hooks(self):
		self._own_pos_draft()
		for check in (self.static_links, self.dynamic_links):
			with self.subTest(check=check):
				check.side_effect = frappe.LinkExistsError
				with self.assertRaises(frappe.LinkExistsError):
					service.clear_invoice("Sales Invoice", "DRAFT-1")
				check.side_effect = None
		self.delete.assert_not_called()
		self.doc.set.assert_not_called()

	def test_scoped_cleanup_does_not_bypass_read_write_access(self):
		self._own_pos_draft()
		self.load.side_effect = frappe.PermissionError
		with self.assertRaises(frappe.PermissionError):
			service.clear_invoice("Sales Invoice", "DRAFT-1")
		self.delete.assert_not_called()

	def test_cleanup_exemption_is_limited_to_own_unlinked_pos_sale_invoices(self):
		cases = [
			{"owner": "another-cashier@example.com"},
			{"vunapos_session_cashier": "another-cashier@example.com"},
			{"vunapos_invoice": 0},
			{"pos_profile": "Another Till"},
			{"is_return": 1},
			{"vunapos_restaurant_session": "SESSION-1"},
		]
		for changes in cases:
			with self.subTest(changes=changes):
				self.fields = {"items": ["item"], "pos_profile": "Till"}
				self._own_pos_draft()
				self.fields.update(changes)
				self.doc.get.side_effect = self.fields.get
				self.doc.check_permission.side_effect = frappe.PermissionError
				with self.assertRaises(frappe.PermissionError):
					service.clear_invoice("Sales Invoice", "DRAFT-1")
		self.delete.assert_not_called()

	def test_sales_order_still_requires_normal_delete_permission(self):
		self._own_pos_draft()
		self.doc.doctype = "Sales Order"
		self.doc.check_permission.side_effect = frappe.PermissionError
		with self.assertRaises(frappe.PermissionError):
			service.clear_invoice("Sales Order", "DRAFT-1")
		self.delete.assert_not_called()

	def test_workflow_restrictions_are_not_bypassed(self):
		self._own_pos_draft()
		self.workflow.side_effect = frappe.PermissionError
		with self.assertRaises(frappe.PermissionError):
			service.clear_invoice("Sales Invoice", "DRAFT-1")
		self.delete.assert_not_called()

	def test_payment_activity_blocks_deletion(self):
		self._own_pos_draft()
		for found_at in range(3):
			with self.subTest(found_at=found_at):
				self.db.exists.side_effect = [False] * found_at + [True]
				with self.assertRaises(frappe.ValidationError) as error:
					service.clear_invoice("Sales Invoice", "DRAFT-1")
				self.assertEqual(error.exception.vuna_error_code, "DRAFT_HAS_PAYMENT")
		self.delete.assert_not_called()
		self.doc.set.assert_not_called()

	def test_failed_delete_hooks_or_link_checks_roll_back(self):
		self._own_pos_draft()
		self.delete.side_effect = frappe.LinkExistsError
		with self.assertRaises(frappe.LinkExistsError):
			service.clear_invoice("Sales Invoice", "DRAFT-1")
		self.rollback.assert_called_once_with("vunapos_clear_invoice")
		self.doc.set.assert_not_called()

	def test_manager_approval_is_preserved(self):
		self.profile["vunapos_require_manager_pin_item_removal"] = 1
		service.clear_invoice("Sales Invoice", "DRAFT-1", "approval")
		self.pin.assert_called_once_with("approval", self.profile, "manager")

	def test_empty_legacy_draft_is_also_deleted(self):
		self.fields["items"] = []
		self.profile["vunapos_require_manager_pin_item_removal"] = 1
		self.assertTrue(service.clear_invoice("Sales Invoice", "DRAFT-1")["deleted"])
		self.delete.assert_called_once()
		self.pin.assert_not_called()
