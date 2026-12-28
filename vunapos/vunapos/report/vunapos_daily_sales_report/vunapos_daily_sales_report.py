# Copyright (c) 2025, Navari Limited and contributors
# For license information, please see license.txt

import frappe
from frappe import _
from frappe.query_builder import Criterion, DocType
from frappe.query_builder import functions as fn

VIEW_ITEM_SUMMARY = "Item Summary"
VIEW_BY_TABLE = "By Table"
VIEW_BY_SERVICE_TYPE = "By Service Type"
VIEW_BY_SALES_PERSON = "By Sales Person"
VIEW_ORDER_AUDIT = "Order / Audit Detail"

STATUS_SUBMITTED = "Submitted"
STATUS_ALL = "All (incl. Cancelled)"
STATUS_CANCELLED_ONLY = "Cancelled Only"

DEFAULT_URY_ORDER_TYPES = ["Dine In", "Take Away", "Delivery", "Phone In", "Aggregators"]


def execute(filters=None):
	filters = frappe._dict(filters or {})
	view_mode = filters.get("view_mode") or VIEW_ITEM_SUMMARY
	status_filter = filters.get("status") or STATUS_SUBMITTED

	rows = get_data(filters)

	if view_mode == VIEW_ORDER_AUDIT:
		columns = get_order_audit_columns()
		audit_rows = build_order_audit_data(rows, filters)
		return columns, audit_rows

	# Never mix cancelled invoices into sales totals unless Cancelled Only was explicitly requested.
	if status_filter != STATUS_CANCELLED_ONLY:
		rows = [row for row in rows if row.get("docstatus", 1) == 1]

	if view_mode == VIEW_BY_TABLE:
		return get_grouped_columns(_("Table")), build_grouped_tree_data(rows, "table", _("Table"))

	if view_mode == VIEW_BY_SERVICE_TYPE:
		return get_grouped_columns(_("Service Type")), build_grouped_tree_data(
			rows, "service_type", _("Service Type")
		)

	if view_mode == VIEW_BY_SALES_PERSON:
		return get_grouped_columns(_("Sales Person")), build_grouped_tree_data(
			rows, "sales_person", _("Sales Person")
		)

	return get_columns(), build_tree_data(rows)


def _detect_backend(invoice_doctype):
	has_vunapos = bool(
		frappe.db.exists("DocType", "Restaurant Session")
		and frappe.db.exists("DocType", "Restaurant Session Table")
	)
	return {
		"has_vunapos": has_vunapos,
		"has_vunapos_cashier": bool(frappe.db.has_column(invoice_doctype, "vunapos_session_cashier")),
		"has_ury_table": bool(frappe.db.has_column(invoice_doctype, "restaurant_table")),
		"has_ury_order_type": bool(frappe.db.has_column(invoice_doctype, "order_type")),
		"has_ury_waiter": bool(frappe.db.has_column(invoice_doctype, "waiter")),
		"has_ury_cashier": bool(frappe.db.has_column(invoice_doctype, "cashier")),
		"has_ury_cancel_reason": bool(frappe.db.has_column(invoice_doctype, "cancel_reason")),
	}


@frappe.whitelist()
def get_filter_options(company: str | None = None):
	service_types = []
	tables = []

	if frappe.db.exists("DocType", "Restaurant Service Type"):
		service_types = frappe.get_all(
			"Restaurant Service Type",
			pluck="name",
			order_by="name asc",
		)
	elif frappe.db.has_column("POS Invoice", "order_type") or frappe.db.has_column(
		"Sales Invoice", "order_type"
	):
		options_str = ""
		for dt in ("POS Invoice", "Sales Invoice"):
			if frappe.db.has_column(dt, "order_type"):
				meta = frappe.get_meta(dt)
				field = meta.get_field("order_type") if meta else None
				if field and getattr(field, "options", None):
					options_str = field.options
					break
		if options_str:
			service_types = [opt.strip() for opt in options_str.splitlines() if opt.strip()]
		else:
			service_types = list(DEFAULT_URY_ORDER_TYPES)

	if frappe.db.exists("DocType", "Restaurant Table"):
		if frappe.db.has_column("Restaurant Table", "table_label"):
			table_rows = frappe.get_all(
				"Restaurant Table",
				fields=["name", "table_label"],
				order_by="table_label asc, name asc",
			)
			tables = [row.get("table_label") or row.get("name") for row in table_rows]
		else:
			tables = frappe.get_all(
				"Restaurant Table",
				pluck="name",
				order_by="name asc",
			)
	elif frappe.db.exists("DocType", "URY Table"):
		tables = frappe.get_all(
			"URY Table",
			pluck="name",
			order_by="name asc",
		)

	return {
		"service_types": sorted({str(v).strip() for v in (service_types or []) if v and str(v).strip()}),
		"tables": sorted({str(v).strip() for v in (tables or []) if v and str(v).strip()}),
	}


