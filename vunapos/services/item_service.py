import frappe
from erpnext.accounts.doctype.pricing_rule.pricing_rule import apply_pricing_rule
from erpnext.accounts.utils import get_currency_precision
from erpnext.stock.doctype.stock_reservation_entry.stock_reservation_entry import (
	get_sre_reserved_qty_for_items_and_warehouses,
)
from erpnext.stock.get_item_details import get_item_details
from frappe import _
from frappe.utils import cint, flt, today
from pypika import Order

from vunapos.dto.item import item_to_dict
from vunapos.services.catalogue_cache import (
	get as get_catalogue_cache,
)
from vunapos.services.catalogue_cache import (
	item_search_key,
	item_structure_key,
)
from vunapos.services.catalogue_cache import (
	set as set_catalogue_cache,
)
from vunapos.services.item_group_service import retail_item_groups, validate_retail_items
from vunapos.services.item_name_search import suggested_codes
from vunapos.services.price_list_service import get_default_price_list, resolve_price_list
from vunapos.services.profile_service import resolve_pos_profile
from vunapos.utils.permissions import require_read


def _get_barcode(item_code):
	return frappe.db.get_value("Item Barcode", {"parent": item_code}, "barcode", order_by="idx asc")


def _get_item_code_from_barcode(barcode):
	return frappe.db.get_value("Item Barcode", {"barcode": barcode}, "parent")


def _get_actual_qty(item_code, warehouse):
	if not warehouse:
		return None
	return _get_actual_qty_map([item_code], warehouse).get(item_code, 0)


def _get_rate(item_code, profile, price_list=None):
	price_list = price_list or get_priority_price_list(customer=profile.customer, pos_profile=profile)
	ctx = frappe._dict(
		{
			"doctype": "Sales Invoice",
			"item_code": item_code,
			"company": profile.company,
			"customer": profile.customer,
			"selling_price_list": price_list,
			"price_list": price_list,
			"currency": profile.currency,
			"conversion_rate": 1,
			"plc_conversion_rate": 1,
			"warehouse": profile.warehouse,
			"qty": 1,
			"ignore_pricing_rule": cint(profile.get("ignore_pricing_rule")),
		}
	)
	details = get_item_details(ctx)
	return flt(details.get("price_list_rate") or details.get("rate") or 0)


def _to_item_payload(item_code, profile, barcode=None, price_list=None):
	require_read("Item", item_code)
	item = frappe.get_cached_doc("Item", item_code)
	if item.get("is_fixed_asset"):
		frappe.throw(_("Fixed Asset item {0} cannot be sold through VunaPOS.").format(item_code))
	price_list = price_list or get_priority_price_list(customer=profile.customer, pos_profile=profile)
	uom_rates = _selling_uom_rates([item], price_list, profile.customer, {item_code: item.uoms})
	uoms = []
	for row in item.get("uoms", []):
		uoms.append(
			{
				"uom": row.uom,
				"conversion_factor": row.conversion_factor,
				"rate": uom_rates.get(item_code, {}).get(row.uom),
			}
		)
	item_tax_template = next(
		(row.item_tax_template for row in item.get("taxes", []) if row.item_tax_template), None
	)
	item_tax_summary = _get_item_tax_summary_map(
		[item_tax_template] if item_tax_template else [],
		prices_include_tax=profile.get("vunapos_item_prices_include_tax"),
		profile_tax_inclusivity=_get_profile_tax_inclusivity(profile),
	)
	default_uom = item.get("sales_uom") or item.stock_uom
	default_conversion_factor = 1.0
	default_rate = uom_rates.get(item_code, {}).get(default_uom)
	for row in item.get("uoms", []):
		if row.uom == default_uom:
			default_conversion_factor = flt(row.conversion_factor) or 1.0
			break
	rate = default_rate if default_rate is not None else _get_rate(item.item_code, profile, price_list)
	bundle = _get_product_bundle_map([item.item_code], profile.warehouse).get(item.item_code, {})
	variant_count = _get_variant_count_map([item.item_code]).get(item.item_code, 0)
	actual_qty = _get_actual_qty(item.item_code, profile.warehouse)
	if bundle.get("available_qty") is not None:
		actual_qty = bundle["available_qty"]
	return item_to_dict(
		item,
		rate=rate,
		actual_qty=actual_qty,
		barcode=barcode or _get_barcode(item.item_code),
		item_tax_template=item_tax_template,
		item_tax=_with_item_tax_prices(item_tax_summary.get(item_tax_template), rate),
		uoms=uoms,
		uom=default_uom,
		conversion_factor=default_conversion_factor,
		is_product_bundle=bool(bundle),
		bundle_items=bundle.get("items", []),
		variant_count=variant_count,
	)


def _get_barcodes_by_item(item_codes):
	if not item_codes:
		return {}

	rows = frappe.get_all(
		"Item Barcode",
		filters={"parent": ["in", item_codes]},
		fields=["parent", "barcode"],
		order_by="idx asc",
	)
	barcode_map = {}
	for row in rows:
		if row.barcode:
			barcode_map.setdefault(row.parent, []).append(row.barcode)
	return barcode_map


def _get_item_tax_template_map(item_codes):
	# One `Item Tax` row per item in practice (no tax_category-based multi-row
	# selection in this client's data) - first row wins, matching what
	# get_item_details() falls back to when there's nothing to disambiguate.
	if not item_codes:
		return {}

	rows = frappe.get_all(
		"Item Tax",
		filters={"parent": ["in", item_codes]},
		fields=["parent", "item_tax_template"],
		order_by="idx asc",
	)
	template_map = {}
	for row in rows:
		if row.parent not in template_map and row.item_tax_template:
			template_map[row.parent] = row.item_tax_template
	return template_map


def _get_profile_tax_inclusivity(profile):
	if not profile.get("taxes_and_charges"):
		return {}
	template = frappe.get_cached_doc("Sales Taxes and Charges Template", profile.taxes_and_charges)
	return {
		row.account_head: bool(row.get("included_in_print_rate"))
		for row in template.get("taxes", [])
		if row.account_head
	}


