"""Operator-only, read-only inspection. Does not require VunaPOS DocTypes on the site."""

import frappe
from frappe.model import no_value_fields
from frappe.query_builder import Case
from frappe.query_builder.functions import Count

from vunapos.services.checkout_receipt_service import QUEUE_FIELDS
from vunapos.setup.utils import custom_field_definitions


def _retired(doctype):
	if doctype == "Sales Order":
		return {}
	fields = {name: "text" for name in QUEUE_FIELDS.values()}
	fields.update(
		vunapos_queue_attempts="number",
		vunapos_queue_created_at="date",
		vunapos_queue_started_at="date",
		vunapos_queue_completed_at="date",
		vunapos_queue_section="layout",
	)
	if doctype == "Sales Invoice":
		fields.update(vunapos_checkout_payment_intent="text", vunapos_paid_by_entries="number")
	return fields


def _counts(doctype, fields):
	"""One aggregate scan per affected table; no invoice values leave the database."""
	if not fields:
		return {}
	table = frappe.qb.DocType(doctype)
	query = frappe.qb.from_(table)
	for name, kind in fields.items():
		column = table[name]
		present = column.isnotnull()
		if kind == "number":
			present &= column != 0
		elif kind == "text":
			present &= column != ""
		query = query.select(Count(Case().when(present, 1)).as_(name))
	return query.run(as_dict=True)[0]


def report():
	"""Compare install definitions, stored Custom Fields, and actual MariaDB columns."""
	manifest = custom_field_definitions()
	result = {}
	for dt in ("Sales Invoice", "POS Invoice", "Sales Order"):
		expected = {f["fieldname"]: f for f in manifest[dt]}
		retired = _retired(dt)
		definitions = {
			row.fieldname: row
			for row in frappe.get_all(
				"Custom Field", filters={"dt": dt}, fields=["fieldname", "fieldtype", "options"]
			)
		}
		# Read the catalog directly: cached DocType metadata may describe a failed ALTER.
		columns = set(
			frappe.db.sql(
				"SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=%s",
				("tab" + dt,),
				pluck=True,
			)
		)
		counts = _counts(dt, {n: k for n, k in retired.items() if n in columns and k != "layout"})
		fields = {}
		for name in sorted(
			set(expected) | {n for n in definitions.keys() | columns if n.startswith("vunapos_")}
		):
			spec = expected.get(name)
			actual = definitions.get(name)
			issues = []
			if spec:
				if not actual:
					issues.append("missing_definition")
				elif actual.fieldtype != spec["fieldtype"]:
					issues.append("definition_type_mismatch")
				if (
					spec["fieldtype"] not in no_value_fields
					and not spec.get("is_virtual")
					and name not in columns
				):
					issues.append("missing_column")
			if actual and actual.fieldtype == "Dynamic Link" and actual.options not in columns:
				issues.append("missing_dynamic_link_target_column")
			fields[name] = {
				"classification": "expected" if spec else "retired" if name in retired else "unrecognized",
				"definition_type": actual.fieldtype if actual else None,
				"expected_type": spec["fieldtype"] if spec else None,
				"column_exists": name in columns,
				"issues": issues,
			}
			if actual and actual.fieldtype == "Dynamic Link":
				fields[name]["dynamic_link_target"] = actual.options
			if name in counts:
				fields[name]["rows_with_nondefault_value"] = counts[name]
		result[dt] = {"table_exists": bool(columns), "fields": fields}
	return result
