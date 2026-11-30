"""Presentation helpers only; service callers retain validation and permission checks."""

from frappe import _


def column(fieldname, label, fieldtype="Float", options=None):
	result = {"fieldname": fieldname, "label": _(label), "fieldtype": fieldtype, "width": 140}
	if options:
		result["options"] = options
	if fieldtype in ("Float", "Percent", "Currency"):
		result["precision"] = 2
	return result


def currency_column():
	return {
		"fieldname": "currency",
		"label": _("Currency"),
		"fieldtype": "Link",
		"options": "Currency",
		"hidden": 1,
	}


def card(summary, key, label, datatype="Int", indicator="Blue", currency=None):
	value = summary.get(key)
	return {
		"label": _(label),
		"value": value if value is not None else _("N/A"),
		"datatype": datatype if value is not None else "Data",
		"indicator": indicator,
		"currency": currency,
	}


def sla_indicator(value):
	return "Gray" if value is None else "Green" if value >= 85 else "Orange" if value >= 70 else "Red"


def bar_chart(labels, datasets, stacked=False):
	return {
		"data": {"labels": labels, "datasets": datasets},
		"type": "bar",
		"barOptions": {"stacked": stacked},
	}
