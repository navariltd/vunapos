"""Read posted checkout allocations for displays without storing duplicate invoice payments."""

import frappe
from frappe import _
from frappe.utils import flt, now_datetime


def checkout_name(doc, *, payment_entries_only=False):
	if doc.doctype not in ("Sales Invoice", "POS Invoice") or not doc.name:
		return None
	filters = {"reference_doctype": doc.doctype, "reference_name": doc.name}
	if payment_entries_only:
		filters["payment_posting"] = "Payment Entries"
	return frappe.db.get_value("VunaPOS Checkout", filters, "name")


def has_checkout_payments(doc):
	return doc.doctype == "Sales Invoice" and bool(
		frappe.db.get_value(
			"VunaPOS Checkout",
			{"reference_doctype": doc.doctype, "reference_name": doc.name},
			"expected_tenders",
		)
	)


def create_checkout(doc, rows, status="Pending", *, historical=False, payment_posting="Payment Entries"):
	checkout = frappe.new_doc("VunaPOS Checkout")
	checkout.update(
		{
			"reference_doctype": doc.doctype,
			"reference_name": doc.name,
			"expected_tenders": len(rows),
			"payment_posting": payment_posting,
			"status": status,
			"attempts": (doc.get("vunapos_queue_attempts") or 0) if historical else 0,
			"last_error": doc.get("vunapos_queue_error") if historical else None,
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
	checkout.started_at = doc.get("vunapos_queue_started_at") if historical else now_datetime()
	checkout.completed_at = doc.get("vunapos_queue_completed_at") if historical else None
	checkout.flags.ignore_links = historical
	return checkout.insert(ignore_permissions=True)


QUEUE_FIELDS = {
	"status": "vunapos_queue_status",
	"attempts": "vunapos_queue_attempts",
	"last_error": "vunapos_queue_error",
	"queued_at": "vunapos_queue_created_at",
	"started_at": "vunapos_queue_started_at",
	"completed_at": "vunapos_queue_completed_at",
	"queue_job_id": "vunapos_queue_job_id",
	"reservation_fingerprint": "vunapos_reservation_fingerprint",
}


def sync_checkout_status(doc, *, historical=False):
	name = checkout_name(doc)
	if not name:
		name = create_checkout(doc, [], historical=historical, payment_posting="Invoice").name
	values = {target: doc.get(source) for target, source in QUEUE_FIELDS.items()}
	values["status"] = values["status"] or {1: "Submitted", 2: "Cancelled"}.get(doc.docstatus, "Pending")
	values["attempts"] = values["attempts"] or 0
	frappe.db.set_value("VunaPOS Checkout", name, values)


def protect_checkout_intent(doc, method=None):
	from vunapos.services.queue_state import read

	if doc.is_new() or not read(doc).queued_at:
		return
	previous = doc.get_doc_before_save()
	if doc.docstatus == 0 and previous and previous.get("vunapos_restaurant_session"):
		frappe.throw(_("This restaurant bill is in the checkout queue. Review or retry it there."))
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
	if doc.docstatus == 1 and not (
		doc.flags.vunapos_posting_checkout_entries or doc.flags.vunapos_queue_worker
	):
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
