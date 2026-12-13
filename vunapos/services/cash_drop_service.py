"""Cash leaves the shift at handover; banking only moves money already in the safe."""

import hashlib
from decimal import Decimal, InvalidOperation
from uuid import UUID

import frappe
from erpnext.accounts.utils import get_currency_precision
from frappe import _
from frappe.utils import nowdate

from vunapos.services.payment_service import _mode_account
from vunapos.services.pin_service import consume_pin_token, verify_manager_pin
from vunapos.services.profile_service import require_open_pos_session, resolve_pos_profile

DROP = "POS Cash Drop"


def lock_shift(name):
	opening = frappe.get_doc("POS Opening Entry", name, for_update=True)
	if opening.docstatus != 1 or opening.status != "Open" or opening.get("pos_closing_entry"):
		frappe.throw(_("This shift is no longer open. Refresh the till."))
	return opening


def _validate_account(name, company, currency, kind):
	account = (
		frappe.db.get_value(
			"Account",
			name,
			["company", "account_currency", "account_type", "is_group", "disabled"],
			as_dict=True,
		)
		if name
		else None
	)
	if (
		not account
		or account.company != company
		or account.account_currency != currency
		or account.account_type != kind
		or account.is_group
		or account.disabled
	):
		frappe.throw(_("Select an active {0} account in the company's currency.").format(kind))


def validate_settings(profile, method=None):
	_drawer_account(profile)


def _drawer_account(profile):
	if not profile.get("vunapos_enable_cash_drops"):
		return
	currency = frappe.get_cached_value("Company", profile.company, "default_currency")
	mode = profile.vunapos_drop_cash_mode
	if (
		profile.currency != currency
		or not mode
		or frappe.db.get_value("Mode of Payment", mode, "type") != "Cash"
	):
		frappe.throw(_("Cash drops require a cash payment mode and the company currency."))
	drawer = _mode_account(profile, mode)
	_validate_account(drawer, profile.company, currency, "Cash")
	_validate_account(profile.vunapos_drop_safe, profile.company, currency, "Cash")
	_validate_account(profile.vunapos_drop_bank, profile.company, currency, "Bank")
	if drawer == profile.vunapos_drop_safe:
		frappe.throw(_("The branch safe must be a different account from the drawer."))
	return drawer


def _request_key(value, purpose):
	try:
		key = UUID(str(value))
	except ValueError:
		frappe.throw(_("A valid cash movement request ID is required."))
	return hashlib.sha256(f"{purpose}:{frappe.session.user}:{key}".encode()).hexdigest()


def _money(value):
	try:
		amount = Decimal(str(value))
		if amount.is_finite() and amount > 0 and amount == round(amount, get_currency_precision()):
			return amount
	except (ValueError, InvalidOperation):
		pass
	frappe.throw(_("Enter a positive amount using the currency precision."))


def _transfer(profile, source, target, amount, reference, note, key):
	entry = frappe.new_doc("Payment Entry")
	entry.update(
		dict(
			payment_type="Internal Transfer",
			company=profile.company,
			posting_date=nowdate(),
			paid_from=source,
			paid_to=target,
			paid_from_account_currency=profile.currency,
			paid_to_account_currency=profile.currency,
			paid_amount=amount,
			received_amount=amount,
			source_exchange_rate=1,
			target_exchange_rate=1,
			reference_no=reference,
			reference_date=nowdate(),
			custom_remarks=1,
			remarks=note,
			vunapos_idempotency_key=key,
		)
	)
	entry.insert()
	entry.submit()
	return entry.name


def shift_drops(opening_entry, *, lock=False):
	table = frappe.qb.DocType(DROP)
	query = (
		frappe.qb.from_(table)
		.select(table.name, table.amount, table.mode_of_payment, table.status)
		.where((table.opening_entry == opening_entry) & (table.status != "Reversed"))
		.orderby(table.name)
	)
	return (query.for_update() if lock else query).run(as_dict=True)


def _supervisor():
	return bool(set(frappe.get_roles()) & {"Accounts Manager", "System Manager"})


def shift_controls(profile):
	can_create = frappe.has_permission("Payment Entry", "create")
	can_submit = frappe.has_permission("Payment Entry", "submit")
	if not (can_create and can_submit):
		return None
	return {
		"mode": profile.vunapos_drop_cash_mode,
		"safe": profile.vunapos_drop_safe,
		"bank": profile.vunapos_drop_bank,
		"requires_pin": bool(profile.vunapos_drop_manager_pin),
		"can_bank": _supervisor(),
	}


