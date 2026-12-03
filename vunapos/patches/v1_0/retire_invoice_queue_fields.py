"""Verify the sidecar backfill before removing ONLY this app's legacy queue columns."""

import frappe
from frappe.query_builder import Criterion

from vunapos.services.checkout_receipt_service import QUEUE_FIELDS


def execute():
	# Verify both tables before the first irreversible schema change. Use physical
	# columns so an interrupted migration remains verifiable after metadata deletion.
	plans = {}
	for doctype in ("Sales Invoice", "POS Invoice"):
		physical = set(frappe.db.get_table_columns(doctype))
		fields = {key: source for key, source in QUEUE_FIELDS.items() if source in physical}
		plans[doctype] = fields
		if not fields:
			continue
		source = frappe.qb.DocType(doctype)
		target = frappe.qb.DocType("VunaPOS Checkout")
		mismatch = []
		for key, legacy in fields.items():
			old = source[legacy]
			meaningful = old.isnotnull()
			if key == "attempts":
				meaningful &= old != 0
			elif key not in ("queued_at", "started_at", "completed_at"):
				meaningful &= old != ""
			mismatch.append(meaningful & (target[key].isnull() | (target[key] != old)))
		bad = (
			frappe.qb.from_(source)
			.left_join(target)
			.on((target.reference_doctype == doctype) & (target.reference_name == source.name))
			.select(source.name)
			.where(Criterion.any(mismatch))
			.limit(1)
		).run(pluck=True)
		if bad:
			frappe.throw(
				frappe._(
					"Checkout metadata for {0} {1} does not match. No queue columns were removed."
				).format(doctype, bad[0])
			)

	for doctype, fields in plans.items():
		for field in (*QUEUE_FIELDS.values(), "vunapos_queue_section"):
			name = frappe.db.get_value("Custom Field", {"dt": doctype, "fieldname": field}, "name")
			if name:
				frappe.delete_doc("Custom Field", name)
		if fields:
			frappe.db.drop_columns(doctype, list(fields.values()))
		frappe.clear_cache(doctype=doctype)