def _get_item_tax_summary_map(template_names, prices_include_tax=False, profile_tax_inclusivity=None):
	if not template_names:
		return {}

	rows = frappe.get_all(
		"Item Tax Template Detail",
		filters={"parent": ["in", list(set(template_names))]},
		fields=["parent", "tax_type", "tax_rate"],
		order_by="parent asc, idx asc",
	)
	by_template = {}
	profile_tax_inclusivity = profile_tax_inclusivity or {}
	for row in rows:
		summary = by_template.setdefault(
			row.parent, {"accounts": [], "tax_rate": 0.0, "inclusive_tax_rate": 0.0}
		)
		rate = flt(row.tax_rate)
		inclusive = profile_tax_inclusivity.get(row.tax_type, bool(prices_include_tax))
		summary["tax_rate"] += rate
		if inclusive:
			summary["inclusive_tax_rate"] += rate
		summary["accounts"].append(
			{"account_head": row.tax_type, "rate": rate, "included_in_print_rate": inclusive}
		)

	for template_name, summary in by_template.items():
		summary["exclusive_tax_rate"] = summary["tax_rate"] - summary["inclusive_tax_rate"]
		summary.update(
			{
				"template": template_name,
				"inclusive": bool(summary["tax_rate"] and not summary["exclusive_tax_rate"]),
			}
		)
	return by_template


def _with_item_tax_prices(summary, rate):
	if not summary:
		return None
	precision = get_currency_precision()
	listed_rate = flt(rate, precision)
	percent = flt(summary.get("tax_rate"))
	inclusive_percent = flt(summary.get("inclusive_tax_rate"))
	net_rate = listed_rate / (1 + inclusive_percent / 100) if inclusive_percent else listed_rate
	gross_rate = net_rate * (1 + percent / 100)
	return {
		**summary,
		"net_rate": flt(net_rate, precision),
		"tax_amount": flt(gross_rate - net_rate, precision),
		"gross_rate": flt(gross_rate, precision),
	}


def _get_actual_qty_map(item_codes, warehouse):
	if not item_codes or not warehouse:
		return None

	# Avoid one stock and one reservation query per catalogue item. The initial
	# bootstrap can contain hundreds of items, so use the Bin aggregate and the
	# ERPNext batch reservation helper in one query each. Bin.reserved_stock does
	# not include every reservation source in every ERPNext release; subtracting
	# native Stock Reservation Entries keeps the displayed quantity authoritative.
	stock_rows = frappe.get_all(
		"Bin",
		filters={"item_code": ["in", item_codes], "warehouse": warehouse},
		fields=["item_code", "actual_qty"],
	)
	stock_map = {row.item_code: flt(row.actual_qty) for row in stock_rows}
	reserved_map = get_sre_reserved_qty_for_items_and_warehouses(item_codes, [warehouse])
	return {
		item_code: max(stock_map.get(item_code, 0) - flt(reserved_map.get((item_code, warehouse), 0)), 0)
		for item_code in item_codes
	}


def _get_product_bundle_map(item_codes, warehouse=None):
	"""Return active Product Bundle components and sellable bundle quantity."""
	if not item_codes:
		return {}
	bundles = frappe.get_all(
		"Product Bundle",
		filters={"new_item_code": ["in", item_codes], "disabled": 0},
		fields=["name", "new_item_code"],
	)
	if not bundles:
		return {}
	bundle_by_name = {row.name: row.new_item_code for row in bundles}
	children = frappe.get_all(
		"Product Bundle Item",
		filters={"parent": ["in", list(bundle_by_name)]},
		fields=["parent", "item_code", "qty", "uom", "idx"],
		order_by="parent asc, idx asc",
	)
	component_codes = list({row.item_code for row in children})
	component_items = {
		row.name: row
		for row in frappe.get_all(
			"Item",
			filters={"name": ["in", component_codes]} if component_codes else {"name": ""},
			fields=["name", "item_name", "stock_uom", "is_stock_item", "has_batch_no", "has_serial_no"],
		)
	}
	stock_map = _get_actual_qty_map(component_codes, warehouse) if warehouse else {}
	result = {}
	for row in children:
		component = component_items.get(row.item_code)
		result.setdefault(bundle_by_name[row.parent], []).append(
			{
				"item_code": row.item_code,
				"item_name": component.item_name if component else row.item_code,
				"qty": flt(row.qty),
				"uom": row.uom or (component.stock_uom if component else None),
				"available_qty": flt(stock_map.get(row.item_code))
				if warehouse and component and component.is_stock_item
				else None,
				"is_stock_item": bool(component.is_stock_item) if component else False,
				"has_batch_no": bool(component.has_batch_no) if component else False,
				"has_serial_no": bool(component.has_serial_no) if component else False,
			}
		)
	for bundle_code, components in result.items():
		limits = [
			flt(row["available_qty"]) / row["qty"]
			for row in components
			if row["available_qty"] is not None and row["qty"] > 0
		]
		result[bundle_code] = {
			"items": components,
			"available_qty": max(0, int(min(limits))) if limits else None,
		}
	return result


def _get_variant_count_map(item_codes):
	if not item_codes:
		return {}
	rows = frappe.get_all(
		"Item",
		filters={"variant_of": ["in", item_codes], "disabled": 0, "is_sales_item": 1, "is_fixed_asset": 0},
		fields=["variant_of"],
	)
	counts = {}
	for row in rows:
		counts[row.variant_of] = counts.get(row.variant_of, 0) + 1
	return counts