def get_columns():
	return [
		{
			"fieldname": "item_group",
			"label": _("Item Group"),
			"fieldtype": "Data",
			"width": 200,
		},
		{
			"fieldname": "item_name",
			"label": _("Item"),
			"fieldtype": "Data",
			"width": 150,
		},
		{
			"fieldname": "rate",
			"label": _("Avg. Rate"),
			"fieldtype": "Float",
			"width": 150,
		},
		{
			"fieldname": "qty",
			"label": _("Quantity"),
			"fieldtype": "Float",
			"width": 120,
		},
		{
			"fieldname": "amount",
			"label": _("Amount"),
			"fieldtype": "Currency",
			"width": 150,
		},
	]


def get_grouped_columns(group_label):
	return [
		{
			"fieldname": "group_key",
			"label": group_label,
			"fieldtype": "Data",
			"width": 200,
		},
		{
			"fieldname": "item_name",
			"label": _("Item"),
			"fieldtype": "Data",
			"width": 180,
		},
		{
			"fieldname": "order_count",
			"label": _("Orders"),
			"fieldtype": "Int",
			"width": 90,
		},
		{
			"fieldname": "rate",
			"label": _("Avg. Rate"),
			"fieldtype": "Float",
			"width": 130,
		},
		{
			"fieldname": "qty",
			"label": _("Quantity"),
			"fieldtype": "Float",
			"width": 120,
		},
		{
			"fieldname": "amount",
			"label": _("Amount"),
			"fieldtype": "Currency",
			"width": 150,
		},
	]


def get_order_audit_columns():
	return [
		{
			"fieldname": "document_type",
			"label": _("DocType"),
			"fieldtype": "Data",
			"width": 140,
		},
		{
			"fieldname": "reference",
			"label": _("Order / Invoice"),
			"fieldtype": "Dynamic Link",
			"options": "document_type",
			"width": 170,
		},
		{
			"fieldname": "posting_datetime",
			"label": _("Date & Time"),
			"fieldtype": "Datetime",
			"width": 160,
		},
		{
			"fieldname": "status",
			"label": _("Status"),
			"fieldtype": "Data",
			"width": 145,
		},
		{
			"fieldname": "pos_profile",
			"label": _("POS Profile"),
			"fieldtype": "Link",
			"options": "POS Profile",
			"width": 140,
		},
		{
			"fieldname": "table",
			"label": _("Table"),
			"fieldtype": "Data",
			"width": 120,
		},
		{
			"fieldname": "service_type",
			"label": _("Service Type"),
			"fieldtype": "Data",
			"width": 130,
		},
		{
			"fieldname": "sales_person",
			"label": _("Sales Person"),
			"fieldtype": "Data",
			"width": 150,
		},
		{
			"fieldname": "placed_by",
			"label": _("Placed By"),
			"fieldtype": "Data",
			"width": 160,
		},
		{
			"fieldname": "payment_received_by",
			"label": _("Payment Received By"),
			"fieldtype": "Data",
			"width": 170,
		},
		{
			"fieldname": "cancelled_by",
			"label": _("Cancelled By"),
			"fieldtype": "Data",
			"width": 180,
		},
		{
			"fieldname": "cancel_reason",
			"label": _("Cancel Reason"),
			"fieldtype": "Data",
			"width": 200,
		},
		{
			"fieldname": "qty",
			"label": _("Total Qty"),
			"fieldtype": "Float",
			"width": 100,
		},
		{
			"fieldname": "amount",
			"label": _("Amount"),
			"fieldtype": "Currency",
			"width": 130,
		},
	]


