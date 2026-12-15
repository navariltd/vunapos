"""Restaurant-only recipe promises. Ordinary Sales Orders never enter this path.

Preview checks are advisory. Send locks aggregate stock keys and creates native
Work Orders / reservations in the same transaction as the Sales Order and KOT.
Manufacture remains ERPNext's job; its Work Order reserves output to this order.
"""

from collections import defaultdict
from contextlib import contextmanager
from contextvars import ContextVar
from math import isfinite

import frappe
from frappe import _
from frappe.utils import cint, flt

from vunapos.services.kitchen_service import fail, route_lines

_round_recipes = ContextVar("vunapos_round_recipes", default=None)


@contextmanager
def round_recipe_scope():
	"""Share only native BOM expansions between preflight and the submit hook."""
	token = _round_recipes.set({})
	try:
		yield
	finally:
		_round_recipes.reset(token)


def annotate_menu_recipe_stock(profile, items, floor):
	"""Advisory stock for one selling unit of the base dish; never expose ingredient balances."""
	from vunapos.services.kitchen_service import allowed_stations, station_matches

	dishes = {
		i["item_code"]: i
		for i in items
		if i.get("is_qsr")
		and i.get("is_stock_item")
		and not i.get("has_variants")
		and not i.get("ordering_paused")
	}
	if not dishes or not frappe.has_permission("Kitchen Station", "read"):
		return
	restaurant, branch = profile.vunapos_restaurant, profile.vunapos_branch
	permitted = {s.name for s in allowed_stations(restaurant, branch, floor)}
	matches = station_matches(restaurant, dishes, branch, floor)
	warehouses = (
		dict(
			frappe.get_all(
				"Kitchen Station",
				filters={"name": ["in", list(permitted)]},
				fields=["name", "raw_material_warehouse"],
				as_list=True,
			)
		)
		if permitted
		else {}
	)
	routed = {}
	for code, stations in matches.items():
		candidates = stations & permitted
		if len(candidates) == 1 and (warehouse := warehouses.get(next(iter(candidates)))):
			routed[code] = warehouse
	if not routed:
		return
	recipes = frappe.get_all(
		"BOM",
		filters={
			"item": ["in", list(routed)],
			"company": profile.company,
			"is_default": 1,
			"is_active": 1,
			"docstatus": 1,
			"track_semi_finished_goods": 0,
		},
		fields=["name", "item", "quantity"],
	)
	if not recipes:
		return
	# The same exploded stock rows used by plan_stock, fetched once for the menu.
	row, material = frappe.qb.DocType("BOM Explosion Item"), frappe.qb.DocType("Item")
	ingredients = (
		frappe.qb.from_(row)
		.join(material)
		.on(material.name == row.item_code)
		.select(
			row.parent,
			row.item_code,
			row.stock_qty,
			row.sourced_by_supplier,
			row.include_item_in_manufacturing,
		)
		.where(
			row.parent.isin([r.name for r in recipes]) & (row.docstatus < 2) & (material.is_stock_item == 1)
		)
	).run(as_dict=True)
	demand = defaultdict(lambda: defaultdict(float))
	unsupported = set()
	for part in ingredients:
		if part.stock_qty <= 0:
			continue
		if part.sourced_by_supplier or not part.include_item_in_manufacturing:
			unsupported.add(part.parent)
		demand[part.parent][part.item_code] += flt(part.stock_qty)
	if not demand:
		return
	balances = {
		(b.item_code, b.warehouse): flt(b.actual_qty) - flt(b.reserved_stock)
		for b in frappe.get_all(
			"Bin",
			filters={
				"item_code": ["in", list({p.item_code for p in ingredients})],
				"warehouse": ["in", list(set(routed.values()))],
			},
			fields=["item_code", "warehouse", "actual_qty", "reserved_stock"],
		)
	}
	for recipe in recipes:
		if recipe.name in unsupported or not demand[recipe.name] or not recipe.quantity:
			continue
		item = dishes[recipe.item]
		factor = flt(item.get("conversion_factor") or 1)
		item["recipe_available"] = all(
			balances.get((code, routed[recipe.item]), 0) + 0.000001 >= qty * factor / recipe.quantity
			for code, qty in demand[recipe.name].items()
		)
	return {
		r.item: (r.name, routed[r.item], {code: qty / r.quantity for code, qty in demand[r.name].items()})
		for r in recipes
		if r.name not in unsupported and demand[r.name] and r.quantity > 0
	}