def _get_uom_rate_map(item_codes, price_list, customer=None):
	if not item_codes or not price_list:
		return {}

	current_date = today()
	item_price = frappe.qb.DocType("Item Price")
	blank_batch = item_price.batch_no.isnull() | (item_price.batch_no == "")
	blank_party = (item_price.customer.isnull() | (item_price.customer == "")) & (
		item_price.supplier.isnull() | (item_price.supplier == "")
	)
	party_match = (item_price.customer == customer) | blank_party if customer else blank_party
	rows = (
		frappe.qb.from_(item_price)
		.select(item_price.item_code, item_price.uom, item_price.price_list_rate)
		.where(item_price.selling == 1)
		.where(item_price.price_list == price_list)
		.where(item_price.item_code.isin(item_codes))
		.where(blank_batch)
		.where(party_match)
		.where((item_price.valid_from <= current_date) | item_price.valid_from.isnull())
		.where((item_price.valid_upto >= current_date) | item_price.valid_upto.isnull())
		.orderby(item_price.item_code)
		.orderby(item_price.customer, order=Order.desc)
		.orderby(item_price.valid_from, order=Order.desc)
		.orderby(item_price.modified, order=Order.desc)
	).run(as_dict=True)
	rate_map = {}
	for row in rows:
		item_rates = rate_map.setdefault(row.item_code, {})
		if row.uom not in item_rates:
			item_rates[row.uom] = flt(row.price_list_rate)
	return rate_map


def _fallback_price_list(price_list):
	if frappe.db.get_single_value("Selling Settings", "fallback_to_default_price_list"):
		fallback = frappe.db.get_single_value("Selling Settings", "selling_price_list")
		if fallback != price_list:
			return fallback


def _selling_uom_rates(items, price_list, customer, uoms):
	"""Resolve the selected list before considering the default, without per-item price queries."""
	codes = [item.name for item in items]
	fallback = _fallback_price_list(price_list)
	if not fallback:
		return _get_uom_rate_map(codes, price_list, customer)

	codes = list(dict.fromkeys(codes + [item.variant_of for item in items if item.variant_of]))
	selected = _get_uom_rate_map(codes, price_list, customer)
	default = _get_uom_rate_map(codes, fallback, customer)

	def list_rate(rates, item, uom, factor, flat):
		for code in (item.name, item.variant_of):
			prices = rates.get(code, {})
			if uom in prices:
				return prices[uom]
			for base in (item.stock_uom, None, ""):
				if base in prices:
					return prices[base] * (1 if flat else factor)
		return None

	selected_flat = frappe.get_cached_value("Price List", price_list, "price_not_uom_dependent")
	default_flat = frappe.get_cached_value("Price List", fallback, "price_not_uom_dependent")
	result = {}
	for item in items:
		factors = {row.get("uom"): flt(row.get("conversion_factor")) or 1 for row in uoms.get(item.name, [])}
		factors[item.stock_uom] = 1
		result[item.name] = {}
		for uom, factor in factors.items():
			rate = list_rate(selected, item, uom, factor, selected_flat)
			if not rate:
				default_rate = list_rate(default, item, uom, factor, default_flat)
				if default_rate is not None:
					rate = default_rate
			if rate is not None:
				result[item.name][uom] = rate
	return result


def _to_item_payload_from_row(
	item,
	rate_map,
	actual_qty_map,
	barcode_map,
	item_tax_template_map=None,
	item_tax_summary_map=None,
	uom_map=None,
	pricing_rule_map=None,
	bundle_map=None,
	variant_count_map=None,
):
	price_list_rate = rate_map.get(item.name)
	if price_list_rate is None:
		price_list_rate = flt(item.standard_rate)
	pricing_rule = (pricing_rule_map or {}).get(item.name)
	bundle = (bundle_map or {}).get(item.name, {})
	actual_qty = actual_qty_map.get(item.name, 0) if actual_qty_map is not None else None
	if bundle.get("available_qty") is not None:
		actual_qty = bundle["available_qty"]

	item_tax_template = (item_tax_template_map or {}).get(item.name)
	default_uom = item.get("sales_uom") or item.stock_uom
	default_conversion_factor = 1.0
	default_price_list_rate = price_list_rate
	for row in (uom_map or {}).get(item.name, []):
		if row.get("uom") == default_uom:
			default_conversion_factor = flt(row.get("conversion_factor")) or 1.0
			if row.get("rate") is not None:
				default_price_list_rate = flt(row.get("rate"))
			else:
				default_price_list_rate = flt(price_list_rate) * default_conversion_factor
			break
	default_rate = default_price_list_rate
	if pricing_rule and pricing_rule.get("kind") == "price":
		# Use ERPNext's effective rate for fixed-rate rules. Discount rules carry
		# only a percentage, which must be applied to the selected UOM price.
		if pricing_rule.get("rate") is not None:
			default_rate = flt(pricing_rule.get("rate"))
		else:
			default_rate = flt(default_price_list_rate) * (
				1 - flt(pricing_rule.get("discount_percentage")) / 100
			)
	return item_to_dict(
		item,
		rate=default_rate,
		price_list_rate=default_price_list_rate,
		actual_qty=actual_qty,
		barcode=barcode_map.get(item.name),
		item_tax_template=item_tax_template,
		item_tax=_with_item_tax_prices((item_tax_summary_map or {}).get(item_tax_template), default_rate),
		uoms=(uom_map or {}).get(item.name, []),
		uom=default_uom,
		conversion_factor=default_conversion_factor,
		pricing_rule=pricing_rule,
		is_product_bundle=bool(bundle),
		bundle_items=bundle.get("items", []),
		variant_count=(variant_count_map or {}).get(item.name, 0),
	)


