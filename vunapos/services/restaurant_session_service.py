"""A dining visit owns table occupancy; ERPNext Sales Orders own commercial rounds."""

import frappe
from frappe import _
from frappe.utils import cint, flt, get_datetime, now_datetime

from vunapos.services import restaurant_request_service as requests
from vunapos.services.floor_plan_service import require_restaurant_profile
from vunapos.services.profile_service import require_restaurant_staff_shift, resolve_pos_profile
from vunapos.services.restaurant_service import require_restaurant_access, require_restaurant_context
from vunapos.services.service_type_service import get_default_service_type, resolve_service_type

SESSION = "Restaurant Session"
ACTIVE_STATUSES = ("Open", "Settling")
# A settled visit only holds the tables it has not released: a paid kiosk order keeps
# its table until staff clear it. Every other flow releases its tables when settled.
TABLE_HOLDING_STATUSES = (*ACTIVE_STATUSES, "Settled")
# A kiosk order paid at the counter first is a draft Sales Order until a cashier
# confirms the payment, which submits it and bills the visit: it is then Paid.
KIOSK_AWAITING_PAYMENT = "Awaiting Payment"
KIOSK_PAID = "Paid"
KIOSK_SENT_TO_KITCHEN = "Sent to Kitchen"
TABLE_CLEARED = "Table cleared"
SOURCE_WAITER, SOURCE_KIOSK, SOURCE_QR = "Waiter", "Kiosk", "QR"
# A guest's QR order is a draft Sales Order until staff accept it, which sends it to the
# kitchen, or reject it, which deletes it and cancels the visit.
QR_PENDING, QR_ACCEPTED, QR_REJECTED = "Pending", "Accepted", "Rejected"


def current_assignments(table):
	assignment = frappe.qb.DocType("Restaurant Session Table")
	return (
		frappe.qb.from_(assignment)
		.select(assignment.parent)
		.where((assignment.table == table) & assignment.released_at.isnull())
		.for_update()
		.run(as_dict=True)
	)


def current_legacy_orders(table):
	order = frappe.qb.DocType("Sales Order")
	return (
		frappe.qb.from_(order)
		.select(order.name, order.vunapos_restaurant_session)
		.where(
			(order.vunapos_restaurant_table == table)
			& (order.docstatus == 1)
			& (order.status != "Closed")
			& (order.per_billed < 100)
			& (order.vunapos_billing_invoice.isnull() | (order.vunapos_billing_invoice == ""))
			& (order.vunapos_restaurant_session.isnull() | (order.vunapos_restaurant_session == ""))
		)
		.for_update()
		.run(as_dict=True)
	)


def _fail(code, message):
	exc = frappe.ValidationError(message)
	exc.vuna_error_code = code
	raise exc


def _validate_table_kitchens(profile, tables):
	from vunapos.services.kitchen_service import routing_scope
	from vunapos.services.menu_service import resolve_table_floor

	floors = {resolve_table_floor(profile.name, table) for table in tables}
	if (
		len(floors) > 1
		and len(
			{routing_scope(profile.vunapos_restaurant, profile.vunapos_branch, floor) for floor in floors}
		)
		> 1
	):
		_fail(
			"SESSION_KITCHEN_SCOPE_MISMATCH",
			_("Choose tables served by the same kitchen stations for one session."),
		)


def validate_session(doc):
	from vunapos.services.customer_group_service import validate_profile_customer_group

	if not doc.flags.restaurant_session_write:
		_fail("SESSION_MANAGED_OPERATION", _("Manage Restaurant Sessions through the restaurant actions."))
	if cint(doc.guest_count) < 0:
		_fail("INVALID_PAX", _("Guests cannot be negative."))
	profile = frappe.get_cached_doc("POS Profile", doc.pos_profile)
	# Choosing the guest belongs to the originating till. Settlement is not
	# a new selection, even when another cashier/profile is billing the visit.
	if doc.is_new() or doc.has_value_changed("customer"):
		validate_profile_customer_group(profile, doc.customer)
	restaurant = profile.vunapos_restaurant
	require_restaurant_context(restaurant, profile.company, profile.vunapos_branch)
	if (doc.restaurant, doc.branch, doc.company) != (restaurant, profile.vunapos_branch, profile.company):
		_fail("SESSION_CONTEXT_MISMATCH", _("Restaurant Session location does not match its POS Profile."))
	service = resolve_service_type(profile, doc.service_type)
	active_tables = [row.table for row in doc.tables if not row.released_at]
	if doc.status in ACTIVE_STATUSES and service["requires_table"] and not active_tables:
		_fail("TABLE_REQUIRED", _("Select at least one table."))
	if not service["requires_table"] and active_tables:
		_fail("TABLE_NOT_APPLICABLE", _("This service type does not use tables."))
	if len(active_tables) != len(set(active_tables)):
		_fail("DUPLICATE_TABLE", _("A table cannot be assigned twice to the same session."))

	from vunapos.services.menu_service import get_menu_definition, resolve_table_floor

	menus = {
		get_menu_definition(profile, doc.service_type, resolve_table_floor(profile.name, table))["menu"]
		for table in active_tables
	}
	if len(menus) > 1:
		_fail("SESSION_MENU_MISMATCH", _("Choose tables using the same menu for one session."))
	if doc.status == "Open":
		_validate_table_kitchens(profile, active_tables)


