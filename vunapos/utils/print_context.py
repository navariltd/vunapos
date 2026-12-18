"""Jinja helpers for the VunaPOS print formats (registered in hooks.jinja).

Print formats also render from Desk, where VunaPOS adds no context of its own, so
the restaurant details a receipt or kitchen ticket shows are looked up here, by
display name. The helpers only read; callers already checked print permission.
Templates call them as ``vunapos_receipt_context(doc)`` and must still render
when a helper is missing (``if vunapos_receipt_context is defined``).
"""

import frappe
from frappe.utils import cint, get_fullname, get_url, strip_html


def vunapos_receipt_context(doc):
	"""Company and restaurant details for a customer receipt or an unpaid bill.

	``doc`` is a Sales Invoice or POS Invoice. An unpaid restaurant bill is an
	unsaved snapshot whose name is the visit (Restaurant Session).
	"""
	session = _session(doc.get("vunapos_restaurant_session"))
	restaurant = doc.get("vunapos_restaurant") or session.get("restaurant")
	company = (
		frappe.get_cached_value(
			"Company", doc.get("company"), ["company_logo", "tax_id", "phone_no", "email"], as_dict=True
		)
		or {}
	)
	default_customer = (
		frappe.get_cached_value("POS Profile", doc.get("pos_profile"), "customer")
		if doc.get("pos_profile")
		else None
	)
	cashier = doc.get("vunapos_cashier_sales_person")
	return frappe._dict(
		is_restaurant=bool(restaurant),
		restaurant=_restaurant_name(restaurant),
		logo=_public_url(company.get("company_logo")),
		address=_company_address(doc),
		phone=company.get("phone_no"),
		email=company.get("email"),
		tax_id=company.get("tax_id"),
		visit=session.get("name"),
		order_number=cint(session.get("order_number")) or None,
		service_type=doc.get("vunapos_service_type") or session.get("service_type"),
		tables=_table_labels(session) or _table_label(doc.get("vunapos_restaurant_table")),
		guests=cint(session.get("guest_count")) or None,
		served_by=_sales_people(row.sales_person for row in doc.get("sales_team") or [])
		or _user_name(session.get("waiter")),
		cashier=(_sales_people([cashier]) if cashier else None) or _user_name(doc.get("owner")),
		show_customer=bool(doc.get("customer") and doc.get("customer") != default_customer),
		customer_pin=doc.get("tax_id") or session.get("receipt_kra_pin"),
		lines=_order_lines([row.get("so_detail") for row in doc.get("items") or []]),
	)


def vunapos_kitchen_ticket_context(doc):
	"""Order number, guests and who sold the round, for a Kitchen Order Ticket."""
	session = _session(doc.get("restaurant_session"))
	served_by = None
	if doc.get("sales_order"):
		from vunapos.dto.restaurant import sales_person_names

		served_by = ", ".join(sales_person_names([doc.sales_order]).get(doc.sales_order, []))
	return frappe._dict(
		order_number=cint(session.get("order_number")) or None,
		guests=cint(session.get("guest_count")) or None,
		served_by=served_by or _user_name(doc.get("waiter") or doc.get("sent_by")),
	)


def _session(name):
	if not name:
		return frappe._dict()
	return (
		frappe.db.get_value(
			"Restaurant Session",
			name,
			[
				"name",
				"restaurant",
				"order_number",
				"service_type",
				"guest_count",
				"waiter",
				"receipt_kra_pin",
				"closed_at",
			],
			as_dict=True,
		)
		or frappe._dict()
	)


def _restaurant_name(name):
	if not name:
		return None
	return frappe.get_cached_value("Restaurant", name, "restaurant_name") or name


def _table_label(name):
	if not name:
		return None
	return frappe.get_cached_value("Restaurant Table", name, "table_label") or name


def _table_labels(session):
	"""The visit's tables: those still held, or those freed when it was settled."""
	if not session.get("name"):
		return None
	rows = frappe.get_all(
		"Restaurant Session Table",
		filters={"parenttype": "Restaurant Session", "parent": session.name},
		fields=["table", "released_at"],
		order_by="idx asc",
	)
	held = [row.table for row in rows if not row.released_at]
	if not held and session.get("closed_at"):
		held = [row.table for row in rows if row.released_at == session.closed_at]
	return ", ".join(_table_label(table) for table in held) or None


def _sales_people(names):
	labels = []
	for name in names:
		if not name:
			continue
		label = frappe.get_cached_value("Sales Person", name, "sales_person_name") or name
		if label not in labels:
			labels.append(label)
	return ", ".join(labels) or None


def _user_name(user):
	if not user or user in ("Guest", "Administrator"):
		return None
	return get_fullname(user)


def _public_url(path):
	# Receipt printers render outside the browser session: only public files load.
	if not path or path.startswith("/private/"):
		return None
	return get_url(path) if path.startswith("/") else path


def _company_address(doc):
	name = doc.get("company_address")
	if not name and doc.get("company"):
		rows = frappe.get_all(
			"Dynamic Link",
			filters={"link_doctype": "Company", "link_name": doc.company, "parenttype": "Address"},
			pluck="parent",
		)
		if rows:
			name = frappe.db.get_value(
				"Address",
				{"name": ["in", rows], "disabled": 0},
				"name",
				order_by="is_primary_address desc, creation asc",
			)
	if not name:
		return None
	address = frappe.db.get_value("Address", name, ["address_line1", "address_line2", "city"], as_dict=True)
	if not address:
		return None
	return ", ".join(strip_html(part).strip() for part in address.values() if part) or None


def _order_lines(so_details):
	"""Choices and add-on links of the order lines a bill was built from, by so_detail."""
	so_details = [name for name in so_details if name]
	if not so_details:
		return {}
	lines = {}
	for row in frappe.get_all(
		"Sales Order Item",
		filters={"name": ["in", so_details]},
		fields=["name", "vunapos_modifiers", "vunapos_parent_line_id"],
	):
		try:
			choices = frappe.parse_json(row.vunapos_modifiers or "[]") or []
		except Exception:
			choices = []
		lines[row.name] = frappe._dict(
			addon=bool(row.vunapos_parent_line_id),
			# An add-on choice prints as its own line, so only the plain choices show here.
			modifiers=[
				choice.get("label")
				for choice in choices
				if isinstance(choice, dict) and choice.get("label") and not choice.get("addon_item")
			],
		)
	return lines