def _can_read_balances():
	from frappe.model import get_permitted_fields

	can_read = frappe.has_permission("Bin", "read")
	return can_read and {"item_code", "warehouse", "actual_qty", "reserved_stock"}.issubset(
		get_permitted_fields("Bin")
	)


def _readable_boms(names):
	from frappe.model import get_permitted_fields

	if not names:
		return set()
	can_read_bom = frappe.has_permission("BOM", "read")
	if (
		can_read_bom
		and "quantity" in get_permitted_fields("BOM")
		and frappe.get_meta("BOM").get_field("exploded_items").permlevel
		in frappe.get_meta("BOM").get_permlevel_access()
		and {"item_code", "stock_qty"}.issubset(get_permitted_fields("BOM Explosion Item", parenttype="BOM"))
	):
		return set(
			frappe.get_list(
				"BOM",
				filters={"name": ["in", list(names)]},
				pluck="name",
				limit_page_length=0,
			)
		)
	return set()


def menu_stock_snapshot(profile, items, groups, recipes, *, scope=None):
	"""Only export balances and recipes visible to the cashier. Missing facts mean live validation."""
	from time import time

	if not _can_read_balances():
		return None
	allowed = _readable_boms({recipe[0] for recipe in recipes.values()})
	pools = {}
	specs = {}

	def pool(code, warehouse):
		return pools.setdefault((code, warehouse), str(len(pools)))

	for item in items:
		code = item["item_code"]
		if (
			item.get("ordering_paused")
			or item.get("has_variants")
			or item.get("is_product_bundle")
			or item.get("has_batch_no")
			or item.get("has_serial_no")
		):
			continue
		warehouse = profile.warehouse
		base = {}
		if item.get("is_qsr"):
			recipe = recipes.get(code)
			if not recipe or recipe[0] not in allowed:
				continue
			_, warehouse, parts = recipe
			base = {pool(material, warehouse): qty for material, qty in parts.items()}
		elif item.get("is_stock_item") and not item.get("allow_negative_stock"):
			base[pool(code, warehouse)] = 1
		units = {
			row["uom"]: row["conversion_factor"]
			for row in item.get("uoms") or []
			if row.get("conversion_factor")
		}
		if item.get("stock_uom"):
			units[item["stock_uom"]] = 1
		if item.get("uom") and item.get("conversion_factor"):
			units[item["uom"]] = item["conversion_factor"]
		options = {}
		required = {}
		for group in groups.get(code, []):
			required[group["name"]] = [group["min_selections"], group["max_selections"]]
			options[group["name"]] = {}
			for option in group["options"]:
				if not option["available"] or option.get("tracked_addon"):
					continue
				parts = {}
				if (
					option["addon_item"]
					and option.get("stock_addon")
					and (item.get("is_qsr") or not option.get("negative_addon"))
				):
					if not option.get("stock_factor"):
						continue
					parts[pool(option["addon_item"], warehouse)] = (
						option["addon_qty"] * option["stock_factor"]
					)
				options[group["name"]][option["name"]] = parts
		specs[code] = {"units": units, "base": base, "options": options, "limits": required}
	snapshot = {
		"version": 1,
		"expires": int(time() * 1000) + 60000,
		"balances": _read_pool_balances(pools),
		"items": specs,
	}
	if scope and pools:
		from vunapos.services.restaurant_balance_subscription import subscribe

		revision = subscribe(profile, scope, pools, allowed, list(specs))
		if revision:
			snapshot["mapping_revision"] = revision
	return snapshot


def _read_pool_balances(pools):
	balances = {}
	if pools:
		for row in frappe.get_list(
			"Bin",
			filters={
				"warehouse": ["in", list({wh for _, wh in pools if wh})],
				"item_code": ["in", list({code for code, _ in pools})],
			},
			fields=["item_code", "warehouse", "actual_qty", "reserved_stock"],
			limit_page_length=0,
		):
			key = pools.get((row.item_code, row.warehouse))
			if key is not None and row.actual_qty is not None and row.reserved_stock is not None:
				balances[key] = max(0, flt(row.actual_qty) - flt(row.reserved_stock))
	return balances


