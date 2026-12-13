from decimal import Decimal, InvalidOperation

import frappe
from erpnext.accounts.utils import get_currency_precision
from frappe import _
from frappe.utils import add_to_date, cint, flt, now_datetime

from vunapos.services.profile_service import require_open_pos_session, resolve_pos_profile

SUCCESSFUL_LINK_STATUSES = {"Authorized", "Paid"}
ACTIVE_LINK_STATUSES = {"Draft", "Pending"}
C2B_RESERVED_LINK_STATUSES = {"Draft", "Pending", "Authorized", "Paid"}
DEFAULT_GATEWAY_PAYMENT_TIMEOUT_MINUTES = 15
MAX_GATEWAY_PAYMENT_TIMEOUT_MINUTES = 24 * 60
SUPPORTED_SOURCE_DOCTYPES = {"KE Payment Request", "KE C2B Payment Register"}
TERMINAL_RELEASED_LINK_STATUSES = {"Cancelled", "Expired", "Failed"}


def _gateway_error(code, message, meta=None):
	exc = frappe.ValidationError(message)
	exc.vuna_error_code = code
	exc.vuna_error_meta = meta or {}
	raise exc


def get_gateway_payment_timeout_minutes() -> int:
	configured = cint(frappe.db.get_single_value("POS Settings", "vunapos_gateway_payment_timeout_minutes"))
	return min(
		max(configured or DEFAULT_GATEWAY_PAYMENT_TIMEOUT_MINUTES, 1), MAX_GATEWAY_PAYMENT_TIMEOUT_MINUTES
	)


def gateway_modes_for_profile(profile) -> dict[str, str]:
	return {
		row.mode_of_payment: row.get("payment_gateway")
		for row in profile.get("payments", [])
		if row.get("mode_of_payment") and row.get("payment_gateway")
	}


def payment_mode_gateway(profile, mode_of_payment: str | None) -> str | None:
	if not mode_of_payment:
		return None
	return gateway_modes_for_profile(profile).get(mode_of_payment)


def _require_navari_ke_payments(doctype: str):
	if not frappe.db.exists("DocType", doctype):
		_gateway_error(
			"GATEWAY_APP_MISSING",
			_("vuna_payments is required for {0} gateway payments").format(doctype),
		)


def _payment_gateway_name(payment_gateway_account: str | None) -> str | None:
	if not payment_gateway_account:
		return None
	return frappe.db.get_value("Payment Gateway Account", payment_gateway_account, "payment_gateway")


def _profile_gateway_account(profile, mode_of_payment: str) -> str:
	payment_gateway = payment_mode_gateway(profile, mode_of_payment)
	if not payment_gateway:
		_gateway_error(
			"GATEWAY_PAYMENT_MODE_NOT_CONFIGURED",
			_("Payment mode {0} is not configured for gateway payments").format(mode_of_payment),
		)
	return payment_gateway


def _source_success_statuses(source_doctype: str) -> set[str]:
	if source_doctype == "KE Payment Request":
		return {"Completed"}
	if source_doctype == "KE C2B Payment Register":
		return {"Received", "Validated", "Confirmed"}
	return set()


def _normalize_amount(value, precision: int) -> float:
	try:
		amount = Decimal(str(value))
	except (InvalidOperation, TypeError, ValueError):
		_gateway_error("GATEWAY_PAYMENT_AMOUNT_MISMATCH", _("Gateway payment amount is invalid"))
	if not amount.is_finite() or amount <= 0:
		_gateway_error(
			"GATEWAY_PAYMENT_AMOUNT_MISMATCH", _("Gateway payment amount must be greater than zero")
		)
	normalized = flt(float(amount), precision)
	if normalized <= 0:
		_gateway_error(
			"GATEWAY_PAYMENT_AMOUNT_MISMATCH",
			_("Gateway payment amount must be greater than zero at this currency precision."),
		)
	return normalized


def _status_from_source(source_doc) -> str:
	status = source_doc.get("status")
	if status in _source_success_statuses(source_doc.doctype):
		return "Paid"
	if status in {"Failed"}:
		return "Failed"
	if status in {"Cancelled"}:
		return "Cancelled"
	if status in {"Expired"}:
		return "Expired"
	return "Pending"


def _get_source_transaction_reference(source_doc) -> str | None:
	return (
		source_doc.get("transaction_id")
		or source_doc.get("checkout_request_id")
		or source_doc.get("external_request_id")
		or source_doc.get("merchant_request_id")
	)


def _get_source_transaction_date(source_doc) -> str | None:
	return (
		source_doc.get("transaction_date")
		or source_doc.get("callback_received_on")
		or source_doc.get("modified")
	)


def _is_c2b_source(source_doc) -> bool:
	return source_doc.doctype == "KE C2B Payment Register"


def _active_c2b_gateway_links(source_doc, exclude_link: str | None = None) -> list[str]:
	if not _is_c2b_source(source_doc):
		return []
	filters = {
		"source_doctype": source_doc.doctype,
		"source_name": source_doc.name,
		"status": ["in", list(C2B_RESERVED_LINK_STATUSES)],
	}
	if exclude_link:
		filters["name"] = ["!=", exclude_link]
	return [
		row.name
		for row in frappe.qb.get_query(
			"VunaPOS Gateway Payment Link", filters=filters, fields=["name"], for_update=True
		).run(as_dict=True)
	]