def get_data(filters=None):
	filters = filters or {}
	source = filters.get("source_document") or "Sales Invoice"
	invoice_doctype = "POS Invoice" if source == "POS Invoice" else "Sales Invoice"
	backend = _detect_backend(invoice_doctype)

	rows = get_invoice_items(filters, invoice_doctype, backend)
	if not rows:
		return []

	invoice_names = list({row["invoice"] for row in rows if row.get("invoice")})
	sales_person_map = _get_sales_person_map(invoice_doctype, invoice_names)
	vunapos_session_map = (
		_get_vunapos_session_map(invoice_doctype, invoice_names) if backend["has_vunapos"] else {}
	)

	return _enrich_and_filter_rows(
		rows,
		filters=filters,
		invoice_doctype=invoice_doctype,
		sales_person_map=sales_person_map,
		vunapos_session_map=vunapos_session_map,
	)


def get_invoice_items(filters, invoice_doctype, backend):
	item_doctype = f"{invoice_doctype} Item"
	Invoice = DocType(invoice_doctype)
	Invoice_Item = DocType(item_doctype)

	select_fields = [
		Invoice.name.as_("invoice"),
		Invoice.docstatus,
		Invoice.posting_date,
		Invoice.posting_time,
		Invoice.pos_profile,
		Invoice.company,
		Invoice.owner,
		Invoice.modified_by,
		Invoice_Item.item_code,
		Invoice_Item.item_name,
		Invoice_Item.item_group,
		Invoice_Item.qty,
		Invoice_Item.rate,
		Invoice_Item.amount,
	]

	optional_columns = [
		("has_vunapos_cashier", "vunapos_session_cashier"),
		("has_ury_table", "restaurant_table"),
		("has_ury_order_type", "order_type"),
		("has_ury_waiter", "waiter"),
		("has_ury_cashier", "cashier"),
		("has_ury_cancel_reason", "cancel_reason"),
	]
	for cap_key, column_name in optional_columns:
		if backend.get(cap_key):
			select_fields.append(getattr(Invoice, column_name))

	query = (
		frappe.qb.from_(Invoice)
		.join(Invoice_Item)
		.on(Invoice_Item.parent == Invoice.name)
		.select(*select_fields)
		.orderby(Invoice_Item.item_group)
	)

	status_filter = filters.get("status") or STATUS_SUBMITTED
	if status_filter == STATUS_CANCELLED_ONLY:
		query = query.where(Invoice.docstatus == 2)
	elif status_filter == STATUS_ALL:
		query = query.where(Invoice.docstatus.isin([1, 2]))
	else:
		query = query.where(Invoice.docstatus == 1)

	query = apply_filters(query, filters, Invoice, Invoice_Item, backend=backend)

	return query.run(as_dict=True)


def apply_filters(query, filters, Invoice, Invoice_Item, backend=None):
	filters = filters or {}
	backend = backend or {}
	posting_datetime = fn.Concat(Invoice.posting_date, " ", Invoice.posting_time)

	if filters.get("company"):
		query = query.where(Invoice.company == filters["company"])
	if filters.get("pos_profile"):
		query = query.where(Invoice.pos_profile == filters["pos_profile"])
	if filters.get("user"):
		cashier_expr = _get_effective_cashier_expr(Invoice, backend)
		query = query.where(cashier_expr == filters["user"])
	if filters.get("from_date"):
		from_time = filters.get("from_time") or "00:00:00"
		query = query.where(posting_datetime >= f"{filters['from_date']} {from_time}")
	if filters.get("to_date"):
		to_time = filters.get("to_time") or "23:59:59"
		query = query.where(posting_datetime <= f"{filters['to_date']} {to_time}")
	if filters.get("item_group"):
		query = query.where(Invoice_Item.item_group == filters["item_group"])
	if filters.get("item_code"):
		query = query.where(Invoice_Item.item_code == filters["item_code"])

	return query


def _get_effective_cashier_expr(Invoice, backend):
	candidates = []
	if backend.get("has_vunapos_cashier"):
		candidates.append(fn.NullIf(Invoice.vunapos_session_cashier, ""))
	if backend.get("has_ury_cashier"):
		candidates.append(fn.NullIf(Invoice.cashier, ""))
	candidates.append(Invoice.owner)
	if len(candidates) == 1:
		return candidates[0]
	return fn.Coalesce(*candidates)


def _get_sales_person_map(invoice_doctype, invoice_names):
	if not invoice_names:
		return {}

	Sales_Team = DocType("Sales Team")
	rows = (
		frappe.qb.from_(Sales_Team)
		.select(Sales_Team.parent, Sales_Team.sales_person)
		.where(Sales_Team.parenttype == invoice_doctype)
		.where(Sales_Team.parent.isin(invoice_names))
		.run(as_dict=True)
	)

	sales_person_map = {}
	for row in rows:
		parent = row.get("parent")
		person = row.get("sales_person")
		if parent and person:
			sales_person_map.setdefault(parent, set()).add(person)

	return {invoice: sorted(persons) for invoice, persons in sales_person_map.items()}