def validate_quantity_unit(qty, uom, item_code, dish=None, bom=None):
	if not isfinite(qty) or qty <= 0:
		fail("INVALID_QTY", _("Quantities for {0} must be finite and greater than zero.").format(item_code))
	if (
		uom
		and cint(frappe.get_cached_value("UOM", uom, "must_be_whole_number"))
		and abs(qty - round(qty)) > 0.000001
	):
		item_name = frappe.get_cached_value("Item", item_code, "item_name") or item_code
		message = (
			_(
				"Cannot prepare {0}: recipe {1} requires {2} {3} of {4}, but {3} only allows whole numbers. Use a valid recipe batch quantity or correct the ingredient's recipe/UOM."
			).format(dish, bom, qty, uom, item_name)
			if dish
			else _(
				"Cannot order {0}: {1} {2} is fractional, but {2} only allows whole numbers. Adjust the quantity or select an appropriate UOM."
			).format(item_name, qty, uom)
		)
		fail(
			"RESTAURANT_FRACTIONAL_UOM",
			message,
			{
				"item_code": item_code,
				"item_name": item_name,
				"quantity": qty,
				"uom": uom,
				"dish": dish,
				"bom": bom,
			},
		)


def plan_stock(profile, lines):
	from erpnext.manufacturing.doctype.bom.bom import get_bom_items_as_dict

	from vunapos.services.invoice_service import _resolve_item_uom

	demand, production, direct = defaultdict(float), [], []
	recipes = _round_recipes.get()
	if recipes is None:
		recipes = {}  # standalone cart validation or later submission of a draft
	for line in lines:
		source = line.get("source") or line
		item = frappe.get_cached_doc("Item", line.item_code)
		_uom, factor = _resolve_item_uom(item.name, source.get("uom"))
		qty = flt(source.qty) * factor
		if not isfinite(qty) or qty <= 0:
			fail("INVALID_QTY", _("Preparation quantities must be finite and greater than zero."))
		validate_quantity_unit(flt(source.qty), _uom, item.name)
		validate_quantity_unit(qty, item.stock_uom, item.name)
		station = (
			frappe.get_cached_doc("Kitchen Station", line.routed_station) if line.routed_station else None
		)
		if station and not line.get("parent_line_id"):
			bom_row = frappe.db.get_value(
				"BOM",
				{
					"item": item.name,
					"company": profile.company,
					"is_default": 1,
					"is_active": 1,
					"docstatus": 1,
				},
				["name", "modified"],
			)
			if not item.is_stock_item or not bom_row:
				fail(
					"QSR_BOM_REQUIRED",
					_("QSR item {0} needs an active, submitted default BOM and must be a stock item.").format(
						item.item_name
					),
				)
			bom, modified = bom_row
			if not station.raw_material_warehouse:
				fail(
					"QSR_WAREHOUSE_REQUIRED",
					_("Set a raw-material warehouse on kitchen station {0}.").format(station.station_name),
				)
			if frappe.get_cached_value("BOM", bom, "track_semi_finished_goods"):
				fail(
					"QSR_BOM_UNSUPPORTED",
					_("QSR currently requires a BOM without semi-finished-goods tracking: {0}.").format(bom),
				)
			key = (profile.company, bom, modified, qty)
			if key not in recipes:
				recipes[key] = get_bom_items_as_dict(
					bom, profile.company, qty=qty, fetch_exploded=1, fetch_qty_in_stock_uom=True
				)
			materials = recipes[key]
			# Native BOM expansion already excludes non-stock inputs. Keys can
			# include operation identifiers; always aggregate by row.item_code.
			stock_materials = [row for row in materials.values() if flt(row.qty) > 0]
			if any(
				row.get("sourced_by_supplier") or not row.get("include_item_in_manufacturing")
				for row in stock_materials
			):
				fail(
					"QSR_BOM_UNSUPPORTED",
					_(
						"QSR recipes must contain internally consumed ingredients. Check supplier-sourced or excluded ingredients in {0}."
					).format(bom),
				)
			if not stock_materials:
				fail("QSR_BOM_REQUIRED", _("BOM {0} has no stock ingredients to prepare.").format(bom))
			for row in stock_materials:
				validate_quantity_unit(flt(row.qty), row.stock_uom, row.item_code, item.item_name, bom)
				demand[(row.item_code, station.raw_material_warehouse)] += flt(row.qty)
			production.append(frappe._dict(line=line, bom=bom, qty=qty, station=station))
		elif item.is_stock_item:
			# Direct-sale items retain the existing negative-stock policy. A QSR
			# ingredient/add-on must always be physically available, however.
			if not station and item.allow_negative_stock and not item.has_batch_no and not item.has_serial_no:
				continue
			warehouse = station.raw_material_warehouse if station else profile.warehouse
			if not warehouse:
				fail(
					"QSR_WAREHOUSE_REQUIRED",
					_("Configure the stock warehouse for {0}.").format(item.item_name),
				)
			demand[(item.name, warehouse)] += qty
			direct.append(frappe._dict(line=line, warehouse=warehouse, qty=qty))
		elif frappe.db.exists("Product Bundle", {"new_item_code": item.name, "disabled": 0}):
			fail(
				"RESTAURANT_BUNDLE_UNSUPPORTED",
				_(
					"Use individual menu items or a QSR recipe for {0}; direct-sale bundle reservations are not supported yet."
				).format(item.item_name),
			)
	return frappe._dict(demand=demand, production=production, direct=direct)