def _ensure_c2b_source_available(source_doc, current_link: str | None = None) -> None:
	if not _is_c2b_source(source_doc):
		return
	if cint(source_doc.get("docstatus")) == 2:
		_gateway_error(
			"GATEWAY_PAYMENT_ALREADY_CONSUMED",
			_("C2B payment {0} is cancelled").format(source_doc.name),
		)
	if source_doc.get("payment_entry"):
		_gateway_error(
			"GATEWAY_PAYMENT_ALREADY_CONSUMED",
			_("C2B payment {0} is already linked to Payment Entry {1}").format(
				source_doc.name, source_doc.get("payment_entry")
			),
		)
	if cint(source_doc.get("is_reconciled")):
		_gateway_error(
			"GATEWAY_PAYMENT_ALREADY_CONSUMED",
			_("C2B payment {0} is already reconciled").format(source_doc.name),
		)
	if source_doc.get("reference_doctype") and source_doc.get("reference_docname"):
		_gateway_error(
			"GATEWAY_PAYMENT_ALREADY_CONSUMED",
			_("C2B payment {0} is already linked to {1} {2}").format(
				source_doc.name, source_doc.reference_doctype, source_doc.reference_docname
			),
		)
	active_links = _active_c2b_gateway_links(source_doc, exclude_link=current_link)
	if active_links:
		_gateway_error(
			"GATEWAY_PAYMENT_ALREADY_RESERVED",
			_("C2B payment {0} is already reserved by VunaPOS gateway link {1}").format(
				source_doc.name, active_links[0]
			),
		)


def _submit_c2b_source_without_payment_entry(source_doc) -> None:
	if not _is_c2b_source(source_doc) or cint(source_doc.get("docstatus")) != 0:
		return
	if source_doc.meta.has_field("create_payment_entry"):
		source_doc.create_payment_entry = 0
	source_doc.save(ignore_permissions=True)
	source_doc.flags.ignore_permissions = True
	source_doc.submit()
	source_doc.reload()


def _payment_source(link):
	if not link.get("source_doctype") or not link.get("source_name"):
		return None
	try:
		return frappe.get_doc(link.source_doctype, link.source_name, for_update=True)
	except frappe.DoesNotExistError:
		return None


def gateway_payment_metadata(link_name: str | None) -> dict:
	if not link_name or not frappe.db.exists("VunaPOS Gateway Payment Link", link_name):
		return {}
	link = frappe.get_doc("VunaPOS Gateway Payment Link", link_name)
	source_doc = _payment_source(link)
	transaction_reference = (
		_get_source_transaction_reference(source_doc) if source_doc else None
	) or link.get("transaction_reference")
	return {
		"gateway_payment_link": link.name,
		"gateway_source_doctype": link.get("source_doctype"),
		"gateway_source_name": link.get("source_name"),
		"payment_gateway": link.get("payment_gateway"),
		"transaction_reference": transaction_reference,
		"transaction_date": _get_source_transaction_date(source_doc) if source_doc else None,
		"ke_payment_request": link.get("source_name")
		if link.get("source_doctype") == "KE Payment Request"
		else None,
	}


def _validate_source(link, source_doc, precision: int):
	if link.source_doctype not in SUPPORTED_SOURCE_DOCTYPES:
		_gateway_error(
			"GATEWAY_PAYMENT_SOURCE_INVALID",
			_("Gateway source {0} is not supported").format(link.source_doctype),
		)
	_ensure_c2b_source_available(source_doc, current_link=link.name)
	if frappe.db.exists(
		"VunaPOS Gateway Payment Link",
		{
			"source_doctype": link.source_doctype,
			"source_name": link.source_name,
			"name": ["!=", link.name],
			"consumed": 1,
		},
	):
		_gateway_error("GATEWAY_PAYMENT_ALREADY_CONSUMED", _("This payment source is already claimed."))
	if (
		source_doc.doctype == "KE Payment Request"
		and (not link.consumed or link.consumed_by_doctype == "VunaPOS Checkout")
		and (
			source_doc.get("payment_entry")
			or source_doc.get("is_reconciled")
			or (source_doc.get("reference_doctype") and source_doc.get("reference_docname"))
		)
	):
		_gateway_error(
			"GATEWAY_PAYMENT_ALREADY_CONSUMED",
			_(
				"This payment source already has an accounting allocation. Ask accounts to reconcile it before checkout."
			),
		)

	success_statuses = _source_success_statuses(link.source_doctype)
	if source_doc.get("status") not in success_statuses:
		_gateway_error(
			"GATEWAY_PAYMENT_NOT_READY",
			_("Gateway payment {0} is not ready for checkout").format(link.name),
			{"status": source_doc.get("status")},
		)

	if flt(source_doc.get("amount"), precision) != flt(link.amount, precision):
		_gateway_error("GATEWAY_PAYMENT_AMOUNT_MISMATCH", _("Gateway payment amount changed"))

	if source_doc.get("currency") and source_doc.get("currency") != link.currency:
		_gateway_error("GATEWAY_PAYMENT_AMOUNT_MISMATCH", _("Gateway payment currency changed"))

	source_gateway_account = source_doc.get("payment_gateway_account")
	if source_gateway_account and source_gateway_account != link.payment_gateway:
		_gateway_error(
			"GATEWAY_PAYMENT_SESSION_MISMATCH",
			_("Gateway payment source does not match the payment gateway account"),
		)
	source_gateway = source_doc.get("payment_gateway")
	if source_gateway:
		link_gateway = _payment_gateway_name(link.payment_gateway)
		if link_gateway and source_gateway != link_gateway:
			_gateway_error(
				"GATEWAY_PAYMENT_SESSION_MISMATCH",
				_("Gateway payment source does not match the payment mode gateway"),
			)


