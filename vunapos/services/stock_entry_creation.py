"""Profile-scoped manual stock entries; linked production and subcontracting stay in Desk."""

import math

import frappe
from erpnext.stock.doctype.serial_and_batch_bundle.serial_and_batch_bundle import (
	add_serial_batch_ledgers,
	is_serial_batch_no_exists,
)
from frappe import _
from frappe.model.workflow import (
	apply_workflow,
	get_transitions,
	get_workflow,
	get_workflow_name,
	has_approval_access,
)
from frappe.utils import cint, flt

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


def _read_context(profile):
	profile = profile_context(profile, "vunapos_allow_stock_entry_creation")
	require_read("Stock Entry")
	return profile


def context(profile):
	profile = _read_context(profile)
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


def _editor_context(pos_profile, name):
	if not name:
		return context(pos_profile)
	profile = _read_context(pos_profile)
	_editable_doc(profile, name)
	return profile


def form(pos_profile, name=None):
	profile = _editor_context(pos_profile, name)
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


def search_items(pos_profile, warehouse, query, name=None, start=0, page_length=20):
	profile = _editor_context(pos_profile, name)
	check_warehouses(profile, {profile.warehouse, warehouse})
	filters = [
		["Item", field, "=", value]
		for field, value in dict(disabled=0, is_stock_item=1, has_variants=0).items()
	]
	groups = profile_item_groups(profile)
	if groups is not None:
		filters.append(["Item", "item_group", "in", sorted(groups) or [""]])
	columns = ["name", "item_name", "item_group", "image", "stock_uom", "has_batch_no", "has_serial_no"]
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
	if match and cint(start) > 0:
		return []
	items = match or frappe.get_list(
		"Item",
		filters=filters,
		or_filters={key: ["like", f"%{query}%"] for key in ("name", "item_name")},
		fields=columns,
		order_by="name",
		limit_start=max(0, cint(start)),
		limit_page_length=min(60, max(1, cint(page_length))),
	)
	rates = warehouse_valuation_rates(warehouse, [i.name for i in items])
	balances = (
		{
			row.item_code: row.actual_qty
			for row in frappe.get_all(
				"Bin",
				filters={"warehouse": warehouse, "item_code": ["in", [i.name for i in items]]},
				fields=["item_code", "actual_qty"],
			)
		}
		if items
		else {}
	)
	units = {}
	if items:
		for unit in frappe.get_all(
			"UOM Conversion Detail",
			filters={
				"parenttype": "Item",
				"parent": ["in", [i.name for i in items]],
				"conversion_factor": [">", 0],
			},
			fields=["parent", "uom", "conversion_factor"],
			order_by="idx",
		):
			units.setdefault(unit.parent, {})[unit.uom] = unit.conversion_factor
	for item in items:
		item.rate = rates.get(item.name)
		item.actual_qty = balances.get(item.name, 0)
		item.uoms = [
			{"uom": key, "conversion_factor": value}
			for key, value in {**units.get(item.name, {}), item.stock_uom: 1}.items()
		]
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


