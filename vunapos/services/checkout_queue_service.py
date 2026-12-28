from __future__ import annotations

import hashlib
from collections.abc import Iterable

import frappe
from frappe import _
from frappe.utils import add_to_date, cint, now_datetime

from vunapos.services import queue_state

QUEUE_STATUS_QUEUED = "Queued"
QUEUE_STATUS_PROCESSING = "Processing"
QUEUE_STATUS_SUBMITTED = "Submitted"
QUEUE_STATUS_FAILED = "Failed"
QUEUE_STATUS_REQUIRES_REVIEW = "Requires Review"
QUEUE_STATUS_CANCELLED = "Cancelled"

QUEUE_STATUSES = frozenset(
	{
		QUEUE_STATUS_QUEUED,
		QUEUE_STATUS_PROCESSING,
		QUEUE_STATUS_SUBMITTED,
		QUEUE_STATUS_FAILED,
		QUEUE_STATUS_REQUIRES_REVIEW,
		QUEUE_STATUS_CANCELLED,
	}
)

ALLOWED_QUEUE_TRANSITIONS = {
	None: frozenset({QUEUE_STATUS_QUEUED}),
	QUEUE_STATUS_QUEUED: frozenset({QUEUE_STATUS_PROCESSING, QUEUE_STATUS_CANCELLED}),
	QUEUE_STATUS_PROCESSING: frozenset({QUEUE_STATUS_SUBMITTED, QUEUE_STATUS_FAILED}),
	QUEUE_STATUS_FAILED: frozenset(
		{QUEUE_STATUS_QUEUED, QUEUE_STATUS_REQUIRES_REVIEW, QUEUE_STATUS_CANCELLED}
	),
	QUEUE_STATUS_REQUIRES_REVIEW: frozenset({QUEUE_STATUS_QUEUED, QUEUE_STATUS_CANCELLED}),
	QUEUE_STATUS_SUBMITTED: frozenset(),
	QUEUE_STATUS_CANCELLED: frozenset(),
}

DEFAULT_QUEUE_MAX_ATTEMPTS = 3
DEFAULT_QUEUE_PROCESSING_TIMEOUT_MINUTES = 5
MAX_QUEUE_ATTEMPTS = 10
MAX_QUEUE_PROCESSING_TIMEOUT_MINUTES = 120
MAX_QUEUE_ERROR_LENGTH = 1000
ACTIVE_QUEUE_STATUSES = (
	QUEUE_STATUS_QUEUED,
	QUEUE_STATUS_PROCESSING,
	QUEUE_STATUS_FAILED,
	QUEUE_STATUS_REQUIRES_REVIEW,
)
TERMINAL_QUEUE_STATUSES = (QUEUE_STATUS_SUBMITTED, QUEUE_STATUS_CANCELLED)


def _queue_error(code: str, message: str, meta: dict | None = None) -> None:
	exc = frappe.ValidationError(message)
	exc.vuna_error_code = code
	exc.vuna_error_meta = meta or {}
	raise exc


def normalize_queue_status(status: str | None) -> str | None:
	if status is None or not str(status).strip():
		return None
	normalized = str(status).strip()
	if normalized not in QUEUE_STATUSES:
		_queue_error(
			"QUEUE_STATE_INVALID",
			_("Unsupported VunaPOS queue state: {0}").format(normalized),
			{"status": normalized},
		)
	return normalized


def validate_queue_transition(current_status: str | None, target_status: str) -> tuple[str | None, str]:
	current = normalize_queue_status(current_status)
	target = normalize_queue_status(target_status)
	if target not in ALLOWED_QUEUE_TRANSITIONS.get(current, frozenset()):
		_queue_error(
			"QUEUE_STATE_INVALID",
			_("VunaPOS queue state cannot change from {0} to {1}").format(current or _("New"), target),
			{"current_status": current, "target_status": target},
		)
	return current, target