def gateway_payment_link_to_dict(link):
	source_doc = _payment_source(link)
	return {
		"restaurant_session": link.get("restaurant_session"),
		"settlement_profile": link.get("settlement_profile"),
		"dispatch_state": link.get("dispatch_state"),
		"remarks": link.get("remarks"),
		"name": link.name,
		"source_doctype": link.source_doctype,
		"source_name": link.source_name,
		"payment_gateway": link.payment_gateway,
		"mode_of_payment": link.mode_of_payment,
		"status": link.status,
		"transaction_reference": link.transaction_reference,
		"pos_profile": link.pos_profile,
		"opening_entry": link.opening_entry,
		"cashier": link.cashier,
		"customer": link.customer,
		"amount": flt(link.amount),
		"currency": link.currency,
		"consumed": cint(link.consumed),
		"source_status": source_doc.get("status") if source_doc else None,
		"source_reference": _get_source_transaction_reference(source_doc) if source_doc else None,
	}


def _sync_link_from_source(link):
	source_doc = _payment_source(link)
	if not source_doc:
		if link.get("status") in TERMINAL_RELEASED_LINK_STATUSES:
			return link
		_gateway_error("GATEWAY_PAYMENT_NOT_FOUND", _("Gateway payment source was not found"))
	status = _status_from_source(source_doc)
	if not cint(link.get("consumed")) and link.get("status") in TERMINAL_RELEASED_LINK_STATUSES:
		# Released C2B reservations must not be reclaimed. A late successful STK
		# callback, however, is real money and must remain visible for review.
		if link.source_doctype != "KE Payment Request" or status != "Paid":
			return link
	if (
		link.get("restaurant_session")
		and link.get("dispatch_state") in ("Started", "Submitted", "Uncertain")
		and status != "Paid"
	):
		if not (source_doc.get("callback_received_on") and status in TERMINAL_RELEASED_LINK_STATUSES):
			status = "Pending"
	values = {"status": status}
	if status == "Paid" and link.get("status") in TERMINAL_RELEASED_LINK_STATUSES:
		values["remarks"] = (
			"A late successful payment was received. The earlier local release did not reverse the money; review this receipt."
		)
	elif status == "Paid" and link.get("dispatch_state") in ("Started", "Uncertain"):
		values.update(
			{
				"dispatch_state": "Submitted",
				"remarks": "The original payment source confirmed receipt. No additional prompt was sent.",
			}
		)
	transaction_reference = _get_source_transaction_reference(source_doc)
	if transaction_reference:
		values["transaction_reference"] = transaction_reference
	if flt(source_doc.get("amount")):
		values["amount"] = flt(source_doc.get("amount"))
	if source_doc.get("currency"):
		values["currency"] = source_doc.get("currency")
	link.db_set(values, update_modified=True)
	link.reload()
	return link


def validate_gateway_payment_link(
	link_name: str | None,
	*,
	profile,
	opening_entry,
	mode_of_payment: str,
	payment_gateway: str,
	customer: str | None,
	amount=None,
	currency: str | None = None,
	precision: int = 2,
	restaurant_session: str | None = None,
	claimed_checkout=None,
):
	if not link_name:
		_gateway_error(
			"GATEWAY_PAYMENT_REQUIRED",
			_("Payment mode {0} requires a verified gateway payment").format(mode_of_payment),
		)
	if not frappe.db.exists("VunaPOS Gateway Payment Link", link_name):
		_gateway_error(
			"GATEWAY_PAYMENT_NOT_FOUND", _("Gateway payment link {0} was not found").format(link_name)
		)

	from vunapos.services.restaurant_payment_service import lock_link, require_access

	link = lock_link(link_name)
	require_access(link)
	if not frappe.has_permission(link.doctype, "read", doc=link):
		frappe.throw(_("Not permitted to read VunaPOS Gateway Payment Link"), frappe.PermissionError)
	link = _sync_link_from_source(link)

	if not _available_to_checkout(link, claimed_checkout):
		_gateway_error(
			"GATEWAY_PAYMENT_ALREADY_CONSUMED",
			_("Gateway payment {0} has already been consumed").format(link.name),
		)
	if link.status not in SUCCESSFUL_LINK_STATUSES:
		_gateway_error(
			"GATEWAY_PAYMENT_NOT_READY",
			_("Gateway payment {0} is not ready for checkout").format(link.name),
			{"status": link.status},
		)
	if (link.get("restaurant_session") or None) != (restaurant_session or None):
		_gateway_error(
			"SESSION_PAYMENT_CONTEXT_MISMATCH",
			_("This payment does not belong to the current restaurant visit."),
		)
	if (
		(link.get("settlement_profile") or link.pos_profile) != profile.name
		or (link.get("settlement_opening_entry") or link.opening_entry) != opening_entry.name
		or (link.get("settlement_cashier") or link.cashier) != opening_entry.user
	):
		_gateway_error(
			"GATEWAY_PAYMENT_SESSION_MISMATCH", _("Gateway payment belongs to another POS session")
		)
	if link.mode_of_payment != mode_of_payment or link.payment_gateway != payment_gateway:
		_gateway_error(
			"GATEWAY_PAYMENT_SESSION_MISMATCH", _("Gateway payment does not match the selected payment mode")
		)
	if customer and link.customer and link.customer != customer:
		_gateway_error("GATEWAY_PAYMENT_SESSION_MISMATCH", _("Gateway payment belongs to another customer"))
	if currency and link.currency != currency:
		_gateway_error(
			"GATEWAY_PAYMENT_AMOUNT_MISMATCH", _("Gateway payment currency does not match checkout currency")
		)

	link_amount = _normalize_amount(link.amount, precision)
	if amount is not None and flt(amount, precision) != link_amount:
		_gateway_error(
			"GATEWAY_PAYMENT_AMOUNT_MISMATCH", _("Gateway payment amount does not match checkout amount")
		)

	source_doc = _payment_source(link)
	if not source_doc:
		_gateway_error("GATEWAY_PAYMENT_NOT_FOUND", _("Gateway payment source was not found"))
	_validate_source(link, source_doc, precision)

	transaction_reference = _get_source_transaction_reference(source_doc)
	if transaction_reference and link.transaction_reference != transaction_reference:
		link.db_set("transaction_reference", transaction_reference, update_modified=False)
		link.transaction_reference = transaction_reference

	return link