def lock_tables(tables, restaurant, session=None, branch=None):
	"""All entry points lock table rows in a stable order, then check current ownership."""
	for table in sorted(set(tables)):
		row = frappe.db.get_value(
			"Restaurant Table", table, ["restaurant", "branch", "is_active"], as_dict=True, for_update=True
		)
		if (
			not row
			or row.restaurant != restaurant
			or (branch and row.branch != branch)
			or not cint(row.is_active)
		):
			_fail("TABLE_NOT_FOUND", _("Table {0} is unavailable in this restaurant.").format(table))
		for assignment in current_assignments(table):
			if (
				assignment.parent != session
				and frappe.db.get_value(SESSION, assignment.parent, "status", for_update=True)
				in TABLE_HOLDING_STATUSES
			):
				_fail("TABLE_OCCUPIED", _("Table {0} already belongs to an active session.").format(table))
		for order in current_legacy_orders(table):
			if not session or order.vunapos_restaurant_session != session:
				_fail("TABLE_OCCUPIED", _("Table {0} has an existing open order.").format(table))


def require_qr_order_accepted(doc):
	if doc.get("qr_status") == QR_PENDING:
		_fail("QR_ORDER_PENDING", _("Accept or reject this QR order first."))


def _load(session, for_update=False):
	doc = frappe.get_doc(SESSION, session, for_update=for_update)
	require_restaurant_access(doc.restaurant, branch=doc.branch)
	doc.check_permission("read")
	return doc


def session_to_dict(doc):
	from vunapos.dto.restaurant import (
		ORDER_STATUS_CANCELLED,
		cancellation_histories,
		merge_names,
		order_to_dict,
		waiter_name,
	)
	from vunapos.services.floor_plan_service import is_floor_plan_manager
	from vunapos.services.kitchen_lifecycle_service import preparation_summary
	from vunapos.services.kitchen_service import session_tickets

	available_waiters = []
	if is_floor_plan_manager():
		profiles = frappe.get_all(
			"POS Profile",
			filters={"vunapos_restaurant": doc.restaurant, "vunapos_branch": doc.branch, "disabled": 0},
			pluck="name",
		)
		users = (
			frappe.get_all("POS Profile User", filters={"parent": ["in", profiles]}, pluck="user")
			if profiles
			else []
		)
		if users:
			available_waiters = frappe.get_all(
				"User",
				filters={"name": ["in", users], "enabled": 1},
				fields=["name", "full_name"],
				order_by="full_name asc",
			)

	tickets = session_tickets(doc)
	orders = frappe.get_all(
		"Sales Order", filters={"vunapos_restaurant_session": doc.name}, pluck="name", order_by="creation asc"
	)
	histories = cancellation_histories(orders)
	rounds = [
		order_to_dict(frappe.get_doc("Sales Order", name), cancellations=histories[name]) for name in orders
	]
	return {
		"name": doc.name,
		"restaurant": doc.restaurant,
		"branch": doc.branch,
		"company": doc.company,
		"selling_price_list": doc.get("selling_price_list"),
		"currency": doc.get("currency"),
		"pos_profile": doc.pos_profile,
		"service_type": doc.service_type,
		"customer": doc.customer,
		"customer_name": frappe.get_cached_value("Customer", doc.customer, "customer_name"),
		"customer_is_walkin": bool(frappe.get_cached_value("Customer", doc.customer, "is_walkin")),
		"receipt_kra_pin": doc.get("receipt_kra_pin"),
		"waiter": doc.waiter,
		"available_waiters": available_waiters,
		"waiter_name": waiter_name(doc.waiter),
		"sales_person_names": merge_names(
			[order["sales_person_names"] for order in rounds if order["status"] != ORDER_STATUS_CANCELLED]
		),
		"guest_count": cint(doc.guest_count),
		"status": doc.status,
		"kiosk_status": doc.get("kiosk_status") or None,
		"order_source": doc.get("order_source") or SOURCE_WAITER,
		"qr_status": doc.get("qr_status") or None,
		"accepted_by": doc.get("accepted_by"),
		"order_number": doc.get("order_number") or None,
		"confirmed_by": doc.get("confirmed_by"),
		"billing_doctype": doc.get("billing_doctype"),
		"billing_invoice": doc.get("billing_invoice"),
		"billing_profile": doc.get("billing_profile"),
		"walkout_reason": doc.get("walkout_reason"),
		"walkout_by": doc.get("walkout_by"),
		"walkout_at": doc.get("walkout_at"),
		"kitchen_tickets": tickets,
		"preparation_status": preparation_summary(tickets),
		"opened_at": doc.opened_at,
		"modified": doc.modified,
		"tables": [
			{
				"table": row.table,
				"table_label": frappe.db.get_value("Restaurant Table", row.table, "table_label"),
				"released_at": row.released_at,
			}
			for row in doc.tables
		],
		"rounds": rounds,
	}