def _get_catalogue_pricing_rule_map(
	items, rate_map, profile, customer, price_list, uom_rate_map=None, uom_map=None
):
	if not items or profile.get("ignore_pricing_rule"):
		return {}

	pricing_items = []
	for item in items:
		default_uom = item.get("sales_uom") or item.stock_uom
		conversion_factor = next(
			(
				flt(row.get("conversion_factor")) or 1.0
				for row in (uom_map or {}).get(item.name, [])
				if row.get("uom") == default_uom
			),
			1.0,
		)
		price_list_rate = (uom_rate_map or {}).get(item.name, {}).get(default_uom)
		if price_list_rate is None:
			price_list_rate = flt(rate_map.get(item.name, item.standard_rate)) * conversion_factor
		weight_per_unit = flt(item.get("weight_per_unit"))
		pricing_items.append(
			{
				"doctype": "Sales Invoice Item",
				"name": f"catalogue-{item.name}",
				"child_docname": f"catalogue-{item.name}",
				"item_code": item.name,
				"item_group": item.item_group,
				"brand": item.get("brand"),
				"qty": 1,
				"stock_qty": conversion_factor,
				"uom": default_uom,
				"stock_uom": item.stock_uom,
				"parenttype": "Sales Invoice",
				"parent": "",
				"warehouse": profile.warehouse,
				"price_list_rate": price_list_rate,
				"rate": price_list_rate,
				"conversion_factor": conversion_factor,
				"weight_per_unit": weight_per_unit,
				"total_weight": weight_per_unit * conversion_factor,
			}
		)

	# Pass a transaction document to ERPNext's evaluator. Without `doc`, dynamic
	# Pricing Rule conditions are evaluated against only the item args and rules
	# that reference invoice/customer fields silently fail in the catalogue.
	transaction_doc = frappe.new_doc("Sales Invoice")
	customer_fields = None
	transaction_doc.customer = customer
	transaction_doc.company = profile.company
	transaction_doc.currency = profile.currency
	transaction_doc.selling_price_list = price_list
	transaction_doc.posting_date = today()
	transaction_doc.pos_profile = profile.name
	if customer:
		customer_fields = frappe.db.get_value(
			"Customer", customer, ["customer_group", "territory"], as_dict=True
		)
		if customer_fields:
			transaction_doc.customer_group = customer_fields.customer_group
			transaction_doc.territory = customer_fields.territory
	pricing_context = {
		"items": pricing_items,
		"customer": customer,
		"currency": profile.currency,
		"conversion_rate": 1,
		"price_list": price_list,
		"price_list_currency": profile.currency,
		"plc_conversion_rate": 1,
		"company": profile.company,
		"transaction_date": today(),
		"ignore_pricing_rule": cint(profile.get("ignore_pricing_rule")),
		"doctype": "Sales Invoice",
		"name": "",
		"update_stock": 1,
		"pos_profile": profile.name,
	}
	if customer_fields:
		pricing_context.update(
			{
				"customer_group": customer_fields.customer_group,
				"territory": customer_fields.territory,
			}
		)
	transaction_doc.total_net_weight = sum(flt(row.get("total_weight")) for row in pricing_items)
	# Use real child Documents so ERPNext's condition evaluator can serialize the
	# transaction document. Raw dictionaries make doc.as_dict() fail, causing
	# dynamic conditions to be silently discarded.
	transaction_doc.set("items", [])
	for row in pricing_items:
		transaction_doc.append("items", row)
	# The ERPNext API expects mapping rows in args, while its condition
	# evaluator reads the real child Documents from doc.items.
	pricing_context["items"] = pricing_items
	results = apply_pricing_rule(
		pricing_context,
		doc=transaction_doc,
	)

	precision = get_currency_precision()
	pricing_rule_map = {}
	for item, result in zip(items, results, strict=True):
		if not result.get("has_pricing_rule"):
			continue
		default_uom = item.get("sales_uom") or item.stock_uom
		original_rate = (uom_rate_map or {}).get(item.name, {}).get(default_uom)
		if original_rate is None:
			conversion_factor = next(
				(
					flt(row.get("conversion_factor")) or 1.0
					for row in (uom_map or {}).get(item.name, [])
					if row.get("uom") == default_uom
				),
				1.0,
			)
			original_rate = flt(rate_map.get(item.name, item.standard_rate)) * conversion_factor
		original_rate = flt(original_rate, precision)
		if result.get("price_or_product_discount") == "Product":
			free_items = [
				{
					"item_code": row.get("item_code"),
					"item_name": row.get("item_name"),
					"qty": flt(row.get("qty")),
					"uom": row.get("uom"),
				}
				for row in result.get("free_item_data") or []
			]
			if free_items:
				pricing_rule_map[item.name] = {
					"rate": original_rate,
					"discount_percentage": 0,
					"pricing_rules": frappe.parse_json(result.get("pricing_rules") or "[]"),
					"preview_qty": 1,
					"kind": "product",
					"free_items": free_items,
				}
			continue
		if result.get("price_or_product_discount") != "Price":
			continue
		rule_rate = flt(result.get("price_list_rate") or original_rate, precision)
		margin = flt(result.get("margin_rate_or_amount"))
		if result.get("margin_type") == "Percentage":
			rate_with_margin = rule_rate * (1 + margin / 100)
		elif result.get("margin_type") == "Amount":
			rate_with_margin = rule_rate + margin
		else:
			rate_with_margin = rule_rate
		discount_amount = flt(result.get("discount_amount"))
		if not discount_amount and result.get("discount_percentage"):
			discount_amount = rate_with_margin * flt(result.discount_percentage) / 100
		effective_rate = flt(rate_with_margin - discount_amount, precision)
		if effective_rate == original_rate:
			continue
		pricing_rule_map[item.name] = {
			"rate": effective_rate,
			"discount_percentage": flt(
				(original_rate - effective_rate) / original_rate * 100 if original_rate else 0,
				2,
			),
			"pricing_rules": frappe.parse_json(result.get("pricing_rules") or "[]"),
			"preview_qty": 1,
			"kind": "price",
		}
	return pricing_rule_map


def _get_uom_map(item_codes):
	result = {item_code: [] for item_code in item_codes}
	if not item_codes:
		return result
	for row in frappe.get_all(
		"UOM Conversion Detail",
		filters={"parenttype": "Item", "parent": ["in", item_codes]},
		fields=["parent", "uom", "conversion_factor"],
		order_by="idx asc",
	):
		result.setdefault(row.parent, []).append(row)
	return result


