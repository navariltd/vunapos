"""Stage private files without saving a transaction. Frappe links them on normal save."""

from pathlib import PurePosixPath
from urllib.parse import unquote

import frappe
from frappe import _

from vunapos.services.checkout_field_service import get_global_checkout_fields
from vunapos.services.profile_service import resolve_pos_profile

EXTENSIONS = {".pdf", ".png", ".jpg", ".jpeg", ".webp", ".gif"}


def upload(pos_profile, transaction_doctype, fieldname):
	profile = resolve_pos_profile(pos_profile)
	definition = next(
		(
			field
			for field in get_global_checkout_fields(profile)
			if field["doctype"] == transaction_doctype
			and field["fieldname"] == fieldname
			and field["fieldtype"] in ("Attach", "Attach Image")
		),
		None,
	)
	if not definition:
		frappe.throw(_("This attachment field is not enabled for this POS Profile."), frappe.PermissionError)
	if fieldname not in frappe.get_meta(transaction_doctype).get_permitted_fieldnames(
		permission_type="write"
	):
		frappe.throw(_("You cannot edit this attachment field."), frappe.PermissionError)
	can_create = frappe.has_permission(transaction_doctype, "create")
	can_write = frappe.has_permission(transaction_doctype, "write")
	if not (can_create or can_write):
		frappe.throw(_("You cannot attach files for this transaction."), frappe.PermissionError)
	file = frappe.request.files.get("file")
	if not file:
		frappe.throw(_("Choose a PDF or image."))
	extension = PurePosixPath(file.filename or "").suffix.lower()
	head = file.stream.read(16)
	file.stream.seek(0)
	valid = {
		".pdf": head.startswith(b"%PDF-"),
		".png": head.startswith(b"\x89PNG\r\n\x1a\n"),
		".jpg": head.startswith(b"\xff\xd8\xff"),
		".jpeg": head.startswith(b"\xff\xd8\xff"),
		".gif": head.startswith((b"GIF87a", b"GIF89a")),
		".webp": head.startswith(b"RIFF") and head[8:12] == b"WEBP",
	}
	if (
		extension not in EXTENSIONS
		or not valid.get(extension)
		or (definition["fieldtype"] == "Attach Image" and extension == ".pdf")
	):
		frappe.throw(_("Choose a valid PDF, JPEG, PNG, GIF or WebP file."))
	# Never forward docname, doctype or custom-method arguments. Only File is saved.
	from frappe.handler import upload_file

	previous = frappe.local.form_dict
	try:
		frappe.local.form_dict = frappe._dict(is_private=1)
		file_doc = upload_file()
		return {"name": file_doc.name, "file_url": file_doc.file_url, "file_name": file_doc.file_name}
	finally:
		frappe.local.form_dict = previous


def validate_attachment(doc, fieldname, value, image_only=False):
	if not value:
		return
	if (
		not isinstance(value, str)
		or not value.startswith("/private/files/")
		or any(part == ".." for part in unquote(value).split("/"))
		or any(char in value for char in ("?", "#", "\\"))
	):
		frappe.throw(_("Upload a private file for {0}.").format(fieldname))
	files = frappe.get_all("File", filters={"file_url": value, "is_private": 1}, pluck="name")
	for name in files:
		file = frappe.get_doc("File", name)
		staged = (
			file.owner == frappe.session.user and not file.attached_to_doctype and not file.attached_to_name
		)
		linked = bool(
			doc.name and file.attached_to_doctype == doc.doctype and file.attached_to_name == doc.name
		)
		if not (staged or linked) or not file.has_permission("read"):
			continue
		extension = PurePosixPath(file.file_name or "").suffix.lower()
		if extension in EXTENSIONS and not (image_only and extension == ".pdf"):
			return
	frappe.throw(
		_("This attachment is unavailable or does not belong to this transaction."), frappe.PermissionError
	)
