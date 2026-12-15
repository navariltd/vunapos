from functools import wraps
from uuid import uuid4

import frappe
from frappe import _

from vunapos.services import restaurant_order_service, restaurant_session_service
from vunapos.services.floor_plan_service import get_floor_plan as get_floor_plan_service
from vunapos.services.floor_plan_service import save_floor_plan as save_floor_plan_service
from vunapos.services.menu_service import get_menu as get_menu_service
from vunapos.services.menu_service import list_service_types
from vunapos.services.profile_service import require_restaurant_staff
from vunapos.utils.response import failure, success
from vunapos.utils.transactions import DATABASE_CONFLICTS, rollback_savepoint, run_with_database_retry


def _retry_database_conflicts(fn):
	"""Restart only aborted DB transactions, never business failures or unknown payments.

	An outer restaurant request owns retries; nested endpoints must propagate
	conflicts rather than discard and replay only part of a larger command.
	No commit happens here. Request keys, current locks and review checks remain
	unchanged, and only the eventual successful transaction may be committed.
	"""

	@wraps(fn)
	def wrapped(*args, **kwargs):
		if frappe.flags.get("vunapos_retrying_database"):
			return fn(*args, **kwargs)
		previous = frappe.flags.get("vunapos_retrying_database")
		frappe.flags.vunapos_retrying_database = True
		try:
			return run_with_database_retry(fn, *args, **kwargs)
		except DATABASE_CONFLICTS:
			return failure(
				_("Another terminal changed this transaction. Refresh and retry the original request."),
				code="RESTAURANT_TRANSACTION_CONFLICT",
				meta={"retryable": True},
			)
		finally:
			frappe.flags.vunapos_retrying_database = previous

	return wrapped


def _atomic_write(fn):
	"""Caught errors still return HTTP 200; roll back before Frappe commits that request."""

	@wraps(fn)
	def wrapped(*args, **kwargs):
		savepoint = f"restaurant_{uuid4().hex}"
		frappe.db.savepoint(savepoint)
		try:
			result = fn(*args, **kwargs)
		except DATABASE_CONFLICTS:
			# The outer retry boundary must restart the entire transaction.
			raise
		except Exception:
			rollback_savepoint(savepoint)
			raise
		if not result.get("ok"):
			rollback_savepoint(savepoint)
		return result

	return _retry_database_conflicts(wrapped)


def _staff_only(fn):
	"""Kiosk logins only read the menu, check their cart and use the kiosk actions."""

	@wraps(fn)
	def wrapped(*args, **kwargs):
		try:
			require_restaurant_staff()
		except frappe.PermissionError as exc:
			return _failure_from_exception(exc)
		return fn(*args, **kwargs)

	return _retry_database_conflicts(wrapped)


def _failure_from_exception(exc):
	if isinstance(exc, DATABASE_CONFLICTS) and frappe.flags.get("vunapos_retrying_database"):
		raise exc
	message = frappe.utils.strip_html(str(exc)).strip()
	if not message and isinstance(exc, frappe.PermissionError):
		message = "You do not have permission for this restaurant action. Ask a manager to check your role, Restaurant, Branch and Kitchen Station access."
	if not message and isinstance(exc, frappe.DoesNotExistError):
		message = _(
			"A record needed for this action is no longer available. Refresh the order and try again."
		)
	return failure(
		message or "The restaurant action could not be completed.",
		code=getattr(exc, "vuna_error_code", exc.__class__.__name__),
		meta=getattr(exc, "vuna_error_meta", None),
	)


