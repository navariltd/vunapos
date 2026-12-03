"""Read posted checkout allocations for displays without storing duplicate invoice payments."""

import frappe
from frappe import _
from frappe.utils import flt, now_datetime


def checkout_name(doc):
	if doc.doctype != "Sales Invoice" or not doc.name:
		return None
	return frappe.db.get_value(
		"VunaPOS Checkout", {"reference_doctype": doc.doctype, "reference_name": doc.name}, "name"
	)


def has_checkout_payments(doc):
	return doc.doctype == "Sales Invoice" and bool(
		frappe.db.get_value(
			"VunaPOS Checkout",
			{"reference_doctype": doc.doctype, "reference_name": doc.name},
			"expected_tenders",
		)
	)


def create_checkout(doc, rows, status="Pending", *, historical=False):
	checkout = frappe.new_doc("VunaPOS Checkout")
	checkout.update(
		{
			"reference_doctype": doc.doctype,
			"reference_name": doc.name,
			"expected_tenders": len(rows),
			"status": status,
			"attempts": doc.get("vunapos_queue_attempts") or 0,
			"last_error": doc.get("vunapos_queue_error"),
		}
	)
	for row in rows:
		checkout.append(
			"tenders",
			{
				key: row.get(key)
				for key in (
					"mode_of_payment",
					"amount",
					"reference_no",
					"reference_date",
					"gateway_payment_link",
					"payment_entry",
				)
			},
		).currency = doc.currency
	checkout.flags.from_checkout_service = True
	checkout.started_at = doc.get("vunapos_queue_started_at") or (None if historical else now_datetime())
	checkout.completed_at = doc.get("vunapos_queue_completed_at")
	checkout.flags.ignore_links = historical
	return checkout.insert(ignore_permissions=True)


def sync_checkout_status(doc):
	name = checkout_name(doc)
	if name:
		frappe.db.set_value(
			"VunaPOS Checkout",
			name,
			{
				"status": doc.vunapos_queue_status,
				"attempts": doc.vunapos_queue_attempts or 0,
				"started_at": doc.get("vunapos_queue_started_at"),
				"completed_at": doc.get("vunapos_queue_completed_at"),
				"last_error": doc.get("vunapos_queue_error"),
			},
		)


def protect_checkout_intent(doc, method=None):
	previous = doc.get_doc_before_save()
	if not (
		doc.get("vunapos_queue_status") or (previous and previous.get("vunapos_queue_status"))
	) or not checkout_name(doc):
		return
	if previous and previous.get("vunapos_queue_status") and not doc.get("vunapos_queue_status"):
		frappe.throw(_("A queued checkout cannot be removed from the queue by editing the invoice."))
	if previous and any(
		previous.get(key) != doc.get(key)
		for key in (
			"customer",
			"company",
			"currency",
			"pos_profile",
			"vunapos_session_cashier",
			"vunapos_opening_entry",
		)
	):
		frappe.throw(_("The customer, shift and payment settings of a queued checkout cannot be changed."))
	if doc.docstatus == 1 and not doc.flags.vunapos_posting_checkout_entries:
		frappe.throw(_("Submit this invoice and its payments through the checkout queue."))


def checkout_receipts(names, *, include_cancelled=False):
	if not names:
		return {}
	entry = frappe.qb.DocType("Payment Entry")
	ref = frappe.qb.DocType("Payment Entry Reference")
	rows = (
		frappe.qb.from_(entry)
		.join(ref)
		.on(ref.parent == entry.name)
		.select(
			ref.reference_name,
			entry.name,
			entry.mode_of_payment,
			ref.allocated_amount.as_("amount"),
			entry.reference_no,
			entry.reference_date,
		)
		.where(
			(ref.reference_doctype == "Sales Invoice")
			& ref.reference_name.isin(names)
			& entry.docstatus.isin([1, 2] if include_cancelled else [1])
			& (entry.vunapos_receipt_type == "Checkout Payment")
		)
		.orderby(entry.creation)
	).run(as_dict=True)
	result = {}
	for row in rows:
		row.transaction_reference = row.reference_no
		row.transaction_date = row.reference_date
		result.setdefault(row.reference_name, []).append(row)
	return result


def display_checkout_payments(doc, method=None, *args, **kwargs):
	"""Print-only projection; never save the modified document."""
	if doc.docstatus == 1 and has_checkout_payments(doc):
		rows = checkout_receipts([doc.name]).get(doc.name, [])
		doc.set("payments", [])
		for row in rows:
			doc.append(
				"payments",
				{
					"mode_of_payment": row.mode_of_payment,
					"amount": row.amount,
					"base_amount": row.amount,
					"reference_no": row.reference_no,
				},
			)
		doc.paid_amount = doc.base_paid_amount = sum(flt(row.amount) for row in rows)
