"""Repair schema drift after field creation, before setup reads any of the fields."""

import frappe
from frappe.model import data_fieldtypes


def _physical_columns(table_names):
	# Do not use the cached list: a failed ALTER or a table trim can leave it stale.
	columns = frappe.qb.Schema("information_schema").columns
	return (
		frappe.qb.from_(columns)
		.select(columns.table_name, columns.column_name)
		.where((columns.table_schema == frappe.db.cur_db_name) & columns.table_name.isin(table_names))
	).run()


def sync_missing_custom_field_columns():
	"""Let Frappe reconcile a table once if a stored VunaPOS Custom Field is missing."""
	expected = {}
	for row in frappe.get_all(
		"Custom Field",
		filters={"module": "VunaPOS", "fieldtype": ["in", list(data_fieldtypes)], "is_virtual": 0},
		fields=["dt", "fieldname"],
	):
		expected.setdefault(row.dt, set()).add(row.fieldname)
	if not expected:
		return
	tables = {
		"tab" + dt: dt
		for dt in frappe.get_all(
			"DocType", filters={"name": ["in", list(expected)], "issingle": 0, "is_virtual": 0}, pluck="name"
		)
	}
	if not tables:
		return
	for table, column in _physical_columns(list(tables)):
		expected[tables[table]].discard(column)
	for dt in sorted(tables.values()):
		if missing := expected[dt]:
			print(f"VunaPOS: syncing {dt}; missing columns: {', '.join(sorted(missing))}")
			frappe.clear_cache(doctype=dt)
			frappe.db.updatedb(dt)