def _available_to_checkout(link, checkout):
	if not checkout:
		return not link.consumed
	return (
		link.consumed and link.consumed_by_doctype == "VunaPOS Checkout" and link.consumed_by_name == checkout
	)


def claim_gateway_links(names, checkout):
	"""Reserve verified funds without recording an accounting allocation to a draft."""
	from vunapos.services.restaurant_payment_service import lock_link

	if not checkout:
		frappe.throw(_("Cannot claim gateway funds without a saved checkout."))
	for name in sorted(names):
		link = lock_link(name)
		if link.consumed:
			_gateway_error("GATEWAY_PAYMENT_ALREADY_CONSUMED", _("Gateway payment is already claimed."))
		link.db_set(
			{
				"consumed": 1,
				"consumed_by_doctype": "VunaPOS Checkout",
				"consumed_by_name": checkout,
				"consumed_on": now_datetime(),
				"consumed_by": frappe.session.user,
			}
		)


def checkout_gateway_claims(checkout):
	if not checkout:
		return []
	return frappe.get_all(
		"VunaPOS Gateway Payment Link",
		filters={"consumed": 1, "consumed_by_doctype": "VunaPOS Checkout", "consumed_by_name": checkout},
		fields=["name", "mode_of_payment", "amount"],
		order_by="name",
	)


def consume_gateway_payment_links(links, target_doc, *, claimed_checkout=None):
	for link in links or []:
		from vunapos.services.restaurant_payment_service import lock_link

		link = lock_link(link.name)
		if not _available_to_checkout(link, claimed_checkout):
			_gateway_error(
				"GATEWAY_PAYMENT_ALREADY_CONSUMED",
				_("Gateway payment {0} has already been consumed").format(link.name),
			)
		if claimed_checkout and target_doc.doctype == "Sales Invoice":
			source = _payment_source(link)
			if not source:
				_gateway_error("GATEWAY_PAYMENT_NOT_FOUND", _("Gateway payment source was not found"))
			_validate_source(link, source, target_doc.precision("grand_total"))
		if link.get("source_doctype") == "KE C2B Payment Register":
			_consume_c2b_source(link, target_doc)
		else:
			_link_gateway_source_to_target(link, target_doc)
		link.db_set(
			{
				"consumed": 1,
				"consumed_by_doctype": target_doc.doctype,
				"consumed_by_name": target_doc.name,
				"consumed_on": now_datetime(),
				"consumed_by": frappe.session.user,
			},
			update_modified=True,
		)


def _link_gateway_source_to_target(link, target_doc) -> None:
	source_doc = _payment_source(link)
	if not source_doc:
		return
	updates = {}
	for source_field, value in {
		"reference_doctype": target_doc.doctype,
		"reference_docname": target_doc.name,
		"mode_of_payment": link.get("mode_of_payment"),
		"payment_gateway_account": link.get("payment_gateway"),
		"company": target_doc.get("company"),
		"customer": link.get("customer") or target_doc.get("customer"),
	}.items():
		if source_doc.meta.has_field(source_field) and value:
			updates[source_field] = value
	if updates:
		source_doc.db_set(updates, update_modified=True)