def get_priority_price_list(customer=None, pos_profile=None):
	return get_default_price_list(customer=customer, pos_profile=pos_profile)


def _apply_scanned_uom(payload, item_code, uom, profile, price_list):
	if not uom:
		return
	if uom == payload.get("stock_uom"):
		conversion_factor = 1
		unit_rate = flt(payload.get("rate"))
	else:
		configured = next((row for row in payload.get("uoms", []) if row.get("uom") == uom), None)
		if not configured:
			frappe.throw(_("UOM {0} is not configured for item {1}.").format(uom, item_code))
		conversion_factor = flt(configured.get("conversion_factor"))
		unit_rate = configured.get("rate")
		if unit_rate is None:
			unit_rate = flt(payload.get("rate")) * conversion_factor

	if conversion_factor <= 0:
		frappe.throw(_("UOM {0} has an invalid conversion factor for item {1}.").format(uom, item_code))

	payload["uom"] = uom
	payload["conversion_factor"] = conversion_factor
	payload["rate"] = flt(unit_rate)
	payload["price_list_rate"] = flt(unit_rate)
	if payload.get("item_tax_template"):
		tax_summary = _get_item_tax_summary_map(
			[payload["item_tax_template"]],
			prices_include_tax=profile.get("vunapos_item_prices_include_tax"),
			profile_tax_inclusivity=_get_profile_tax_inclusivity(profile),
		).get(payload["item_tax_template"])
		payload["item_tax"] = _with_item_tax_prices(tax_summary, unit_rate)


class BarcodeNotFound(frappe.ValidationError):
	pass


def resolve_scanned_barcode(barcode, pos_profile=None, customer=None, price_list=None):
	"""Resolve an item, batch, or active serial identifier from a scanner value."""
	value = (barcode or "").strip()
	if not value:
		frappe.throw(_("A barcode is required"))
	profile = resolve_pos_profile(pos_profile)
	customer = customer or profile.customer
	price_list = resolve_price_list(profile, customer=customer, requested_price_list=price_list)

	item_barcode_rows = frappe.get_all(
		"Item Barcode",
		filters={"barcode": value},
		fields=["parent as item_code", "uom"],
		limit_page_length=20,
	)
	serial_rows = frappe.get_all(
		"Serial No",
		filters={"name": value, "warehouse": profile.warehouse, "status": "Active"},
		fields=["item_code", "name as serial_no", "batch_no"],
		limit_page_length=20,
	)
	batch_rows = frappe.get_all(
		"Batch",
		filters={"name": value, "disabled": 0},
		fields=["item as item_code", "name as batch_no"],
		limit_page_length=20,
	)

	groups = retail_item_groups(profile)
	item_codes = {
		row.item_code
		for row in [*item_barcode_rows, *serial_rows, *batch_rows]
		if row.item_code
		and frappe.db.get_value(
			"Item",
			{
				"name": row.item_code,
				"disabled": 0,
				"is_sales_item": 1,
				"is_fixed_asset": 0,
				**({"item_group": ["in", groups or [""]]} if groups is not None else {}),
			},
			"name",
		)
	}
	if len(item_codes) != 1:
		if not item_codes:
			frappe.throw(_("No sellable item was found for barcode {0}.").format(value), BarcodeNotFound)
		frappe.throw(_("Barcode {0} is assigned to more than one item.").format(value))

	item_code = next(iter(item_codes))
	payload = _to_item_payload(item_code, profile, barcode=value, price_list=price_list)
	barcode_row = next((row for row in item_barcode_rows if row.item_code == item_code), None)
	if barcode_row and barcode_row.uom:
		_apply_scanned_uom(payload, item_code, barcode_row.uom, profile, price_list)
	serial = next((row for row in serial_rows if row.item_code == item_code), None)
	if serial:
		if flt(payload.get("conversion_factor") or 1) != 1:
			frappe.throw(
				_("Serial-numbered item {0} cannot be scanned using multi-unit UOM {1}.").format(
					item_code, payload.get("uom")
				)
			)
		payload["scan_tracking"] = {
			"type": "serial",
			"serial_no": serial.serial_no,
			"batch_no": serial.batch_no,
		}
		return payload

	batch = next((row for row in batch_rows if row.item_code == item_code), None)
	if batch:
		from vunapos.services.batch_service import get_item_batches

		available = next(
			(
				row
				for row in get_item_batches(item_code, warehouse=profile.warehouse).get("batches", [])
				if row["batch_no"] == batch.batch_no
			),
			None,
		)
		if not available:
			frappe.throw(_("Batch {0} is not available for sale.").format(batch.batch_no))
		payload["scan_tracking"] = {
			"type": "batch",
			"batch_no": batch.batch_no,
			"available_qty": available["available_qty"],
		}

	return payload