def list_sessions(pos_profile):
	from vunapos.dto.restaurant import merge_names, sales_person_names
	from vunapos.services.kitchen_lifecycle_service import preparation_summary

	profile = resolve_pos_profile(pos_profile)
	restaurant = require_restaurant_profile(profile.name)
	require_restaurant_access(restaurant, branch=profile.vunapos_branch)
	paid = frappe.get_all(
		SESSION,
		filters={
			"restaurant": restaurant,
			"branch": profile.vunapos_branch,
			"status": "Settled",
			"kiosk_status": KIOSK_PAID,
		},
		pluck="name",
	)
	holding = (
		set(
			frappe.get_all(
				"Restaurant Session Table",
				filters={"parent": ["in", paid], "released_at": ["is", "not set"]},
				pluck="parent",
			)
		)
		if paid
		else set()
	)
	rows = frappe.get_all(
		SESSION,
		or_filters=[
			["status", "in", ACTIVE_STATUSES],
			["name", "in", sorted(holding) or [""]],
		],
		filters={"restaurant": restaurant, "branch": profile.vunapos_branch},
		fields=[
			"name",
			"customer",
			"waiter",
			"guest_count",
			"opened_at",
			"service_type",
			"modified",
			"status",
			"kiosk_status",
			"order_number",
			"order_source",
			"qr_status",
		],
		order_by="opened_at asc",
	)
	if not rows:
		return []
	assignments = frappe.get_all(
		"Restaurant Session Table",
		filters={"parent": ["in", [row.name for row in rows]], "released_at": ["is", "not set"]},
		fields=["parent", "table"],
		order_by="idx asc",
	)
	labels = (
		{
			row.name: row.table_label
			for row in frappe.get_all(
				"Restaurant Table",
				filters={"name": ["in", list({row.table for row in assignments})]},
				fields=["name", "table_label"],
			)
		}
		if assignments
		else {}
	)
	waiters = {
		row.name: row.full_name
		for row in frappe.get_all(
			"User", filters={"name": ["in", list({row.waiter for row in rows})]}, fields=["name", "full_name"]
		)
	}
	grouped = {}
	for assignment in assignments:
		grouped.setdefault(assignment.parent, []).append(
			frappe._dict(table=assignment.table, table_label=labels.get(assignment.table))
		)
	for row in rows:
		row["tables"] = grouped.get(row.name, [])
		row["waiter_name"] = waiters.get(row.waiter) or row.waiter
	tickets = frappe.get_list(
		"Kitchen Order Ticket",
		filters={"restaurant_session": ["in", [row.name for row in rows]]},
		fields=["restaurant_session", "status"],
		limit_page_length=0,
	)
	rounds = frappe.get_all(
		"Sales Order",
		filters={"vunapos_restaurant_session": ["in", [row.name for row in rows]], "docstatus": ["!=", 2]},
		fields=["name", "vunapos_restaurant_session", "docstatus"],
		order_by="creation asc",
	)
	awaiting = {
		row.name for row in rows if row.kiosk_status == KIOSK_AWAITING_PAYMENT or row.qr_status == QR_PENDING
	}
	# Only a kiosk order awaiting payment or a pending QR order is a draft; never list stray drafts.
	rounds = [
		order for order in rounds if order.docstatus == 1 or order.vunapos_restaurant_session in awaiting
	]
	sales_persons = sales_person_names([order.name for order in rounds])
	for row in rows:
		row["preparation_status"] = preparation_summary(
			[ticket for ticket in tickets if ticket.restaurant_session == row.name]
		)
		row["sales_orders"] = [order.name for order in rounds if order.vunapos_restaurant_session == row.name]
		row["sales_person_names"] = merge_names(sales_persons.get(order) for order in row["sales_orders"])
	return rows


