"""Operator-only, read-only inspection. Does not require VunaPOS DocTypes on the site."""

import json
from pathlib import Path

import frappe
from frappe.model import no_value_fields
from frappe.query_builder import Case
from frappe.query_builder.functions import Count

from vunapos.services.checkout_receipt_service import QUEUE_FIELDS
from vunapos.setup.utils import ROLE_PERMISSIONS, custom_field_definitions


def _retired(doctype):
	if doctype not in ("Sales Invoice", "POS Invoice"):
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


def _manifest():
	manifest = {}
	root = Path(__file__).resolve().parents[1]
	for path in sorted(root.glob("*/custom/*.json")):
		export = json.loads(path.read_text(encoding="utf-8"))
		fields = manifest.setdefault(export["doctype"], {})
		fields.update({field["fieldname"]: field for field in export.get("custom_fields", [])})
	for dt, rows in custom_field_definitions().items():
		manifest.setdefault(dt, {}).update({field["fieldname"]: field for field in rows})
	return manifest


def _reservation_option():
	filters = {"doc_type": "Stock Reservation Entry", "field_name": "voucher_type", "property": "options"}
	setter = frappe.db.get_value("Property Setter", filters, ["name", "value"], as_dict=True)
	options = (
		setter.value
		if setter
		else frappe.db.get_value(
			"DocField", {"parent": "Stock Reservation Entry", "fieldname": "voucher_type"}, "options"
		)
	)
	return {
		"field": "voucher_type",
		"required_option": "Sales Invoice",
		"setter": setter.name if setter else None,
		"option_present": "Sales Invoice" in (options or "").splitlines(),
	}


def report():
	"""Compare install definitions, stored Custom Fields, and actual MariaDB columns."""
	manifest = _manifest()
	roles = {}
	for role, grants in ROLE_PERMISSIONS.items():
		for dt in grants:
			roles.setdefault(dt, []).append(role)
	result = {}
	for dt in sorted(manifest.keys() | roles.keys() | {"Stock Reservation Entry"}):
		expected = manifest.get(dt, {})
		single = frappe.db.get_value("DocType", dt, "issingle")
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
					and not single
					and name not in columns
				):
					issues.append("missing_column")
			if not single and actual and actual.fieldtype == "Dynamic Link" and actual.options not in columns:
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
		result[dt] = {
			"doctype_exists": single is not None,
			"storage": "Singles" if single else "table",
			"table_exists": bool(columns),
			"fields": fields,
		}
		if dt in roles:
			present = set(
				frappe.get_all("Custom DocPerm", filters={"parent": dt, "permlevel": 0}, pluck="role")
			)
			result[dt]["configured_role_rows"] = {role: role in present for role in sorted(roles[dt])}
		if dt == "Stock Reservation Entry":
			result[dt]["reservation_option"] = _reservation_option()
	return result
