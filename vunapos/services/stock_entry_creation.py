"""Manual Repack: untracked stock, stock UOM, one output in the till warehouse."""

import math

import frappe
from frappe import _
from frappe.model.workflow import get_workflow_name
from frappe.utils import flt

from vunapos.services.stock_service import profile_context
from vunapos.utils.permissions import require_create, require_read


def context(profile):
	profile = profile_context(profile, "vunapos_allow_stock_entry_creation")
	require_read("Stock Entry")
	require_create("Stock Entry")
	return profile


def fields(doctype, *, layout=False):
	meta = frappe.get_meta(doctype)
	parent = "Stock Entry" if meta.istable else None
	read = set(meta.get_permitted_fieldnames(parenttype=parent, permission_type="read"))
	# Table fields are excluded from get_permitted_fieldnames (not scalar columns).
	if layout and not parent:
		table = meta.get_field("items")
		if (
			table
			and table.fieldtype == "Table"
			and table.permlevel in meta.get_permlevel_access(permission_type="read")
		):
			read.add("items")
	write = set(meta.get_permitted_fieldnames(parenttype=parent, permission_type="write"))
	standard = {"item_code", "qty"} if parent else {"remarks", "stock_entry_type"}
	result = []
	hidden = [False] * 3
	section = ""
	tab = tab_id = section_id = ""
	column = 0
	for f in meta.fields:
		if f.fieldtype in ("Tab Break", "Section Break", "Column Break"):
			level = ("Tab Break", "Section Break", "Column Break").index(f.fieldtype)
			hidden[level:] = [bool(f.hidden or f.depends_on)] + [False] * (2 - level)
			if level == 0:
				tab, tab_id = _(f.label or ""), f.fieldname
			if level < 2:
				section = _(f.label or "") if level == 1 else ""
				section_id = f.fieldname
				column = 0
			else:
				column += 1
			continue
		custom = (
			f.get("is_custom_field")
			and f.fieldname.startswith("custom_")
			and f.fieldtype
			in {"Data", "Small Text", "Text", "Select", "Check", "Float", "Int", "Date", "Link"}
		)
		display = layout and (f.fieldname in ({"s_warehouse", "t_warehouse"} if parent else {"items"}))
		if not (display or f.fieldname in standard or custom):
			continue
		if (
			any(hidden)
			or f.fieldname not in read
			or (not display and f.permlevel and f.fieldname not in write)
			or f.hidden
			or (not display and f.read_only)
			or f.depends_on
			or (not display and f.read_only_depends_on)
			or f.fetch_from
			or f.is_virtual
			or f.options == "Password"
		):
			continue
		result.append(
			dict(
				name=f.fieldname,
				label=_(f.label or f.fieldname),
				type=f.fieldtype,
				options=f.options or "",
				required=bool(f.reqd),
				tab=tab,
				tab_id=tab_id,
				section=section,
				section_id=section_id,
				column=column,
				in_list_view=bool(f.in_list_view),
				columns=f.columns or 0,
			)
		)
	return result


def form(pos_profile):
	profile = context(pos_profile)
	return dict(
		warehouse=profile.warehouse,
		types=frappe.get_list(
			"Stock Entry Type", filters={"purpose": "Repack"}, pluck="name", limit_page_length=0
		),
		header=fields("Stock Entry", layout=True),
		row=fields("Stock Entry Detail", layout=True),
	)


def checked(data, schema):
	allowed = {f["name"]: f for f in schema}
	if not isinstance(data, dict) or data.keys() - allowed.keys():
		frappe.throw(_("Unsupported stock entry field."))
	for key, value in data.items():
		if not isinstance(value, (str, int, float)):
			frappe.throw(_("Invalid stock entry value."))
		field = allowed[key]
		if value and field["type"] == "Link":
			require_read(field["options"], value)
		if value and field["type"] == "Select" and value not in field["options"].splitlines():
			frappe.throw(_("Choose a listed option for {0}.").format(field["label"]))
	return data


def result(doc):
	return dict(
		name=doc.name,
		modified=str(doc.modified),
		docstatus=int(doc.docstatus),
		can_submit=not doc.docstatus
		and not get_workflow_name("Stock Entry")
		and doc.has_permission("submit"),
	)


def create(pos_profile, stock_entry_type, values, inputs, output):
	profile = context(pos_profile)
	header = checked({**values, "stock_entry_type": stock_entry_type}, fields("Stock Entry"))
	if frappe.db.get_value("Stock Entry Type", stock_entry_type, "purpose") != "Repack":
		frappe.throw(_("Choose a Repack stock entry type."))
	if not inputs or len(inputs) > 100:
		frappe.throw(_("Choose between one and 100 input rows."))
	doc = frappe.new_doc("Stock Entry")
	doc.update(header)
	doc.company = profile.company
	doc.purpose = "Repack"
	doc.vunapos_created_in_pos = 1
	schema = fields("Stock Entry Detail")
	seen = set()
	for finished, data in [(False, i) for i in inputs] + [(True, output)]:
		row = checked(data, schema)
		code = row.get("item_code")
		if not code or code in seen:
			frappe.throw(_("Choose a different stock item for each row."))
		seen.add(code)
		item = frappe.get_doc("Item", code)
		if (
			item.disabled
			or not item.is_stock_item
			or item.has_variants
			or item.has_batch_no
			or item.has_serial_no
		):
			frappe.throw(_("Choose an enabled stock item without batch or serial tracking."))
		qty = flt(row.get("qty"))
		if not math.isfinite(qty) or qty <= 0:
			frappe.throw(_("Enter a positive quantity for each item."))
		doc.append(
			"items",
			{
				**row,
				"qty": qty,
				"uom": item.stock_uom,
				"stock_uom": item.stock_uom,
				"conversion_factor": 1,
				"is_finished_item": int(finished),
				"t_warehouse" if finished else "s_warehouse": profile.warehouse,
			},
		)
	doc.insert()
	return result(doc)


def submit(pos_profile, name, modified):
	profile = context(pos_profile)
	doc = frappe.get_doc("Stock Entry", name, for_update=True)
	doc.check_permission("read")
	doc.check_permission("submit")
	if (
		not doc.vunapos_created_in_pos
		or doc.owner != frappe.session.user
		or doc.purpose != "Repack"
		or doc.company != profile.company
		or not doc.items
		or any(
			wh != profile.warehouse for row in doc.items for wh in (row.s_warehouse, row.t_warehouse) if wh
		)
	):
		frappe.throw(_("This is not your POS repack for this warehouse."), frappe.PermissionError)
	if doc.docstatus == 1:
		return result(doc)
	if doc.docstatus or str(doc.modified) != modified or get_workflow_name("Stock Entry"):
		frappe.throw(_("This draft changed or requires a workflow. Review it in Desk."))
	doc.submit()
	return result(doc)