def create_entry(
	pos_profile, stock_entry_type, source, target, inputs, outputs, values, *, name=None, modified=None
):
	profile = _read_context(pos_profile) if name else context(pos_profile)
	doc = _editable_doc(profile, name, lock=True) if name else frappe.new_doc("Stock Entry")
	if name and (str(doc.modified) != modified or doc.stock_entry_type != stock_entry_type):
		frappe.throw(_("The draft changed. Reopen it before saving edits."))
	if name and doc.get("vuna_return_request"):
		groups = profile_item_groups(profile)
		for row in doc.items:
			require_read("Item", row.item_code)
			if (
				groups is not None
				and frappe.get_cached_value("Item", row.item_code, "item_group") not in groups
			):
				frappe.throw(_("This entry contains items outside the Item Groups for this POS Profile."))
		return _save_return_transfer(doc, source, target, inputs, outputs, values)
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
	doc.update(header)
	doc.company = profile.company
	doc.purpose = purpose
	# Repack inputs are source-only and outputs are target-only. ERPNext copies
	# changed header defaults onto saved rows, so keep these warehouses on the rows.
	doc.from_warehouse = None if purpose == "Repack" else source
	doc.to_warehouse = None if purpose == "Repack" else target
	if purpose == "Repack":
		# A cashier with one permitted warehouse gets it as the default for
		# every Warehouse link. Keep these deliberately empty at insert time.
		doc.dont_update_if_missing.extend(("from_warehouse", "to_warehouse"))
	doc.vunapos_created_in_pos = 1
	schema = fields("Stock Entry Detail")
	previous = {r.item_code: r for r in doc.items}
	doc.set("items", [])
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
		selected_unit = data.pop("uom", None)
		tracking = data.pop("tracking", [])
		row = checked(data, schema)
		code = row.get("item_code")
		if not code or code in seen:
			frappe.throw(_("Choose a different stock item for each row."))
		seen.add(code)
		item = frappe.get_doc("Item", code)
		item.check_permission("read")
		if groups is not None and item.item_group not in groups:
			frappe.throw(_("Item {0} is outside the Item Groups for this POS Profile.").format(code))
		if item.disabled or not item.is_stock_item or item.has_variants:
			frappe.throw(_("Choose an enabled stock item."))
		qty = flt(row.get("qty"))
		unit = selected_unit or item.stock_uom
		factor = (
			1
			if unit == item.stock_uom
			else next((flt(d.conversion_factor) for d in item.uoms if d.uom == unit), 0)
		)
		if not math.isfinite(factor) or factor <= 0:
			frappe.throw(_("Choose a UOM configured on the stock item."))
		if not math.isfinite(qty) or qty <= 0:
			frappe.throw(_("Enter a positive quantity for each item."))
		line = {
			**row,
			"qty": qty,
			"uom": unit,
			"stock_uom": item.stock_uom,
			"conversion_factor": factor,
			"is_finished_item": int(finished),
			**({"basic_rate": rate / factor, "set_basic_rate_manually": 1} if rate is not None else {}),
			"s_warehouse": source if not finished else None,
			"t_warehouse": target if finished or layout in ("transfer", "receipt") else None,
		}
		if existing := previous.get(code):
			existing.update(line)
			if rate is None and manual:
				existing.set_basic_rate_manually = 0
			existing.idx = 0
			detail = doc.append("items", existing)
		else:
			detail = doc.append("items", line)
		if purpose == "Repack":
			detail.dont_update_if_missing.append("s_warehouse" if finished else "t_warehouse")
		_set_tracking(doc, detail, item, tracking, qty * factor)
	removed = [
		r.serial_and_batch_bundle
		for code, r in previous.items()
		if code not in seen and r.serial_and_batch_bundle
	]
	if name:
		doc.save()
	else:
		doc.insert()
	for bundle in removed:
		frappe.delete_doc("Serial and Batch Bundle", bundle)
	return result(doc)