def _receipt_pin(profile, customer, value):
	import re

	token = str(value or "").strip().upper()
	if not token:
		return None
	if not (
		profile.get("vunapos_ask_walkin_kra_pin")
		and frappe.get_cached_value("Customer", customer, "is_walkin")
		and re.fullmatch(r"[A-Z][0-9]{9}[A-Z]", token)
	):
		_fail("INVALID_RECEIPT_PIN", _("Choose a walk-in customer and enter a valid receipt KRA PIN."))
	return token


def update_session(
	session,
	tables=None,
	guest_count=None,
	customer=None,
	waiter=None,
	expected_modified=None,
	receipt_kra_pin=None,
):
	doc = _load(session, for_update=True)
	doc.check_permission("write")
	if expected_modified and get_datetime(expected_modified) != get_datetime(doc.modified):
		_fail(
			"SESSION_CHANGED",
			_("This visit changed on another terminal. Review the refreshed visit before trying again."),
		)
	if doc.status != "Open":
		_fail("SESSION_NOT_OPEN", _("Only open sessions can be updated."))
	require_qr_order_accepted(doc)
	if customer is not None and customer != doc.customer:
		if frappe.db.exists("Sales Order", {"vunapos_restaurant_session": doc.name, "docstatus": ["!=", 2]}):
			_fail("SESSION_CUSTOMER_LOCKED", _("The customer cannot change after a round is submitted."))
		from vunapos.services.invoice_service import _build_sales_order_doc
		from vunapos.services.price_list_service import get_default_price_list
		from vunapos.services.service_type_service import get_service_type_pricing

		profile = resolve_pos_profile(doc.pos_profile)
		old_default = get_service_type_pricing(profile, doc.service_type)[
			"price_list"
		] or get_default_price_list(doc.customer, profile)
		override = doc.selling_price_list if doc.selling_price_list != old_default else None
		doc.customer = customer
		doc.receipt_kra_pin = None
		priced, _profile = _build_sales_order_doc(
			doc.pos_profile, customer=customer, service_type=doc.service_type, price_list=override
		)
		doc.selling_price_list = priced.selling_price_list
		doc.currency = priced.currency
	if receipt_kra_pin is not None:
		doc.receipt_kra_pin = _receipt_pin(
			resolve_pos_profile(doc.pos_profile), doc.customer, receipt_kra_pin
		)
	if guest_count is not None:
		doc.guest_count = cint(guest_count)
	if waiter is not None and waiter != doc.waiter:
		from vunapos.services.floor_plan_service import require_floor_plan_manager

		require_floor_plan_manager()
		require_restaurant_access(doc.restaurant, user=None, branch=doc.branch)
		profiles = frappe.get_all(
			"POS Profile",
			filters={"vunapos_restaurant": doc.restaurant, "vunapos_branch": doc.branch, "disabled": 0},
			pluck="name",
		)
		if not frappe.db.exists("POS Profile User", {"parent": ["in", profiles], "user": waiter}):
			_fail("WAITER_NOT_ASSIGNED", _("Choose a waiter assigned to this restaurant."))
		doc.waiter = waiter
	if tables is not None:
		if isinstance(tables, str):
			tables = frappe.parse_json(tables)
		if not isinstance(tables, list) or len(tables) != len(set(tables)):
			_fail("INVALID_TABLES", _("Choose each table once."))
		old = [row.table for row in doc.tables if not row.released_at]
		lock_tables(set(old) | set(tables), doc.restaurant, session=doc.name, branch=doc.branch)
		for row in doc.tables:
			if not row.released_at and row.table not in tables:
				row.update(
					{
						"released_at": now_datetime(),
						"released_by": frappe.session.user,
						"release_reason": "Table reassignment",
					}
				)
		for table in tables:
			if table not in old:
				doc.append(
					"tables",
					{"table": table, "assigned_at": now_datetime(), "assigned_by": frappe.session.user},
				)
	doc.flags.restaurant_session_write = True
	doc.save()
	return session_to_dict(doc)