def _get_table_label_map(table_ids):
	if not table_ids:
		return {}
	if not frappe.db.exists("DocType", "Restaurant Table"):
		return {}
	if not frappe.db.has_column("Restaurant Table", "table_label"):
		return {}

	Restaurant_Table = DocType("Restaurant Table")
	rows = (
		frappe.qb.from_(Restaurant_Table)
		.select(Restaurant_Table.name, Restaurant_Table.table_label)
		.where(Restaurant_Table.name.isin(list(table_ids)))
		.run(as_dict=True)
	)
	return {row["name"]: (row.get("table_label") or row["name"]) for row in rows if row.get("name")}


def _get_vunapos_session_map(invoice_doctype, invoice_names):
	if not invoice_names:
		return {}

	Session = DocType("Restaurant Session")
	sessions = (
		frappe.qb.from_(Session)
		.select(
			Session.name,
			Session.billing_invoice,
			Session.service_type,
			Session.waiter,
			Session.confirmed_by,
			Session.accepted_by,
			Session.owner,
			Session.status,
			Session.cancelled_by,
			Session.cancel_approved_by,
			Session.cancel_reason,
		)
		.where(Session.billing_doctype == invoice_doctype)
		.where(Session.billing_invoice.isin(invoice_names))
		.run(as_dict=True)
	)
	if not sessions:
		return {}

	session_names = [s["name"] for s in sessions if s.get("name")]
	tables_by_session = _get_vunapos_session_tables(session_names)

	session_map = {}
	for session in sessions:
		billing_invoice = session.get("billing_invoice")
		if not billing_invoice:
			continue
		table_info = tables_by_session.get(session["name"], {"labels": [], "ids": []})
		session["tables"] = table_info["labels"]
		session["_table_ids"] = table_info["ids"]
		session_map[billing_invoice] = session

	return session_map


def _get_vunapos_session_tables(session_names):
	if not session_names:
		return {}

	Session_Table = DocType("Restaurant Session Table")
	table_rows = (
		frappe.qb.from_(Session_Table)
		.select(Session_Table.parent, Session_Table.table)
		.where(Session_Table.parent.isin(session_names))
		.run(as_dict=True)
	)

	raw_ids = {row.get("table") for row in table_rows if row.get("table")}
	label_map = _get_table_label_map(raw_ids)

	tables_by_session = {}
	for row in table_rows:
		parent = row.get("parent")
		table_id = row.get("table")
		if not parent or not table_id:
			continue
		bucket = tables_by_session.setdefault(parent, {"labels": set(), "ids": set()})
		bucket["ids"].add(table_id)
		bucket["labels"].add(label_map.get(table_id, table_id))

	return {
		parent: {"labels": sorted(vals["labels"]), "ids": sorted(vals["ids"])}
		for parent, vals in tables_by_session.items()
	}


def _enrich_and_filter_rows(
	rows,
	*,
	filters,
	invoice_doctype,
	sales_person_map,
	vunapos_session_map,
):
	sales_person_filter = filters.get("sales_person")
	service_type_filter = filters.get("service_type")
	table_filter = filters.get("table")

	enriched = []
	for row in rows:
		invoice_name = row.get("invoice")
		session = vunapos_session_map.get(invoice_name) or {}

		sales_persons = sales_person_map.get(invoice_name, [])
		service_type = session.get("service_type") or row.get("order_type") or ""

		if session.get("tables"):
			tables = list(session["tables"])
			table_ids = list(session.get("_table_ids") or tables)
		elif row.get("restaurant_table"):
			tables = [row["restaurant_table"]]
			table_ids = [row["restaurant_table"]]
		else:
			tables = []
			table_ids = []

		if sales_person_filter and sales_person_filter not in sales_persons:
			continue
		if service_type_filter and service_type != service_type_filter:
			continue
		if table_filter and table_filter not in tables and table_filter not in table_ids:
			continue

		placed_by = (
			session.get("waiter")
			or session.get("confirmed_by")
			or session.get("accepted_by")
			or session.get("owner")
			or row.get("waiter")
			or row.get("owner")
			or ""
		)
		payment_received_by = (
			row.get("vunapos_session_cashier") or row.get("cashier") or row.get("owner") or ""
		)

		is_cancelled = row.get("docstatus") == 2
		if is_cancelled:
			cancelled_by = session.get("cancelled_by") or row.get("modified_by") or ""
			if session.get("cancel_approved_by") and cancelled_by:
				cancelled_by = f"{cancelled_by} (Approved: {session['cancel_approved_by']})"
			cancel_reason = session.get("cancel_reason") or row.get("cancel_reason") or ""
		else:
			cancelled_by = ""
			cancel_reason = ""

		enriched.append(
			{
				**row,
				"document_type": invoice_doctype,
				"sales_persons": sales_persons,
				"sales_person": ", ".join(sales_persons),
				"service_type": service_type,
				"tables": tables,
				"table": ", ".join(tables),
				"placed_by": placed_by,
				"payment_received_by": payment_received_by,
				"cancelled_by": cancelled_by,
				"cancel_reason": cancel_reason,
				"is_cancelled": 1 if is_cancelled else 0,
			}
		)

	return enriched