def transition_invoice_queue(
	doc,
	target_status: str,
	*,
	error_message: str | None = None,
	job_id: str | None = None,
) -> None:
	if not doc.get("vunapos_invoice"):
		_queue_error("INVALID_VUNAPOS_INVOICE", _("Only VunaPOS invoices can enter the checkout queue"))

	state = queue_state.read(doc)
	current, target = validate_queue_transition(state.status, target_status)
	if target == QUEUE_STATUS_CANCELLED:
		from vunapos.services.checkout_receipt_service import checkout_name
		from vunapos.services.gateway_payment_service import checkout_gateway_claims

		if checkout_gateway_claims(checkout_name(doc)):
			_queue_error(
				"GATEWAY_PAYMENT_ALREADY_RECEIVED",
				_("Cannot discard a checkout with confirmed funds. Review the payment first."),
			)
	if doc.docstatus == 1 and target != QUEUE_STATUS_SUBMITTED:
		_queue_error(
			"QUEUE_STATE_INVALID",
			_("A submitted invoice cannot be moved to queue state {0}").format(target),
		)
	if doc.docstatus == 2:
		_queue_error("QUEUE_STATE_INVALID", _("A cancelled invoice cannot enter the checkout queue"))

	now = now_datetime()
	changes = {"status": target}
	if target == QUEUE_STATUS_QUEUED:
		changes["queued_at"] = state.queued_at or now
		changes["started_at"] = None
		changes["completed_at"] = None
		changes["last_error"] = ""
	if target == QUEUE_STATUS_PROCESSING:
		changes["started_at"] = now
		changes["attempts"] = cint(state.attempts) + 1
	if target in (QUEUE_STATUS_SUBMITTED, QUEUE_STATUS_CANCELLED):
		changes["completed_at"] = now
	if target in (QUEUE_STATUS_FAILED, QUEUE_STATUS_REQUIRES_REVIEW):
		changes["last_error"] = str(error_message or "").strip()[:MAX_QUEUE_ERROR_LENGTH]
	if target == QUEUE_STATUS_SUBMITTED:
		changes["last_error"] = ""
	if job_id is not None:
		changes["queue_job_id"] = str(job_id).strip()

	# This branch documents the intended retry lifecycle and prevents callers from
	# accidentally erasing the attempt counter when a failed invoice is requeued.
	if current is None and target == QUEUE_STATUS_QUEUED:
		changes["attempts"] = 0
	queue_state.write(doc, **changes)


def get_queue_limits(profile) -> dict:
	configured = bool(profile.get("vunapos_enable_background_submission"))
	stock_reservation_enabled = bool(
		cint(frappe.db.get_single_value("Stock Settings", "enable_stock_reservation"))
	)
	max_attempts = cint(profile.get("vunapos_queue_max_attempts")) or DEFAULT_QUEUE_MAX_ATTEMPTS
	timeout = (
		cint(profile.get("vunapos_queue_processing_timeout_minutes"))
		or DEFAULT_QUEUE_PROCESSING_TIMEOUT_MINUTES
	)
	return {
		# Queueing is only safe when ERPNext can reserve the draft invoice's stock.
		# If the site setting is off, checkout falls back to direct submission instead
		# of creating a draft that will inevitably fail in front of the cashier.
		"enabled": configured and stock_reservation_enabled,
		"configured": configured,
		"stock_reservation_enabled": stock_reservation_enabled,
		"max_attempts": min(max(max_attempts, 1), MAX_QUEUE_ATTEMPTS),
		"processing_timeout_minutes": min(max(timeout, 1), MAX_QUEUE_PROCESSING_TIMEOUT_MINUTES),
	}


def find_invoice_by_idempotency_key(
	idempotency_key: str | None,
	invoice_doctypes: Iterable[str],
	*,
	submitted_only: bool = False,
):
	key = str(idempotency_key or "").strip()
	if not key:
		return None

	for doctype in invoice_doctypes:
		if not frappe.db.table_exists(doctype):
			continue
		meta = frappe.get_meta(doctype)
		if not meta.has_field("vunapos_idempotency_key"):
			continue
		filters = {"vunapos_idempotency_key": key, "docstatus": 1 if submitted_only else ["<", 2]}
		if meta.has_field("vunapos_invoice"):
			filters["vunapos_invoice"] = 1
		name = frappe.db.get_value(doctype, filters, "name")
		if name:
			return frappe.get_doc(doctype, name)
	return None