def _search_items_uncached(
	query,
	profile,
	customer=None,
	price_list=None,
	limit=None,
	since=None,
	item_groups=None,
	item_codes=None,
	metadata_only=False,
):
	customer = customer or profile.customer
	price_list = resolve_price_list(profile, customer=customer, requested_price_list=price_list)
	query = (query or "").strip()
	requested_limit = cint(limit)
	if since:
		# Delta syncs use zero to mean "all changed rows". Do not truncate a
		# change set or the local catalogue could remain permanently stale.
		limit = requested_limit if requested_limit > 0 else 0
	else:
		max_limit = 60 if query else 500
		limit = min(requested_limit, max_limit) if requested_limit > 0 else max_limit

	barcode_item_code = _get_item_code_from_barcode(query) if query else None
	# Keep variant children out of the main catalogue. Cashiers select a template
	# first and choose its concrete variant in the variant picker; barcode scans
	# still resolve an exact variant through the separate fallback lookup below.
	filters = {"disabled": 0, "is_sales_item": 1, "is_fixed_asset": 0}
	if item_groups is not None:
		# Restaurant menus pass the resolved item groups. An empty list means
		# nothing is on the menu, so it must not fall through to "no filter".
		filters["item_group"] = ["in", list(item_groups) or [""]]
	query_filters = dict(filters)
	query_filters["variant_of"] = ["is", "not set"]
	or_filters = []
	if query:
		or_filters = [
			["Item", "item_code", "like", f"%{query}%"],
			["Item", "item_name", "like", f"%{query}%"],
		]
		# Serial and batch identifiers are inventory records, not Item fields.
		# Resolve matching item codes server-side so the browser does not need to
		# preload the complete serial/batch catalogue.
		tracked_item_codes = set()
		if len(query) >= 3:
			tracked_item_codes.update(
				frappe.get_all(
					"Batch",
					filters={"name": ["like", f"%{query}%"], "disabled": 0},
					pluck="item",
					limit_page_length=60,
				)
			)
			tracked_item_codes.update(
				frappe.get_all(
					"Serial No",
					filters={"name": ["like", f"%{query}%"]},
					pluck="item_code",
					limit_page_length=60,
				)
			)
		tracked_item_codes.discard(None)
		if tracked_item_codes:
			or_filters.append(["Item", "name", "in", list(tracked_item_codes)])
	if not profile.get("vunapos_allow_service_items"):
		# Delivery Charge Item is an internal checkout line, not a catalogue item.
		# It is loaded directly by checkout when delivery is enabled.
		query_filters["is_stock_item"] = 1
	if since:
		# Item.modified alone misses rate and stock changes: Item Price and Bin are
		# separate doctypes and neither bumps the parent Item's modified timestamp.
		changed_item_codes = set(frappe.get_all("Item", filters={"modified": [">", since]}, pluck="name"))
		if price_list:
			price_lists = [price_list]
			if fallback := _fallback_price_list(price_list):
				price_lists.append(fallback)
			changed_item_codes.update(
				frappe.get_all(
					"Item Price",
					filters={"price_list": ["in", price_lists], "modified": [">", since]},
					pluck="item_code",
				)
			)
		if profile.warehouse:
			changed_item_codes.update(
				frappe.get_all(
					"Bin",
					filters={"warehouse": profile.warehouse, "modified": [">", since]},
					pluck="item_code",
				)
			)
		query_filters["name"] = ["in", list(changed_item_codes) or [""]]
	if item_codes is not None:
		query_filters["name"] = ["in", list(item_codes) or [""]]
		query_filters.pop("variant_of", None)
	get_all_args = {
		"doctype": "Item",
		"filters": query_filters,
		"or_filters": or_filters,
		"fields": CATALOGUE_ITEM_FIELDS,
		"order_by": "item_name asc",
	}
	if limit > 0:
		get_all_args["limit_page_length"] = limit

	items = frappe.get_all(**get_all_args)
	barcode_codes = {barcode_item_code} if barcode_item_code else set()
	if len(query) >= 4 and query.isascii() and query.isdecimal():
		barcode_codes.update(
			frappe.get_all("Item Barcode", filters={"barcode": ["like", f"%{query}%"]}, pluck="parent")
		)
	if "name" in query_filters:
		barcode_codes.intersection_update(query_filters["name"][1])
	if barcode_codes:
		identifiers = frappe.get_all(
			"Item",
			filters={**query_filters, "name": ["in", sorted(barcode_codes)]},
			fields=CATALOGUE_ITEM_FIELDS,
			order_by="item_name asc",
		)
		identifiers.sort(key=lambda item: item.name != barcode_item_code)
		items = list({item.name: item for item in [*identifiers, *items]}.values())
		if limit:
			items = items[:limit]
	if query and not since and len(items) < limit:
		suggestions = suggested_codes(query, query_filters, {item.name for item in items}, limit - len(items))
		if suggestions:
			items.extend(
				frappe.get_all(
					"Item",
					filters={"name": ["in", suggestions]},
					fields=CATALOGUE_ITEM_FIELDS,
					order_by="item_name asc, name asc",
				)
			)
	return _catalogue_payloads(
		items,
		profile,
		customer,
		price_list,
		barcode_overrides={barcode_item_code: query} if barcode_item_code else None,
		metadata_only=metadata_only,
		reuse_structure=metadata_only and not query and not since,
	)


CATALOGUE_ITEM_FIELDS = [
	"name",
	"item_code",
	"item_name",
	"item_group",
	"brand",
	"description",
	"image",
	"stock_uom",
	"sales_uom",
	"weight_per_unit",
	"standard_rate",
	"is_stock_item",
	"allow_negative_stock",
	"has_batch_no",
	"has_serial_no",
	"has_variants",
	"variant_based_on",
	"variant_of",
	"modified",
]


def _item_structure(items, profile, reuse):
	key = item_structure_key(frappe.session.user, profile.name, items) if reuse else None
	if key and (cached := get_catalogue_cache(key)) is not None:
		return cached
	codes = [item.name for item in items]
	# Child-table facts, not computed prices, discounts, tax amounts or availability.
	structure = (_get_barcodes_by_item(codes), _get_item_tax_template_map(codes), _get_uom_map(codes))
	if key:
		set_catalogue_cache(key, structure, ttl=600)
	return structure