def _get_cancelled_vunapos_sessions(filters):
	filters = filters or {}
	if filters.get("item_group") or filters.get("item_code") or filters.get("sales_person"):
		return []

	Session = DocType("Restaurant Session")
	effective_dt = fn.Coalesce(Session.cancelled_at, Session.opened_at, Session.creation)

	query = (
		frappe.qb.from_(Session)
		.select(
			Session.name,
			Session.company,
			Session.pos_profile,
			Session.service_type,
			Session.waiter,
			Session.confirmed_by,
			Session.accepted_by,
			Session.owner,
			Session.cancelled_by,
			Session.cancel_approved_by,
			Session.cancel_reason,
			Session.opened_at,
			Session.cancelled_at,
			Session.creation,
		)
		.where(Session.status == "Cancelled")
		.where(Session.billing_invoice.isnull() | (Session.billing_invoice == ""))
	)

	if filters.get("company"):
		query = query.where(Session.company == filters["company"])
	if filters.get("pos_profile"):
		query = query.where(Session.pos_profile == filters["pos_profile"])
	if filters.get("service_type"):
		query = query.where(Session.service_type == filters["service_type"])
	if filters.get("user"):
		user = filters["user"]
		query = query.where(
			Criterion.any([Session.cancelled_by == user, Session.waiter == user, Session.owner == user])
		)
	if filters.get("from_date"):
		from_time = filters.get("from_time") or "00:00:00"
		query = query.where(effective_dt >= f"{filters['from_date']} {from_time}")
	if filters.get("to_date"):
		to_time = filters.get("to_time") or "23:59:59"
		query = query.where(effective_dt <= f"{filters['to_date']} {to_time}")

	sessions = query.run(as_dict=True)
	if not sessions:
		return []

	session_names = [s["name"] for s in sessions if s.get("name")]
	tables_by_session = _get_vunapos_session_tables(session_names)
	table_filter = filters.get("table")

	result = []
	for session in sessions:
		table_info = tables_by_session.get(session["name"], {"labels": [], "ids": []})
		tables = table_info["labels"]
		table_ids = table_info["ids"]
		if table_filter and table_filter not in tables and table_filter not in table_ids:
			continue

		cancelled_by = session.get("cancelled_by") or ""
		if session.get("cancel_approved_by") and cancelled_by:
			cancelled_by = f"{cancelled_by} (Approved: {session['cancel_approved_by']})"

		placed_by = (
			session.get("waiter")
			or session.get("confirmed_by")
			or session.get("accepted_by")
			or session.get("owner")
			or ""
		)

		result.append(
			{
				"document_type": "Restaurant Session",
				"reference": session["name"],
				"posting_datetime": _format_posting_datetime(
					session.get("cancelled_at") or session.get("opened_at") or session.get("creation")
				),
				"status": "Cancelled (Unbilled)",
				"pos_profile": session.get("pos_profile") or "",
				"table": ", ".join(tables),
				"service_type": session.get("service_type") or "",
				"sales_person": "",
				"placed_by": placed_by,
				"payment_received_by": "",
				"cancelled_by": cancelled_by,
				"cancel_reason": session.get("cancel_reason") or "",
				"qty": 0.0,
				"amount": 0.0,
				"is_cancelled": 1,
				"docstatus": 2,
			}
		)

	return result