def record_drop(pos_profile, opening_entry, amount, received_by, bag_reference, request_id, pin):
	from vunapos.services.pos_closing import _prepare_closing_entry

	profile = resolve_pos_profile(pos_profile)
	drawer = _drawer_account(profile)
	if not drawer:
		frappe.throw(_("Cash drops are disabled for this till."))
	opening = require_open_pos_session(profile.name)
	if opening.name != opening_entry:
		frappe.throw(_("The active shift changed. Refresh the till."))
	lock_shift(opening.name)
	amount = _money(amount)
	receiver = (received_by or "").strip()
	bag = (bag_reference or "").strip()
	if not receiver or len(receiver) > 140 or len(bag) > 140:
		frappe.throw(_("Enter the receiver's name and a bag reference of at most 140 characters."))
	key = _request_key(request_id, "drop")
	existing = frappe.db.get_value(
		DROP,
		{"request_key": key},
		["name", "amount", "opening_entry", "received_by", "bag_reference", "status"],
		as_dict=True,
		for_update=True,
	)
	if existing:
		if (
			existing.opening_entry,
			Decimal(str(existing.amount)),
			existing.received_by,
			existing.bag_reference or "",
		) != (opening.name, amount, receiver, bag) or existing.status == "Reversed":
			frappe.throw(_("This request was already used for a different or reversed cash drop."))
		return existing.name
	closing = _prepare_closing_entry(profile.name, lock=True)
	mode = profile.vunapos_drop_cash_mode
	available = sum(
		Decimal(str(r.expected_amount)) for r in closing.payment_reconciliation if r.mode_of_payment == mode
	)
	if amount > available:
		frappe.throw(_("This drawer has {0} {1} available for handover.").format(profile.currency, available))
	approver = None
	if profile.vunapos_drop_manager_pin:
		approval = verify_manager_pin(profile.name, pin, "cash_drop")
		approver = consume_pin_token(approval["token"], profile, "manager_cash_drop")["subject"]
	entry = _transfer(
		profile,
		drawer,
		profile.vunapos_drop_safe,
		amount,
		bag or opening.name,
		_("Cash handover from shift {0} to {1}").format(opening.name, receiver),
		key,
	)
	doc = frappe.new_doc(DROP)
	doc.update(
		dict(
			status="In safe",
			amount=amount,
			currency=profile.currency,
			received_by=receiver,
			bag_reference=bag,
			pos_profile=profile.name,
			opening_entry=opening.name,
			cashier=frappe.session.user,
			company=profile.company,
			mode_of_payment=mode,
			approved_by=approver,
			drawer_account=drawer,
			safe_account=profile.vunapos_drop_safe,
			transfer_entry=entry,
			request_key=key,
		)
	)
	doc.flags.cash_handover = True
	doc.insert(ignore_permissions=True)  # Transfer was submitted with the cashier's own permissions.
	return doc.name


def _bank_profile(pos_profile):
	if not _supervisor():
		frappe.throw(_("Only an accounts manager can bank cash drops."), frappe.PermissionError)
	profile = resolve_pos_profile(pos_profile)
	if not _drawer_account(profile):
		frappe.throw(_("Cash drops are disabled for this till."))
	return profile


def available_drops(pos_profile):
	profile = _bank_profile(pos_profile)
	return frappe.get_list(
		DROP,
		filters={"company": profile.company, "safe_account": profile.vunapos_drop_safe, "status": "In safe"},
		fields=["name", "cashier", "pos_profile", "creation", "amount", "bag_reference"],
		order_by="creation asc",
		limit_page_length=200,
	)


def record_deposit(pos_profile, drops, reference, request_id):
	profile = _bank_profile(pos_profile)
	reference = (reference or "").strip()
	if not reference or len(reference) > 140:
		frappe.throw(_("Enter the bank slip reference (up to 140 characters)."))
	names = frappe.parse_json(drops)
	if (
		not isinstance(names, list)
		or not 1 <= len(names) <= 200
		or not all(isinstance(n, str) and n for n in names)
		or len(names) != len(set(names))
	):
		frappe.throw(_("Select one or more distinct cash drops."))
	key = _request_key(request_id, "bank")
	rows = [frappe.get_doc(DROP, name, for_update=True) for name in sorted(names)]
	for row in rows:
		row.check_permission("read")
		if (
			row.company != profile.company
			or row.currency != profile.currency
			or row.safe_account != profile.vunapos_drop_safe
		):
			frappe.throw(_("Select drops from the same branch safe and company."))
	existing = frappe.db.get_value(
		"Payment Entry",
		{"vunapos_idempotency_key": key},
		["name", "docstatus", "reference_no", "paid_to"],
		as_dict=True,
		for_update=True,
	)
	if existing:
		if (
			existing.docstatus == 1
			and existing.reference_no == reference
			and existing.paid_to == profile.vunapos_drop_bank
			and all(r.bank_entry == existing.name for r in rows)
			and frappe.db.count(DROP, {"bank_entry": existing.name}) == len(rows)
		):
			return existing.name
		frappe.throw(_("This deposit request has already been used."))
	if any(row.status != "In safe" for row in rows):
		frappe.throw(_("A selected cash drop is no longer in the safe. Refresh and select again."))
	total = sum(Decimal(str(row.amount)) for row in rows)
	entry = _transfer(
		profile,
		profile.vunapos_drop_safe,
		profile.vunapos_drop_bank,
		total,
		reference,
		_("Bank deposit for cash drops: {0}").format(", ".join(sorted(names))),
		key,
	)
	for row in rows:
		frappe.db.set_value(DROP, row.name, {"status": "Banked", "bank_entry": entry})
	return entry


def reverse_transfer(doc, method=None):
	if doc.payment_type != "Internal Transfer":
		return
	if name := frappe.db.get_value(DROP, {"transfer_entry": doc.name}, "name"):
		shift = frappe.db.get_value(DROP, name, "opening_entry")
		lock_shift(shift)
		row = frappe.get_doc(DROP, name, for_update=True)
		if row.status != "In safe":
			frappe.throw(_("Cancel the bank deposit before reversing this handover."))
		frappe.db.set_value(DROP, name, "status", "Reversed")
	else:
		for name in frappe.get_all(DROP, filters={"bank_entry": doc.name}, pluck="name", order_by="name"):
			frappe.db.set_value(DROP, name, {"status": "In safe", "bank_entry": None})
