"""Queue state belongs to Checkout; invoice locks still serialize stock and posting."""

import frappe

from vunapos.services.checkout_receipt_service import QUEUE_FIELDS, checkout_name, create_checkout


def read(doc):
	state = None
	if doc.doctype in ("Sales Invoice", "POS Invoice") and doc.name:
		state = frappe.db.get_value(
			"VunaPOS Checkout",
			{"reference_doctype": doc.doctype, "reference_name": doc.name},
			list(QUEUE_FIELDS),
			as_dict=True,
		)
	state = state or frappe._dict()
	# Immediate Payment Entry checkouts have posting status but never entered the queue.
	if state.status == "Pending" or (
		state.status == "Submitted" and not state.queued_at and not state.queue_job_id
	):
		state.status = None
	return state


def write(doc, **changes):
	name = checkout_name(doc) or create_checkout(doc, [], payment_posting="Invoice").name
	frappe.db.set_value("VunaPOS Checkout", name, changes)


def active_rows(statuses, *, filters=None, permitted=False, limit=1000):
	invoice = frappe.qb.DocType("Sales Invoice")
	checkout = frappe.qb.DocType("VunaPOS Checkout")
	query = frappe.qb.get_query(
		"Sales Invoice",
		fields=[
			"name",
			"pos_profile",
			"customer",
			"customer_name",
			"currency",
			"grand_total",
			"rounded_total",
			"posting_date",
			"posting_time",
		],
		filters={"docstatus": 0, "vunapos_invoice": 1, **(filters or {})},
		ignore_permissions=not permitted,
	)
	return (
		query.inner_join(checkout)
		.on((checkout.reference_doctype == "Sales Invoice") & (checkout.reference_name == invoice.name))
		.where(checkout.status.isin(statuses))
		.select(
			checkout.name.as_("checkout"),
			checkout.status.as_("queue_status"),
			checkout.attempts.as_("queue_attempts"),
			checkout.last_error.as_("queue_error"),
			checkout.queued_at,
			checkout.started_at.as_("processing_started_at"),
		)
		.orderby(checkout.queued_at, order=frappe.qb.desc)
		.limit(limit)
	).run(as_dict=True)