def _format_posting_datetime(posting_date, posting_time=None):
	if posting_date is None and posting_time is None:
		return ""
	if posting_time is None:
		value = str(posting_date)
		return value[:19] if len(value) > 19 else value

	date_str = str(posting_date)
	if hasattr(posting_time, "total_seconds"):
		total_seconds = int(posting_time.total_seconds())
		hours, remainder = divmod(total_seconds, 3600)
		minutes, seconds = divmod(remainder, 60)
		time_str = f"{hours:02d}:{minutes:02d}:{seconds:02d}"
	else:
		parts = str(posting_time).split(":")
		if len(parts) == 3:
			sec = parts[2].split(".")[0]
			time_str = f"{int(parts[0]):02d}:{int(parts[1]):02d}:{int(sec):02d}"
		else:
			time_str = str(posting_time)

	return f"{date_str} {time_str}"


def build_tree_data(data):
	tree_data = []
	grouped_data = {}
	grand_total_qty = 0
	grand_total_amount = 0

	# Group data by item_group and then by item_code
	for row in data:
		item_group = row.get("item_group")
		item_code = row.get("item_code")

		if item_group not in grouped_data:
			grouped_data[item_group] = {}

		if item_code not in grouped_data[item_group]:
			grouped_data[item_group][item_code] = {
				"item_name": row.get("item_name"),
				"qty": 0,
				"amount": 0,
				"count": 0,
			}

		grouped_data[item_group][item_code]["qty"] += row.get("qty", 0) or 0
		grouped_data[item_group][item_code]["amount"] += row.get("amount", 0) or 0
		grouped_data[item_group][item_code]["count"] += 1

	for item_group, items in grouped_data.items():
		group_total_qty = 0
		group_total_amount = 0

		for item_data in items.values():
			group_total_qty += item_data["qty"]
			group_total_amount += item_data["amount"]

		grand_total_qty += group_total_qty
		grand_total_amount += group_total_amount

		summary_row = {
			"item_group": f"{item_group}",
			"item_name": "",
			"qty": group_total_qty,
			"rate": (group_total_amount / group_total_qty) if group_total_qty else 0,
			"amount": group_total_amount,
			"indent": 0,
			"parent_account": "",
			"has_value": True,
			"is_group": 1,
		}
		tree_data.append(summary_row)

		for _item_code, item_data in items.items():
			avg_rate = item_data["amount"] / item_data["qty"] if item_data["qty"] else 0
			item_row = {
				"item_group": "",
				"item_name": item_data["item_name"],
				"qty": item_data["qty"],
				"rate": avg_rate,
				"amount": item_data["amount"],
				"indent": 1,
				"parent_account": item_group,
				"has_value": True,
				"is_group": 0,
			}
			tree_data.append(item_row)

	grand_total_row = {
		"item_group": "Grand Total",
		"item_name": "",
		"qty": grand_total_qty,
		"rate": (grand_total_amount / grand_total_qty) if grand_total_qty else 0,
		"amount": grand_total_amount,
		"indent": 0,
		"parent_account": "",
		"has_value": True,
		"is_group": 1,
		"is_grand_total": 1,
	}
	tree_data.append(grand_total_row)

	return tree_data