def _consume_c2b_source(link, target_doc) -> None:
	if link.get("source_doctype") != "KE C2B Payment Register" or not link.get("source_name"):
		return
	source_doc = _payment_source(link)
	if not source_doc:
		return
	_ensure_c2b_source_available(source_doc, current_link=link.name)
	_submit_c2b_source_without_payment_entry(source_doc)
	updates = {
		"reference_doctype": target_doc.doctype,
		"reference_docname": target_doc.name,
		"customer": link.get("customer") or target_doc.get("customer"),
		"company": target_doc.get("company"),
		"mode_of_payment": link.get("mode_of_payment"),
		"create_payment_entry": 0,
		"is_reconciled": 1,
		"reconciliation_status": "Reconciled",
		"reconciliation_error": None,
		"reconciled_on": now_datetime(),
		"reconciled_by": frappe.session.user,
		"allocated_amount": flt(link.get("amount")),
		"unallocated_amount": 0,
	}
	if target_doc.doctype == "Payment Entry":
		updates["payment_entry"] = target_doc.name
	updates = {
		fieldname: value
		for fieldname, value in updates.items()
		if source_doc.meta.has_field(fieldname) and value is not None
	}
	if updates:
		source_doc.db_set(updates, update_modified=True)


def sync_gateway_payment_source_change(doc, method: str | None = None):
	"""Update and publish VunaPOS gateway links when navari_ke_payments source docs change."""
	if doc.doctype not in SUPPORTED_SOURCE_DOCTYPES:
		return
	link_names = frappe.get_all(
		"VunaPOS Gateway Payment Link",
		filters={
			"source_doctype": doc.doctype,
			"source_name": doc.name,
			"consumed": 0,
		},
		pluck="name",
	)
	if not link_names:
		return
	from vunapos.realtime import publish_gateway_payment_change

	for link_name in link_names:
		link = frappe.get_doc("VunaPOS Gateway Payment Link", link_name)
		link = _sync_link_from_source(link)
		publish_gateway_payment_change(link)


def get_gateway_payment_status(link_name: str | None):
	if not link_name:
		_gateway_error("GATEWAY_PAYMENT_REQUIRED", _("Gateway payment link is required"))
	if not frappe.db.exists("VunaPOS Gateway Payment Link", link_name):
		_gateway_error(
			"GATEWAY_PAYMENT_NOT_FOUND", _("Gateway payment link {0} was not found").format(link_name)
		)
	link = frappe.get_doc("VunaPOS Gateway Payment Link", link_name)
	from vunapos.services.restaurant_payment_service import require_access

	require_access(link)
	if not frappe.has_permission(link.doctype, "read", doc=link):
		frappe.throw(_("Not permitted to read VunaPOS Gateway Payment Link"), frappe.PermissionError)
	link = _sync_link_from_source(link)
	return gateway_payment_link_to_dict(link)


def cancel_gateway_payment_link(link_name: str | None):
	if not link_name:
		_gateway_error("GATEWAY_PAYMENT_REQUIRED", _("Gateway payment link is required"))
	if not frappe.db.exists("VunaPOS Gateway Payment Link", link_name):
		_gateway_error(
			"GATEWAY_PAYMENT_NOT_FOUND", _("Gateway payment link {0} was not found").format(link_name)
		)
	from vunapos.services.restaurant_payment_service import lock_link, require_access

	visit = frappe.db.get_value("VunaPOS Gateway Payment Link", link_name, "restaurant_session")
	if visit:
		frappe.db.get_value("Restaurant Session", visit, "name", for_update=True)
	link = lock_link(link_name)
	require_access(link)
	if not frappe.has_permission(link.doctype, "read", doc=link):
		frappe.throw(_("Not permitted to read VunaPOS Gateway Payment Link"), frappe.PermissionError)
	if (
		(link.get("settlement_cashier") or link.get("cashier")) != frappe.session.user
		and "System Manager" not in frappe.get_roles()
		and not (visit and "VunaPOS Restaurant Manager" in frappe.get_roles())
	):
		frappe.throw(_("Not permitted to cancel this gateway payment"), frappe.PermissionError)
	if link.consumed:
		_gateway_error(
			"GATEWAY_PAYMENT_ALREADY_CONSUMED",
			_("Gateway payment {0} has already been consumed").format(link.name),
		)
	link = _sync_link_from_source(link)
	if (
		visit
		and link.source_doctype == "KE Payment Request"
		and link.status in ACTIVE_LINK_STATUSES
		and link.get("dispatch_state") != "Queued"
	):
		_gateway_error(
			"SESSION_PAYMENT_UNCONFIRMED",
			_(
				"The original prompt may still collect money. Confirm its outcome with the provider before cancelling or sending another prompt."
			),
		)
	if link.status in SUCCESSFUL_LINK_STATUSES and (
		visit or link.get("source_doctype") != "KE C2B Payment Register"
	):
		_gateway_error(
			"GATEWAY_PAYMENT_NOT_CANCELLABLE",
			_("Paid gateway payment {0} cannot be cancelled from VunaPOS").format(link.name),
		)
	if link.status != "Cancelled":
		link.db_set(
			{
				"status": "Cancelled",
				"remarks": _("Cancelled from VunaPOS by {0}").format(frappe.session.user),
			},
			update_modified=True,
		)
		link.reload()
	return gateway_payment_link_to_dict(link)