def open_session(
	pos_profile,
	idempotency_key,
	tables=None,
	service_type=None,
	customer=None,
	guest_count=0,
	price_list=None,
	receipt_kra_pin=None,
):
	return session_to_dict(
		open_session_doc(
			pos_profile,
			idempotency_key,
			tables,
			service_type,
			customer,
			guest_count,
			price_list=price_list,
			receipt_kra_pin=receipt_kra_pin,
		)
	)


def open_session_doc(
	pos_profile,
	idempotency_key,
	tables=None,
	service_type=None,
	customer=None,
	guest_count=0,
	values=None,
	*,
	price_list=None,
	receipt_kra_pin=None,
):
	"""Open a visit, or return the one opened with this key. `values` sets extra fields, e.g. kiosk ones."""
	idempotency_key = requests.request_key(idempotency_key)
	profile = resolve_pos_profile(pos_profile)
	require_restaurant_staff_shift(profile.name)
	restaurant = require_restaurant_profile(profile.name)
	require_restaurant_access(restaurant, branch=profile.vunapos_branch)
	# Serialize retries on the profile even for takeaway sessions without tables.
	frappe.db.get_value("POS Profile", profile.name, "name", for_update=True)
	payload = {
		"pos_profile": profile.name,
		"tables": sorted(requests.parsed(tables) or []),
		"service_type": service_type or "",
		"customer": customer or "",
		"guest_count": cint(guest_count),
	}
	if receipt_kra_pin:
		payload["receipt_kra_pin"] = _receipt_pin(profile, customer or profile.customer, receipt_kra_pin)
	if price_list:
		payload["price_list"] = price_list
	previous = requests.replay("Open Session", idempotency_key, profile.name, payload)
	if previous:
		return _load(previous, for_update=True)
	existing = frappe.db.get_value(SESSION, {"idempotency_key": idempotency_key}, "name", for_update=True)
	if existing:
		doc = _load(existing)
		if doc.pos_profile != profile.name:
			_fail("IDEMPOTENCY_CONFLICT", _("This key belongs to a different POS Profile."))
		_fail(
			"REQUEST_REVIEW_REQUIRED",
			_("Open the existing visit to review this older request before continuing."),
		)
	if isinstance(tables, str):
		tables = frappe.parse_json(tables)
	if not isinstance(tables or [], list):
		_fail("INVALID_TABLES", _("Tables must be a list."))
	tables = tables or []
	service_type = service_type or (get_default_service_type(profile) or {}).get("name")
	service = resolve_service_type(profile, service_type)
	if not service["requires_table"] and tables:
		_fail("TABLE_NOT_APPLICABLE", _("This service type does not use tables."))
	if len(tables) != len(set(tables)):
		_fail("DUPLICATE_TABLE", _("Choose each table once."))
	lock_tables(tables, restaurant, branch=profile.vunapos_branch)
	from vunapos.services.invoice_service import _build_sales_order_doc

	if price_list:
		from vunapos.services.price_list_service import get_permitted_price_lists

		if price_list not in {row["name"] for row in get_permitted_price_lists(profile)}:
			frappe.throw(_("This price list is not available for this POS Profile."), frappe.PermissionError)
	priced, _profile = _build_sales_order_doc(
		profile.name, customer=customer or profile.customer, service_type=service_type, price_list=price_list
	)
	doc = frappe.get_doc(
		{
			"doctype": SESSION,
			"restaurant": restaurant,
			"branch": profile.vunapos_branch,
			"company": profile.company,
			"pos_profile": profile.name,
			"service_type": service_type,
			"selling_price_list": priced.selling_price_list,
			"currency": priced.currency,
			"customer": customer or profile.customer,
			"waiter": frappe.session.user,
			"guest_count": cint(guest_count),
			"status": "Open",
			"opened_at": now_datetime(),
			"idempotency_key": idempotency_key,
			"tables": [
				{"table": table, "assigned_at": now_datetime(), "assigned_by": frappe.session.user}
				for table in tables
			],
			"order_source": SOURCE_WAITER,
			"receipt_kra_pin": payload.get("receipt_kra_pin"),
			**(values or {}),
		}
	)
	doc.flags.restaurant_session_write = True
	doc.insert()
	requests.record("Open Session", idempotency_key, profile.name, payload, SESSION, doc.name)
	return doc


