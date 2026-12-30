from io import BytesIO
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import MagicMock, patch

import frappe

from vunapos.services import checkout_attachment_service as service


class TestCheckoutAttachments(TestCase):
	def test_upload_saves_only_a_private_file_and_strips_parent_document_arguments(self):
		file = SimpleNamespace(filename="LPO.pdf", stream=BytesIO(b"%PDF-1.4 local test"))
		original = frappe._dict(doctype="Sales Order", docname="ORDER", method="danger", is_private=0)
		previous = frappe.local.form_dict
		frappe.local.form_dict = original

		def upload_file():
			self.assertEqual(dict(frappe.form_dict), {"is_private": 1})
			self.assertEqual(file.stream.tell(), 0)
			return frappe._dict(name="FILE", file_url="/private/files/LPO.pdf", file_name="LPO.pdf")

		try:
			with (
				patch.object(service, "resolve_pos_profile", return_value=frappe._dict(name="Till")),
				patch.object(
					service,
					"get_global_checkout_fields",
					return_value=[{"doctype": "Sales Order", "fieldname": "lpo", "fieldtype": "Attach"}],
				),
				patch(
					"frappe.get_meta", return_value=MagicMock(get_permitted_fieldnames=lambda **kw: ["lpo"])
				),
				patch("frappe.has_permission", return_value=True),
				patch.object(frappe, "request", SimpleNamespace(files={"file": file})),
				patch("frappe.handler.upload_file", side_effect=upload_file) as uploader,
				patch("frappe.get_doc") as transaction_loader,
			):
				self.assertEqual(service.upload("Till", "Sales Order", "lpo")["name"], "FILE")
				uploader.assert_called_once()
				transaction_loader.assert_not_called()
			self.assertIs(frappe.local.form_dict, original)
		finally:
			frappe.local.form_dict = previous

	def test_disabled_checkout_attachment_is_denied_before_upload(self):
		with (
			patch.object(service, "resolve_pos_profile", return_value=frappe._dict(name="Till")),
			patch.object(service, "get_global_checkout_fields", return_value=[]),
			patch("frappe.handler.upload_file") as uploader,
			self.assertRaises(frappe.PermissionError),
		):
			service.upload("Till", "Sales Order", "lpo")
		uploader.assert_not_called()

	def test_private_staged_or_same_document_files_only(self):
		doc = frappe._dict(doctype="Sales Order", name="ORDER")
		file = MagicMock(
			owner="cashier", attached_to_doctype=None, attached_to_name=None, file_name="LPO.pdf"
		)
		file.has_permission.return_value = True
		with (
			patch("frappe.get_all", return_value=["FILE"]),
			patch("frappe.get_doc", return_value=file),
			patch.object(frappe, "session", frappe._dict(user="cashier")),
		):
			service.validate_attachment(doc, "lpo", "/private/files/LPO.pdf")
			file.owner = "someone-else"
			with self.assertRaises(frappe.PermissionError):
				service.validate_attachment(doc, "lpo", "/private/files/LPO.pdf")
			file.attached_to_doctype = "Sales Order"
			file.attached_to_name = "ORDER"
			service.validate_attachment(doc, "lpo", "/private/files/LPO.pdf")
			file.attached_to_name = "OTHER"
			with self.assertRaises(frappe.PermissionError):
				service.validate_attachment(doc, "lpo", "/private/files/LPO.pdf")
		file.save.assert_not_called()

	def test_remote_public_and_traversal_urls_are_rejected(self):
		for url in (
			"https://other.test/file.pdf",
			"/files/LPO.pdf",
			"/private/files/%2e%2e/secret.pdf",
			"/private/files/file.pdf?token=secret",
		):
			with self.subTest(url=url), self.assertRaises(frappe.ValidationError):
				service.validate_attachment(frappe._dict(name=None), "lpo", url)
