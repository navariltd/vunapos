import math

import frappe
from frappe import _

from vunapos.services.invoice_service import SUPPORTED_INVOICE_DOCTYPES, SUPPORTED_ORDER_DOCTYPES
from vunapos.utils.permissions import require_read

# Print formats VunaPOS prints only when asked for by name, never as a doctype's default.
KIOSK_ORDER_SLIP = "Kiosk Order Slip"
NAMED_ONLY_PRINT_FORMATS = (KIOSK_ORDER_SLIP,)


def resolve_print_format(invoice_doctype, print_format=None):
	if print_format:
		return print_format

	default_format = frappe.db.get_value(
		"Print Format",
		{
			"doc_type": invoice_doctype,
			"disabled": 0,
			"standard": "Yes",
			"name": ["not in", NAMED_ONLY_PRINT_FORMATS],
		},
		"name",
		order_by="modified desc",
	)
	return default_format or "Standard"


def render_invoice(invoice_doctype, invoice_name, print_format=None):
	if invoice_doctype not in (*SUPPORTED_INVOICE_DOCTYPES, *SUPPORTED_ORDER_DOCTYPES):
		frappe.throw(_("Unsupported invoice doctype: {0}").format(invoice_doctype))
	require_read(invoice_doctype, invoice_name)
	resolved_print_format = resolve_print_format(invoice_doctype, print_format)
	html = frappe.get_print(invoice_doctype, invoice_name, print_format=resolved_print_format)
	return {
		"invoice_doctype": invoice_doctype,
		"invoice_name": invoice_name,
		"print_format": resolved_print_format,
		"html": html,
	}


def render_kitchen_ticket(ticket, action=None, delivery=False):
	from vunapos.services.kitchen_service import STATION, TICKET
	from vunapos.services.restaurant_service import require_restaurant_access

	doc = frappe.get_doc(TICKET, ticket)
	require_restaurant_access(doc.restaurant, branch=doc.branch)
	doc.check_permission("read")
	station = frappe.get_doc(STATION, doc.kitchen_station)
	station.check_permission("read")
	doc.check_permission("print")
	if (
		doc.company != frappe.get_cached_value("Restaurant", doc.restaurant, "company")
		or station.company != doc.company
		or station.restaurant != doc.restaurant
		or station.branch != doc.branch
	):
		frappe.throw(_("The kitchen ticket does not match its restaurant and station."))
	if doc.docstatus != 1:
		frappe.throw(_("Only submitted kitchen tickets can be printed."))
	if action:
		event = frappe.get_doc("Kitchen Ticket Action", action)
		event.check_permission("read")
		if (
			event.kitchen_ticket != doc.name
			or event.kitchen_station != doc.kitchen_station
			or event.restaurant != doc.restaurant
			or event.branch != doc.branch
			or event.company != doc.company
			or event.outcome != "Succeeded"
			or event.action
			not in (
				"Cancel Items",
				"Stop Preparation",
				"Cancel Order",
				"Cancel Remake",
				"Update preparation notes",
			)
		):
			frappe.throw(_("Choose a successful cancellation belonging to this ticket."))
		if event.action == "Cancel Remake" and (not doc.get("remake_of") or event.to_status != "Cancelled"):
			frappe.throw(_("Choose the cancelled replacement ticket event."))
		lines = []
		items = {row.line_id: row for row in doc.items}
		if event.action not in ("Cancel Order", "Cancel Remake"):
			try:
				payload = frappe.parse_json(event.item_quantities or "{}")
			except (TypeError, ValueError):
				frappe.throw(_("Invalid kitchen action payload."))
			if not isinstance(payload, dict):
				frappe.throw(_("Invalid kitchen action payload."))
		if event.action == "Update preparation notes":
			line_id = payload.get("line_id")
			row = items.get(line_id) if isinstance(line_id, str) else None
			if (
				row is None
				or not isinstance(payload.get("before"), str)
				or not isinstance(payload.get("after"), str)
			):
				frappe.throw(_("Invalid preparation correction."))
			line = _kitchen_print_line(row)
			line.update(before=payload["before"], after=payload["after"])
			lines = [line]
		elif event.action not in ("Cancel Order", "Cancel Remake"):
			deltas = payload.get("deltas")
			if not isinstance(deltas, dict) or not deltas:
				frappe.throw(_("This cancellation has no printable item quantities."))
			for line_id, value in deltas.items():
				row = items.get(line_id)
				try:
					qty = float(value)
				except (TypeError, ValueError, OverflowError):
					qty = float("nan")
				if (
					row is None
					or isinstance(value, bool)
					or not math.isfinite(qty)
					or qty <= 0
					or qty > row.qty
				):
					frappe.throw(_("This cancellation contains invalid item quantities."))
			# Keep snapshot order and parent/add-on associations, independent of payload key order.
			for row in doc.items:
				if row.line_id in deltas:
					line = _kitchen_print_line(row)
					line.qty = float(deltas[row.line_id])
					lines.append(line)
		# Render-only context: never save the ticket or replay the cancellation command.
		doc.print_action = frappe._dict(
			name=event.name,
			action=event.action,
			occurred_at=event.occurred_at,
			actor=event.actor,
			reason=event.reason,
			lines=lines,
		)
	doc.print_delivery = frappe._dict(delivery) if isinstance(delivery, dict) else bool(delivery)
	if not action and not doc.get("remake_of"):
		doc.print_kind = (
			delivery.get("kind") if isinstance(delivery, dict) else None
		) or _kitchen_ticket_kind(doc)
	print_format = station.get("print_format") or frappe.get_meta(TICKET).default_print_format or "Standard"
	validate_kitchen_print_format(print_format)
	return {
		"ticket": doc.name,
		"print_format": print_format,
		"html": frappe.get_print(TICKET, doc.name, print_format=print_format, doc=doc, no_letterhead=1),
	}


def _kitchen_ticket_kind(doc):
	# Reprints retain the saved dispatch kind, including after later rounds are added.
	kind = frappe.db.get_value("Kitchen Print Job", {"source_key": f"ticket:{doc.name}"}, "ticket_kind")
	if kind in ("NEW ORDER", "ADD-ON ROUND"):
		return kind
	# KDS-only tickets have no print job. Use the same earlier-round rule as enqueue().
	earlier = frappe.qb.get_query(
		"Kitchen Order Ticket",
		filters={
			"restaurant_session": doc.restaurant_session,
			"sales_order": ["!=", doc.sales_order],
			"docstatus": 1,
			"creation": ["<", doc.creation],
		},
		fields=["name"],
		limit=1,
	).run()
	return "ADD-ON ROUND" if earlier else "NEW ORDER"


def _kitchen_print_line(row):
	return frappe._dict(
		{
			field: getattr(row, field, None)
			for field in ("line_id", "parent_line_id", "item_name", "qty", "uom", "note", "modifiers")
		}
	)


def validate_kitchen_print_format(name):
	if name == "Standard":
		return
	print_format = frappe.get_doc("Print Format", name)
	if print_format.disabled or print_format.doc_type != "Kitchen Order Ticket" or print_format.raw_printing:
		frappe.throw(_("Choose an enabled HTML Print Format for Kitchen Order Ticket."))