def check_stock(plan, lock=False):
	from erpnext.stock.doctype.stock_reservation_entry.stock_reservation_entry import (
		get_available_qty_to_reserve,
	)
	from erpnext.stock.utils import get_or_make_bin

	shortages = []
	for (code, warehouse), required in sorted(plan.demand.items()):
		if lock:
			# Same lock order for all rounds, held through native reservation creation.
			frappe.db.get_value("Bin", get_or_make_bin(code, warehouse), "name", for_update=True)
			available = flt(get_available_qty_to_reserve(code, warehouse))
		else:
			row = frappe.db.get_value(
				"Bin",
				{"item_code": code, "warehouse": warehouse},
				["actual_qty", "reserved_stock"],
				as_dict=True,
			)
			available = flt(row.actual_qty) - flt(row.reserved_stock) if row else 0
		if required > available + 0.000001:
			item_name, uom = frappe.get_cached_value("Item", code, ["item_name", "stock_uom"])
			shortages.append(
				{
					"item_code": code,
					"item_name": item_name,
					"required_qty": required,
					"available_qty": max(0, available),
					"uom": uom,
					"warehouse": warehouse,
				}
			)
	if shortages:
		row = shortages[0]
		fail(
			"RESTAURANT_STOCK_SHORTAGE",
			_(
				"Insufficient stock for {0}: this round needs {1} {2}, but only {3} {2} is available in {4}."
			).format(
				row["item_name"], row["required_qty"], row["uom"], row["available_qty"], row["warehouse"]
			),
			{"shortages": shortages},
		)


def preview_cart(
	pos_profile, service_type, items, table=None, customer=None, price_list=None, *, prepared=None
):
	from vunapos.dto.invoice import invoice_to_dict
	from vunapos.services.invoice_service import (
		_append_cart_items,
		_build_sales_order_doc,
		_recalculate,
		_resolve_item_uom,
	)
	from vunapos.services.restaurant_order_service import (
		_apply_header_pricing,
		_new_lines,
		_restaurant_profile,
		_validate_lines,
	)

	profile = _restaurant_profile(pos_profile)
	from vunapos.services.service_type_service import resolve_service_type

	if resolve_service_type(profile, service_type)["requires_table"] and not table:
		fail("TABLE_REQUIRED", _("Select a table before adding dine-in items."))
	if table:
		from vunapos.services.menu_service import resolve_table_floor

		resolve_table_floor(profile.name, table)
	lines = prepared
	if lines is None:
		items = frappe.parse_json(items) if isinstance(items, str) else items
		if (
			not isinstance(items, list)
			or len(items) > 500
			or any(not isinstance(item, dict) for item in items)
		):
			fail("INVALID_RESTAURANT_CART", _("Provide a list of no more than 500 cart items."))
		lines = _new_lines(items)
		_validate_lines(profile, service_type, table, lines, price_list=price_list, customer=customer)
	for line in lines:
		uom, factor = _resolve_item_uom(line.item_code, line.uom)
		validate_quantity_unit(flt(line.qty), uom, line.item_code)
		validate_quantity_unit(
			flt(line.qty) * factor,
			frappe.get_cached_value("Item", line.item_code, "stock_uom"),
			line.item_code,
		)
	doc, profile = _build_sales_order_doc(
		pos_profile=profile.name, customer=customer, price_list=price_list, service_type=service_type
	)
	doc.vunapos_restaurant = profile.vunapos_restaurant
	doc.vunapos_branch = profile.vunapos_branch
	doc.vunapos_restaurant_table = table
	_append_cart_items(
		doc,
		profile,
		[{**line, "item_note": line.note} for line in lines],
	)
	for row, line in zip(doc.items, lines, strict=True):
		row.vunapos_line_id = line.line_id
		row.vunapos_parent_line_id = line.get("parent_line_id")
	_apply_header_pricing(doc, profile, price_list)
	_recalculate(doc, profile, price_list)
	result = invoice_to_dict(doc)
	for row, payload in zip(doc.items, result["items"], strict=True):
		payload["row_name"] = row.get("vunapos_line_id") or f"preview-free:{row.idx}:{row.item_code}"
		payload["restaurant_parent_line_id"] = row.get("vunapos_parent_line_id")
	return result