@frappe.whitelist()
@_staff_only
def get_kitchen_board(
	pos_profile: str, station: str | None = None, history: int = 0, start: int = 0, queue: str | None = None
):
	from vunapos.services.kitchen_lifecycle_service import list_board

	try:
		return success(list_board(pos_profile, station, history, start, queue))
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist()
@_staff_only
def preview_session_bill(
	session: str, pos_profile: str | None = None, loyalty_points: int | str | None = None
):
	from vunapos.services.restaurant_billing_service import preview

	try:
		return success(preview(session, pos_profile, loyalty_points))
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist()
@_staff_only
def render_session_bill(session: str, pos_profile: str, fingerprint: str):
	from vunapos.services.restaurant_billing_service import render_bill

	try:
		return success(render_bill(session, pos_profile, fingerprint))
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist()
@_staff_only
def preview_rejection(ticket: str):
	from vunapos.services.restaurant_rejection_service import preview

	try:
		return success(preview(ticket))
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist(methods=["POST"])
@_staff_only
@_atomic_write
def record_walkout(
	session: str,
	pos_profile: str,
	fingerprint: str,
	reason: str,
	salesperson: str | None = None,
	salesperson_token: str | None = None,
):
	from vunapos.services.restaurant_walkout_service import record

	try:
		return success(
			record(
				session,
				pos_profile,
				fingerprint,
				reason,
				salesperson=salesperson,
				salesperson_token=salesperson_token,
			)
		)
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist(methods=["POST"])
@_staff_only
def lookup_session_payment(session: str, pos_profile: str, request_key: str):
	from vunapos.services.restaurant_payment_service import lookup_attempt

	try:
		return success(lookup_attempt(session, pos_profile, request_key))
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist(methods=["POST"])
@_staff_only
@_atomic_write
def handover_session_payment(link: str, session: str, pos_profile: str, reason: str):
	from vunapos.services.restaurant_payment_service import handover

	try:
		return success(handover(link, session, pos_profile, reason))
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist()
@_staff_only
def preview_preparation_stop(ticket: str):
	from vunapos.services.restaurant_stop_service import preview

	try:
		return success(preview(ticket))
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist(methods=["POST"])
@_staff_only
@_atomic_write
def stop_preparation(
	ticket: str,
	line_ids: list | str,
	used: dict | str,
	request_key: str,
	fingerprint: str,
	reason: str,
	charge: str,
):
	from vunapos.services.restaurant_stop_service import stop

	try:
		return success(stop(ticket, line_ids, used, request_key, fingerprint, reason, charge))
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist(methods=["POST"])
@_staff_only
@_atomic_write
def reject_prepared_items(
	ticket: str, quantities: dict | str, request_key: str, fingerprint: str, reason: str, charge: str
):
	from vunapos.services.restaurant_rejection_service import reject

	try:
		return success(reject(ticket, quantities, request_key, fingerprint, reason, charge))
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist(methods=["POST"])
@_staff_only
@_atomic_write
def checkout_session(
	session: str,
	pos_profile: str,
	fingerprint: str,
	payments: list | str | None = None,
	is_credit_sale: bool | int | str = False,
	due_date: str | None = None,
	loyalty_points: int | str | None = None,
	tax_id: str | None = None,
	shipping_address_name: str | None = None,
	checkout_fields: dict | str | None = None,
	salesperson: str | None = None,
	salesperson_token: str | None = None,
):
	from vunapos.services.restaurant_billing_service import checkout

	try:
		return success(
			checkout(
				session,
				pos_profile,
				fingerprint,
				payments,
				is_credit_sale=is_credit_sale,
				due_date=due_date,
				loyalty_points=loyalty_points,
				tax_id=tax_id,
				shipping_address_name=shipping_address_name,
				checkout_fields=checkout_fields,
				salesperson=salesperson,
				salesperson_token=salesperson_token,
			)
		)
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist(methods=["POST"])
@_staff_only
def kitchen_action(
	ticket: str,
	action: str,
	request_key: str,
	expected_status: str,
	quantities: dict | str | None = None,
	expected_modified: str | None = None,
	reason: str | None = None,
):
	from vunapos.services.kitchen_lifecycle_service import transition

	if action == "Cancel Remake":
		return cancel_remake(ticket, request_key, expected_status, expected_modified, reason)

	# The command owns its rollback. A failure audit must survive an HTTP-200
	# structured error, unlike the _atomic_write endpoints used for placement.
	try:
		return success(
			transition(ticket, action, request_key, expected_status, quantities, expected_modified, reason)
		)
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist(methods=["POST"])
@_staff_only
def cancel_kitchen_order(
	ticket: str, request_key: str, expected_status: str, reason: str, manager_pin_token: str | None = None
):
	from vunapos.services.kitchen_lifecycle_service import cancel_order

	try:
		return success(cancel_order(ticket, request_key, expected_status, reason, manager_pin_token))
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist()
@_staff_only
def preview_item_cancellation(order: str):
	from vunapos.services.restaurant_cancellation_service import preview

	try:
		return success(preview(order))
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist()
@_staff_only
def preview_restaurant_waste(ticket: str):
	from vunapos.services.restaurant_waste_service import preview

	try:
		return success(preview(ticket))
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist()
@_staff_only
def preview_remake(ticket: str):
	from vunapos.services.restaurant_remake_service import preview

	try:
		return success(preview(ticket))
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist(methods=["POST"])
@_staff_only
@_atomic_write
def request_remake(
	ticket: str, quantities: dict | str, request_key: str, fingerprint: str, reason: str, disposition: str
):
	from vunapos.services.restaurant_remake_service import request

	try:
		return success(request(ticket, quantities, request_key, fingerprint, reason, disposition))
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist(methods=["POST"])
@_staff_only
@_atomic_write
def record_restaurant_waste(
	ticket: str, quantities: dict | str, request_key: str, fingerprint: str, reason: str
):
	from vunapos.services.restaurant_waste_service import record

	try:
		return success(record(ticket, quantities, request_key, fingerprint, reason))
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist(methods=["POST"])
@_staff_only
@_atomic_write
def cancel_remake(
	ticket: str,
	request_key: str,
	expected_status: str,
	expected_modified: str | None = None,
	reason: str | None = None,
):
	from vunapos.services.restaurant_remake_service import cancel

	try:
		return success(cancel(ticket, request_key, expected_status, expected_modified, reason))
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist(methods=["POST"])
@_staff_only
@_atomic_write
def cancel_order_items(
	order: str,
	quantities: dict | str,
	request_key: str,
	fingerprint: str,
	reason: str,
	manager_pin_token: str | None = None,
):
	from vunapos.services.restaurant_cancellation_service import cancel

	try:
		return success(cancel(order, quantities, request_key, fingerprint, reason, manager_pin_token))
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist(methods=["POST"])
def validate_cart(
	pos_profile: str,
	service_type: str,
	items: list | str,
	table: str | None = None,
	customer: str | None = None,
	kitchen_routing: dict | str | None = None,
	price_list: str | None = None,
):
	from vunapos.services.restaurant_stock_service import validate_cart as validate

	try:
		return success(
			validate(pos_profile, service_type, items, table, customer, kitchen_routing, price_list)
		)
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist(methods=["POST"])
def preview_cart(
	pos_profile: str,
	service_type: str,
	items: list | str,
	table: str | None = None,
	customer: str | None = None,
	price_list: str | None = None,
):
	from vunapos.services.restaurant_stock_service import preview_cart as preview

	try:
		return success(preview(pos_profile, service_type, items, table, customer, price_list))
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist(methods=["POST"])
@_staff_only
@_atomic_write
def open_session(
	pos_profile: str,
	idempotency_key: str,
	tables: list | str | None = None,
	service_type: str | None = None,
	customer: str | None = None,
	guest_count: int = 0,
	price_list: str | None = None,
	receipt_kra_pin: str | None = None,
):
	try:
		return success(
			restaurant_session_service.open_session(
				pos_profile,
				idempotency_key,
				tables,
				service_type,
				customer,
				guest_count,
				price_list,
				receipt_kra_pin,
			)
		)
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist()
@_staff_only
def get_session(session: str):
	try:
		return success(restaurant_session_service.get_session(session))
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist(methods=["POST"])
@_staff_only
@_atomic_write
def approve_cart_removal(pos_profile: str, manager_pin_token: str | None = None):
	from vunapos.services.restaurant_pin_service import approve_cart_removal as approve

	try:
		return success(approve(pos_profile, manager_pin_token))
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist(methods=["POST"])
@_staff_only
def recover_session_round(
	pos_profile: str,
	idempotency_key: str,
	items: list | str,
	order_note: str | None = None,
	kitchen_routing: dict | str | None = None,
	session: str | None = None,
	salesperson: str | None = None,
):
	try:
		result = restaurant_session_service.recover_round(
			pos_profile, idempotency_key, items, order_note, kitchen_routing, session, salesperson
		)
		return success(result or {"session": None, "order": None})
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist()
@_staff_only
def get_kitchen_ticket(ticket: str):
	from vunapos.services.kitchen_service import get_ticket

	try:
		return success(get_ticket(ticket))
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist()
@_staff_only
def list_sessions(pos_profile: str):
	try:
		return success(restaurant_session_service.list_sessions(pos_profile))
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist(methods=["POST"])
@_staff_only
@_atomic_write
def update_session(
	session: str,
	tables: list | str | None = None,
	guest_count: int | None = None,
	customer: str | None = None,
	waiter: str | None = None,
	expected_modified: str | None = None,
	receipt_kra_pin: str | None = None,
):
	try:
		return success(
			restaurant_session_service.update_session(
				session, tables, guest_count, customer, waiter, expected_modified, receipt_kra_pin
			)
		)
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist(methods=["POST"])
@_staff_only
@_atomic_write
def cancel_empty_session(session: str):
	try:
		return success(restaurant_session_service.cancel_empty_session(session))
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist(methods=["POST"])
@_staff_only
@_atomic_write
def clear_table(session: str):
	try:
		return success(restaurant_session_service.clear_table(session))
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist(methods=["POST"])
@_staff_only
@_atomic_write
def create_session_round(
	session: str,
	items: list | str,
	idempotency_key: str,
	order_note: str | None = None,
	pos_profile: str | None = None,
	kitchen_routing: dict | str | None = None,
	salesperson: str | None = None,
	salesperson_token: str | None = None,
):
	try:
		return success(
			restaurant_session_service.create_round(
				session,
				items,
				idempotency_key,
				order_note,
				pos_profile,
				kitchen_routing,
				salesperson=salesperson,
				salesperson_token=salesperson_token,
			)
		)
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist()
def get_floor_plan(pos_profile: str):
	try:
		return success(get_floor_plan_service(pos_profile=pos_profile))
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist(methods=["POST"])
@_staff_only
@_atomic_write
def save_floor_plan(pos_profile: str, payload: dict | str):
	try:
		return success(save_floor_plan_service(pos_profile=pos_profile, payload=payload))
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist()
def get_service_types(pos_profile: str):
	try:
		return success(list_service_types(pos_profile))
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist()
def get_menu(
	pos_profile: str,
	service_type: str | None = None,
	table: str | None = None,
	query: str | None = None,
	customer: str | None = None,
	price_list: str | None = None,
):
	try:
		return success(
			get_menu_service(
				pos_profile=pos_profile,
				service_type=service_type,
				table=table,
				query=query,
				customer=customer,
				price_list=price_list,
			)
		)
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist()
@_staff_only
def get_menu_stock_balances(pos_profile: str, mapping_revision: str, pool_ids: list[str]):
	from vunapos.services.restaurant_balance_subscription import refresh

	try:
		return success(refresh(pos_profile, mapping_revision, pool_ids))
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist()
@_staff_only
def get_table_status(pos_profile: str):
	try:
		return success(restaurant_order_service.get_table_status(pos_profile=pos_profile))
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist(methods=["POST"])
@_staff_only
@_atomic_write
def create_order(
	pos_profile: str,
	service_type: str | None = None,
	table: str | None = None,
	customer: str | None = None,
	pax: int | str | None = None,
	order_note: str | None = None,
	items: list | str | None = None,
	idempotency_key: str | None = None,
	salesperson: str | None = None,
	salesperson_token: str | None = None,
):
	try:
		return success(
			restaurant_order_service.create_order(
				pos_profile=pos_profile,
				service_type=service_type,
				table=table,
				customer=customer,
				pax=pax,
				order_note=order_note,
				items=items,
				idempotency_key=idempotency_key,
				salesperson=salesperson,
				salesperson_token=salesperson_token,
			)
		)
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist()
@_staff_only
def get_order(order: str):
	try:
		return success(restaurant_order_service.get_order(order))
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist()
@_staff_only
def list_orders(
	pos_profile: str,
	status: str | None = "Open",
	table: str | None = None,
	service_type: str | None = None,
	limit: int | str = 100,
):
	try:
		return success(
			restaurant_order_service.list_orders(
				pos_profile=pos_profile, status=status, table=table, service_type=service_type, limit=limit
			)
		)
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist(methods=["POST"])
@_staff_only
@_atomic_write
def update_order(
	order: str,
	service_type: str | None = None,
	table: str | None = None,
	customer: str | None = None,
	pax: int | str | None = None,
	order_note: str | None = None,
):
	try:
		return success(
			restaurant_order_service.update_order(
				order,
				service_type=service_type,
				table=table,
				customer=customer,
				pax=pax,
				order_note=order_note,
			)
		)
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist(methods=["POST"])
@_staff_only
@_atomic_write
def add_order_items(order: str, items: list | str):
	try:
		return success(restaurant_order_service.add_items(order, items))
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist(methods=["POST"])
@_staff_only
@_atomic_write
def update_order_item(order: str, line_id: str, qty: float | str | None = None, note: str | None = None):
	try:
		return success(restaurant_order_service.update_item(order, line_id, qty=qty, note=note))
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist(methods=["POST"])
@_staff_only
@_atomic_write
def remove_order_item(order: str, line_id: str, manager_pin_token: str | None = None):
	try:
		return success(
			restaurant_order_service.remove_item(order, line_id, manager_pin_token=manager_pin_token)
		)
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist(methods=["POST"])
@_staff_only
@_atomic_write
def cancel_order(order: str, reason: str | None = None, manager_pin_token: str | None = None):
	try:
		return success(
			restaurant_order_service.cancel_order(order, reason=reason, manager_pin_token=manager_pin_token)
		)
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist(methods=["POST"])
@_staff_only
@_atomic_write
def checkout_order(
	order: str,
	payments: list | str | None = None,
	idempotency_key: str | None = None,
	customer: str | None = None,
	is_credit_sale: bool | int | str = False,
	due_date: str | None = None,
	price_list: str | None = None,
	loyalty_points: int | str | None = None,
	tax_id: str | None = None,
	shipping_address_name: str | None = None,
	salesperson: str | None = None,
	salesperson_token: str | None = None,
	checkout_fields: dict | str | None = None,
	pos_profile: str | None = None,
):
	try:
		return success(
			restaurant_order_service.checkout_order(
				order,
				payments=payments,
				idempotency_key=idempotency_key,
				customer=customer,
				is_credit_sale=is_credit_sale,
				due_date=due_date,
				price_list=price_list,
				loyalty_points=loyalty_points,
				tax_id=tax_id,
				shipping_address_name=shipping_address_name,
				salesperson=salesperson,
				salesperson_token=salesperson_token,
				checkout_fields=checkout_fields,
				pos_profile=pos_profile,
			)
		)
	except Exception as exc:
		return _failure_from_exception(exc)


@frappe.whitelist()
@_staff_only
def preview_order(order: str, customer: str | None = None, pos_profile: str | None = None):
	try:
		return success(
			restaurant_order_service.preview_order(order, customer=customer, pos_profile=pos_profile)
		)
	except Exception as exc:
		return _failure_from_exception(exc)