def expire_stale_gateway_payment_links():
	timeout_minutes = get_gateway_payment_timeout_minutes()
	cutoff = add_to_date(now_datetime(), minutes=-timeout_minutes)
	link_names = frappe.get_all(
		"VunaPOS Gateway Payment Link",
		filters={
			"consumed": 0,
			"status": ["in", list(ACTIVE_LINK_STATUSES)],
			"creation": ["<=", cutoff],
		},
		pluck="name",
	)
	c2b_link_names = frappe.get_all(
		"VunaPOS Gateway Payment Link",
		filters={
			"consumed": 0,
			"source_doctype": "KE C2B Payment Register",
			"status": ["in", list(C2B_RESERVED_LINK_STATUSES)],
			"creation": ["<=", cutoff],
		},
		pluck="name",
	)
	link_names = list(dict.fromkeys([*link_names, *c2b_link_names]))
	expired = []
	for link_name in link_names:
		link = frappe.get_doc("VunaPOS Gateway Payment Link", link_name)
		link = _sync_link_from_source(link)
		if link.get("restaurant_session"):
			# A visit-owned receipt must not be silently released by a local timer.
			continue
		expirable_statuses = (
			C2B_RESERVED_LINK_STATUSES
			if link.get("source_doctype") == "KE C2B Payment Register"
			else ACTIVE_LINK_STATUSES
		)
		if link.consumed or link.status not in expirable_statuses:
			continue
		link.db_set(
			{
				"status": "Expired",
				"remarks": _("Expired automatically after {0} minutes without consumption").format(
					timeout_minutes
				),
			},
			update_modified=True,
		)
		expired.append(link.name)
	return {"expired": expired, "timeout_minutes": timeout_minutes}


def _find_existing_link(
	profile, opening_entry, mode_of_payment, idempotency_key=None, source=None, restaurant_session=None
):
	filters = {
		"pos_profile": profile.name,
		"opening_entry": opening_entry.name,
		"cashier": opening_entry.user,
		"mode_of_payment": mode_of_payment,
		"consumed": 0,
		"status": ["not in", ["Cancelled", "Expired", "Failed"]],
	}
	if idempotency_key:
		filters["idempotency_key"] = idempotency_key
	if source:
		filters.update({"source_doctype": source.doctype, "source_name": source.name})
	if restaurant_session:
		filters["restaurant_session"] = restaurant_session
	if not idempotency_key and not source:
		return None
	link_name = frappe.db.get_value("VunaPOS Gateway Payment Link", filters, "name")
	return frappe.get_doc("VunaPOS Gateway Payment Link", link_name) if link_name else None


def _create_gateway_link(
	*,
	source_doc,
	profile,
	opening_entry,
	mode_of_payment,
	payment_gateway,
	customer=None,
	amount=None,
	currency=None,
	status=None,
	idempotency_key=None,
	restaurant_session=None,
	payment_fingerprint=None,
	dispatch_state=None,
	loyalty_points=None,
):
	existing = _find_existing_link(
		profile,
		opening_entry,
		mode_of_payment,
		idempotency_key=idempotency_key,
		source=source_doc,
		restaurant_session=restaurant_session,
	)
	if existing:
		return _sync_link_from_source(existing)
	link = frappe.get_doc(
		{
			"doctype": "VunaPOS Gateway Payment Link",
			"source_doctype": source_doc.doctype,
			"source_name": source_doc.name,
			"payment_gateway": payment_gateway,
			"mode_of_payment": mode_of_payment,
			"status": status or _status_from_source(source_doc),
			"pos_profile": profile.name,
			"opening_entry": opening_entry.name,
			"cashier": opening_entry.user,
			"customer": customer,
			"amount": amount if amount is not None else source_doc.get("amount"),
			"currency": currency or source_doc.get("currency") or profile.currency,
			"idempotency_key": idempotency_key,
			"restaurant_session": restaurant_session,
			"payment_fingerprint": payment_fingerprint,
			"dispatch_state": dispatch_state,
		}
	)
	link.insert(ignore_permissions=True)
	if restaurant_session:
		from vunapos.services.restaurant_payment_service import register

		register(link, loyalty_points)
	return _sync_link_from_source(link)