def get_session(session):
	return session_to_dict(_load(session))


def create_round(
	session,
	items,
	idempotency_key,
	order_note=None,
	pos_profile=None,
	kitchen_routing=None,
	draft=False,
	salesperson=None,
	salesperson_token=None,
):
	from vunapos.services.restaurant_order_service import create_order

	doc = _load(session, for_update=True)
	idempotency_key = requests.request_key(idempotency_key)
	if doc.get("qr_status") == QR_PENDING and frappe.db.exists(
		"Sales Order",
		{
			"vunapos_restaurant_session": doc.name,
			"docstatus": ["!=", 2],
			"vunapos_idempotency_key": ["!=", idempotency_key],
		},
	):
		require_qr_order_accepted(doc)
	if doc.get("kiosk_status") == KIOSK_AWAITING_PAYMENT and frappe.db.exists(
		"Sales Order",
		{
			"vunapos_restaurant_session": doc.name,
			"docstatus": ["!=", 2],
			"vunapos_idempotency_key": ["!=", idempotency_key],
		},
	):
		_fail(
			"KIOSK_ORDER_AWAITING_PAYMENT",
			_("Confirm the kiosk order's payment before adding more items to it."),
		)
	profile = resolve_pos_profile(pos_profile or doc.pos_profile)
	payload = requests.round_payload(doc.name, profile.name, items, order_note, kitchen_routing, salesperson)
	if draft:
		payload["draft"] = True
	previous = requests.replay("Place Order", idempotency_key, profile.name, payload)
	if previous:
		from vunapos.services.restaurant_order_service import get_order

		if draft:
			# Kiosk receipts refer to the durable visit: an unpaid draft may
			# legitimately be deleted when staff cancel that visit.
			previous_order = frappe.db.get_value(
				"Sales Order",
				{"vunapos_restaurant_session": doc.name, "vunapos_idempotency_key": idempotency_key},
				"name",
				for_update=True,
			)
			if previous != doc.name or not previous_order:
				_fail("REQUEST_REVIEW_REQUIRED", _("Review the original kiosk visit before retrying."))
			return get_order(previous_order, for_update=True)
		return get_order(previous, for_update=True)
	if frappe.db.exists("Sales Order", {"vunapos_idempotency_key": idempotency_key}):
		_fail("REQUEST_REVIEW_REQUIRED", _("Review the existing order before retrying this older request."))
	if doc.status != "Open":
		_fail("SESSION_NOT_OPEN", _("Only an open session can receive new orders."))
	tables = [row.table for row in doc.tables if not row.released_at]
	lock_tables(tables, doc.restaurant, session=doc.name, branch=doc.branch)
	if require_restaurant_profile(profile.name) != doc.restaurant or profile.vunapos_branch != doc.branch:
		_fail("SESSION_CONTEXT_MISMATCH", _("Choose a POS Profile belonging to this session's restaurant."))
	result = create_order(
		pos_profile=profile.name,
		service_type=doc.service_type,
		customer=doc.customer,
		table=tables[0] if tables else None,
		pax=doc.guest_count,
		items=items,
		order_note=order_note,
		idempotency_key=idempotency_key,
		restaurant_session=doc.name,
		price_list=doc.get("selling_price_list"),
		kitchen_routing=kitchen_routing,
		draft=draft,
		salesperson=salesperson,
		salesperson_token=salesperson_token,
	)
	if draft:
		requests.record(
			"Place Order",
			idempotency_key,
			profile.name,
			payload,
			SESSION,
			doc.name,
			details={"sales_order": result["name"]},
		)
	else:
		requests.record("Place Order", idempotency_key, profile.name, payload, "Sales Order", result["name"])
	return result


def recover_round(
	pos_profile, idempotency_key, items, order_note=None, kitchen_routing=None, session=None, salesperson=None
):
	"""Read a committed result before retrying an uncertain placement."""
	from vunapos.services.restaurant_order_service import get_order

	profile = resolve_pos_profile(pos_profile)
	require_restaurant_profile(profile.name)
	# A read-only recovery check uses one consistent snapshot. If placement
	# has not committed yet, the subsequent idempotent command will wait for it.
	receipt = requests.find("Place Order", idempotency_key, for_update=False)
	if not receipt:
		return None
	if receipt.owner != frappe.session.user or receipt.pos_profile != profile.name:
		frappe.throw(
			_("This restaurant request belongs to another user or POS Profile."), frappe.PermissionError
		)
	order = get_order(receipt.reference_name)
	visit = order["restaurant_session"]
	payload = requests.round_payload(
		session or visit, profile.name, items, order_note, kitchen_routing, salesperson
	)
	requests.replay("Place Order", idempotency_key, profile.name, payload, for_update=False)
	return {"session": get_session(visit), "order": order}