def _set_tracking(doc, row, item, entries, required):
	if not (item.has_batch_no or item.has_serial_no):
		if entries:
			frappe.throw(_("This item does not use batch or serial tracking."))
		return
	if not isinstance(entries, list) or not entries:
		frappe.throw(_("Select batches or serial numbers for {0}.").format(item.name))
	normalized = []
	seen = set()
	for part in entries:
		if not isinstance(part, dict):
			frappe.throw(_("Invalid tracking selection."))
		batch, serial, qty = part.get("batch_no"), part.get("serial_no"), flt(part.get("qty"))
		key = serial if item.has_serial_no else batch
		if any(
			v is not None and (not isinstance(v, str) or len(v) > 140 or not v.strip())
			for v in (batch, serial)
		):
			frappe.throw(_("Enter a valid batch or serial number."))
		if not batch and row.s_warehouse and serial and item.has_serial_no and item.has_batch_no:
			batch = frappe.db.get_value(
				"Serial No",
				{"name": serial, "item_code": item.name, "warehouse": row.s_warehouse},
				"batch_no",
			)
		if (
			not key
			or key in seen
			or bool(batch) != bool(item.has_batch_no)
			or bool(serial) != bool(item.has_serial_no)
			or not math.isfinite(qty)
			or qty <= 0
			or (serial and qty != 1)
		):
			frappe.throw(_("Choose distinct batches or serials with valid stock quantities."))
		seen.add(key)
		normalized.append(dict(batch_no=batch, serial_no=serial, qty=qty))
	if not math.isclose(sum(p["qty"] for p in normalized), required, rel_tol=0, abs_tol=1e-8):
		frappe.throw(_("Tracking quantities must total {0} {1}.").format(required, item.stock_uom))
	if not row.s_warehouse:
		for part in normalized:
			is_serial_batch_no_exists(
				item.name, "Inward", serial_no=part["serial_no"], batch_no=part["batch_no"]
			)
	if row.serial_and_batch_bundle:
		bundle = frappe.get_doc("Serial and Batch Bundle", row.serial_and_batch_bundle)
		bundle.check_permission("write")
		if (
			bundle.docstatus
			or bundle.item_code != item.name
			or bundle.voucher_no not in (None, "", doc.name)
			or bundle.voucher_detail_no not in (None, "", row.name)
			or bundle.type_of_transaction != ("Outward" if row.s_warehouse else "Inward")
		):
			frappe.throw(_("This tracking bundle cannot be changed on this row."))
	bundle = add_serial_batch_ledgers(
		normalized, row.as_dict(), doc.as_dict(), row.s_warehouse or row.t_warehouse
	)
	row.serial_and_batch_bundle = bundle.name
	row.use_serial_batch_fields = 0


def _check_scope(doc, profile):
	linked_return = False
	if doc.get("vuna_return_request") and "vuna_transport" in frappe.get_installed_apps():
		from vunapos.services.transport_return_service import _request

		_profile, request = _request(profile.name, doc.vuna_return_request)
		linked_return = request.return_context == "Depot" and request.docstatus == 1
	if (
		(not doc.vunapos_created_in_pos and not linked_return)
		or doc.purpose not in LAYOUTS
		or doc.company != profile.company
		or not doc.items
		or (
			any(profile.warehouse not in (row.s_warehouse, row.t_warehouse) for row in doc.items)
			and doc.purpose not in ("Manufacture", "Repack")
		)
	):
		frappe.throw(_("This is not a POS stock entry for this warehouse."), frappe.PermissionError)
	check_warehouses(profile, {wh for row in doc.items for wh in (row.s_warehouse, row.t_warehouse) if wh})


def list_entries(pos_profile, start=0, docstatus=0):
	profile = _read_context(pos_profile)
	if docstatus not in (0, 1):
		frappe.throw(_("Choose draft or submitted stock entries."))
	return frappe.get_list(
		"Stock Entry",
		filters={
			"docstatus": docstatus,
			"company": profile.company,
			"vunapos_created_in_pos": 1,
			"purpose": ["in", list(LAYOUTS)],
		},
		or_filters=[
			["Stock Entry Detail", "s_warehouse", "=", profile.warehouse],
			["Stock Entry Detail", "t_warehouse", "=", profile.warehouse],
		],
		fields=["name", "stock_entry_type", "docstatus", "posting_date", "posting_time", "owner"],
		order_by="posting_date desc, name desc",
		start=max(0, start),
		limit=21,
		distinct=True,
	)


def details(pos_profile, name):
	profile = _read_context(pos_profile)
	doc = frappe.get_doc("Stock Entry", name)
	doc.check_permission("read")
	_check_scope(doc, profile)
	state = result(doc)
	state["workflow"] = _entry_workflow(doc)
	editable = _can_edit(doc)
	doc.apply_fieldlevel_read_permissions()
	return {
		**state,
		"editor": _editor_values(doc) if editable else None,
		"stock_entry_type": doc.stock_entry_type,
		"purpose": doc.purpose,
		"posting_date": doc.posting_date,
		"posting_time": doc.posting_time,
		"company": doc.company,
		"owner": doc.owner,
		"remarks": doc.remarks,
		"items": [
			{
				**{
					k: row.get(k)
					for k in (
						"item_code",
						"item_name",
						"qty",
						"uom",
						"stock_uom",
						"batch_no",
						"serial_no",
						"transfer_qty",
						"is_finished_item",
						"is_scrap_item",
						"s_warehouse",
						"t_warehouse",
					)
				},
				"tracking": _read_tracking(row),
			}
			for row in doc.items
		],
	}


