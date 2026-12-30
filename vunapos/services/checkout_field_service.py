import frappe
from frappe import _
from frappe.utils import cstr

SUPPORTED_TRANSACTION_DOCTYPES = {"Sales Invoice", "POS Invoice", "Sales Order"}
DISALLOWED_FIELD_TYPES = {"Section Break", "Column Break", "Tab Break", "HTML", "Button"}


def shipping_address_requirements(profile=None):
	"""Expose address requirements without coupling them to selector visibility."""
	configured = get_global_checkout_fields(profile)
	result = {}
	for doctype in sorted(SUPPORTED_TRANSACTION_DOCTYPES):
		meta = frappe.get_meta(doctype)
		result[doctype] = any(
			bool(meta.get_field(name) and meta.get_field(name).reqd)
			for name in ("shipping_address_name", "shipping_address")
		) or any(
			row["doctype"] == doctype
			and row["fieldname"] in ("shipping_address_name", "shipping_address")
			and row["required"]
			for row in configured
		)
	return result


def _field_definition(row, doctype, fieldname, required=None, label=None):
	meta = frappe.get_meta(doctype)
	field = meta.get_field(fieldname)
	if not field or field.fieldtype in DISALLOWED_FIELD_TYPES or field.read_only:
		return None
	return {
		"doctype": doctype,
		"fieldname": fieldname,
		"label": label or row.get("label") or field.label or fieldname,
		"fieldtype": field.fieldtype,
		"options": field.options,
		"required": bool(row.get("required") if required is None else required),
		"placeholder": row.get("placeholder"),
		"help_text": row.get("help_text") or field.description,
		"order": int(row.get("order") or 0),
	}


def get_global_checkout_fields(profile=None):
	"""Return global defaults merged with independent POS Profile fields."""
	settings = frappe.get_single("POS Settings")
	result = []
	# Existing sites can have this newly added child-table field stored as NULL
	# until someone opens and saves POS Settings. Treat that exactly like no
	# configured fields so bootstrap remains available.
	seen_global = set()
	for row in settings.get("vunapos_checkout_fields") or []:
		if not row.get("enabled"):
			continue
		doctype = row.get("target_doctype")
		fieldname = (row.get("fieldname") or "").strip()
		if doctype not in SUPPORTED_TRANSACTION_DOCTYPES or not fieldname:
			continue
		key = (doctype, fieldname)
		if key in seen_global:
			continue
		seen_global.add(key)
		meta = frappe.get_meta(doctype)
		field = meta.get_field(fieldname)
		if not field or field.fieldtype in DISALLOWED_FIELD_TYPES or field.read_only:
			continue
		definition = _field_definition(row, doctype, fieldname)
		if definition:
			result.append(definition)
	if profile:
		overrides = {
			(row.get("target_doctype"), (row.get("fieldname") or "").strip()): row
			for row in profile.get("vunapos_checkout_fields") or []
		}
		for index, definition in enumerate(result):
			row = overrides.get((definition["doctype"], definition["fieldname"]))
			if not row:
				continue
			if not row.get("enabled"):
				result[index] = None
				continue
			result[index] = {
				**definition,
				"label": row.get("label") or definition["label"],
				"required": bool(row.get("required")),
				"order": int(row.get("order") or definition["order"] or 0),
			}
		registered = {(definition["doctype"], definition["fieldname"]) for definition in result if definition}
		for key, row in overrides.items():
			if key in registered or not row.get("enabled"):
				continue
			doctype, fieldname = key
			if doctype not in SUPPORTED_TRANSACTION_DOCTYPES or not fieldname:
				continue
			definition = _field_definition(row, doctype, fieldname)
			if definition:
				result.append(definition)
		result = [definition for definition in result if definition]
	return sorted(result, key=lambda value: (value["doctype"], value["order"], value["label"]))


def validate_global_checkout_fields(doc, method=None):
	if doc.doctype == "POS Profile":
		# A transaction type may have only one workflow configuration row.  Keeping
		# duplicate rows (even when one is disabled) makes the profile ambiguous
		# when the workflow metadata is evaluated.
		seen_workflow_doctypes = set()
		for row in doc.get("vunapos_workflow_configuration") or []:
			doctype = (row.get("transaction_doctype") or "").strip()
			if not doctype:
				continue
			if doctype in seen_workflow_doctypes:
				frappe.throw(
					_(
						"Transaction DocType {0} can only be configured once in Workflow Configuration."
					).format(doctype)
				)
			seen_workflow_doctypes.add(doctype)

	seen_checkout_fields = set()
	for row in doc.get("vunapos_checkout_fields") or []:
		doctype = row.get("target_doctype")
		fieldname = (row.get("fieldname") or "").strip()
		key = (doctype, fieldname)
		if key in seen_checkout_fields:
			frappe.throw(
				_("Checkout field {0} on {1} can only be configured once.").format(
					fieldname or _("(unnamed)"), doctype or _("(unknown DocType)")
				)
			)
		seen_checkout_fields.add(key)
		if not row.get("enabled"):
			continue
		if doctype not in SUPPORTED_TRANSACTION_DOCTYPES:
			frappe.throw(_("Checkout fields support Sales Invoice, POS Invoice, and Sales Order only."))
		field = frappe.get_meta(doctype).get_field(fieldname) if fieldname else None
		if not field:
			frappe.throw(_("Field {0} does not exist on {1}.").format(fieldname, doctype))
		if field.read_only or field.fieldtype in DISALLOWED_FIELD_TYPES:
			frappe.throw(_("Field {0} cannot be edited from VunaPOS.").format(fieldname))


def apply_checkout_field_values(doc, values=None, profile=None):
	"""Apply whitelisted POS checkout values to a transaction document."""
	if isinstance(values, str):
		values = frappe.parse_json(values or "{}")
	if not values:
		values = {}
	if not isinstance(values, dict):
		frappe.throw(_("Checkout fields must be provided as an object."))
	definitions = {
		(row["doctype"], row["fieldname"]): row
		for row in get_global_checkout_fields(profile)
		if row["doctype"] == doc.doctype
	}
	unknown = sorted(set(values) - {fieldname for _, fieldname in definitions})
	if unknown:
		frappe.throw(_("Unsupported VunaPOS checkout field: {0}").format(", ".join(unknown)))
	for fieldname, value in values.items():
		definition = definitions[(doc.doctype, fieldname)]
		field = frappe.get_meta(doc.doctype).get_field(fieldname)
		if field.fieldtype in ("Data", "Small Text", "Long Text"):
			value = cstr(value).strip()
		if field.fieldtype in ("Attach", "Attach Image"):
			from vunapos.services.checkout_attachment_service import validate_attachment

			validate_attachment(doc, fieldname, value, image_only=field.fieldtype == "Attach Image")
		if definition["required"] and value in (None, ""):
			frappe.throw(_("{0} is required before checkout.").format(definition["label"]))
		doc.set(fieldname, value)
	for definition in definitions.values():
		if definition["required"] and not doc.get(definition["fieldname"]):
			frappe.throw(_("{0} is required before checkout.").format(definition["label"]))
	return doc
