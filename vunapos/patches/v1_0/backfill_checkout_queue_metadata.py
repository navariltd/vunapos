"""Copy legacy queue metadata without submitting, reserving or re-enqueuing anything."""

import frappe
from frappe.query_builder import Criterion

from vunapos.services.checkout_receipt_service import QUEUE_FIELDS, sync_checkout_status


def execute():
	# Before this migration every Checkout represented the Payment Entry path,
	# including zero-tender credit sales. Do not infer this from the row count.
	checkout = frappe.qb.DocType("VunaPOS Checkout")
	(
		frappe.qb.update(checkout)
		.set(checkout.payment_posting, "Payment Entries")
		.where(checkout.payment_posting.isnull() | (checkout.payment_posting == ""))
	).run()
	for doctype in ("Sales Invoice", "POS Invoice"):
		meta = frappe.get_meta(doctype)
		table = frappe.qb.DocType(doctype)
		criteria = []
		for key, source in QUEUE_FIELDS.items():
			if not meta.has_field(source):
				continue
			column = table[source]
			if key == "attempts":
				criteria.append(column > 0)
			elif key in ("queued_at", "started_at", "completed_at"):
				criteria.append(column.isnotnull())
			else:
				criteria.append(column.isnotnull() & (column != ""))
		if not criteria:
			continue
		last = ""
		while names := (
			frappe.qb.from_(table)
			.select(table.name)
			.where((table.name > last) & Criterion.any(criteria))
			.orderby(table.name)
			.limit(500)
		).run(pluck=True):
			for name in names:
				sync_checkout_status(frappe.get_doc(doctype, name), historical=True)
			last = names[-1]
