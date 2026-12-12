"""Profile-scoped manual stock entries; linked production and subcontracting stay in Desk."""

import math

import frappe
from frappe import _
from frappe.model.workflow import get_workflow_name
from frappe.utils import flt

from vunapos.services.item_group_service import profile_item_groups
from vunapos.services.stock_service import (
	profile_context,
	warehouse_valuation_rates,
)
from vunapos.utils.permissions import require_create, require_read

LAYOUTS = {
	"Material Issue": "issue",
	"Material Receipt": "receipt",
	"Material Transfer": "transfer",
	"Repack": "conversion",
	"Manufacture": "conversion",
}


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
	types = frappe.get_list(
		"Stock Entry Type", fields=["name", "purpose", "add_to_transit"], order_by="name", limit_page_length=0
	)
	return dict(
		warehouse=profile.warehouse,
		types=[t.name for t in types if t.purpose == "Repack"],
		choices=[
			dict(name=t.name, purpose=t.purpose, layout=None if t.add_to_transit else LAYOUTS.get(t.purpose))
			for t in types
		],
		currency=frappe.get_cached_value("Company", profile.company, "default_currency"),
		warehouses=frappe.get_list(
			"Warehouse",
			filters={"company": profile.company, "disabled": 0, "is_group": 0},
			pluck="name",
			order_by="name",
			limit_page_length=0,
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


def search_items(pos_profile, warehouse, query):
	profile = context(pos_profile)
	check_warehouses(profile, {profile.warehouse, warehouse})
	filters = [
		["Item", field, "=", value]
		for field, value in dict(
			disabled=0, is_stock_item=1, has_variants=0, has_batch_no=0, has_serial_no=0
		).items()
	]
	groups = profile_item_groups(profile)
	if groups is not None:
		filters.append(["Item", "item_group", "in", sorted(groups) or [""]])
	columns = ["name", "item_name", "item_group", "stock_uom"]
	query = (query or "").strip()[:140]
	# Resolve an exact barcode first. This editor operates in stock UOM only.
	match = (
		frappe.get_list(
			"Item",
			filters=[
				["Item Barcode", "barcode", "=", query],
				*filters,
			],
			fields=columns,
			limit_page_length=1,
		)
		if query
		else []
	)
	if match:
		uom = frappe.db.get_value("Item Barcode", {"parent": match[0].name, "barcode": query}, "uom")
		if uom and uom != match[0].stock_uom:
			frappe.throw(
				_("This barcode uses a different unit. Search the item and enter its stock quantity.")
			)
	items = match or frappe.get_list(
		"Item",
		filters=filters,
		or_filters={key: ["like", f"%{query}%"] for key in ("name", "item_name")},
		fields=columns,
		order_by="name",
		limit_page_length=20,
	)
	rates = warehouse_valuation_rates(warehouse, [i.name for i in items])
	for item in items:
		item.rate = rates.get(item.name)
	return items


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
	if frappe.db.get_value("Stock Entry Type", stock_entry_type, "purpose") != "Repack":
		frappe.throw(_("Choose a Repack stock entry type."))
	return create_entry(
		pos_profile, stock_entry_type, profile.warehouse, profile.warehouse, inputs, [output], values
	)


def check_warehouses(profile, warehouses):
	if profile.warehouse not in warehouses:
		frappe.throw(_("At least one side must use the till warehouse."))
	for name in warehouses:
		if name:
			require_read("Warehouse", name)
			wh = frappe.get_doc("Warehouse", name)
			if wh.company != profile.company or wh.disabled or wh.is_group:
				frappe.throw(_("Choose an enabled warehouse in this company."))


def create_entry(pos_profile, stock_entry_type, source, target, inputs, outputs, values):
	profile = context(pos_profile)
	header = checked({**values, "stock_entry_type": stock_entry_type}, fields("Stock Entry"))
	entry_type = frappe.get_doc("Stock Entry Type", stock_entry_type)
	purpose = entry_type.purpose
	layout = None if entry_type.add_to_transit else LAYOUTS.get(purpose)
	if not layout:
		frappe.throw(_("Create this type of stock entry in Desk."))
	if bool(source) != (layout != "receipt") or bool(target) != (layout != "issue"):
		frappe.throw(_("Select the warehouses required by this purpose."))
	check_warehouses(profile, {source, target})
	if layout == "transfer" and source == target:
		frappe.throw(_("Choose two different warehouses for a transfer."))
	if not inputs or len(inputs) + len(outputs) > 101 or bool(outputs) != (layout == "conversion"):
		frappe.throw(_("Choose items for each required table (maximum 101 rows)."))
	if purpose == "Manufacture" and len(outputs) != 1:
		frappe.throw(_("Choose one finished item for Manufacture."))
	doc = frappe.new_doc("Stock Entry")
	doc.update(header)
	doc.company = profile.company
	doc.purpose = purpose
	doc.from_warehouse = source
	doc.to_warehouse = target
	doc.vunapos_created_in_pos = 1
	schema = fields("Stock Entry Detail")
	seen = set()
	groups = profile_item_groups(profile)
	for finished, data in [(False, i) for i in inputs] + [(True, o) for o in outputs]:
		manual = layout == "receipt" or (purpose == "Repack" and finished and len(outputs) > 1)
		data = dict(data)
		rate = data.pop("manual_rate", None) if manual else None
		if rate is not None:
			rate = float(rate)
			if not math.isfinite(rate) or rate <= 0:
				frappe.throw(_("Enter a positive valuation rate."))
			meta = frappe.get_meta("Stock Entry Detail")
			if (
				"basic_rate"
				not in meta.get_permitted_fieldnames(parenttype="Stock Entry", permission_type="write")
				or meta.get_field("basic_rate").read_only
			):
				frappe.throw(_("You cannot set the valuation rate."), frappe.PermissionError)
		elif manual and finished:
			frappe.throw(
				_("Enter a valuation rate for each finished item when repacking into multiple outputs.")
			)
		row = checked(data, schema)
		code = row.get("item_code")
		if not code or code in seen:
			frappe.throw(_("Choose a different stock item for each row."))
		seen.add(code)
		item = frappe.get_doc("Item", code)
		if groups is not None and item.item_group not in groups:
			frappe.throw(_("Item {0} is outside the Item Groups for this POS Profile.").format(code))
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
				**({"basic_rate": rate, "set_basic_rate_manually": 1} if rate is not None else {}),
				"s_warehouse": source if not finished else None,
				"t_warehouse": target if finished or layout in ("transfer", "receipt") else None,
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
		or doc.purpose not in LAYOUTS
		or doc.company != profile.company
		or not doc.items
		or (
			any(profile.warehouse not in (row.s_warehouse, row.t_warehouse) for row in doc.items)
			and doc.purpose not in ("Manufacture", "Repack")
		)
	):
		frappe.throw(_("This is not your POS stock entry for this warehouse."), frappe.PermissionError)
	check_warehouses(profile, {wh for row in doc.items for wh in (row.s_warehouse, row.t_warehouse) if wh})
	if doc.docstatus == 1:
		return result(doc)
	groups = profile_item_groups(profile)
	if groups is not None and any(
		frappe.get_cached_value("Item", row.item_code, "item_group") not in groups for row in doc.items
	):
		frappe.throw(_("This entry contains items outside the Item Groups for this POS Profile."))
	if doc.docstatus or str(doc.modified) != modified or get_workflow_name("Stock Entry"):
		frappe.throw(_("This draft changed or requires a workflow. Review it in Desk."))
	doc.submit()
	return result(doc)