def _catalogue_payloads(
	items,
	profile,
	customer,
	price_list,
	barcode_overrides=None,
	metadata_only=False,
	reuse_structure=False,
	include_variant_ranges=True,
):
	item_codes = [item.name for item in items]
	if not item_codes:
		return []
	barcodes, item_tax_template_map, units = _item_structure(items, profile, reuse_structure)
	barcode_map = {code: values[0] for code, values in barcodes.items()}
	uom_rate_map = _selling_uom_rates(items, price_list, customer, units)
	rate_map = {}
	for item in items:
		item_code = item.name
		item_rates = uom_rate_map.get(item_code, {})
		stock_uom = item.stock_uom
		for price_uom in (stock_uom, None, ""):
			if price_uom in item_rates:
				rate_map[item_code] = item_rates[price_uom]
				break
	item_tax_summary_map = _get_item_tax_summary_map(
		item_tax_template_map.values(),
		prices_include_tax=profile.get("vunapos_item_prices_include_tax"),
		profile_tax_inclusivity=_get_profile_tax_inclusivity(profile),
	)
	uom_map = {
		code: [dict(row, rate=uom_rate_map.get(code, {}).get(row["uom"])) for row in rows]
		for code, rows in units.items()
	}
	bundle_map = _get_product_bundle_map(item_codes)
	variant_count_map = _get_variant_count_map(item_codes)
	pricing_rule_map = _get_catalogue_pricing_rule_map(
		items,
		rate_map,
		profile,
		customer,
		price_list,
		uom_rate_map,
		uom_map,
	)
	barcode_map.update(barcode_overrides or {})

	rows = [
		_to_item_payload_from_row(
			item,
			rate_map,
			None,
			barcode_map,
			item_tax_template_map,
			item_tax_summary_map,
			uom_map,
			pricing_rule_map,
			bundle_map,
			variant_count_map,
		)
		| {"barcodes": barcodes.get(item.name, [])}
		for item in items
	]
	# Restaurant menus constrain eligible variants after catalogue lookup.
	if include_variant_ranges and profile.get("vunapos_pos_mode") != "Restaurant":
		annotate_variant_price_ranges(rows, profile, customer, price_list)
	return rows if metadata_only else _with_live_stock(rows, profile.warehouse)


def annotate_variant_price_ranges(items, profile, customer=None, price_list=None, eligible=None):
	"""Display ranges from the same variant pricing pipeline as the chooser.

	Fetch all variants in one batch, independent of the catalogue search/page.
	Menu eligibility is applied before pricing; no template placeholder prices.
	"""
	templates = {row["item_code"]: row for row in items if row.get("has_variants")}
	if not templates:
		return
	groups = retail_item_groups(profile)
	variants = frappe.get_all(
		"Item",
		filters={
			"variant_of": ["in", list(templates)],
			"disabled": 0,
			"is_sales_item": 1,
			"is_fixed_asset": 0,
			**({"item_group": ["in", groups or [""]]} if groups is not None else {}),
		},
		fields=CATALOGUE_ITEM_FIELDS,
	)
	variants = [row for row in variants if eligible is None or eligible(row)]
	for row in variants:
		require_read("Item", row.name)
	customer = customer or profile.customer
	price_list = resolve_price_list(profile, customer=customer, requested_price_list=price_list)
	priced = _catalogue_payloads(
		variants, profile, customer, price_list, metadata_only=True, include_variant_ranges=False
	)
	ranges = {}
	for row in priced:
		tax = row.get("item_tax") or {}
		rate = tax.get("gross_rate") if tax.get("tax_rate") else row.get("rate")
		if rate is not None:
			ranges.setdefault(row["variant_of"], []).append(flt(rate))
	for code, template in templates.items():
		values = ranges.get(code, [])
		template["variant_price_range"] = {"min": min(values), "max": max(values)} if values else None


def _with_live_stock(rows, warehouse):
	"""Overlay current stock and reservations without modifying cached metadata."""
	codes = dict.fromkeys(row["item_code"] for row in rows)
	for row in rows:
		codes.update(dict.fromkeys(c["item_code"] for c in row["bundle_items"] if c["is_stock_item"]))
	stock = _get_actual_qty_map(list(codes), warehouse)
	result = []
	for row in rows:
		components = [
			c | {"available_qty": (stock or {}).get(c["item_code"], 0) if c["is_stock_item"] else None}
			for c in row["bundle_items"]
		]
		limits = [c["available_qty"] / c["qty"] for c in components if c["is_stock_item"] and c["qty"] > 0]
		qty = stock.get(row["item_code"], 0) if stock is not None else None
		result.append(
			row | {"actual_qty": max(0, int(min(limits))) if limits else qty, "bundle_items": components}
		)
	return result


def search_items(
	query=None,
	pos_profile=None,
	customer=None,
	price_list=None,
	limit=None,
	since=None,
	item_groups=None,
	item_codes=None,
):
	"""Search the POS catalogue, using a short-lived Redis snapshot for stable reads."""
	profile = resolve_pos_profile(pos_profile)
	groups = retail_item_groups(profile)
	if groups is not None:
		item_groups = groups if item_groups is None else sorted(set(groups).intersection(item_groups))
	if since or frappe.flags.in_test:
		return _search_items_uncached(
			query, profile, customer, price_list, limit, since, item_groups, item_codes
		)
	resolved_customer = customer or profile.customer
	resolved_price_list = resolve_price_list(
		profile, customer=resolved_customer, requested_price_list=price_list
	)
	key = item_search_key(
		frappe.session.user,
		(query or "").strip(),
		profile.name,
		resolved_customer,
		resolved_price_list,
		cint(limit),
		item_groups,
		item_codes,
	)
	cached = get_catalogue_cache(key)
	if cached is None:
		cached = _search_items_uncached(
			query,
			profile,
			resolved_customer,
			resolved_price_list,
			limit,
			None,
			item_groups,
			item_codes,
			metadata_only=True,
		)
		set_catalogue_cache(key, cached)
	return _with_live_stock(cached, profile.warehouse)


def _stock_request(item_codes, pos_profile):
	if not isinstance(item_codes, list) or not 1 <= len(item_codes) <= 200:
		frappe.throw(_("Choose between 1 and 200 items."))
	if any(not isinstance(code, str) or not code.strip() for code in item_codes):
		frappe.throw(_("Invalid item code."))
	codes = list(dict.fromkeys(item_codes))
	profile = resolve_pos_profile(pos_profile)
	validate_retail_items(profile, codes, allow_delivery=True)
	for code in codes:
		require_read("Item", code)
	return codes, profile


