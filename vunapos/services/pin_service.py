import hmac
import re
import secrets

import frappe
from frappe import _
from frappe.utils import cint

from vunapos.services.pin_settings import (
	MAX_SALESPERSON_PIN_SESSION_MINUTES,
	get_salesperson_pin_session_minutes,
)
from vunapos.services.profile_service import require_pos_profile_assignment, resolve_pos_profile

PIN_PATTERN = re.compile(r"^\d{4,6}$")


def name_new_pin_rows(doc, method=None):
	"""POS Profile validate hook: name new rows before Frappe stores their PINs."""
	doc.set_name_in_children()


def _failure(code, message):
	exc = frappe.ValidationError(message)
	exc.vuna_error_code = code
	raise exc


def _attempt_key(pos_profile, purpose):
	return f"vunapos:pin-attempts:{frappe.session.user}:{pos_profile}:{purpose}"


def _check_lockout(profile, purpose):
	cache = frappe.cache()
	state = cache.get_value(_attempt_key(profile.name, purpose)) or {}
	if state.get("locked_until") and state["locked_until"] > frappe.utils.now_datetime().timestamp():
		_failure("PIN_LOCKED", _("Too many failed PIN attempts. Try again later."))
	return state


def _record_failure(profile, purpose, state):
	maximum = max(int(profile.get("vunapos_pin_max_attempts") or 5), 1)
	attempts = int(state.get("attempts") or 0) + 1
	lockout = int(profile.get("vunapos_pin_lockout_minutes") or 5)
	updated = {"attempts": attempts}
	if attempts >= maximum:
		updated = {
			"attempts": 0,
			"locked_until": frappe.utils.now_datetime().timestamp() + lockout * 60,
		}
	frappe.cache().set_value(_attempt_key(profile.name, purpose), updated, expires_in_sec=lockout * 60)


def _clear_failures(profile, purpose):
	frappe.cache().delete_value(_attempt_key(profile.name, purpose))


def _issue_token(profile, purpose, subject=None, session_key=None):
	ttl_seconds = get_salesperson_pin_session_minutes() * 60
	token = secrets.token_urlsafe(32)
	frappe.cache().set_value(
		f"vunapos:pin-token:{token}",
		{
			"user": frappe.session.user,
			"pos_profile": profile.name,
			"purpose": purpose,
			"subject": subject,
			"session_key": session_key or token,
		},
		expires_in_sec=ttl_seconds,
	)
	return token


def validate_pin_token(token, profile, purpose, subject=None):
	if not token or not isinstance(token, str):
		_failure("PIN_TOKEN_REQUIRED", _("PIN verification is required before this action."))
	state = frappe.cache().get_value(f"vunapos:pin-token:{token}")
	if (
		not state
		or state.get("user") != frappe.session.user
		or state.get("pos_profile") != profile.name
		or state.get("purpose") != purpose
		or frappe.cache().get_value(f"vunapos:pin-consumed:{state.get('session_key') or token}")
	):
		_failure("PIN_TOKEN_INVALID", _("The PIN verification has expired or is no longer valid."))
	if subject and state.get("subject") != subject:
		_failure("PIN_TOKEN_INVALID", _("The PIN verification does not match the selected identity."))
	return state


def consume_pin_token(token, profile, purpose, subject=None):
	# Approvals must stay single-use even when two terminals submit together.
	state = validate_pin_token(token, profile, purpose, subject)
	session_key = state.get("session_key") or token
	with frappe.cache().lock(f"vunapos:pin-consume:{session_key}", timeout=10, blocking_timeout=5):
		state = validate_pin_token(token, profile, purpose, subject)
		frappe.cache().set_value(
			f"vunapos:pin-consumed:{session_key}",
			1,
			# Cover older tokens even if an administrator shortens the session setting.
			expires_in_sec=MAX_SALESPERSON_PIN_SESSION_MINUTES * 60,
		)
		frappe.cache().delete_value(f"vunapos:pin-token:{token}")
		return state


