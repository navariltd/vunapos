"""Read posted checkout allocations for displays without storing duplicate invoice payments."""

import frappe
from frappe.utils import flt


def checkout_receipts(names):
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
			& (entry.docstatus == 1)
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
	if doc.get("vunapos_paid_by_entries") and doc.docstatus == 1:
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