def validate_cart(
	pos_profile, service_type, items, table=None, customer=None, kitchen_routing=None, price_list=None
):
	from vunapos.services.restaurant_order_service import _new_lines, _restaurant_profile, _validate_lines

	profile = _restaurant_profile(pos_profile)
	from vunapos.services.service_type_service import resolve_service_type

	if resolve_service_type(profile, service_type)["requires_table"] and not table:
		fail("TABLE_REQUIRED", _("Select a table before adding dine-in items."))
	items = frappe.parse_json(items) if isinstance(items, str) else items
	if not isinstance(items, list) or len(items) > 500 or any(not isinstance(item, dict) for item in items):
		fail("INVALID_RESTAURANT_CART", _("Provide a list of no more than 500 cart items."))
	lines = _new_lines(items)
	_validate_lines(profile, service_type, table, lines, price_list=price_list, customer=customer)
	from vunapos.services.menu_service import resolve_table_floor

	route_lines(
		profile.vunapos_restaurant,
		lines,
		kitchen_routing,
		branch=profile.vunapos_branch,
		floor=resolve_table_floor(profile.name, table),
	)
	plan = plan_stock(profile, lines)
	selected_tracking(profile, lines)
	check_stock(plan)
	return {
		"valid": True,
		"qsr_items": [entry.line.item_code for entry in plan.production],
		"invoice": preview_cart(
			pos_profile, service_type, items, table, customer, price_list, prepared=lines
		),
	}


def selected_tracking(profile, lines):
	"""Validate manual selections in stock UOM against the order warehouse."""
	from vunapos.services.batch_service import validate_serial_allocation
	from vunapos.services.invoice_service import _manual_batch_allocations, _resolve_item_uom

	selected, serials, totals = {}, set(), defaultdict(float)
	for line in lines:
		batches, units = line.get("batch_allocations"), line.get("serial_allocations")
		if not (batches or units):
			continue
		allocations = units or batches
		if not isinstance(allocations, list) or not all(isinstance(row, dict) for row in allocations):
			fail("INVALID_TRACKING", _("Provide a list of batch or serial selections."))
		item = frappe.get_cached_doc("Item", line.item_code)
		if (
			line.get("routed_station")
			or not item.is_stock_item
			or bool(units) != bool(item.has_serial_no)
			or (batches and (units or not item.has_batch_no))
		):
			fail(
				"INVALID_TRACKING",
				_("Cannot select these batches or serial numbers for {0}.").format(item.name),
			)
		qty = flt(line.qty) * _resolve_item_uom(item.name, line.uom)[1]
		entries = []
		if units:
			# The validator fills in batch numbers; keep the original retry payload unchanged.
			for row in validate_serial_allocation(
				item.name, qty, [dict(unit) for unit in units], warehouse=profile.warehouse
			):
				if row["serial_no"] in serials:
					fail(
						"DUPLICATE_SERIAL",
						_("Serial number {0} is already on this order.").format(row["serial_no"]),
					)
				serials.add(row["serial_no"])
				entries.append({"serial_no": row["serial_no"], "batch_no": row.get("batch_no"), "qty": 1})
		else:
			for row in _manual_batch_allocations(item.name, qty, profile.warehouse, batches):
				key = (item.name, row["batch_no"])
				totals[key] += row["qty"]
				if totals[key] > row["available_qty"] + 0.000001:
					fail(
						"INSUFFICIENT_BATCH",
						_("Not enough stock in batch {0} for this order.").format(row["batch_no"]),
					)
				entries.append({"batch_no": row["batch_no"], "qty": row["qty"]})
		selected[line.line_id] = entries
	return selected