def _can_edit(doc):
	if doc.docstatus or not doc.has_permission("write") or doc.work_order or doc.add_to_transit:
		return False
	if doc.get("vuna_return_request"):
		return doc.purpose == "Material Transfer" and _workflow_editable(doc)
	if len({r.item_code for r in doc.items}) != len(doc.items) or any(
		len({r.get(field) for r in doc.items if r.get(field)}) > 1 for field in ("s_warehouse", "t_warehouse")
	):
		return False
	if any(r.material_request or r.batch_no or r.serial_no for r in doc.items):
		return False
	if any(
		r.serial_and_batch_bundle
		and not frappe.get_doc("Serial and Batch Bundle", r.serial_and_batch_bundle).has_permission("read")
		for r in doc.items
	):
		return False
	return _workflow_editable(doc)


def _workflow_editable(doc):
	if get_workflow_name(doc.doctype):
		workflow = get_workflow(doc.doctype)
		return any(
			s.state == doc.get(workflow.workflow_state_field) and s.allow_edit in frappe.get_roles()
			for s in workflow.get("states") or []
		)
	return True


def _save_return_transfer(doc, source, target, inputs, outputs, values):
	"""Edit mapped rows in place; never rebuild or reassign Transport source links."""
	if outputs or source != doc.from_warehouse or target != doc.to_warehouse:
		frappe.throw(_("Return transfer warehouses and item roles come from the approved request."))
	rows = {r.name: r for r in doc.items}
	if len(inputs) != len(rows) or {r.get("row_id") for r in inputs} != set(rows):
		frappe.throw(_("Keep the items linked to this return request."))
	qty_writable = "qty" in frappe.get_meta("Stock Entry Detail").get_permitted_fieldnames(
		parenttype="Stock Entry", permission_type="write"
	)
	for data in inputs:
		row = rows[data["row_id"]]
		if set(data) - {"row_id", "item_code", "qty", "uom", "tracking"}:
			frappe.throw(_("Unsupported return transfer item field."))
		if data.get("item_code") != row.item_code or data.get("uom") != row.uom:
			frappe.throw(_("Return items and units must match the approved request."))
		qty = flt(data.get("qty"))
		if not math.isfinite(qty) or qty <= 0:
			frappe.throw(_("Enter a positive quantity for each item."))
		if qty != row.qty:
			if not qty_writable:
				frappe.throw(_("You cannot edit item quantities."), frappe.PermissionError)
			if _return_tracking_locked(row):
				frappe.throw(
					_("Tracked return quantities must retain their approved batches and serial numbers.")
				)
			row.qty = qty
	# Source links, tracking, valuation and all other row fields are retained.
	doc.update(checked(values, [f for f in fields("Stock Entry") if f["name"] != "stock_entry_type"]))
	doc.save()  # Transport and ERPNext remain authoritative for quantities and eligibility.
	return result(doc)


def _return_tracking_locked(row):
	return bool(
		row.batch_no
		or row.serial_no
		or row.serial_and_batch_bundle
		or frappe.get_cached_value("Item", row.item_code, "has_batch_no")
		or frappe.get_cached_value("Item", row.item_code, "has_serial_no")
	)


def _editable_doc(profile, name, lock=False):
	doc = frappe.get_doc("Stock Entry", name, for_update=lock)
	doc.check_permission("read")
	_check_scope(doc, profile)
	if not _can_edit(doc):
		frappe.throw(_("You cannot edit this stock entry in its current state."), frappe.PermissionError)
	return doc