def _queue_job_id(doc) -> str:
	digest = hashlib.sha256(
		f"{doc.doctype}:{doc.name}:{cint(queue_state.read(doc).attempts)}".encode()
	).hexdigest()[:24]
	return f"vunapos-invoice-submit-{digest}"


def _enqueue_submission_job(doc) -> None:
	job_id = _queue_job_id(doc)
	queue_state.write(doc, queue_job_id=job_id)
	_save_queue_draft(doc)
	frappe.enqueue(
		"vunapos.services.checkout_queue_service.process_queued_invoice",
		queue="short",
		timeout=300,
		enqueue_after_commit=True,
		job_id=job_id,
		deduplicate=True,
		invoice_doctype=doc.doctype,
		invoice_name=doc.name,
	)


def _save_queue_draft(doc) -> None:
	# Restaurant checkout already saved the reviewed bill before queueing.
	# Re-saving it for a status change can fail the same validation that we're
	# trying to report. Only the Checkout record changes until actual submission.
	if not doc.get("vunapos_restaurant_session"):
		doc.save(ignore_permissions=True)


def _publish_queue_update(doc) -> None:
	from vunapos.realtime import publish_checkout_queue_change

	publish_checkout_queue_change(doc)


def _get_worker_profile(doc):
	"""Validate queue provenance without treating the background worker as the cashier."""
	if (
		not doc.get("pos_profile")
		or not doc.get("vunapos_session_cashier")
		or not doc.get("vunapos_opening_entry")
	):
		_queue_error(
			"QUEUE_PROVENANCE_INVALID",
			_("Queued invoice {0} is missing its POS session provenance").format(doc.name),
		)
	profile = frappe.get_cached_doc("POS Profile", doc.pos_profile)
	if doc.get("company") != profile.company:
		_queue_error(
			"QUEUE_PROVENANCE_INVALID",
			_("Queued invoice {0} does not belong to the POS Profile company").format(doc.name),
		)
	opening_exists = frappe.db.exists(
		"POS Opening Entry",
		{
			"name": doc.vunapos_opening_entry,
			"pos_profile": profile.name,
			"user": doc.vunapos_session_cashier,
			"docstatus": 1,
		},
	)
	if not opening_exists:
		_queue_error(
			"QUEUE_PROVENANCE_INVALID",
			_("Queued invoice {0} is not linked to a valid cashier opening entry").format(doc.name),
		)
	return profile


def enqueue_invoice_submission(doc) -> None:
	"""Persist the queued state and enqueue only after the draft transaction commits."""
	status = normalize_queue_status(queue_state.read(doc).status)
	if status in (QUEUE_STATUS_QUEUED, QUEUE_STATUS_PROCESSING, QUEUE_STATUS_SUBMITTED):
		return
	if status in (QUEUE_STATUS_FAILED, QUEUE_STATUS_REQUIRES_REVIEW, QUEUE_STATUS_CANCELLED):
		_queue_error(
			"QUEUE_RETRY_REQUIRED",
			_("This invoice requires an explicit retry before it can be queued again"),
			{"status": status},
		)

	transition_invoice_queue(doc, QUEUE_STATUS_QUEUED)
	links = [link.name for link in doc.flags.get("vunapos_gateway_payment_links") or []]
	links.extend(
		row["gateway_payment_link"]
		for row in doc.flags.get("vunapos_checkout_tenders") or []
		if row.get("gateway_payment_link")
	)
	if links:
		from vunapos.services.checkout_receipt_service import checkout_name
		from vunapos.services.gateway_payment_service import claim_gateway_links

		doc.check_permission("submit")
		claim_gateway_links(links, checkout_name(doc))
	_enqueue_submission_job(doc)
	_publish_queue_update(doc)