def _reserve_selection(order, entry, entries):
	from erpnext.stock.doctype.stock_reservation_entry.stock_reservation_entry import (
		get_available_qty_to_reserve,
	)

	row = entry.line.source
	sre = frappe.get_doc(
		{
			"doctype": "Stock Reservation Entry",
			"item_code": row.item_code,
			"warehouse": entry.warehouse,
			"voucher_type": order.doctype,
			"voucher_no": order.name,
			"voucher_detail_no": row.name,
			"company": order.company,
			"stock_uom": row.stock_uom,
			"voucher_qty": entry.qty,
			"available_qty": get_available_qty_to_reserve(row.item_code, entry.warehouse),
			"reserved_qty": entry.qty,
			"reservation_based_on": "Serial and Batch",
			"sb_entries": [{**detail, "warehouse": entry.warehouse} for detail in entries],
		}
	)
	sre.insert(ignore_permissions=True)
	sre.submit()


def reserve_round(order, profile, lines):
	"""Called only for a submitted, authenticated restaurant session round."""
	plan = plan_stock(profile, lines)
	if not plan.demand:
		return
	if not cint(frappe.db.get_single_value("Stock Settings", "enable_stock_reservation")):
		fail(
			"RESTAURANT_RESERVATION_REQUIRED",
			_("Enable Stock Reservation in Stock Settings before sending stock items to the restaurant."),
		)
	# An already committed source row must never produce a second Work Order.
	existing = frappe.get_all(
		"Work Order", filters={"sales_order": order.name, "docstatus": ["!=", 2]}, pluck="sales_order_item"
	)
	if existing:
		fail("QSR_PRODUCTION_EXISTS", _("This round already has production orders; do not regenerate it."))
	check_stock(plan, lock=True)
	work_orders = {}
	for entry in plan.production:
		row = entry.line.source
		work_order = frappe.get_doc(
			{
				"doctype": "Work Order",
				"company": profile.company,
				"production_item": row.item_code,
				"bom_no": entry.bom,
				"qty": entry.qty,
				"use_multi_level_bom": 1,
				"source_warehouse": entry.station.raw_material_warehouse,
				"wip_warehouse": entry.station.wip_warehouse,
				"fg_warehouse": profile.warehouse,
				"skip_transfer": int(not entry.station.wip_warehouse),
				"from_wip_warehouse": 0,
				"reserve_stock": 1,
				"sales_order": order.name,
				"sales_order_item": row.name,
			}
		)
		work_order.get_items_and_operations_from_bom()
		for material in work_order.required_items:
			material.source_warehouse = entry.station.raw_material_warehouse
		work_order.insert(ignore_permissions=True)
		work_order.submit()
		work_order.reload()
		work_orders[row.name] = work_order.name
		for material in work_order.required_items:
			if flt(material.stock_reserved_qty) + 0.000001 < flt(material.required_qty):
				fail(
					"QSR_RESERVATION_INCOMPLETE",
					_(
						"Unable to reserve all ingredients for {0}. Nothing was sent; retry after checking stock settings."
					).format(row.item_name),
				)
	if plan.direct:
		for entry in plan.direct:
			entry.line.source.reserve_stock = 1
			entry.line.source.db_set("reserve_stock", 1, update_modified=False)
		automatic = []
		for entry in plan.direct:
			selection = (order.flags.restaurant_tracking or {}).get(entry.line.line_id)
			if selection:
				_reserve_selection(order, entry, selection)
			else:
				automatic.append(entry)
		if automatic:
			order._create_stock_reservation_entries(
				items_details=[
					{
						"sales_order_item": entry.line.source.name,
						"warehouse": entry.warehouse,
						"qty_to_reserve": entry.qty,
						"conversion_factor": 1,
					}
					for entry in automatic
				],
				notify=False,
			)
		for entry in plan.direct:
			reserved = flt(
				frappe.db.get_value("Sales Order Item", entry.line.source.name, "stock_reserved_qty")
			)
			if reserved + 0.000001 < entry.qty:
				fail(
					"QSR_RESERVATION_INCOMPLETE",
					_("Unable to reserve all stock for {0}. Nothing was sent.").format(entry.line.item_code),
				)
	return work_orders
