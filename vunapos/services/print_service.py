import base64
import math
import mimetypes
from urllib.parse import urlsplit

import frappe
from frappe import _

from vunapos.services.invoice_service import SUPPORTED_INVOICE_DOCTYPES, SUPPORTED_ORDER_DOCTYPES
from vunapos.utils.permissions import require_read

# Print formats VunaPOS prints only when asked for by name, never as a doctype's default.
KIOSK_ORDER_SLIP = "Kiosk Order Slip"
# The 80 mm receipt for restaurant bills, per invoice doctype. A retail sale never
# falls back to it; a restaurant bill uses it unless its POS Profile names a format.
RESTAURANT_RECEIPTS = {"Sales Invoice": "Restaurant Receipt", "POS Invoice": "Restaurant POS Receipt"}
NAMED_ONLY_PRINT_FORMATS = (KIOSK_ORDER_SLIP, *RESTAURANT_RECEIPTS.values())


def resolve_print_format(invoice_doctype, print_format=None, restaurant=False):
	if invoice_doctype == "Sales Order":
		# History also sends the profile's invoice receipt when reprinting an order.
		# Use the order's own layout so dates, totals and labels come from the right document.
		def is_order_format(name):
			return name == "Standard" or (
				name
				and frappe.db.exists("Print Format", {"name": name, "doc_type": "Sales Order", "disabled": 0})
			)

		if is_order_format(print_format):
			return print_format
		order_default = frappe.get_meta("Sales Order").default_print_format
		if order_default not in NAMED_ONLY_PRINT_FORMATS and is_order_format(order_default):
			return order_default
	elif print_format:
		return print_format

	receipt = RESTAURANT_RECEIPTS.get(invoice_doctype) if restaurant else None
	if receipt and frappe.db.get_value("Print Format", {"name": receipt, "disabled": 0}, "name"):
		return receipt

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
	restaurant = invoice_doctype in RESTAURANT_RECEIPTS and bool(
		frappe.db.get_value(invoice_doctype, invoice_name, "vunapos_restaurant_session")
	)
	resolved_print_format = resolve_print_format(invoice_doctype, print_format, restaurant=restaurant)
	html = frappe.get_print(invoice_doctype, invoice_name, print_format=resolved_print_format)
	return {
		"invoice_doctype": invoice_doctype,
		"invoice_name": invoice_name,
		"print_format": resolved_print_format,
		"html": html,
	}


def thermal_receipt_pdf(invoice_doctype, invoice_name, print_format=None):
	from bs4 import BeautifulSoup
	from frappe.utils.pdf import get_pdf
	from frappe.utils.pdf_generator.page import read_local_resource

	receipt = render_invoice(invoice_doctype, invoice_name, print_format)
	soup = BeautifulSoup(receipt["html"], "html.parser")
	# The thermal renderer runs on the site. Resolve its own files locally so
	# neither the renderer nor the handheld has to call back through the tunnel.
	site_hosts = {urlsplit(frappe.utils.get_url()).hostname, frappe.local.site}
	for tag in soup.find_all(["script", "link", "img"]):
		if tag.name == "script":
			tag.decompose()
			continue
		src = tag.get("href" if tag.name == "link" else "src") or ""
		url = urlsplit(src)
		if url.hostname and url.hostname not in site_hosts:
			continue
		if not url.path.startswith(("/assets/", "/files/", "/private/files/")):
			continue
		if tag.name == "link" and "stylesheet" not in tag.get("rel", []):
			continue
		if resource := read_local_resource(src):
			content, mime = resource
			if tag.name == "img":
				tag["src"] = (
					f"data:{mime or mimetypes.guess_type(url.path)[0] or 'application/octet-stream'};base64,{content}"
				)
			else:
				style = soup.new_tag("style")
				style.string = base64.b64decode(content).decode("utf-8")
				tag.replace_with(style)
	pdf = get_pdf(
		str(soup),
		{
			"proxy": "http://0.0.0.0:0",
			"page-size": "Custom",
			"page-width": "80mm",
			"page-height": "205mm",
			"margin-top": "1mm",
			"margin-bottom": "1mm",
			"margin-left": "1mm",
			"margin-right": "1mm",
		},
	)
	return {"pdf": base64.b64encode(pdf).decode("ascii")}


def render_kitchen_ticket(ticket, action=None, delivery=False):
	from vunapos.services.kitchen_service import STATION, TICKET
	from vunapos.services.restaurant_service import require_restaurant_access

	doc = frappe.get_doc(TICKET, ticket)
	require_restaurant_access(doc.restaurant, branch=doc.branch)
	doc.check_permission("read")
	station = frappe.get_doc(STATION, doc.kitchen_station)
	station.check_permission("read")
	doc.check_permission("print")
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
		if event.action == "Update preparation notes":
			payload = frappe.parse_json(event.item_quantities or "{}")
			row = next((row for row in doc.items if row.line_id == payload.get("line_id")), None)
			if row is None or not isinstance(payload.get("after"), str):
				frappe.throw(_("Invalid preparation correction."))
			lines = [
				frappe._dict(
					item_name=row.item_name, before=payload.get("before", ""), after=payload["after"]
				)
			]
		elif event.action not in ("Cancel Order", "Cancel Remake"):
			payload = frappe.parse_json(event.item_quantities or "{}")
			deltas = payload.get("deltas") if isinstance(payload, dict) else None
			if not isinstance(deltas, dict) or not deltas:
				frappe.throw(_("This cancellation has no printable item quantities."))
			items = {row.line_id: row for row in doc.items}
			for line_id, value in deltas.items():
				row = items.get(line_id)
				try:
					qty = float(value)
				except (TypeError, ValueError):
					qty = float("nan")
				if row is None or not math.isfinite(qty) or qty <= 0 or qty > row.qty:
					frappe.throw(_("This cancellation contains invalid item quantities."))
				lines.append(frappe._dict(item_name=row.item_name, qty=qty, uom=row.uom))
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
	print_format = station.get("print_format") or frappe.get_meta(TICKET).default_print_format or "Standard"
	validate_kitchen_print_format(print_format)
	return {
		"ticket": doc.name,
		"print_format": print_format,
		"html": frappe.get_print(TICKET, doc.name, print_format=print_format, doc=doc, no_letterhead=1),
	}


def validate_kitchen_print_format(name):
	if name == "Standard":
		return
	print_format = frappe.get_doc("Print Format", name)
	if print_format.disabled or print_format.doc_type != "Kitchen Order Ticket" or print_format.raw_printing:
		frappe.throw(_("Choose an enabled HTML Print Format for Kitchen Order Ticket."))
