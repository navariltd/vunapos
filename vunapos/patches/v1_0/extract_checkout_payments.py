"""Move the feature branch's two experimental fields, never replaying a payment."""

import frappe
from frappe.query_builder import Criterion
from frappe.utils import flt

from vunapos.services.checkout_receipt_service import checkout_name, checkout_receipts, create_checkout


def execute():
	doctype = "Sales Invoice"
	intent = "vunapos_checkout_payment_intent"
	marker = "vunapos_paid_by_entries"
	fields = [key for key in (intent, marker) if frappe.get_meta(doctype).has_field(key)]
	if not fields:
		return
	invoice = frappe.qb.DocType(doctype)
	filters = []
	if intent in fields:
		filters.append(invoice[intent].isnotnull() & (invoice[intent] != ""))
	if marker in fields:
		filters.append(invoice[marker] == 1)
	names = frappe.qb.from_(invoice).select(invoice.name).where(Criterion.any(filters)).run(pluck=True)
	for name in names:
		doc = frappe.get_doc(doctype, name)
		if checkout_name(doc):
			continue
		raw = doc.get(intent)
		rows = frappe.parse_json(raw) if raw else []
		if not isinstance(rows, list):
			frappe.throw(frappe._("Invalid checkout payment instructions on {0}.").format(name))
		if doc.docstatus in (1, 2):
			posted = checkout_receipts([name], include_cancelled=True).get(name, [])
			if not raw:
				rows = [dict(row, payment_entry=row.name) for row in posted]
			else:
				for row in rows:
					matches = [
						p
						for p in posted
						if p.mode_of_payment == row["mode_of_payment"] and flt(p.amount) == flt(row["amount"])
					]
					if len(matches) != 1:
						frappe.throw(
							frappe._("Review the Payment Entries for {0} before migrating.").format(name)
						)
					row["payment_entry"] = matches[0].name
		if bool(doc.get(marker)) != bool(rows):
			frappe.throw(frappe._("Cannot verify the original checkout split for {0}.").format(name))
		status = (
			{1: "Submitted", 2: "Cancelled"}.get(doc.docstatus)
			or doc.get("vunapos_queue_status")
			or "Pending"
		)
		create_checkout(doc, rows, status, historical=True)

	# Retire the two definitions only. Do not trim physical columns on a shared ERP table.
	for key in fields:
		custom = frappe.db.get_value("Custom Field", {"dt": doctype, "fieldname": key}, "name")
		if custom:
			frappe.delete_doc("Custom Field", custom)