def _stock_quantities(codes, profile):
	quantities = _get_actual_qty_map(codes, profile.warehouse) or dict.fromkeys(codes)
	for code, bundle in _get_product_bundle_map(codes, profile.warehouse).items():
		if bundle["available_qty"] is not None:
			quantities[code] = bundle["available_qty"]
	return quantities


def get_stock_quantities(item_codes, pos_profile):
	"""Live, stock-UOM quantities only. The till cannot choose another warehouse."""
	return _stock_quantities(*_stock_request(item_codes, pos_profile))


def checkout_item_facts(item_codes, pos_profile, customer=None, price_list=None):
	"""Fresh stock and UOM prices for the pre-submit check, not a catalogue search."""
	codes, profile = _stock_request(item_codes, pos_profile)
	if customer:
		require_read("Customer", customer)
	# Never mutate the cached POS Profile to apply a transaction's customer.
	context = frappe._dict(profile.as_dict())
	context.customer = customer or profile.customer
	price_list = resolve_price_list(profile, customer=context.customer, requested_price_list=price_list)
	quantities = _stock_quantities(codes, profile)
	items = [frappe.get_cached_doc("Item", code) for code in codes]
	rates = _selling_uom_rates(items, price_list, context.customer, {item.name: item.uoms for item in items})
	result = []
	for item in items:
		code = item.name
		if item.get("is_fixed_asset"):
			frappe.throw(_("Fixed Asset item {0} cannot be sold through VunaPOS.").format(code))
		item_rates = rates.get(code, {})
		rate = item_rates.get(item.sales_uom or item.stock_uom)
		if rate is None:
			rate = _get_rate(code, context, price_list)
		uoms = [
			{"uom": row.uom, "conversion_factor": row.conversion_factor, "rate": item_rates.get(row.uom)}
			for row in item.get("uoms", [])
		]
		row = item_to_dict(item, rate=rate, uoms=uoms, actual_qty=quantities[code])
		result.append(
			{
				key: row[key]
				for key in (
					"item_code",
					"item_name",
					"actual_qty",
					"is_stock_item",
					"allow_negative_stock",
					"stock_uom",
					"uoms",
					"rate",
					"price_list_rate",
				)
			}
		)
	return result


def get_item_details_for_pos(item_code, pos_profile=None, customer=None, price_list=None):
	profile = resolve_pos_profile(pos_profile)
	validate_retail_items(profile, [item_code], allow_delivery=True)
	if customer:
		profile.customer = customer
	price_list = resolve_price_list(
		profile,
		customer=profile.customer,
		requested_price_list=price_list,
	)
	if not frappe.db.exists("Item", item_code):
		frappe.throw(_("Item {0} does not exist").format(item_code))
	return _to_item_payload(item_code, profile, price_list=price_list)


def get_product_bundle_details(item_code, pos_profile=None, customer=None, price_list=None):
	profile = resolve_pos_profile(pos_profile)
	validate_retail_items(profile, [item_code])
	price_list = resolve_price_list(
		profile, customer=customer or profile.customer, requested_price_list=price_list
	)
	bundle = _get_product_bundle_map([item_code], profile.warehouse).get(item_code)
	if not bundle:
		frappe.throw(_("Item {0} is not an active Product Bundle").format(item_code))
	return {
		"item_code": item_code,
		"price_list": price_list,
		"warehouse": profile.warehouse,
		"available_qty": bundle.get("available_qty"),
		"items": bundle.get("items", []),
	}


def get_template_variants(template_item_code, pos_profile=None, customer=None, price_list=None):
	profile = resolve_pos_profile(pos_profile)
	validate_retail_items(profile, [template_item_code])
	groups = retail_item_groups(profile)
	customer = customer or profile.customer
	price_list = resolve_price_list(profile, customer=customer, requested_price_list=price_list)
	template = frappe.get_cached_doc("Item", template_item_code)
	if template.get("is_fixed_asset"):
		frappe.throw(_("Fixed Asset item {0} cannot be sold through VunaPOS.").format(template_item_code))
	if not template.has_variants:
		frappe.throw(_("Item {0} is not a variant template").format(template_item_code))
	variants = frappe.get_all(
		"Item",
		filters={
			"variant_of": template_item_code,
			"disabled": 0,
			"is_sales_item": 1,
			"is_fixed_asset": 0,
			**({"item_group": ["in", groups or [""]]} if groups is not None else {}),
		},
		fields=CATALOGUE_ITEM_FIELDS,
		order_by="item_name asc",
	)
	attribute_rows = frappe.get_all(
		"Item Variant Attribute",
		filters={"parent": ["in", [row.name for row in variants]]} if variants else {"parent": ""},
		fields=["parent", "attribute", "attribute_value", "idx"],
		order_by="parent asc, idx asc",
	)
	attributes = {}
	for row in attribute_rows:
		attributes.setdefault(row.parent, []).append(
			{"attribute": row.attribute, "value": row.attribute_value}
		)
	for row in variants:
		require_read("Item", row.name)
	variant_items = _catalogue_payloads(variants, profile, customer, price_list)
	for item in variant_items:
		item["attributes"] = attributes.get(item["item_code"], [])
	if profile.get("vunapos_pos_mode") == "Restaurant" and profile.get("vunapos_restaurant"):
		from vunapos.services.kitchen_service import classify_items

		classify_items(profile.vunapos_restaurant, variant_items, branch=profile.vunapos_branch)
		from vunapos.services.restaurant_availability_service import annotate

		# This endpoint has no table context: apply item/template pauses here;
		# exact floor station availability is rechecked on restaurant placement.
		annotate(profile.vunapos_restaurant, profile.vunapos_branch, variant_items, all_floors=True)
	return {
		"template": {
			"item_code": template.name,
			"item_name": template.item_name,
			"description": template.description,
			"variant_based_on": template.variant_based_on,
		},
		"variants": variant_items,
	}