def cancel_empty_session(session):
	doc = _load(session, for_update=True)
	doc.check_permission("write")
	if doc.status == "Cancelled":
		return session_to_dict(doc)
	from vunapos.services.restaurant_payment_service import guard_order_change

	guard_order_change(doc)
	if doc.status != "Open" or frappe.db.exists(
		"Sales Order", {"vunapos_restaurant_session": doc.name, "docstatus": ["!=", 2]}
	):
		_fail(
			"SESSION_HAS_ROUNDS",
			_("A session with ordering rounds must use the order cancellation or settlement workflow."),
		)
	lock_tables(
		[row.table for row in doc.tables if not row.released_at],
		doc.restaurant,
		session=doc.name,
		branch=doc.branch,
	)
	for row in doc.tables:
		if not row.released_at:
			row.update(
				{
					"released_at": now_datetime(),
					"released_by": frappe.session.user,
					"release_reason": "Empty session cancelled",
				}
			)
	doc.status = "Cancelled"
	doc.closed_at = now_datetime()
	doc.flags.restaurant_session_write = True
	doc.save()
	return session_to_dict(doc)


def clear_table(session):
	"""Free the tables of a paid kiosk visit once its guests leave."""
	from vunapos.setup.utils import CASHIER_ROLE, RESTAURANT_MANAGER_ROLE, WAITER_ROLE

	if not set(frappe.get_roles()) & {WAITER_ROLE, CASHIER_ROLE, RESTAURANT_MANAGER_ROLE, "System Manager"}:
		frappe.throw(_("Only restaurant staff can clear a table."), frappe.PermissionError)
	doc = _load(session, for_update=True)
	tables = [row.table for row in doc.tables if not row.released_at]
	if doc.status != "Settled" or doc.get("kiosk_status") != KIOSK_PAID:
		_fail("TABLE_NOT_CLEARABLE", _("Only a paid kiosk order's table is cleared here."))
	if not tables:
		return session_to_dict(doc)
	lock_tables(tables, doc.restaurant, session=doc.name, branch=doc.branch)
	now = now_datetime()
	for row in doc.tables:
		if not row.released_at:
			row.update(
				{"released_at": now, "released_by": frappe.session.user, "release_reason": TABLE_CLEARED}
			)
	doc.flags.restaurant_session_write = True
	doc.save(ignore_permissions=True)
	return session_to_dict(doc)


def _session_rounds(session, docstatus):
	return frappe.get_all(
		"Sales Order",
		filters={"vunapos_restaurant_session": session, "docstatus": docstatus},
		pluck="name",
		order_by="creation asc",
	)


def submit_draft_rounds(session, profile):
	"""Submit a visit's draft rounds after the caller's checks; this sends them to the kitchen.

	Kiosk and QR logins cannot submit orders, and the staff member doing it may not be
	assigned to the visit's profile, which routes and prices the tickets.
	"""
	from vunapos.services.restaurant_order_service import submit_session_round

	previous = frappe.flags.get("vunapos_draft_ticket_profile")
	frappe.flags.vunapos_draft_ticket_profile = profile
	try:
		for name in _session_rounds(session, 0):
			order = frappe.get_doc("Sales Order", name, for_update=True)
			order.flags.ignore_permissions = True
			submit_session_round(order, session)
	finally:
		frappe.flags.vunapos_draft_ticket_profile = previous


def cancel_unsent_visit(doc, reason, release_reason, approved_by=None):
	"""Cancel a locked visit whose orders never reached the kitchen, freeing its tables."""
	now = now_datetime()
	# Nobody may delete or cancel these through Frappe; the caller checked access and rules.
	for name in _session_rounds(doc.name, 0):
		frappe.delete_doc("Sales Order", name, ignore_permissions=True)
	# Kiosk orders placed before kiosk drafts were submitted at once, without kitchen tickets.
	for name in _session_rounds(doc.name, 1):
		order = frappe.get_doc("Sales Order", name, for_update=True)
		order.update(
			{
				"vunapos_cancel_reason": reason,
				"vunapos_cancelled_by": frappe.session.user,
				"vunapos_cancelled_at": now,
			}
		)
		order.flags.ignore_permissions = True
		order.cancel()
	tables = [row.table for row in doc.tables if not row.released_at]
	lock_tables(tables, doc.restaurant, session=doc.name, branch=doc.branch)
	for row in doc.tables:
		if not row.released_at:
			row.update(
				{"released_at": now, "released_by": frappe.session.user, "release_reason": release_reason}
			)
	doc.update(
		{
			"status": "Cancelled",
			"closed_at": now,
			"cancel_reason": reason,
			"cancelled_by": frappe.session.user,
			"cancel_approved_by": approved_by,
			"cancelled_at": now,
		}
	)
	doc.flags.restaurant_session_write = True
	doc.save()