def _require_owned_queue_invoice(pos_profile: str, invoice_name: str):
	from vunapos.services.profile_service import require_open_pos_session, resolve_pos_profile
	from vunapos.utils.permissions import require_read, require_write

	profile = resolve_pos_profile(pos_profile)
	require_read("Sales Invoice", invoice_name)
	require_write("Sales Invoice", invoice_name)
	doc = frappe.get_doc("Sales Invoice", invoice_name, for_update=True)
	opening_entry = require_open_pos_session(profile.name)
	if (
		not doc.get("vunapos_invoice")
		or doc.get("pos_profile") != profile.name
		or doc.get("vunapos_session_cashier") != frappe.session.user
		or doc.get("vunapos_opening_entry") != opening_entry.name
	):
		_queue_error(
			"QUEUE_INVOICE_NOT_AVAILABLE",
			_("This queued invoice is not available in the current cashier shift"),
		)
	return doc, profile


def get_checkout_queue(pos_profile: str) -> list[dict]:
	from vunapos.services.profile_service import require_open_pos_session, resolve_pos_profile

	profile = resolve_pos_profile(pos_profile)
	opening_entry = require_open_pos_session(profile.name)
	return queue_state.active_rows(
		ACTIVE_QUEUE_STATUSES,
		filters={
			"pos_profile": profile.name,
			"vunapos_opening_entry": opening_entry.name,
			"vunapos_session_cashier": frappe.session.user,
		},
		permitted=True,
		limit=200,
	)


def _validate_queue_stock(doc) -> None:
	if doc.get("vunapos_restaurant_session"):
		from vunapos.services.restaurant_billing_service import (
			validate_billing_invoice,
			validate_billing_stock,
		)

		validate_billing_invoice(doc)
		validate_billing_stock(doc, verify_saved_tracking=True)
		return
	from vunapos.services.stock_reservation_service import validate_invoice_stock_reservations

	validate_invoice_stock_reservations(doc)


def retry_queued_invoice(pos_profile: str, invoice_name: str) -> dict:
	from vunapos.dto.invoice import invoice_to_dict

	doc, profile = _require_owned_queue_invoice(pos_profile, invoice_name)
	status = normalize_queue_status(queue_state.read(doc).status)
	if status != QUEUE_STATUS_FAILED:
		_queue_error("QUEUE_RETRY_NOT_ALLOWED", _("Only failed queued invoices can be retried"))
	limits = get_queue_limits(profile)
	if cint(queue_state.read(doc).attempts) >= limits["max_attempts"]:
		_queue_error(
			"QUEUE_MAX_ATTEMPTS_REACHED",
			_("This invoice has reached its maximum submission attempts and requires operator review"),
		)
	_validate_queue_stock(doc)
	transition_invoice_queue(doc, QUEUE_STATUS_QUEUED)
	doc.add_comment("Info", _("Background submission retried by {0}").format(frappe.session.user))
	_enqueue_submission_job(doc)
	_publish_queue_update(doc)
	return invoice_to_dict(doc)


