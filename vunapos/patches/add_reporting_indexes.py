"""Reporting access paths, applied after schema sync; add_index is idempotent."""

import frappe

INDEXES = [
	("Kitchen Ticket Action", ["restaurant", "branch", "occurred_at", "kitchen_station"]),
	("Kitchen Ticket Action", ["kitchen_ticket", "outcome", "occurred_at"]),
	("Kitchen Order Ticket", ["restaurant", "branch", "sent_at", "kitchen_station"]),
	("Restaurant Session", ["restaurant", "branch", "opened_at", "waiter"]),
	("Restaurant Session", ["billing_doctype", "billing_invoice"]),
]


def execute():
	for index, (doctype, fields) in enumerate(INDEXES, 1):
		frappe.db.add_index(doctype, fields, index_name=f"vunapos_reporting_{index}")
