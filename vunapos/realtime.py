import frappe
from frappe.model.document import Document
from frappe.utils import cint, flt

from vunapos.services import queue_state
from vunapos.services.catalogue_cache import invalidate_catalogue_cache

DOMAIN_DATA_CHANGED_EVENT = "vunapos_domain_data_changed"
CONFIGURATION_EVENT = "vunapos_configuration_changed"
CHECKOUT_QUEUE_EVENT = "vunapos_checkout_queue_changed"
GATEWAY_PAYMENT_EVENT = "vunapos_gateway_payment_changed"
# Menu selection, routing, modifiers and availability are applied after the
# permission-scoped item search, not stored in its cached rows.
RESTAURANT_CONFIGURATION = frozenset(
	{
		"Restaurant",
		"Restaurant Availability",
		"Restaurant Menu",
		"Menu Section",
		"Restaurant Modifier Group",
		"Kitchen Station",
	}
)
COMPANY_SCOPED_CONFIGURATION_DOCTYPES = (
	"Sales Taxes and Charges Template",
	"Item Tax Template",
	"Pricing Rule",
)


def _profile_users(doc: Document) -> set[str]:
	users = set()
	for row in doc.get("applicable_for_users") or []:
		user = getattr(row, "user", None)
		if user is None and isinstance(row, dict):
			user = row.get("user")
		if user:
			users.add(user)
	return users


def _profile_access_signature(doc: Document):
	user_defaults = []
	for row in doc.get("applicable_for_users") or []:
		user = getattr(row, "user", None)
		default = getattr(row, "default", None)
		if isinstance(row, dict):
			user = user or row.get("user")
			default = row.get("default")
		if user:
			user_defaults.append((user, bool(default)))
	return (
		doc.get("company"),
		doc.get("warehouse"),
		bool(doc.get("disabled")),
		tuple(sorted(user_defaults)),
	)


def capture_pos_profile_realtime_recipients(doc: Document, method: str | None = None) -> None:
	"""Capture the pre-save POS Profile scope for reliable invalidation."""
	flags = getattr(doc, "flags", None)
	if flags is None:
		flags = frappe._dict()
		doc.flags = flags
	is_new = getattr(doc, "is_new", lambda: False)()
	if is_new:
		flags.vunapos_previous_profile_users = set()
		flags.vunapos_previous_profile_access_signature = None
		return
	previous = frappe.get_doc("POS Profile", doc.name)
	flags.vunapos_previous_profile_users = _profile_users(previous)
	flags.vunapos_previous_profile_access_signature = _profile_access_signature(previous)


def _publish_configuration_events(doc: Document, method: str | None, resource: str, users: set[str]) -> None:
	legacy_payload = {"doctype": doc.doctype, "action": method or "on_update", "refresh": "full"}
	for user in users:
		if user:
			frappe.publish_realtime(
				CONFIGURATION_EVENT,
				legacy_payload,
				user=user,
				after_commit=True,
			)
			frappe.publish_realtime(
				DOMAIN_DATA_CHANGED_EVENT,
				{"resource": resource},
				user=user,
				after_commit=True,
			)


def _configuration_profile_names(doc: Document, method: str | None) -> list[str]:
	"""Narrow only dependencies whose profile scope can be proven.

	Item/price-list changes can affect customer-specific pricing outside a
	profile's default list, so those must still reach all enabled profiles.
	"""
	filters = {"disabled": 0}
	if doc.doctype == "Restaurant Availability":
		return frappe.get_all(
			"POS Profile",
			filters={
				**filters,
				"vunapos_pos_mode": "Restaurant",
				"vunapos_restaurant": doc.restaurant,
				"vunapos_branch": doc.branch,
			},
			pluck="name",
		)
	if doc.doctype in ("Restaurant Menu", "Menu Section", "Restaurant Modifier Group", "Kitchen Station"):
		return frappe.get_all(
			"POS Profile", filters={**filters, "vunapos_pos_mode": "Restaurant"}, pluck="name"
		)
	if doc.doctype == "Restaurant":
		# Restaurant settings reach the tills of that restaurant only.
		return frappe.get_all(
			"POS Profile", filters={**filters, "vunapos_restaurant": doc.name}, pluck="name"
		)
	companies = {doc.get("company")}
	if doc.doctype in COMPANY_SCOPED_CONFIGURATION_DOCTYPES and method == "on_update":
		# Frappe retains the pre-save document through on_update; no capture hook is needed.
		get_previous = getattr(doc, "get_doc_before_save", None)
		previous = get_previous() if get_previous else None
		if previous:
			companies.add(previous.get("company"))
	if doc.doctype in COMPANY_SCOPED_CONFIGURATION_DOCTYPES and None not in companies and "" not in companies:
		profiles = set()
		for company in companies:
			profiles.update(
				frappe.get_all("POS Profile", filters={**filters, "company": company}, pluck="name")
			)
	else:
		profiles = set(frappe.get_all("POS Profile", filters=filters, pluck="name"))
	if doc.doctype == "Mode of Payment" and profiles:
		used_by = set(
			frappe.get_all(
				"POS Payment Method",
				filters={"parent": ["in", list(profiles)], "mode_of_payment": doc.name},
				pluck="parent",
			)
		)
		profiles &= used_by
	return sorted(profiles)