def build_grouped_tree_data(data, group_field, group_label):
	unassigned_label = _("Unassigned")
	grouped_data = {}
	all_invoices = set()
	grand_total_qty = 0.0
	grand_total_amount = 0.0

	for row in data:
		group_val = row.get(group_field) or unassigned_label
		item_code = row.get("item_code") or row.get("item_name")
		invoice_name = row.get("invoice")

		group_bucket = grouped_data.setdefault(
			group_val,
			{"invoices": set(), "items": {}},
		)
		if invoice_name:
			group_bucket["invoices"].add(invoice_name)
			all_invoices.add(invoice_name)

		item_bucket = group_bucket["items"].setdefault(
			item_code,
			{
				"item_name": row.get("item_name") or item_code,
				"qty": 0.0,
				"amount": 0.0,
				"invoices": set(),
			},
		)
		item_bucket["qty"] += float(row.get("qty") or 0)
		item_bucket["amount"] += float(row.get("amount") or 0)
		if invoice_name:
			item_bucket["invoices"].add(invoice_name)

	tree_data = []
	sorted_groups = sorted(
		grouped_data.keys(),
		key=lambda g: (g == unassigned_label, str(g).lower()),
	)

	for group_val in sorted_groups:
		bucket = grouped_data[group_val]
		items = bucket["items"]
		group_total_qty = sum(item["qty"] for item in items.values())
		group_total_amount = sum(item["amount"] for item in items.values())

		grand_total_qty += group_total_qty
		grand_total_amount += group_total_amount

		tree_data.append(
			{
				"group_key": str(group_val),
				"item_name": "",
				"order_count": len(bucket["invoices"]),
				"rate": (group_total_amount / group_total_qty) if group_total_qty else 0.0,
				"qty": group_total_qty,
				"amount": group_total_amount,
				"indent": 0,
				"parent_account": "",
				"has_value": True,
				"is_group": 1,
			}
		)

		for _item_code, item_data in items.items():
			avg_rate = (item_data["amount"] / item_data["qty"]) if item_data["qty"] else 0.0
			tree_data.append(
				{
					"group_key": "",
					"item_name": item_data["item_name"],
					"order_count": len(item_data["invoices"]),
					"rate": avg_rate,
					"qty": item_data["qty"],
					"amount": item_data["amount"],
					"indent": 1,
					"parent_account": str(group_val),
					"has_value": True,
					"is_group": 0,
				}
			)

	tree_data.append(
		{
			"group_key": _("Grand Total"),
			"item_name": "",
			"order_count": len(all_invoices),
			"rate": (grand_total_amount / grand_total_qty) if grand_total_qty else 0.0,
			"qty": grand_total_qty,
			"amount": grand_total_amount,
			"indent": 0,
			"parent_account": "",
			"has_value": True,
			"is_group": 1,
			"is_grand_total": 1,
		}
	)

	return tree_data


def build_order_audit_data(data, filters=None):
	filters = filters or {}
	source = filters.get("source_document") or "Sales Invoice"
	invoice_doctype = "POS Invoice" if source == "POS Invoice" else "Sales Invoice"
	status_filter = filters.get("status") or STATUS_SUBMITTED
	backend = _detect_backend(invoice_doctype)

	orders_by_ref = {}
	for row in data:
		invoice_name = row.get("invoice")
		if not invoice_name:
			continue

		if invoice_name not in orders_by_ref:
			docstatus = row.get("docstatus", 1)
			orders_by_ref[invoice_name] = {
				"document_type": row.get("document_type") or invoice_doctype,
				"reference": invoice_name,
				"posting_datetime": _format_posting_datetime(
					row.get("posting_date"), row.get("posting_time")
				),
				"status": "Cancelled" if docstatus == 2 else "Submitted",
				"pos_profile": row.get("pos_profile") or "",
				"table": row.get("table") or "",
				"service_type": row.get("service_type") or "",
				"sales_person": row.get("sales_person") or "",
				"placed_by": row.get("placed_by") or "",
				"payment_received_by": row.get("payment_received_by") or "",
				"cancelled_by": row.get("cancelled_by") or "",
				"cancel_reason": row.get("cancel_reason") or "",
				"qty": 0.0,
				"amount": 0.0,
				"docstatus": docstatus,
				"is_cancelled": 1 if docstatus == 2 else 0,
			}

		orders_by_ref[invoice_name]["qty"] += float(row.get("qty") or 0)
		orders_by_ref[invoice_name]["amount"] += float(row.get("amount") or 0)

	order_rows = list(orders_by_ref.values())

	if backend["has_vunapos"] and status_filter in (STATUS_ALL, STATUS_CANCELLED_ONLY):
		order_rows.extend(_get_cancelled_vunapos_sessions(filters))

	order_rows.sort(
		key=lambda r: (r.get("posting_datetime") or "", r.get("reference") or ""),
		reverse=True,
	)

	submitted_qty = sum(r["qty"] for r in order_rows if r.get("docstatus") == 1)
	submitted_amount = sum(r["amount"] for r in order_rows if r.get("docstatus") == 1)

	order_rows.append(
		{
			"document_type": _("Grand Total (Submitted Only)"),
			"reference": "",
			"posting_datetime": "",
			"status": "",
			"pos_profile": "",
			"table": "",
			"service_type": "",
			"sales_person": "",
			"placed_by": "",
			"payment_received_by": "",
			"cancelled_by": "",
			"cancel_reason": "",
			"qty": submitted_qty,
			"amount": submitted_amount,
			"is_group": 1,
			"is_grand_total": 1,
		}
	)

	return order_rows