def recover_checkout_submission(checkout: str, reason: str) -> dict:
	"""Audited Desk recovery; retain the original cashier's posting context.

	Checkout read access is currently restricted to System Manager. Also require
	invoice write/submit permission, never grant recovery from a client role flag.
	One explicit attempt is allowed after review, without resetting attempt history.
	"""
	from vunapos.services.profile_service import require_open_pos_session
	from vunapos.utils.permissions import require_read, require_write

	require_read("VunaPOS Checkout", checkout)
	if not isinstance(reason, str) or not reason.strip() or len(reason.strip()) > 1000:
		frappe.throw(_("Explain what was corrected before retrying (up to 1,000 characters)."))
	reference = frappe.db.get_value(
		"VunaPOS Checkout", checkout, ["reference_doctype", "reference_name"], as_dict=True
	)
	if not reference or reference.reference_doctype != "Sales Invoice":
		frappe.throw(_("Only queued Sales Invoices can be recovered here."))
	require_read("Sales Invoice", reference.reference_name)
	require_write("Sales Invoice", reference.reference_name)
	doc = frappe.get_doc("Sales Invoice", reference.reference_name, for_update=True)
	doc.check_permission("submit")
	state = queue_state.read(doc)
	if (
		doc.docstatus != 0
		or not doc.get("vunapos_invoice")
		or state.status not in (QUEUE_STATUS_FAILED, QUEUE_STATUS_REQUIRES_REVIEW)
	):
		frappe.throw(_("Only failed checkouts or checkouts requiring review can be retried."))
	profile = _get_worker_profile(doc)
	cashier = doc.vunapos_session_cashier
	if not frappe.db.get_value("User", cashier, "enabled"):
		frappe.throw(_("The original cashier account must be enabled before retrying."))
	if require_open_pos_session(profile.name, user=cashier).name != doc.vunapos_opening_entry:
		frappe.throw(_("The original shift must still be open. Review the shift before retrying."))
	manager = frappe.session.user
	request_session = frappe.session.copy()
	request_form = frappe.local.form_dict
	previous_error = state.last_error or ""
	doc.add_comment(
		"Info",
		_("Checkout recovery approved by {0}. Reason: {1}. Previous error: {2}").format(
			frappe.utils.escape_html(manager),
			frappe.utils.escape_html(reason.strip()),
			frappe.utils.escape_html(previous_error),
		),
	)
	try:
		# Frappe captures the current user in the after-commit job. The worker keeps
		# its existing provenance, permissions, stock and payment-entry checks.
		# Reviewed trust boundary: cashier comes only from the locked invoice, not
		# request input. Checkout read + invoice read/write/submit, enabled cashier,
		# profile assignment and original open shift are checked above. See
		# docs/shift-submission-recovery-2026-12-17.md for the security review.
		frappe.set_user(cashier)  # nosemgrep: frappe-setuser
		_validate_queue_stock(doc)
		transition_invoice_queue(doc, QUEUE_STATUS_QUEUED)
		_enqueue_submission_job(doc)
		_publish_queue_update(doc)
	finally:
		frappe.set_user(manager)  # nosemgrep: frappe-setuser -- always restore the authenticated request user
		# set_user also replaces sid, session data and request arguments. Restore
		# the authenticated request, not merely its username, before returning.
		frappe.session.update(request_session)
		frappe.local.form_dict = request_form
	return {"name": doc.name, "checkout": checkout, "status": QUEUE_STATUS_QUEUED}


def recover_stale_checkout_jobs() -> None:
	"""Restore queued jobs lost before pickup and processing jobs abandoned by a worker."""
	for row in queue_state.active_rows([QUEUE_STATUS_QUEUED, QUEUE_STATUS_PROCESSING]):
		profile = frappe.get_cached_doc("POS Profile", row.pos_profile)
		limits = get_queue_limits(profile)
		cutoff = add_to_date(now_datetime(), minutes=-limits["processing_timeout_minutes"])
		if row.queue_status == QUEUE_STATUS_QUEUED:
			if row.queued_at and row.queued_at > cutoff:
				continue
			doc = frappe.get_doc("Sales Invoice", row.name, for_update=True)
			if queue_state.read(doc).status == QUEUE_STATUS_QUEUED:
				_enqueue_submission_job(doc)
			continue
		if row.processing_started_at and row.processing_started_at > cutoff:
			continue
		doc = frappe.get_doc("Sales Invoice", row.name, for_update=True)
		if queue_state.read(doc).status != QUEUE_STATUS_PROCESSING:
			continue
		message = _("The background worker exceeded its processing timeout")
		transition_invoice_queue(doc, QUEUE_STATUS_FAILED, error_message=message)
		if cint(queue_state.read(doc).attempts) >= limits["max_attempts"]:
			transition_invoice_queue(doc, QUEUE_STATUS_REQUIRES_REVIEW, error_message=message)
			_save_queue_draft(doc)
			_publish_queue_update(doc)
			continue
		transition_invoice_queue(doc, QUEUE_STATUS_QUEUED)
		_enqueue_submission_job(doc)
		_publish_queue_update(doc)