def publish_configuration_change(doc: Document, method: str | None = None) -> None:
	"""Invalidate VunaPOS reference data after a committed configuration change."""
	if doc.doctype != "Mode of Payment" and doc.doctype not in RESTAURANT_CONFIGURATION:
		invalidate_catalogue_cache(doc, method)
	if doc.doctype == "POS Profile":
		flags = getattr(doc, "flags", None)
		previous_users = set(getattr(flags, "vunapos_previous_profile_users", None) or set())
		current_users = _profile_users(doc)
		users = previous_users | current_users
		if not users:
			return
		previous_signature = getattr(flags, "vunapos_previous_profile_access_signature", None)
		resource = (
			"posProfileChanged"
			if method == "on_trash" or previous_signature != _profile_access_signature(doc)
			else "referenceDataChanged"
		)
		_publish_configuration_events(doc, method, resource, users)
		return
	affected_profiles = _configuration_profile_names(doc, method)
	if not affected_profiles:
		return
	users = set(
		frappe.get_all(
			"POS Profile User",
			filters={"parenttype": "POS Profile", "parent": ["in", affected_profiles]},
			pluck="user",
		)
	)
	resource = "paymentModesChanged" if doc.doctype == "Mode of Payment" else "referenceDataChanged"
	if doc.doctype in RESTAURANT_CONFIGURATION:
		resource = "restaurantConfigurationChanged"
	_publish_configuration_events(doc, method, resource, set(users))


def publish_checkout_queue_change(doc: Document) -> None:
	"""Notify only the cashier who owns this queued sale after its transaction commits."""
	cashier = doc.get("vunapos_session_cashier")
	if not cashier:
		return
	queue = queue_state.read(doc)
	frappe.publish_realtime(
		CHECKOUT_QUEUE_EVENT,
		{
			"invoice_doctype": doc.doctype,
			"invoice_name": doc.name,
			"pos_profile": doc.get("pos_profile"),
			"opening_entry": doc.get("vunapos_opening_entry"),
			"status": queue.status,
			"attempts": cint(queue.attempts),
			"error": queue.last_error or "",
			"item_codes": sorted({row.item_code for row in doc.get("items") or [] if row.item_code}),
		},
		user=cashier,
		after_commit=True,
	)


def publish_gateway_payment_change(doc: Document) -> None:
	"""Notify the original cashier and any approved receiving cashier."""
	cashier = doc.get("cashier")
	if not cashier:
		return
	payload = {
		"name": doc.name,
		"source_doctype": doc.get("source_doctype"),
		"source_name": doc.get("source_name"),
		"payment_gateway": doc.get("payment_gateway"),
		"mode_of_payment": doc.get("mode_of_payment"),
		"status": doc.get("status"),
		"transaction_reference": doc.get("transaction_reference"),
		"pos_profile": doc.get("pos_profile"),
		"opening_entry": doc.get("opening_entry"),
		"customer": doc.get("customer"),
		"amount": flt(doc.get("amount")),
		"currency": doc.get("currency"),
		"consumed": cint(doc.get("consumed")),
	}
	if doc.get("restaurant_session"):
		payload.update(
			{
				field: doc.get(field)
				for field in ("restaurant_session", "dispatch_state", "settlement_profile", "remarks")
			}
		)
	for recipient in {cashier, doc.get("settlement_cashier")} - {None, ""}:
		frappe.publish_realtime(GATEWAY_PAYMENT_EVENT, payload, user=recipient, after_commit=True)