def verify_salesperson_pin(pos_profile: str, salesperson: str, pin: str) -> dict:
	profile = resolve_pos_profile(pos_profile)
	require_pos_profile_assignment(profile.name)
	if not isinstance(salesperson, str) or not salesperson.strip():
		_failure("INVALID_SALESPERSON", _("Select a salesperson before entering a PIN."))
	# PIN identities are ERPNext Sales Person records. They are deliberately
	# independent of the logged-in Frappe User so several cashiers can share a
	# terminal account while retaining individual sales attribution.
	if not frappe.db.exists("Sales Person", salesperson):
		_failure("INVALID_SALESPERSON", _("The selected salesperson does not exist."))
	if not profile.get("vunapos_enable_salesperson_pin"):
		_failure("PIN_NOT_ENABLED", _("Salesperson PIN verification is not enabled for this POS Profile."))
	if not isinstance(pin, str) or not PIN_PATTERN.fullmatch(pin):
		_failure("INVALID_PIN_FORMAT", _("PIN must contain 4 to 6 digits."))
	state = _check_lockout(profile, "salesperson")
	row = next(
		(
			row
			for row in profile.get("vunapos_pin_users", [])
			if row.get("enabled")
			and row.get("role") == "Salesperson"
			and row.get("sales_person") == salesperson
		),
		None,
	)
	valid = False
	if row:
		try:
			valid = hmac.compare_digest(row.get_password("pin"), pin)
		except Exception:
			valid = False
	if not valid:
		_record_failure(profile, "salesperson", state)
		_failure("INVALID_PIN", _("The salesperson PIN is incorrect."))
	_clear_failures(profile, "salesperson")
	return {
		"token": _issue_token(profile, "salesperson", salesperson),
		"salesperson": salesperson,
		"sales_person": salesperson,
		"display_name": row.get("display_name") or salesperson,
		"expires_in": get_salesperson_pin_session_minutes() * 60,
	}


def refresh_salesperson_pin(pos_profile: str, token: str) -> dict:
	"""Rotate an unexpired salesperson token for an active POS session.

	The caller must present the existing server-issued token.  The token is
	rotated rather than extending a client-supplied identity, so a cashier
	cannot refresh a forged or expired session.
	"""
	profile = resolve_pos_profile(pos_profile)
	require_pos_profile_assignment(profile.name)
	if not profile.get("vunapos_enable_salesperson_pin"):
		_failure("PIN_NOT_ENABLED", _("Salesperson PIN verification is not enabled for this POS Profile."))
	state = validate_pin_token(token, profile, "salesperson")
	salesperson = state.get("subject")
	row = next(
		(
			row
			for row in profile.get("vunapos_pin_users", [])
			if row.get("enabled")
			and row.get("role") == "Salesperson"
			and row.get("sales_person") == salesperson
		),
		None,
	)
	if not row:
		_failure("PIN_TOKEN_INVALID", _("The salesperson PIN session is no longer valid."))
	new_token = _issue_token(
		profile, "salesperson", salesperson, session_key=state.get("session_key") or token
	)
	return {
		"token": new_token,
		"salesperson": salesperson,
		"sales_person": salesperson,
		"display_name": row.get("display_name") or salesperson,
		"expires_in": get_salesperson_pin_session_minutes() * 60,
	}


# Manager approval actions and the token purpose each one issues.
MANAGER_PIN_PURPOSES = {
	"item_removal": "manager",
	"order_cancel": "manager_order_cancel",
	"kiosk_exit": "manager_kiosk_exit",
	"cash_drop": "manager_cash_drop",
}


def verify_manager_pin(pos_profile: str, pin: str, action: str = "item_removal") -> dict:
	if action not in MANAGER_PIN_PURPOSES:
		_failure("INVALID_PIN_ACTION", _("Unsupported manager approval action."))
	profile = resolve_pos_profile(pos_profile)
	require_pos_profile_assignment(profile.name)
	if action == "item_removal" and not profile.get("vunapos_require_manager_pin_item_removal"):
		_failure("MANAGER_PIN_NOT_REQUIRED", _("Manager PIN approval is not enabled for item removal."))
	if action == "order_cancel" and not profile.get("vunapos_require_manager_pin_order_cancel"):
		_failure("MANAGER_PIN_NOT_REQUIRED", _("Manager PIN approval is not enabled for order cancellation."))
	# Leaving a kiosk always needs a manager; the kiosk profile must have a Manager PIN.
	if action == "kiosk_exit" and not profile.get("vunapos_kiosk_mode"):
		_failure("MANAGER_PIN_NOT_REQUIRED", _("This POS Profile is not a kiosk."))
	if not isinstance(pin, str) or not PIN_PATTERN.fullmatch(pin):
		_failure("INVALID_PIN_FORMAT", _("PIN must contain 4 to 6 digits."))
	state = _check_lockout(profile, "manager")
	valid_manager = None
	for row in profile.get("vunapos_pin_users", []):
		if not row.get("enabled") or row.get("role") != "Manager":
			continue
		try:
			if hmac.compare_digest(row.get_password("pin"), pin):
				valid_manager = row
				break
		except Exception:
			continue
	if not valid_manager:
		_record_failure(profile, "manager", state)
		_failure("INVALID_MANAGER_PIN", _("The manager PIN is incorrect."))
	_clear_failures(profile, "manager")
	return {
		"token": _issue_token(profile, MANAGER_PIN_PURPOSES[action], valid_manager.get("sales_person")),
		"manager": valid_manager.get("sales_person"),
		"sales_person": valid_manager.get("sales_person"),
		"display_name": valid_manager.get("display_name") or valid_manager.get("sales_person"),
		"expires_in": get_salesperson_pin_session_minutes() * 60,
	}
