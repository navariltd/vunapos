"""Project Address metadata into POS controls; never accept arbitrary document fields."""

import frappe
from frappe import _
from frappe.utils import cint

CONTROLS = {"Data", "Select", "Link", "Check", "Int", "Float", "Small Text", "Text", "Time", "Duration"}
BREAKS = {"Tab Break", "Section Break", "Column Break"}
RESERVED = {"disabled", "is_your_company_address", "links"}


def fields_for(doc, creating):
	meta = doc.meta
	read = set(meta.get_permitted_fieldnames(permission_type="read"))
	write = set(meta.get_permitted_fieldnames(permission_type="write"))
	if creating:
		# Create permission permits initial values at level zero, not higher-level writes.
		write.update(f.fieldname for f in meta.fields if not f.permlevel)
	fields = []
	hidden = [False, False, False]
	for f in meta.fields:
		kind = f.fieldtype
		if kind in BREAKS:
			level = ["Tab Break", "Section Break", "Column Break"].index(kind)
			hidden[level:] = [bool(f.hidden or f.depends_on)] + [False] * (2 - level)
			if not any(hidden):
				fields.append({"type": kind, "name": f.fieldname, "label": _(f.label or "")})
			continue
		if (
			f.fieldname == "vuna_use_device_location"
			and kind == "Button"
			and not any(hidden)
			and not f.hidden
			and not f.depends_on
			and not f.permlevel
		):
			fields.append(
				{"type": "Device location", "name": f.fieldname, "label": _(f.label), "readonly": True}
			)
			continue
		if (
			any(hidden)
			or f.hidden
			or f.depends_on
			or f.is_virtual
			or f.fieldname in RESERVED
			or f.fieldname not in read
			or kind not in CONTROLS
			or (kind == "Data" and f.options == "Password")
		):
			continue
		fields.append(
			{
				"type": kind,
				"name": f.fieldname,
				"label": _(f.label or f.fieldname),
				"required": bool(f.reqd),
				"options": f.options or "",
				"readonly": bool(
					f.read_only
					or f.read_only_depends_on
					or f.fetch_from
					or f.fieldname not in write
					or (f.set_only_once and not creating and doc.get(f.fieldname))
				),
			}
		)
	editable = {f["name"] for f in fields if not f.get("readonly")}
	if not {"vuna_latitude", "vuna_longitude"} <= editable:
		fields = [f for f in fields if f["type"] != "Device location"]
	return fields


def apply_values(doc, values):
	allowed = {
		f["name"]: f for f in fields_for(doc, doc.is_new()) if f["type"] not in BREAKS and not f["readonly"]
	}
	for key, value in values.items():
		if key not in allowed or not isinstance(value, (str, int, float, type(None))):
			frappe.throw(_("This field cannot be set from POS: {0}").format(key), frappe.PermissionError)
		f = allowed[key]
		value = value.strip() if isinstance(value, str) else value
		if f["type"] == "Link" and value and value != doc.get(key):
			# Only values the user may select, just like the Link picker.
			from frappe.desk.search import search_link

			if not any(
				r["value"] == value
				for r in search_link(
					f["options"],
					value,
					filters={"name": value},
					reference_doctype="Address",
					link_fieldname=key,
				)
			):
				frappe.throw(_("Choose a permitted value for {0}.").format(f["label"]))
		doc.set(key, cint(value) if f["type"] == "Check" else value)

	for child, target, parents in [
		("vuna_territory", "Territory", []),
		("vuna_county", "County", [("vuna_territory", "territory")]),
		("vuna_constituency", "Constituency", [("vuna_county", "county")]),
		("vuna_town", "Town", [("vuna_constituency", "constituency"), ("vuna_county", "county")]),
	]:
		if not doc.get(child) or not ({child, *(p for p, _ in parents)} & values.keys()):
			continue
		filters = {
			"name": doc.get(child),
			**({"is_group": 0} if child == "vuna_territory" else {"disabled": 0}),
		}
		for parent, link in parents:
			if doc.get(parent):
				filters[link] = doc.get(parent)
				break
		if not frappe.db.exists(target, filters):
			frappe.throw(_("Choose a valid {0} for this address.").format(_(target)))