def audit_checkout_queue_integrity() -> dict:
	"""Report active inconsistencies and repair only leaked terminal reservations."""
	from erpnext.stock.doctype.stock_reservation_entry.stock_reservation_entry import (
		cancel_stock_reservation_entries,
	)

	from vunapos.services.stock_reservation_service import fulfill_invoice_stock_reservations

	result = {"active_checked": 0, "integrity_errors": [], "terminal_reservations_released": []}
	for row in queue_state.active_rows(ACTIVE_QUEUE_STATUSES):
		result["active_checked"] += 1
		try:
			_validate_queue_stock(frappe.get_doc("Sales Invoice", row.name))
		except Exception:
			result["integrity_errors"].append(row.name)
			frappe.log_error(
				message=frappe.get_traceback(with_context=True),
				title=f"VunaPOS queue integrity failure: {row.name}",
			)

	reservation_invoices = set(
		frappe.get_all(
			"Stock Reservation Entry",
			filters={
				"voucher_type": "Sales Invoice",
				"docstatus": 1,
				"status": ["not in", ["Delivered", "Closed"]],
			},
			pluck="voucher_no",
			limit_page_length=10000,
		)
	)
	for invoice_name in sorted(reservation_invoices):
		state = frappe.db.get_value(
			"VunaPOS Checkout",
			{"reference_doctype": "Sales Invoice", "reference_name": invoice_name},
			"status",
		)
		if state not in TERMINAL_QUEUE_STATUSES:
			continue
		doc = frappe.get_doc("Sales Invoice", invoice_name, for_update=True)
		if state == QUEUE_STATUS_SUBMITTED:
			if doc.docstatus != 1 or not queue_state.read(doc).reservation_fingerprint:
				result["integrity_errors"].append(invoice_name)
				continue
			try:
				fulfill_invoice_stock_reservations(doc)
			except frappe.ValidationError as exc:
				if getattr(exc, "vuna_error_code", None) != "STOCK_RESERVATION_MISMATCH":
					raise
				# Validation checks all rows before fulfilling any of them.
				result["integrity_errors"].append(invoice_name)
				continue
		else:
			open_names = frappe.get_all(
				"Stock Reservation Entry",
				filters={
					"voucher_type": doc.doctype,
					"voucher_no": invoice_name,
					"docstatus": 1,
					"status": ["in", ["Reserved", "Partially Reserved"]],
				},
				pluck="name",
			)
			if not open_names:
				continue
			cancel_stock_reservation_entries(sre_list=open_names, notify=False)
		result["terminal_reservations_released"].append(invoice_name)
		doc.add_comment(
			"Info",
			_("VunaPOS released a leaked stock reservation during its queue integrity audit"),
		)

	return result