def initiate_stk_gateway_payment(
	pos_profile=None,
	mode_of_payment=None,
	amount=None,
	phone_number=None,
	customer=None,
	currency=None,
	idempotency_key=None,
	account_reference=None,
	restaurant_session=None,
	bill_fingerprint=None,
	loyalty_points=None,
):
	_require_navari_ke_payments("KE Payment Request")
	profile = resolve_pos_profile(pos_profile)
	opening_entry = require_open_pos_session(profile.name)
	payment_gateway_account = _profile_gateway_account(profile, mode_of_payment)
	payment_gateway = _payment_gateway_name(payment_gateway_account)
	if not payment_gateway:
		_gateway_error(
			"GATEWAY_PAYMENT_MODE_INVALID", _("Payment gateway account is not linked to a gateway")
		)
	precision = get_currency_precision() or 2
	amount = _normalize_amount(amount, precision)
	currency = currency or profile.currency
	# The account reference is shown to the customer by the payment provider. It
	# must never expose the internal retry/idempotency key. Checkout callers pass
	# the draft invoice/order name; retain a stable product label for legacy
	# callers that do not have a document reference yet.
	account_reference = (account_reference or "VUNAPOS").strip()
	visit = None
	if profile.get("vunapos_pos_mode") == "Restaurant" or restaurant_session:
		from vunapos.services.restaurant_payment_service import enqueue_dispatch, prepare

		visit, orders, existing = prepare(
			profile,
			restaurant_session,
			bill_fingerprint,
			amount,
			mode_of_payment,
			payment_gateway_account,
			loyalty_points=loyalty_points,
		)
		if customer != visit.customer or currency != visit.currency:
			_gateway_error(
				"SESSION_PAYMENT_CONTEXT_MISMATCH", _("Payment customer or currency differs from this visit.")
			)
		if existing:
			if existing.get("dispatch_state") == "Queued":
				enqueue_dispatch(existing.name)
			return gateway_payment_link_to_dict(existing)
		account_reference = orders[0].name

	existing = (
		None
		if visit
		else _find_existing_link(profile, opening_entry, mode_of_payment, idempotency_key=idempotency_key)
	)
	if existing:
		return gateway_payment_link_to_dict(_sync_link_from_source(existing))

	request = frappe.get_doc(
		{
			"doctype": "KE Payment Request",
			"phone_number": phone_number,
			"amount": amount,
			"currency": currency,
			"payment_gateway": payment_gateway,
			"company": profile.company,
			"provider": "Mpesa",
			"party_type": "Customer" if customer else None,
			"party": customer,
			"party_name": frappe.db.get_value("Customer", customer, "customer_name") if customer else None,
			"payment_gateway_account": payment_gateway_account,
			"mode_of_payment": mode_of_payment,
			"account_reference": account_reference,
			"transaction_description": _("VunaPOS checkout payment"),
		}
	)
	request.insert(ignore_permissions=True)
	link = _create_gateway_link(
		source_doc=request,
		profile=profile,
		opening_entry=opening_entry,
		mode_of_payment=mode_of_payment,
		payment_gateway=payment_gateway_account,
		customer=customer,
		amount=amount,
		currency=currency,
		status="Pending",
		idempotency_key=idempotency_key,
		restaurant_session=visit.name if visit else None,
		payment_fingerprint=bill_fingerprint if visit else None,
		dispatch_state="Queued" if visit else None,
		loyalty_points=loyalty_points,
	)
	if visit:
		enqueue_dispatch(link.name)
		return gateway_payment_link_to_dict(link)
	request.submit()
	request.reload()
	return gateway_payment_link_to_dict(_sync_link_from_source(link))


def attach_c2b_gateway_payment(
	pos_profile=None,
	mode_of_payment=None,
	transaction_reference=None,
	amount=None,
	customer=None,
	currency=None,
	idempotency_key=None,
	restaurant_session=None,
	bill_fingerprint=None,
	loyalty_points=None,
):
	_require_navari_ke_payments("KE C2B Payment Register")
	profile = resolve_pos_profile(pos_profile)
	opening_entry = require_open_pos_session(profile.name)
	payment_gateway_account = _profile_gateway_account(profile, mode_of_payment)
	payment_gateway = _payment_gateway_name(payment_gateway_account)
	precision = get_currency_precision() or 2
	amount = _normalize_amount(amount, precision)
	currency = currency or profile.currency
	transaction_reference = (transaction_reference or "").strip()
	if not transaction_reference:
		_gateway_error("GATEWAY_PAYMENT_REFERENCE_REQUIRED", _("Transaction reference is required"))

	source_name = frappe.db.get_value(
		"KE C2B Payment Register",
		{"transaction_id": transaction_reference},
		"name",
	)
	if not source_name:
		_gateway_error(
			"GATEWAY_PAYMENT_NOT_FOUND",
			_("C2B payment {0} was not found").format(transaction_reference),
		)
	visit = None
	if profile.get("vunapos_pos_mode") == "Restaurant" or restaurant_session:
		# Session lock precedes the shared provider-source lock.
		from vunapos.services.restaurant_payment_service import context, prepare

		visit = context(restaurant_session, profile, open_only=True)
	source_doc = frappe.get_doc("KE C2B Payment Register", source_name, for_update=True)
	if visit:
		visit, _orders, existing = prepare(
			profile,
			visit.name,
			bill_fingerprint,
			amount,
			mode_of_payment,
			payment_gateway_account,
			source=source_doc,
			loyalty_points=loyalty_points,
		)
		if customer != visit.customer or currency != visit.currency:
			_gateway_error(
				"SESSION_PAYMENT_CONTEXT_MISMATCH", _("Payment customer or currency differs from this visit.")
			)
		if existing:
			return gateway_payment_link_to_dict(existing)
	if (
		source_doc.get("payment_gateway")
		and payment_gateway
		and source_doc.payment_gateway != payment_gateway
	):
		_gateway_error("GATEWAY_PAYMENT_SESSION_MISMATCH", _("C2B payment belongs to another gateway"))
	if flt(source_doc.get("amount"), precision) != amount:
		_gateway_error(
			"GATEWAY_PAYMENT_AMOUNT_MISMATCH", _("C2B payment amount does not match checkout amount")
		)
	if source_doc.get("currency") and source_doc.currency != currency:
		_gateway_error(
			"GATEWAY_PAYMENT_AMOUNT_MISMATCH", _("C2B payment currency does not match checkout currency")
		)
	if source_doc.get("customer") and customer and source_doc.customer != customer:
		_gateway_error("GATEWAY_PAYMENT_SESSION_MISMATCH", _("C2B payment belongs to another customer"))
	if source_doc.get("status") not in _source_success_statuses(source_doc.doctype):
		_gateway_error(
			"GATEWAY_PAYMENT_NOT_READY",
			_("C2B payment {0} is not ready for checkout").format(source_doc.name),
			{"status": source_doc.get("status")},
		)
	existing = (
		None
		if visit
		else _find_existing_link(
			profile, opening_entry, mode_of_payment, idempotency_key=idempotency_key, source=source_doc
		)
	)
	if existing:
		_ensure_c2b_source_available(source_doc, current_link=existing.name)
		return gateway_payment_link_to_dict(_sync_link_from_source(existing))
	_ensure_c2b_source_available(source_doc)
	link = _create_gateway_link(
		source_doc=source_doc,
		profile=profile,
		opening_entry=opening_entry,
		mode_of_payment=mode_of_payment,
		payment_gateway=payment_gateway_account,
		customer=customer or source_doc.get("customer"),
		amount=amount,
		currency=currency,
		status="Paid",
		idempotency_key=idempotency_key,
		restaurant_session=visit.name if visit else None,
		payment_fingerprint=bill_fingerprint if visit else None,
		loyalty_points=loyalty_points,
	)
	return gateway_payment_link_to_dict(link)