def _read_tracking(row):
	if not row.serial_and_batch_bundle:
		return []
	bundle = frappe.get_doc("Serial and Batch Bundle", row.serial_and_batch_bundle)
	if not bundle.has_permission("read"):
		return []
	bundle.apply_fieldlevel_read_permissions()
	return [
		dict(batch_no=e.batch_no, serial_no=e.serial_no, qty=abs(e.qty))
		for e in bundle.entries or []
		if e.qty
	]


def _editor_values(doc):
	rows = {"inputs": [], "outputs": []}
	extras = [f["name"] for f in fields("Stock Entry Detail") if f["name"] not in ("item_code", "qty")]
	for r in doc.items:
		item = frappe.get_cached_doc("Item", r.item_code)
		units = item.get("uoms")
		rows["outputs" if r.is_finished_item else "inputs"].append(
			{
				**(
					{"row_id": r.name, "quantity_locked": _return_tracking_locked(r)}
					if doc.get("vuna_return_request")
					else {}
				),
				"name": r.item_code,
				"has_serial_no": item.has_serial_no,
				"has_batch_no": item.has_batch_no,
				"tracking": _read_tracking(r),
				"item_name": r.item_name,
				"stock_uom": r.stock_uom,
				"uom": r.uom,
				"uoms": [
					{"uom": u, "conversion_factor": v}
					for u, v in {
						**{x.uom: x.conversion_factor for x in units},
						r.stock_uom: 1,
						r.uom: r.conversion_factor,
					}.items()
				],
				"qty": str(r.qty),
				"warehouse": r.s_warehouse or r.t_warehouse,
				"rate": r.basic_rate,
				"manual": str(r.basic_rate * r.conversion_factor)
				if r.set_basic_rate_manually and r.basic_rate is not None
				else None,
				"extra": {k: str(r.get(k)) for k in extras if r.get(k) is not None},
			}
		)
	return {
		**rows,
		"mapped_return": bool(doc.get("vuna_return_request")),
		"name": doc.name,
		"modified": str(doc.modified),
		"type": doc.stock_entry_type,
		"source": next((r.s_warehouse for r in doc.items if r.s_warehouse), ""),
		"target": next((r.t_warehouse for r in doc.items if r.t_warehouse), ""),
		"values": {"remarks": doc.remarks} if doc.remarks else {},
	}


def _entry_workflow(doc):
	if not get_workflow_name(doc.doctype):
		return None
	definition = get_workflow(doc.doctype)
	state = doc.get(definition.workflow_state_field)
	return {
		"name": definition.name,
		"state": state,
		"actions": [
			{
				"action": t.action,
				"next_state": t.next_state,
				"next_docstatus": next(
					(cint(s.doc_status) for s in definition.get("states") or [] if s.state == t.next_state),
					None,
				),
			}
			for t in get_transitions(doc, workflow=definition)
			if has_approval_access(frappe.session.user, doc, t)
		]
		if doc.docstatus == 0 and state
		else [],
	}


def submit(pos_profile, name, modified, *, action=None):
	profile = _read_context(pos_profile)
	doc = frappe.get_doc("Stock Entry", name, for_update=True)
	doc.check_permission("read")
	_check_scope(doc, profile)
	if action is None:
		doc.check_permission("submit")
	if doc.docstatus == 1 and action is None:
		return result(doc)
	groups = profile_item_groups(profile)
	if groups is not None and any(
		frappe.get_cached_value("Item", row.item_code, "item_group") not in groups for row in doc.items
	):
		frappe.throw(_("This entry contains items outside the Item Groups for this POS Profile."))
	if doc.docstatus or str(doc.modified) != modified:
		frappe.throw(_("This draft changed. Refresh it before continuing."))
	if action is not None:
		workflow = _entry_workflow(doc)
		if not workflow or action not in {t["action"] for t in workflow["actions"]}:
			frappe.throw(_("This workflow action is not available."), frappe.PermissionError)
		apply_workflow(doc, action)
		doc.reload()
	elif get_workflow_name("Stock Entry"):
		frappe.throw(_("Use an available workflow action for this stock entry."))
	else:
		doc.submit()
	return result(doc)