def protect_session_round(doc, method=None):
	"""Rounds enter a visit only through the restaurant actions; a draft is never re-saved.

	A kiosk login may create Sales Orders, so without this it could insert one into
	another visit through the REST API. A kiosk or QR draft is only submitted or deleted.
	"""
	if not doc.get("vunapos_restaurant_session") or doc.docstatus != 0:
		return
	if doc.is_new():
		if not frappe.flags.get("vunapos_inserting_session_round"):
			_fail("SESSION_MANAGED_OPERATION", _("Add orders to a visit through the restaurant actions."))
		return
	_fail("ROUND_ALREADY_COMMITTED", _("An order awaiting payment or acceptance cannot be changed."))


def protect_committed_round(doc, method=None):
	"""Allow billing/fulfilment bookkeeping, but not rewriting a submitted round."""
	before = doc.get_doc_before_save()
	if not before:
		return
	if not doc.get("vunapos_restaurant_session") and not before.get("vunapos_restaurant_session"):
		return
	if [(row.sales_person, row.allocated_percentage) for row in doc.get("sales_team", [])] != [
		(row.sales_person, row.allocated_percentage) for row in before.get("sales_team", [])
	]:
		_fail("ROUND_ALREADY_COMMITTED", _("A placed order's salesperson attribution cannot be changed."))
	headers = ("customer", "selling_price_list", "currency", "vunapos_restaurant_session")
	line_fields = (
		"name",
		"item_code",
		"qty",
		"uom",
		"conversion_factor",
		"rate",
		"price_list_rate",
		"discount_percentage",
		"discount_amount",
		"is_free_item",
		"mapped_additional_discount_amount",
		"warehouse",
		"item_tax_template",
		"vunapos_item_note",
		"vunapos_modifiers",
		"vunapos_parent_line_id",
		"vunapos_kitchen_station",
		"vunapos_temporary_kitchen_routing",
	)
	old_lines = [tuple(row.get(field) for field in line_fields) for row in before.items]
	new_lines = [tuple(row.get(field) for field in line_fields) for row in doc.items]
	adjustment = frappe.flags.get("vunapos_restaurant_charge_adjustment") or {}
	prices = adjustment.get("prices", {}) if adjustment.get("order") == doc.name else {}
	cancelling = frappe.flags.get("vunapos_cancelling_restaurant_items") == doc.name
	if cancelling or prices:
		old = {row.name: row for row in before.items}
		fee = frappe.flags.get("vunapos_stop_fee") or {}
		new_fees = [row for row in doc.items if row.name not in old]
		valid_fee = (
			cancelling
			and fee.get("order") == doc.name
			and len(new_fees) == 1
			and new_fees[0].get("vunapos_line_id") == fee.get("line_id")
			and new_fees[0].item_code == fee.get("item")
			and new_fees[0].qty == 1
			and new_fees[0].rate == fee.get("rate")
			and not frappe.get_cached_value("Item", new_fees[0].item_code, "is_stock_item")
		)
		valid = all(
			row.name in old
			and (0 < flt(row.qty) <= flt(old[row.name].qty) if cancelling else row.qty == old[row.name].qty)
			and all(
				row.get(field) == prices.get(row.name, {}).get(field, old[row.name].get(field))
				for field in line_fields
				if field != "qty"
			)
			for row in doc.items
			if row.name in old
		)
		if (
			valid
			and (not new_fees or valid_fee)
			and (cancelling or len(doc.items) == len(before.items))
			and not any(doc.get(field) != before.get(field) for field in headers)
		):
			return
	if old_lines != new_lines or any(doc.get(field) != before.get(field) for field in headers):
		_fail(
			"ROUND_ALREADY_COMMITTED",
			_(
				"Submitted restaurant rounds cannot be rewritten. Create a new round or use the cancellation workflow."
			),
		)