def search_c2b_gateway_payments(
	pos_profile=None,
	mode_of_payment=None,
	query=None,
	customer=None,
	currency=None,
	limit=20,
):
	_require_navari_ke_payments("KE C2B Payment Register")
	query = (query or "").strip()
	if len(query) < 3:
		return []

	profile = resolve_pos_profile(pos_profile)
	require_open_pos_session(profile.name)
	payment_gateway_account = _profile_gateway_account(profile, mode_of_payment)
	payment_gateway = _payment_gateway_name(payment_gateway_account)
	currency = currency or profile.currency
	limit = min(max(cint(limit or 20), 1), 50)
	meta = frappe.get_meta("KE C2B Payment Register")
	has_field = meta.has_field

	filters = {
		"status": ["in", list(_source_success_statuses("KE C2B Payment Register"))],
		"currency": currency,
	}
	if payment_gateway and has_field("payment_gateway"):
		filters["payment_gateway"] = payment_gateway
	if has_field("company"):
		filters["company"] = profile.company
	if has_field("mode_of_payment"):
		filters["mode_of_payment"] = mode_of_payment
	if has_field("is_reconciled"):
		filters["is_reconciled"] = 0

	customer_names = []
	if has_field("customer"):
		customer_filters = [["Customer", "name", "like", f"%{query}%"]]
		if frappe.get_meta("Customer").has_field("customer_name"):
			customer_filters.append(["Customer", "customer_name", "like", f"%{query}%"])
		customer_names = frappe.get_all("Customer", or_filters=customer_filters, pluck="name", limit=20)

	or_filters = [
		["KE C2B Payment Register", "name", "like", f"%{query}%"],
		["KE C2B Payment Register", "transaction_id", "like", f"%{query}%"],
		["KE C2B Payment Register", "party_phone", "like", f"%{query}%"],
		["KE C2B Payment Register", "party_name", "like", f"%{query}%"],
	]
	if has_field("bill_reference"):
		or_filters.append(["KE C2B Payment Register", "bill_reference", "like", f"%{query}%"])
	if customer_names:
		or_filters.append(["KE C2B Payment Register", "customer", "in", customer_names])
	fields = [
		"name",
		"transaction_id",
		"transaction_date",
		"amount",
		"currency",
		"party_phone",
		"party_name",
		"bill_reference",
		"payment_gateway",
		"status",
	]
	for fieldname in (
		"customer",
		"company",
		"mode_of_payment",
		"payment_entry",
		"reference_doctype",
		"reference_docname",
		"create_payment_entry",
	):
		if has_field(fieldname):
			fields.append(fieldname)

	rows = frappe.get_all(
		"KE C2B Payment Register",
		filters=filters,
		or_filters=or_filters,
		fields=fields,
		order_by="transaction_date desc, modified desc",
		limit=limit,
	)
	if not rows:
		return []

	reserved_sources = frappe.get_all(
		"VunaPOS Gateway Payment Link",
		filters={
			"source_doctype": "KE C2B Payment Register",
			"source_name": ["in", [row.name for row in rows]],
			"status": ["in", list(C2B_RESERVED_LINK_STATUSES)],
		},
		pluck="source_name",
	)
	reserved_sources = set(reserved_sources)
	return [
		{
			"name": row.name,
			"transaction_id": row.transaction_id,
			"transaction_date": row.transaction_date,
			"amount": flt(row.amount),
			"currency": row.currency,
			"party_phone": row.get("party_phone"),
			"party_name": row.get("party_name"),
			"bill_reference": row.get("bill_reference"),
			"payment_gateway": row.get("payment_gateway"),
			"status": row.status,
			"customer": row.get("customer"),
		}
		for row in rows
		if row.name not in reserved_sources
		and not row.get("payment_entry")
		and not row.get("reference_docname")
		and (not customer or not row.get("customer") or row.get("customer") == customer)
	]