def process_queued_invoice(invoice_doctype: str, invoice_name: str) -> dict:
	"""Submit one already validated and reserved draft invoice."""
	from vunapos.services.checkout_receipt_service import checkout_name
	from vunapos.services.gateway_payment_service import (
		checkout_gateway_claims,
		consume_gateway_payment_links,
	)

	doc = frappe.get_doc(invoice_doctype, invoice_name, for_update=True)
	if doc.docstatus == 1:
		return {"doctype": doc.doctype, "name": doc.name, "status": QUEUE_STATUS_SUBMITTED}
	if doc.docstatus != 0 or normalize_queue_status(queue_state.read(doc).status) != QUEUE_STATUS_QUEUED:
		_queue_error(
			"QUEUE_STATE_INVALID",
			_("Invoice {0} is not ready for background submission").format(doc.name),
		)

	profile = _get_worker_profile(doc)
	limits = get_queue_limits(profile)
	checkout_tax_id = doc.get("tax_id")
	transition_invoice_queue(doc, QUEUE_STATUS_PROCESSING)
	_save_queue_draft(doc)
	attempt = queue_state.read(doc).attempts
	_publish_queue_update(doc)
	# Commit the processing state before reacquiring the invoice lock so a worker
	# crash cannot leave the queue looking perpetually Queued.  # nosemgrep
	frappe.db.commit()  # nosemgrep

	try:
		doc = frappe.get_doc(invoice_doctype, invoice_name, for_update=True)
		state = queue_state.read(doc)
		if doc.docstatus != 0 or state.status != QUEUE_STATUS_PROCESSING or state.attempts != attempt:
			return {"doctype": doc.doctype, "name": doc.name, "status": state.status}
		if doc.get("vunapos_restaurant_session"):
			from vunapos.services.profile_service import require_open_pos_session

			if (
				frappe.session.user != doc.vunapos_session_cashier
				or require_open_pos_session(profile.name).name != doc.vunapos_opening_entry
			):
				frappe.throw(_("Retry this restaurant bill as the original cashier in the original shift."))
		_validate_queue_stock(doc)
		transition_invoice_queue(doc, QUEUE_STATUS_SUBMITTED)
		_save_queue_draft(doc)
		if checkout_tax_id and frappe.get_meta(doc.doctype).has_field("tax_id"):
			doc.set("tax_id", checkout_tax_id)
			doc.db_set("tax_id", checkout_tax_id, update_modified=False)
		# ERPNext may populate child-row serial/batch compatibility fields during
		# submission. Persist the terminal queue state while this is still a draft
		# so we never need an after-submit save of those child rows.
		if name := checkout_name(doc, payment_entries_only=True):
			from vunapos.services.invoice_service import post_invoice_and_checkout_entries
			from vunapos.services.profile_service import require_open_pos_session

			if (
				frappe.session.user != doc.vunapos_session_cashier
				or require_open_pos_session(profile.name).name != doc.vunapos_opening_entry
			):
				frappe.throw(_("Retry checkout as the original cashier in the original shift."))
			post_invoice_and_checkout_entries(
				doc, profile, frappe.get_doc("VunaPOS Checkout", name, for_update=True), from_queue=True
			)
		else:
			name = checkout_name(doc)
			claims = checkout_gateway_claims(name)
			if claims:
				amounts = {row.mode_of_payment: row.amount for row in doc.payments}
				if any(amounts.get(link.mode_of_payment) != link.amount for link in claims):
					frappe.throw(_("Confirmed gateway amounts do not match the queued invoice."))
				consume_gateway_payment_links(claims, doc, claimed_checkout=name)
			doc.flags.vunapos_queue_worker = True
			doc.submit()
		_publish_queue_update(doc)
		# The background job owns this transaction and must make the submitted
		# invoice visible before acknowledging completion.  # nosemgrep
		frappe.db.commit()  # nosemgrep
		return {"doctype": doc.doctype, "name": doc.name, "status": QUEUE_STATUS_SUBMITTED}
	except Exception as exc:
		frappe.db.rollback()
		failed = frappe.get_doc(invoice_doctype, invoice_name, for_update=True)
		state = queue_state.read(failed)
		if failed.docstatus == 0 and state.status == QUEUE_STATUS_PROCESSING and state.attempts == attempt:
			message = str(exc)
			if checkout_gateway_claims(checkout_name(failed)):
				message = _(
					"Payment already confirmed. Retry posting this checkout; do not charge again. {0}"
				).format(message)
			transition_invoice_queue(failed, QUEUE_STATUS_FAILED, error_message=message)
			if cint(queue_state.read(failed).attempts) >= limits["max_attempts"]:
				transition_invoice_queue(
					failed,
					QUEUE_STATUS_REQUIRES_REVIEW,
					error_message=message,
				)
			_save_queue_draft(failed)
			_publish_queue_update(failed)
			# Persist the terminal failure state before the worker returns so the
			# cashier/operator can retry or review it safely.  # nosemgrep
			frappe.db.commit()  # nosemgrep
		frappe.log_error(
			message=frappe.get_traceback(with_context=True),
			title=f"VunaPOS queued invoice failed: {invoice_name}",
		)
		return {
			"doctype": invoice_doctype,
			"name": invoice_name,
			"status": queue_state.read(failed).status,
			"error": str(exc)[:MAX_QUEUE_ERROR_LENGTH],
		}
