import frappe
from erpnext.setup.utils import enable_all_roles_and_domains
from frappe.custom.doctype.custom_field.custom_field import create_custom_fields
from frappe.permissions import setup_custom_perms
from frappe.utils import now_datetime

POS_MODES = ("Retail", "Restaurant")
DEFAULT_POS_MODE = "Retail"
RESTAURANT_MANAGER_ROLE = "VunaPOS Restaurant Manager"
CASHIER_ROLE = "VunaPOS Cashier"
WAITER_ROLE = "VunaPOS Waiter"
KITCHEN_ROLE = "VunaPOS Kitchen User"
# The login of a self-service kiosk device. It has no Desk access.
KIOSK_ROLE = "VunaPOS Kiosk"
# Display order: the Profile page lists a user's roles in this order.
RESTAURANT_ROLES = (WAITER_ROLE, CASHIER_ROLE, KITCHEN_ROLE, RESTAURANT_MANAGER_ROLE, KIOSK_ROLE)
KIOSK_PAY_FIRST = "Pay at the counter first"
KIOSK_BILL_AT_END = "Bill at the end"
KIOSK_PAYMENT_TIMINGS = (KIOSK_PAY_FIRST, KIOSK_BILL_AT_END)
DEFAULT_KIOSK_IDLE_SECONDS = 90

_READ = {"read": 1}
# Catalogue pricing (ERPNext's apply_pricing_rule) needs doctype-level read on
# the invoice doctype. "Only if creator" passes that check without exposing
# invoices to users who never create any.
_OWN_INVOICE_READ = {"read": 1, "if_owner": 1}
_BILLING = {"read": 1, "write": 1, "create": 1, "submit": 1, "print": 1}
# A restaurant order is a Sales Order that every till of the restaurant works
# on, so these rights are not limited to the creator. ERPNext's Update Items
# (used to change lines) checks write and create on the order.
_ORDERS = {"read": 1, "write": 1, "create": 1, "submit": 1, "print": 1}
_SHIFT = {"read": 1, "write": 1, "create": 1, "submit": 1}
_RESERVATIONS = {"read": 1, "create": 1, "submit": 1, "cancel": 1}
# The kiosk only places orders: it creates them and reads its own. The server submits
# them after its checks, so a kiosk login cannot edit or submit an order through the API.
_KIOSK_ORDERS = {"read": 1, "create": 1, "print": 1, "if_owner": 1}
# Staff add guests while taking an order; they can't edit existing customers.
CUSTOMER_CREATE = {"read": 1, "create": 1}
_MENU_READS = {
	"Branch": _READ,
	"POS Profile": _READ,
	"Item": _READ,
	"Customer": _READ,
	# Pricing an order (preview and checkout) resolves the customer's receivable
	# account; ERPNext only needs "select" for that, not read.
	"Account": {"select": 1},
}

# Grants on Frappe/ERPNext doctypes, so each role works without Sales User or
# Accounts User. Permissions on VunaPOS doctypes live in their DocType JSON.
ROLE_PERMISSIONS = {
	KITCHEN_ROLE: {
		**_MENU_READS,
		"Sales Invoice": _OWN_INVOICE_READ,
		"POS Invoice": _OWN_INVOICE_READ,
	},
	"Sales User": {"Branch": _READ},
	WAITER_ROLE: {
		**_MENU_READS,
		"Customer": CUSTOMER_CREATE,
		"POS Opening Entry": _SHIFT,
		"POS Closing Entry": _SHIFT,
		"Payment Entry": {"read": 1, "if_owner": 1},
		"Sales Order": _ORDERS,
		"Stock Reservation Entry": _RESERVATIONS,
		"Sales Invoice": _OWN_INVOICE_READ,
		"POS Invoice": _OWN_INVOICE_READ,
	},
	RESTAURANT_MANAGER_ROLE: {
		**_MENU_READS,
		"Customer": CUSTOMER_CREATE,
		"POS Opening Entry": _SHIFT,
		"POS Closing Entry": _SHIFT,
		"Payment Entry": {"read": 1, "if_owner": 1},
		"Branch": {"read": 1, "create": 1, "write": 1},
		"Sales Order": {**_ORDERS, "cancel": 1},
		"Stock Reservation Entry": _RESERVATIONS,
		"Sales Invoice": _OWN_INVOICE_READ,
		"POS Invoice": _OWN_INVOICE_READ,
	},
	CASHIER_ROLE: {
		**_MENU_READS,
		"Customer": CUSTOMER_CREATE,
		"Sales Order": _ORDERS,
		"Stock Reservation Entry": _RESERVATIONS,
		"Sales Invoice": _BILLING,
		"POS Invoice": _BILLING,
		"POS Opening Entry": _SHIFT,
		"POS Closing Entry": _SHIFT,
		# Closing a shift lists the cashier's own customer receipts.
		"Payment Entry": {"read": 1, "if_owner": 1},
	},
	KIOSK_ROLE: {
		**_MENU_READS,
		"Sales Order": _KIOSK_ORDERS,
		# "Bill at the end" sends a kiosk order to the kitchen, which reserves its stock.
		# Submitting a reservation saves it again, which needs write.
		"Stock Reservation Entry": {"read": 1, "write": 1, "create": 1, "submit": 1, "if_owner": 1},
		"Sales Invoice": _OWN_INVOICE_READ,
		"POS Invoice": _OWN_INVOICE_READ,
	},
}


def ensure_vunapos_roles():
	for role in RESTAURANT_ROLES:
		if not frappe.db.exists("Role", role):
			frappe.get_doc(
				{"doctype": "Role", "role_name": role, "desk_access": int(role != KIOSK_ROLE)}
			).insert(ignore_permissions=True)
	# DocType sync creates the role first, with Desk access. A kiosk login must never reach
	# Desk, and lands on the kiosk screen after signing in.
	kiosk = frappe.db.get_value("Role", KIOSK_ROLE, ["desk_access", "home_page"], as_dict=True)
	if kiosk.desk_access or not kiosk.home_page:
		frappe.db.set_value("Role", KIOSK_ROLE, {"desk_access": 0, "home_page": kiosk.home_page or "vunapos"})
	for role, grants in ROLE_PERMISSIONS.items():
		for doctype, flags in grants.items():
			_ensure_role_permission(doctype, role, flags)


def _ensure_role_permission(doctype, role, flags):
	"""Add a level 0 rule for the role, unless the site already has one.

	An existing rule is left alone, so changes made in Role Permissions Manager
	survive migrate.
	"""
	if not frappe.db.exists("DocType", doctype):
		return
	if frappe.db.exists("Custom DocPerm", {"parent": doctype, "role": role, "permlevel": 0}):
		return
	# The first Custom DocPerm replaces a doctype's standard rules, so copy those
	# first; existing roles keep exactly the access they had.
	setup_custom_perms(doctype)
	frappe.get_doc(
		{
			"doctype": "Custom DocPerm",
			"parent": doctype,
			"parenttype": "DocType",
			"parentfield": "permissions",
			"role": role,
			"permlevel": 0,
			# Custom DocPerm defaults read and export to 1; grant only the listed rights.
			"read": 0,
			"export": 0,
			**flags,
		}
	).insert(ignore_permissions=True)
	frappe.clear_cache(doctype=doctype)


def ensure_vunapos_custom_fields():
	from vunapos.services.payment_settings import ensure_bank_payment_reference_default
	from vunapos.services.restaurant_service import backfill_branch_companies
	from vunapos.services.restaurant_sound_settings import ensure_sound_defaults
	from vunapos.setup.schema_sync import sync_missing_custom_field_columns

	for fieldname in ("vunapos_allow_delivery_items", "vunapos_delivery_item", "vunapos_apply_workflow"):
		custom_field = f"POS Profile-{fieldname}"
		if frappe.db.exists("Custom Field", custom_field):
			frappe.delete_doc("Custom Field", custom_field, ignore_permissions=True)
	ensure_vunapos_roles()
	fields = custom_field_definitions()
	if "vuna_transport" in frappe.get_installed_apps():
		fields["Return Request"] = transport_return_fields()
	_preserve_existing_field_ownership(fields)
	create_custom_fields(fields, ignore_validate=True)
	sync_missing_custom_field_columns()
	ensure_bank_payment_reference_default()
	ensure_sound_defaults()
	backfill_branch_companies()
	ensure_sales_invoice_stock_reservation_option()
	ensure_default_service_types()


def _preserve_existing_field_ownership(fields):
	"""Do not transfer foreign or historically ambiguous fields to VunaPOS on migrate."""
	shared = {("Customer", "is_walkin"), ("POS Payment Method", "payment_gateway")}
	existing = {
		(row.dt, row.fieldname): row.module
		for row in frappe.get_all(
			"Custom Field", filters={"dt": ["in", list(fields)]}, fields=["dt", "fieldname", "module"]
		)
	}
	for doctype, definitions in fields.items():
		for field in definitions:
			key = (doctype, field["fieldname"])
			if key in existing and (
				existing[key] not in (None, "", "VunaPOS") or (key in shared and not existing[key])
			):
				field.pop("module")


def custom_field_definitions():
	"""Return the install manifest without touching site data or schema."""
	custom_fields = {
		"Stock Entry": [
			{
				"fieldname": "vunapos_remake_manufacture_entry",
				"label": "Replacement Manufacture Entry",
				"fieldtype": "Link",
				"options": "Stock Entry",
				"read_only": 1,
				"hidden": 1,
			},
			{
				"fieldname": "vunapos_remake_ticket",
				"label": "Replacement Ticket",
				"fieldtype": "Link",
				"options": "Kitchen Order Ticket",
				"read_only": 1,
				"hidden": 1,
			},
			{
				"fieldname": "vunapos_stopped_ticket",
				"label": "Stopped Preparation Ticket",
				"fieldtype": "Link",
				"options": "Kitchen Order Ticket",
				"read_only": 1,
				"hidden": 1,
			},
			{
				"fieldname": "vunapos_remake_work_order",
				"label": "Replacement Work Order",
				"fieldtype": "Link",
				"options": "Work Order",
				"read_only": 1,
				"hidden": 1,
			},
			{
				"fieldname": "vunapos_created_in_pos",
				"label": "Created through POS",
				"fieldtype": "Check",
				"default": "0",
				"read_only": 1,
				"no_copy": 1,
				"allow_on_submit": 1,
				"print_hide": 1,
				"in_standard_filter": 1,
				"insert_after": "amended_from",
			},
			{
				"fieldname": "vunapos_received_in_pos",
				"label": "Received through POS",
				"fieldtype": "Check",
				"default": "0",
				"read_only": 1,
				"no_copy": 1,
				"allow_on_submit": 1,
				"print_hide": 1,
				"in_standard_filter": 1,
				"insert_after": "vunapos_created_in_pos",
			},
			{
				"fieldname": "vunapos_stock_receipt_key",
				"label": "VunaPOS Receipt Key",
				"fieldtype": "Data",
				"hidden": 1,
				"read_only": 1,
				"no_copy": 1,
				"unique": 1,
			},
			{
				"fieldname": "vunapos_stock_receipt_fingerprint",
				"label": "VunaPOS Receipt Fingerprint",
				"fieldtype": "Data",
				"hidden": 1,
				"read_only": 1,
				"no_copy": 1,
			},
		],
		"Material Request": [
			{
				"fieldname": "vunapos_created_in_pos",
				"label": "Created through POS",
				"fieldtype": "Check",
				"default": "0",
				"read_only": 1,
				"no_copy": 1,
				"allow_on_submit": 1,
				"print_hide": 1,
				"in_standard_filter": 1,
				"insert_after": "per_received",
			},
			{
				"fieldname": "vunapos_stock_request_held",
				"label": "Held in POS",
				"fieldtype": "Check",
				"hidden": 1,
				"read_only": 1,
				"no_copy": 1,
			},
			{
				"fieldname": "vunapos_stock_request_key",
				"label": "VunaPOS Stock Request Key",
				"fieldtype": "Data",
				"hidden": 1,
				"read_only": 1,
				"no_copy": 1,
				"unique": 1,
			},
			{
				"fieldname": "vunapos_stock_request_fingerprint",
				"label": "VunaPOS Stock Request Fingerprint",
				"fieldtype": "Data",
				"hidden": 1,
				"read_only": 1,
				"no_copy": 1,
			},
			{
				"fieldname": "vunapos_pos_profile",
				"label": "VunaPOS Profile",
				"fieldtype": "Link",
				"options": "POS Profile",
				"hidden": 1,
				"read_only": 1,
				"no_copy": 1,
			},
		],
		"Branch": [
			{
				"fieldname": "vunapos_company",
				"label": "Company",
				"fieldtype": "Link",
				"options": "Company",
				"insert_after": "branch",
			},
		],
		"POS Profile": [
			{
				"fieldname": "vunapos_lock_sale_type",
				"label": "Lock Default Sale Type",
				"fieldtype": "Check",
				"default": "0",
				"insert_after": "vunapos_default_sale_type",
				"depends_on": "eval:doc.vunapos_allow_credit_sales",
				"description": "Prevent cashiers from changing the default cash or credit sale type at checkout.",
			},
			{
				"fieldname": "vunapos_checkout_payment_entries",
				"label": "Record Checkout Payments Using Payment Entries",
				"fieldtype": "Check",
				"default": "0",
				"insert_after": "vunapos_allow_customer_payments",
				"depends_on": None,
				"description": "Post collections as linked Payment Entries instead of invoice payment rows. Requires Sales Invoice checkout in company currency without a Sales Invoice workflow.",
			},
			{
				"fieldname": "vunapos_retail_receipt_printer",
				"label": "Customer Receipt Printer",
				"fieldtype": "Data",
				"insert_after": "print_format",
				"depends_on": None,
				"description": "Enter the exact QZ Tray printer name to auto-print customer receipts after checkout. Leave blank to turn off automatic QZ printing.",
			},
			{
				"fieldname": "vunapos_stock_operations_section",
				"label": "Stock Operations",
				"fieldtype": "Section Break",
				"insert_after": "vunapos_allow_depot_return_requests",
			},
			{
				"fieldname": "vunapos_allow_stock_requests",
				"label": "Allow Stock Requests",
				"fieldtype": "Check",
				"default": "0",
				"insert_after": "vunapos_stock_operations_section",
			},
			{
				"fieldname": "vunapos_allow_end_transit",
				"label": "Allow End Transit",
				"fieldtype": "Check",
				"default": "0",
				"insert_after": "vunapos_allow_stock_requests",
				"description": "Receive stock transfers targeted at this profile's warehouse. Stock Entry permissions still apply.",
			},
			{
				"fieldname": "vunapos_allow_stock_entry_creation",
				"label": "Allow Stock Entry Creation",
				"fieldtype": "Check",
				"default": "0",
				"insert_after": "vunapos_allow_end_transit",
				"description": "Create manual stock entries involving this warehouse. Stock Entry permissions still apply.",
			},
			{
				"fieldname": "custom_run_kitchen_print_worker_on_pos",
				"label": "Print Kitchen Tickets from POS Terminal",
				"fieldtype": "Check",
				"default": "0",
				"insert_after": "vunapos_restaurant_section",
				"depends_on": "eval:doc.vunapos_pos_mode=='Restaurant'",
				"description": "Allow an opted-in terminal with kitchen permissions to print while the POS is open.",
			},
			{
				"fieldname": "vunapos_pos_mode_section",
				"label": "POS Mode",
				"fieldtype": "Section Break",
				"insert_after": "vunapos_tab",
			},
			{
				"fieldname": "vunapos_pos_mode",
				"label": "POS Mode",
				"fieldtype": "Select",
				"options": "\n".join(POS_MODES),
				"default": DEFAULT_POS_MODE,
				"reqd": 1,
				"insert_after": "vunapos_pos_mode_section",
				"description": "Choose the VunaPOS interface for this profile. Restaurant enables floor plans and table service.",
			},
			{
				"fieldname": "vunapos_restaurant_section",
				"label": "Restaurant",
				"fieldtype": "Section Break",
				"insert_after": "vunapos_pos_mode",
				"depends_on": "eval:doc.vunapos_pos_mode=='Restaurant'",
			},
			{
				"fieldname": "vunapos_restaurant",
				"label": "Restaurant",
				"fieldtype": "Link",
				"options": "Restaurant",
				"insert_after": "vunapos_restaurant_section",
				"mandatory_depends_on": "eval:doc.vunapos_pos_mode=='Restaurant'",
			},
			{
				"fieldname": "vunapos_branch",
				"label": "Restaurant Branch",
				"fieldtype": "Link",
				"options": "Branch",
				"insert_after": "vunapos_restaurant",
				"fetch_from": "",
				"read_only": 0,
				"mandatory_depends_on": "eval:doc.vunapos_pos_mode=='Restaurant'",
				"depends_on": "eval:doc.vunapos_pos_mode=='Restaurant'",
			},
			{
				"fieldname": "vunapos_require_manager_pin_order_cancel",
				"label": "Require Manager PIN to Cancel Orders",
				"fieldtype": "Check",
				"insert_after": "vunapos_require_manager_pin_item_removal",
				"default": "0",
				"depends_on": "eval:doc.vunapos_pos_mode=='Restaurant'",
				"description": "Require manager approval before staff can cancel a restaurant order. Independent of item removal approval.",
			},
			{
				"fieldname": "vunapos_complete_preparation_on_billing",
				"label": "Complete Preparation on Billing",
				"fieldtype": "Check",
				"insert_after": "vunapos_branch",
				"default": "0",
				"depends_on": "eval:doc.vunapos_pos_mode=='Restaurant'",
				"description": "Allow billing before the kitchen finishes preparation. Checkout posts remaining transfers and manufacture. Submitting the final bill clears the visit's tickets from the active kitchen board. Pay-first kiosk tickets stay active for the kitchen.",
			},
			{
				"fieldname": "vunapos_kiosk_section",
				"label": "Kiosk",
				"fieldtype": "Section Break",
				"insert_after": "vunapos_ready_sound_volume",
				"depends_on": "eval:doc.vunapos_pos_mode=='Restaurant'",
			},
			{
				"fieldname": "vunapos_kiosk_mode",
				"label": "Kiosk Mode",
				"fieldtype": "Check",
				"insert_after": "vunapos_kiosk_section",
				"default": "0",
				"description": "A self-service screen for users with the VunaPOS Kiosk role.",
			},
			{
				"fieldname": "vunapos_kiosk_payment_timing",
				"label": "Kiosk Payment Timing",
				"fieldtype": "Select",
				"options": "\n".join(KIOSK_PAYMENT_TIMINGS),
				"default": KIOSK_PAY_FIRST,
				"insert_after": "vunapos_kiosk_mode",
				"depends_on": "eval:doc.vunapos_kiosk_mode",
				"mandatory_depends_on": "eval:doc.vunapos_kiosk_mode",
				"description": (
					"Pay at the counter first: the kitchen starts once a cashier confirms payment. "
					"Bill at the end: orders go to the kitchen straight away and are billed when the guests leave."
				),
			},
			{
				"fieldname": "vunapos_kiosk_idle_seconds",
				"label": "Kiosk Idle Reset (Seconds)",
				"fieldtype": "Int",
				"default": str(DEFAULT_KIOSK_IDLE_SECONDS),
				"insert_after": "vunapos_kiosk_payment_timing",
				"depends_on": "eval:doc.vunapos_kiosk_mode",
				"description": "After this much inactivity the kiosk asks whether the customer is still there, then starts over 15 seconds later.",
			},
			{
				"fieldname": "vunapos_kiosk_column_break",
				"fieldtype": "Column Break",
				"insert_after": "vunapos_kiosk_idle_seconds",
			},
			{
				"fieldname": "vunapos_kiosk_service_types",
				"label": "Kiosk Service Types",
				"fieldtype": "Table MultiSelect",
				"options": "Restaurant Service Type Assignment",
				"insert_after": "vunapos_kiosk_column_break",
				"depends_on": "eval:doc.vunapos_kiosk_mode",
				"mandatory_depends_on": "eval:doc.vunapos_kiosk_mode",
				"description": "For example Dine In and Takeaway. Each must be offered at this restaurant branch.",
			},
			{
				"fieldname": "vunapos_kiosk_floors",
				"label": "Kiosk Floors",
				"fieldtype": "Table MultiSelect",
				"options": "Restaurant Menu Floor",
				"insert_after": "vunapos_kiosk_service_types",
				"depends_on": "eval:doc.vunapos_kiosk_mode",
				"description": "Leave empty to offer every floor of the restaurant branch.",
			},
			{
				"fieldname": "vunapos_waste_expense_account",
				"label": "Waste Expense Account",
				"fieldtype": "Link",
				"options": "Account",
				"insert_after": "vunapos_complete_preparation_on_billing",
				"depends_on": "eval:doc.vunapos_pos_mode=='Restaurant'",
				"description": "Expense ledger for reviewed ingredient losses during stopped preparation and for recorded food waste.",
			},
			{
				"fieldname": "vunapos_cancellation_charge_item",
				"label": "Cancellation Charge Item",
				"fieldtype": "Link",
				"options": "Item",
				"insert_after": "vunapos_waste_expense_account",
				"depends_on": "eval:doc.vunapos_pos_mode=='Restaurant'",
				"description": "Non-stock sales item used when a manager retains the charge for unfinished food; its normal tax settings apply.",
			},
			{
				"fieldname": "vunapos_qr_section",
				"label": "QR Table Ordering",
				"fieldtype": "Section Break",
				"insert_after": "vunapos_kiosk_floors",
				"depends_on": "eval:doc.vunapos_pos_mode=='Restaurant'",
			},
			{
				"fieldname": "vunapos_qr_ordering",
				"label": "QR Table Ordering",
				"fieldtype": "Check",
				"insert_after": "vunapos_qr_section",
				"default": "0",
				"description": (
					"Guests scan a table's QR code and send an order from their phone. Staff accept it "
					"before it reaches the kitchen. Covers every table of this restaurant branch; "
					"only one profile per branch can have it."
				),
			},
			{
				"fieldname": "vunapos_qr_service_type",
				"label": "QR Service Type",
				"fieldtype": "Link",
				"options": "Restaurant Service Type",
				"insert_after": "vunapos_qr_ordering",
				"depends_on": "eval:doc.vunapos_qr_ordering",
				"mandatory_depends_on": "eval:doc.vunapos_qr_ordering",
				"description": "QR orders are recorded as this service type, for example Dine In. It must use tables.",
			},
			{
				"fieldname": "vunapos_qr_column_break",
				"fieldtype": "Column Break",
				"insert_after": "vunapos_qr_service_type",
			},
			{
				"fieldname": "vunapos_qr_user",
				"label": "QR Ordering User",
				"fieldtype": "Link",
				"options": "User",
				"read_only": 1,
				"no_copy": 1,
				"insert_after": "vunapos_qr_column_break",
				"depends_on": "eval:doc.vunapos_qr_user",
				"description": "Created automatically. Guest QR orders are placed as this user, which can never sign in.",
			},
			{
				# Defined in custom/pos_profile.json; re-anchored here so POS Mode
				# stays first in the VunaPOS tab after a customisation sync.
				"fieldname": "vunapos_sales_section",
				"label": "Sales Settings",
				"fieldtype": "Section Break",
				"insert_after": "vunapos_restaurant",
			},
			{
				"fieldname": "vunapos_default_customer_group",
				"label": "Default Customer Group",
				"fieldtype": "Link",
				"options": "Customer Group",
				"insert_after": "vunapos_allow_customer_creation",
				"depends_on": "eval:doc.vunapos_allow_customer_creation",
				"description": (
					"Group for customers created at this till. If the Customer Groups table has rows, "
					"it must be one of them or a group under one. If blank, the till uses the only "
					"Customer Groups row, or else the Selling Settings default when the till shows that group."
				),
			},
			{
				"fieldname": "vunapos_default_customer_territory",
				"label": "Default Customer Territory",
				"fieldtype": "Link",
				"options": "Territory",
				"insert_after": "vunapos_default_customer_group",
				"depends_on": "eval:doc.vunapos_allow_customer_creation",
				"description": "Territory for customers created at this till. Falls back to Selling Settings.",
			},
			{
				"fieldname": "vunapos_add_customer_addresses",
				"label": "Allow Adding Customer Addresses",
				"fieldtype": "Check",
				"default": "0",
				"insert_after": "vunapos_default_customer_territory",
			},
			{
				"fieldname": "vunapos_manage_customer_addresses",
				"label": "Allow Editing Customer Addresses",
				"fieldtype": "Check",
				"default": "0",
				"insert_after": "vunapos_add_customer_addresses",
			},
			{
				"fieldname": "vunapos_show_shipping_address",
				"label": "Show Shipping Address",
				"fieldtype": "Check",
				"default": "1",
				"insert_after": "vunapos_manage_customer_addresses",
				"description": "Allow selecting a customer address in POS. When hidden, use the customer's primary address unless the draft already has an address.",
			},
			{
				# Defined in custom/pos_profile.json; re-anchored after the customer
				# defaults so they stay in the first operations column.
				"fieldname": "vunapos_operations_column_break",
				"fieldtype": "Column Break",
				"insert_after": "vunapos_show_shipping_address",
			},
			{
				"fieldname": "vunapos_home_screen_section",
				"label": "Mobile Settings",
				"fieldtype": "Section Break",
				"insert_after": "vunapos_operations_section",
			},
			{
				"fieldname": "vunapos_enable_home_customer_selection",
				"label": "Enable Customer Selection on Home Screen",
				"fieldtype": "Check",
				"insert_after": "vunapos_home_screen_section",
				"description": "Show a searchable customer selector above the item catalogue in VunaPOS Mobile.",
				"default": "0",
			},
			{
				"fieldname": "vunapos_allow_returns",
				"label": "Allow Returns",
				"fieldtype": "Check",
				"insert_after": "vunapos_allow_payment_history",
				"description": "Allow cashiers using this POS Profile to create returns and credit notes.",
				"default": "1",
			},
			{
				"fieldname": "vunapos_allow_customer_return_requests",
				"label": "Allow Customer Return Requests",
				"fieldtype": "Check",
				"insert_after": "vunapos_allow_returns",
				"default": "0",
				"description": "Requires Vuna Transport and Return Request permissions; does not issue a refund.",
			},
			{
				"fieldname": "vunapos_allow_depot_return_requests",
				"label": "Allow Depot Return Requests",
				"fieldtype": "Check",
				"insert_after": "vunapos_allow_customer_return_requests",
				"default": "0",
				"description": "Request returns of goods received into this profile's warehouse through Vuna Transport.",
			},
		],
		"POS Settings": [
			{
				"fieldname": "vunapos_checkout_section",
				"label": "Checkout",
				"fieldtype": "Section Break",
				"insert_after": "invoice_type",
			},
			{
				"fieldname": "vunapos_checkout_fields",
				"label": "VunaPOS Checkout Fields",
				"fieldtype": "Table",
				"options": "VunaPOS Checkout Field",
				"insert_after": "vunapos_checkout_section",
				"description": (
					"Register additional fields that VunaPOS may display and persist during checkout. "
					"The field must already exist on the selected transaction DocType."
				),
			},
			{
				"fieldname": "vunapos_require_bank_payment_reference",
				"label": "Require Bank Reference at Invoice Checkout",
				"fieldtype": "Check",
				"insert_after": "vunapos_checkout_fields",
				"default": "0",
				"description": "Bank Payment Entries always require a reference, even when this option is off.",
			},
			{
				"fieldname": "vunapos_security_section",
				"label": "Security",
				"fieldtype": "Section Break",
				"insert_after": "vunapos_gateway_payment_timeout_minutes",
			},
			{
				"fieldname": "vunapos_salesperson_pin_session_minutes",
				"label": "Salesperson PIN Session Duration (Minutes)",
				"fieldtype": "Int",
				"insert_after": "vunapos_security_section",
				"description": (
					"How long a verified salesperson session remains valid. Active sessions are refreshed "
					"before expiry; inactive sessions are locked when this duration elapses. Maximum: 1440 minutes."
				),
				"default": "15",
			},
			{
				"fieldname": "vunapos_gateway_section",
				"label": "Payment Gateway",
				"fieldtype": "Section Break",
				"insert_after": "vunapos_require_bank_payment_reference",
			},
			{
				"fieldname": "vunapos_gateway_payment_timeout_minutes",
				"label": "VunaPOS Gateway Payment Timeout (Minutes)",
				"fieldtype": "Int",
				"insert_after": "vunapos_gateway_section",
				"description": (
					"Unconsumed pending VunaPOS gateway payment links older than this value are "
					"expired automatically. Use 0 or blank for the default timeout."
				),
				"default": "15",
			},
		],
		"Customer": [
			{
				"fieldname": "is_walkin",
				"label": "Is Walk-in Customer",
				"fieldtype": "Check",
				"insert_after": "tax_id",
				"description": "Allow VunaPOS cashiers to enter a transaction-specific Tax ID at checkout.",
				"default": "0",
			},
		],
		"POS Payment Method": [
			{
				"fieldname": "payment_gateway",
				"label": "Payment Gateway",
				"fieldtype": "Link",
				"options": "Payment Gateway Account",
				"insert_after": "mode_of_payment",
				"description": (
					"When set, VunaPOS treats this mode as gateway-controlled and blocks "
					"manual cashier-entered amounts during checkout."
				),
			},
		],
		"Sales Invoice Item": [
			{
				"fieldname": "vunapos_item_note",
				"label": "VunaPOS Item Note",
				"fieldtype": "Small Text",
				"insert_after": "description",
				"read_only": 1,
			},
			{
				"fieldname": "vunapos_pricing_override",
				"label": "VunaPOS Pricing Override",
				"fieldtype": "Data",
				"insert_after": "vunapos_item_note",
				"read_only": 1,
			},
			{
				"fieldname": "vunapos_pricing_override_by",
				"label": "VunaPOS Pricing Override By",
				"fieldtype": "Link",
				"options": "User",
				"insert_after": "vunapos_pricing_override",
				"read_only": 1,
			},
		],
		"POS Invoice Item": [
			{
				"fieldname": "vunapos_item_note",
				"label": "VunaPOS Item Note",
				"fieldtype": "Small Text",
				"insert_after": "description",
				"read_only": 1,
			},
			{
				"fieldname": "vunapos_pricing_override",
				"label": "VunaPOS Pricing Override",
				"fieldtype": "Data",
				"insert_after": "vunapos_item_note",
				"read_only": 1,
			},
			{
				"fieldname": "vunapos_pricing_override_by",
				"label": "VunaPOS Pricing Override By",
				"fieldtype": "Link",
				"options": "User",
				"insert_after": "vunapos_pricing_override",
				"read_only": 1,
			},
		],
		"Sales Invoice": [
			{
				"fieldname": "vunapos_tab",
				"label": "VunaPOS",
				"fieldtype": "Tab Break",
				"insert_after": "more_info_tab",
			},
			{
				"fieldname": "vunapos_transaction_section",
				"label": "VunaPOS Transaction",
				"fieldtype": "Section Break",
				"insert_after": "vunapos_tab",
			},
			{
				"fieldname": "vunapos_invoice",
				"label": "VunaPOS Invoice",
				"fieldtype": "Check",
				"insert_after": "vunapos_transaction_section",
				"hidden": 1,
				"allow_on_submit": 1,
			},
			{
				"fieldname": "vunapos_held",
				"label": "VunaPOS Held",
				"fieldtype": "Check",
				"insert_after": "vunapos_invoice",
				"hidden": 1,
				"allow_on_submit": 1,
			},
			{
				"fieldname": "vunapos_credit_sale",
				"label": "VunaPOS Credit Sale",
				"fieldtype": "Check",
				"insert_after": "vunapos_held",
				"read_only": 1,
				"allow_on_submit": 1,
				"no_copy": 1,
			},
			{
				"fieldname": "vunapos_idempotency_key",
				"label": "VunaPOS Idempotency Key",
				"fieldtype": "Data",
				"insert_after": "vunapos_credit_sale",
				"hidden": 1,
				"allow_on_submit": 1,
				"no_copy": 1,
				"unique": 1,
				"search_index": 1,
			},
			{
				"fieldname": "vunapos_opening_entry",
				"label": "VunaPOS Opening Entry",
				"fieldtype": "Link",
				"options": "POS Opening Entry",
				"insert_after": "vunapos_idempotency_key",
				"read_only": 1,
				"allow_on_submit": 1,
				"no_copy": 1,
			},
			{
				"fieldname": "vunapos_session_cashier",
				"label": "VunaPOS Session Cashier",
				"fieldtype": "Link",
				"options": "User",
				"insert_after": "vunapos_opening_entry",
				"read_only": 1,
				"allow_on_submit": 1,
				"no_copy": 1,
			},
			{
				"fieldname": "vunapos_session_verified_at",
				"label": "VunaPOS Session Verified At",
				"fieldtype": "Datetime",
				"insert_after": "vunapos_session_cashier",
				"read_only": 1,
				"allow_on_submit": 1,
				"no_copy": 1,
			},
			{
				"fieldname": "vunapos_closing_entry",
				"label": "VunaPOS Closing Entry",
				"fieldtype": "Link",
				"options": "POS Closing Entry",
				"insert_after": "vunapos_session_verified_at",
				"read_only": 1,
				"allow_on_submit": 1,
				"no_copy": 1,
			},
		],
		"Sales Order": [
			{
				"fieldname": "vunapos_tab",
				"label": "VunaPOS",
				"fieldtype": "Tab Break",
				"insert_after": "more_info",
			},
			{
				"fieldname": "vunapos_transaction_section",
				"label": "VunaPOS Transaction",
				"fieldtype": "Section Break",
				"insert_after": "vunapos_tab",
			},
			{
				"fieldname": "vunapos_invoice",
				"label": "VunaPOS Order",
				"fieldtype": "Check",
				"insert_after": "vunapos_transaction_section",
				"hidden": 1,
				"allow_on_submit": 1,
			},
			{
				"fieldname": "vunapos_idempotency_key",
				"label": "VunaPOS Idempotency Key",
				"fieldtype": "Data",
				"insert_after": "vunapos_invoice",
				"hidden": 1,
				"allow_on_submit": 1,
				"no_copy": 1,
				"unique": 1,
				"search_index": 1,
			},
			{
				"fieldname": "vunapos_pos_profile",
				"label": "VunaPOS Profile",
				"fieldtype": "Link",
				"options": "POS Profile",
				"insert_after": "vunapos_idempotency_key",
				"read_only": 1,
				"allow_on_submit": 1,
				"no_copy": 1,
			},
			{
				"fieldname": "vunapos_opening_entry",
				"label": "VunaPOS Opening Entry",
				"fieldtype": "Link",
				"options": "POS Opening Entry",
				"insert_after": "vunapos_pos_profile",
				"read_only": 1,
				"allow_on_submit": 1,
				"no_copy": 1,
			},
			{
				"fieldname": "vunapos_session_cashier",
				"label": "VunaPOS Session Cashier",
				"fieldtype": "Link",
				"options": "User",
				"insert_after": "vunapos_opening_entry",
				"read_only": 1,
				"allow_on_submit": 1,
				"no_copy": 1,
			},
			{
				"fieldname": "vunapos_session_verified_at",
				"label": "VunaPOS Session Verified At",
				"fieldtype": "Datetime",
				"insert_after": "vunapos_session_cashier",
				"read_only": 1,
				"allow_on_submit": 1,
				"no_copy": 1,
			},
		],
		"POS Invoice": [
			{
				"fieldname": "vunapos_tab",
				"label": "VunaPOS",
				"fieldtype": "Tab Break",
				"insert_after": "more_info_tab",
			},
			{
				"fieldname": "vunapos_transaction_section",
				"label": "VunaPOS Transaction",
				"fieldtype": "Section Break",
				"insert_after": "vunapos_tab",
			},
			{
				"fieldname": "vunapos_invoice",
				"label": "VunaPOS Invoice",
				"fieldtype": "Check",
				"insert_after": "vunapos_transaction_section",
				"hidden": 1,
				"allow_on_submit": 1,
			},
			{
				"fieldname": "vunapos_held",
				"label": "VunaPOS Held",
				"fieldtype": "Check",
				"insert_after": "vunapos_invoice",
				"hidden": 1,
				"allow_on_submit": 1,
			},
			{
				"fieldname": "vunapos_credit_sale",
				"label": "VunaPOS Credit Sale",
				"fieldtype": "Check",
				"insert_after": "vunapos_held",
				"read_only": 1,
				"allow_on_submit": 1,
				"no_copy": 1,
			},
			{
				"fieldname": "vunapos_idempotency_key",
				"label": "VunaPOS Idempotency Key",
				"fieldtype": "Data",
				"insert_after": "vunapos_credit_sale",
				"hidden": 1,
				"allow_on_submit": 1,
				"no_copy": 1,
				"unique": 1,
				"search_index": 1,
			},
			{
				"fieldname": "vunapos_opening_entry",
				"label": "VunaPOS Opening Entry",
				"fieldtype": "Link",
				"options": "POS Opening Entry",
				"insert_after": "vunapos_idempotency_key",
				"read_only": 1,
				"allow_on_submit": 1,
				"no_copy": 1,
			},
			{
				"fieldname": "vunapos_session_cashier",
				"label": "VunaPOS Session Cashier",
				"fieldtype": "Link",
				"options": "User",
				"insert_after": "vunapos_opening_entry",
				"read_only": 1,
				"allow_on_submit": 1,
				"no_copy": 1,
			},
			{
				"fieldname": "vunapos_session_verified_at",
				"label": "VunaPOS Session Verified At",
				"fieldtype": "Datetime",
				"insert_after": "vunapos_session_cashier",
				"read_only": 1,
				"allow_on_submit": 1,
				"no_copy": 1,
			},
			{
				"fieldname": "vunapos_closing_entry",
				"label": "VunaPOS Closing Entry",
				"fieldtype": "Link",
				"options": "POS Closing Entry",
				"insert_after": "vunapos_session_verified_at",
				"read_only": 1,
				"allow_on_submit": 1,
				"no_copy": 1,
			},
		],
		"Payment Entry": [
			{
				"fieldname": "vunapos_payment_section",
				"label": "VunaPOS",
				"fieldtype": "Section Break",
				"insert_after": "section_break_12",
				"collapsible": 1,
			},
			{
				"fieldname": "vunapos_payment",
				"label": "VunaPOS Payment",
				"fieldtype": "Check",
				"insert_after": "vunapos_payment_section",
				"hidden": 1,
				"allow_on_submit": 1,
			},
			{
				"fieldname": "vunapos_idempotency_key",
				"label": "VunaPOS Idempotency Key",
				"fieldtype": "Data",
				"insert_after": "vunapos_payment",
				"hidden": 1,
				"unique": 1,
				"no_copy": 1,
				"allow_on_submit": 1,
			},
			{
				"fieldname": "vunapos_opening_entry",
				"label": "VunaPOS Opening Entry",
				"fieldtype": "Link",
				"options": "POS Opening Entry",
				"insert_after": "vunapos_idempotency_key",
				"read_only": 1,
				"no_copy": 1,
				"allow_on_submit": 1,
			},
			{
				"fieldname": "vunapos_session_cashier",
				"label": "VunaPOS Session Cashier",
				"fieldtype": "Link",
				"options": "User",
				"insert_after": "vunapos_opening_entry",
				"read_only": 1,
				"no_copy": 1,
				"allow_on_submit": 1,
			},
			{
				"fieldname": "vunapos_closing_entry",
				"label": "VunaPOS Closing Entry",
				"fieldtype": "Link",
				"options": "POS Closing Entry",
				"insert_after": "vunapos_session_cashier",
				"read_only": 1,
				"no_copy": 1,
				"allow_on_submit": 1,
			},
			{
				"fieldname": "vunapos_receipt_type",
				"label": "VunaPOS Receipt Type",
				"fieldtype": "Select",
				"options": "Outstanding Invoice Payment\nCustomer Advance\nSales Order Advance\nCheckout Payment",
				"insert_after": "vunapos_closing_entry",
				"read_only": 1,
				"allow_on_submit": 1,
			},
			{
				"fieldname": "vunapos_reconciled_opening_entry",
				"label": "VunaPOS Reconciled Opening Entry",
				"fieldtype": "Link",
				"options": "POS Opening Entry",
				"insert_after": "vunapos_receipt_type",
				"read_only": 1,
				"allow_on_submit": 1,
			},
			{
				"fieldname": "vunapos_reconciled_amount",
				"label": "VunaPOS Reconciled Amount",
				"fieldtype": "Currency",
				"insert_after": "vunapos_reconciled_opening_entry",
				"read_only": 1,
				"allow_on_submit": 1,
			},
		],
	}
	for invoice_doctype in ("Sales Invoice", "POS Invoice"):
		custom_fields[invoice_doctype].extend(_restaurant_invoice_fields())
	custom_fields["Sales Order"].extend(_restaurant_order_fields())
	custom_fields["Sales Order"].append(
		{
			"fieldname": "vunapos_restaurant_session",
			"label": "Restaurant Session",
			"fieldtype": "Link",
			"options": "Restaurant Session",
			"read_only": 1,
			"no_copy": 1,
			"insert_after": "vunapos_restaurant",
			"search_index": 1,
		}
	)
	custom_fields["Sales Order Item"] = _restaurant_order_item_fields()
	custom_fields["Item"] = [
		{"fieldname": "vunapos_restaurant_tab", "fieldtype": "Tab Break", "label": "Restaurant"},
		{
			"fieldname": "vunapos_restaurant_options_override",
			"fieldtype": "Check",
			"label": "Override Template Restaurant Options",
			"default": "0",
			"depends_on": "eval:doc.variant_of",
			"insert_after": "vunapos_restaurant_tab",
			"description": "Use only this variant's settings, even if both tables below are empty.",
		},
		{
			"fieldname": "vunapos_restaurant_modifiers",
			"fieldtype": "Table",
			"label": "Modifier Groups",
			"options": "Restaurant Item Modifier",
			"insert_after": "vunapos_restaurant_options_override",
			"description": "Reusable preparation choices, such as sugar preference or milk choice. Variants inherit template settings unless configured here or overridden.",
		},
		{
			"fieldname": "vunapos_restaurant_addons_section",
			"fieldtype": "Section Break",
			"label": "Add-ons",
			"insert_after": "vunapos_restaurant_modifiers",
		},
		{
			"fieldname": "vunapos_restaurant_addons",
			"fieldtype": "Table",
			"label": "Optional Add-ons",
			"options": "Restaurant Item Addon",
			"insert_after": "vunapos_restaurant_addons_section",
			"description": "Extras linked to ERPNext Items, priced using the transaction's selling price list. These choices are optional and apply per main selling unit.",
		},
	]
	from vunapos.services.restaurant_sound_settings import sound_custom_fields

	custom_fields["POS Settings"].extend(sound_custom_fields())
	custom_fields["POS Settings"].extend(
		[
			{
				"fieldname": "vunapos_branding_section",
				"label": "Branding",
				"fieldtype": "Section Break",
				"insert_after": "vunapos_ready_sound_volume",
				"description": "Shown in the apps screen, Desk sidebar, app switcher and inside the POS (retail and restaurant). Leave blank to use the defaults.",
			},
			{
				"fieldname": "vunapos_app_title",
				"label": "App Title",
				"fieldtype": "Data",
				"length": 80,
				"reqd": 0,
				"permlevel": 0,
				"insert_after": "vunapos_branding_section",
				"description": "Leave blank to use the original app title.",
			},
			{
				"fieldname": "vunapos_branding_column",
				"fieldtype": "Column Break",
				"insert_after": "vunapos_app_title",
			},
			{
				"fieldname": "vunapos_app_logo",
				"label": "App Logo",
				"fieldtype": "Attach Image",
				"reqd": 0,
				"permlevel": 0,
				"make_attachment_public": 1,
				"insert_after": "vunapos_branding_column",
				"description": (
					"Upload a public PNG, JPEG or WebP (max 2 MiB, 2048 x 2048 px). "
					"Square 256 x 256 recommended. Anyone with the URL can view it. "
					"Leave blank to restore the original logo. External links are not allowed."
				),
			},
			{
				"fieldname": "vunapos_app_favicon",
				"label": "Favicon",
				"fieldtype": "Attach Image",
				"reqd": 0,
				"permlevel": 0,
				"make_attachment_public": 1,
				"insert_after": "vunapos_app_logo",
				"description": (
					"Optional browser tab icon for the POS. Square PNG, JPEG or WebP (max 2 MiB); "
					"64 x 64 px or larger recommended. Leave blank to use the App Logo, or the default icon."
				),
			},
		]
	)
	custom_fields["POS Profile"].extend(sound_custom_fields(profile=True))
	custom_fields["POS Profile"].extend(cash_drop_fields())
	for definitions in custom_fields.values():
		for field in definitions:
			field["module"] = "VunaPOS"
	return custom_fields


def transport_return_fields():
	"""Optional integration provenance; no transport dependency on other sites."""
	fields = []
	for name, label, kind, options in (
		("profile", "POS Profile", "Link", "POS Profile"),
		("source_type", "POS Source Type", "Select", "Sales Invoice\nStock Entry"),
		("source", "POS Source", "Dynamic Link", "vunapos_return_source_type"),
		("key", "POS Request Key", "Data", None),
		("fingerprint", "POS Request Fingerprint", "Data", None),
	):
		field = {
			"fieldname": "vunapos_return_" + name,
			"label": label,
			"fieldtype": kind,
			"hidden": 1,
			"read_only": 1,
			"no_copy": 1,
			"module": "VunaPOS",
		}
		if options:
			field["options"] = options
		if name == "key":
			field["unique"] = 1
		fields.append(field)
	return fields


def cash_drop_fields():
	fields = []
	previous = "vunapos_allow_stock_entry_creation"
	for name, label, fieldtype, options in (
		("cash_drop_section", "Cash drops", "Section Break", None),
		("enable_cash_drops", "Enable cash drops", "Check", None),
		("drop_cash_mode", "Drawer payment mode", "Link", "Mode of Payment"),
		("drop_safe", "Branch safe account", "Link", "Account"),
		("drop_bank", "Bank deposit account", "Link", "Account"),
		("drop_manager_pin", "Require manager PIN for handover", "Check", None),
	):
		field = {
			"fieldname": "vunapos_" + name,
			"fieldtype": fieldtype,
			"label": label,
			"insert_after": previous,
		}
		if options:
			field["options"] = options
		if name not in ("cash_drop_section", "enable_cash_drops"):
			field["depends_on"] = "eval:doc.vunapos_enable_cash_drops"
			if options:
				field["mandatory_depends_on"] = field["depends_on"]
		fields.append(field)
		previous = field["fieldname"]
	return fields


def _restaurant_order_fields():
	"""A restaurant order is a Sales Order carrying these fields (see restaurant_order_service).

	All are no_copy, so duplicating or amending one in Desk makes a plain Sales
	Order rather than a second open order on the same table.
	"""

	def field(fieldname, label, fieldtype, insert_after, **values):
		return {
			"fieldname": fieldname,
			"label": label,
			"fieldtype": fieldtype,
			"insert_after": insert_after,
			"read_only": 1,
			"allow_on_submit": 1,
			"no_copy": 1,
			**values,
		}

	return [
		{
			"fieldname": "vunapos_restaurant_order_section",
			"label": "Restaurant Order",
			"fieldtype": "Section Break",
			"insert_after": "vunapos_session_verified_at",
			"depends_on": "eval:doc.vunapos_restaurant",
		},
		field(
			"vunapos_restaurant",
			"Restaurant",
			"Link",
			"vunapos_restaurant_order_section",
			options="Restaurant",
			allow_on_submit=0,
			search_index=1,
		),
		field(
			"vunapos_branch",
			"Branch",
			"Link",
			"vunapos_restaurant",
			options="Branch",
			allow_on_submit=0,
			search_index=1,
		),
		field(
			"vunapos_service_type",
			"Service Type",
			"Link",
			"vunapos_restaurant",
			options="Restaurant Service Type",
		),
		field(
			"vunapos_restaurant_table",
			"Table",
			"Link",
			"vunapos_service_type",
			options="Restaurant Table",
			search_index=1,
		),
		field("vunapos_pax", "Guests", "Int", "vunapos_restaurant_table", read_only=0),
		field("vunapos_waiter", "Waiter", "Link", "vunapos_pax", options="User"),
		field("vunapos_opened_at", "Opened At", "Datetime", "vunapos_waiter"),
		{
			"fieldname": "vunapos_restaurant_order_column_break",
			"fieldtype": "Column Break",
			"insert_after": "vunapos_opened_at",
		},
		field(
			"vunapos_order_note",
			"Order Note",
			"Small Text",
			"vunapos_restaurant_order_column_break",
			read_only=0,
		),
		field("vunapos_billing_doctype", "Billed On", "Link", "vunapos_order_note", options="DocType"),
		field(
			"vunapos_billing_invoice",
			"Billing Invoice",
			"Dynamic Link",
			"vunapos_billing_doctype",
			options="vunapos_billing_doctype",
		),
		field("vunapos_billed_by", "Billed By", "Link", "vunapos_billing_invoice", options="User"),
		field("vunapos_billed_at", "Billed At", "Datetime", "vunapos_billed_by"),
		field("vunapos_cancel_reason", "Cancel Reason", "Small Text", "vunapos_billed_at"),
		field("vunapos_cancel_approved_by", "Cancel Approved By", "Data", "vunapos_cancel_reason"),
		field("vunapos_cancelled_by", "Cancelled By", "Link", "vunapos_cancel_approved_by", options="User"),
		field("vunapos_cancelled_at", "Cancelled At", "Datetime", "vunapos_cancelled_by"),
	]


def _restaurant_order_item_fields():
	"""Restaurant order lines. `vunapos_item_note` has the same name as on invoice lines."""
	return [
		{
			"fieldname": "vunapos_kitchen_station",
			"label": "Kitchen Station",
			"fieldtype": "Link",
			"options": "Kitchen Station",
			"read_only": 1,
			"insert_after": "vunapos_parent_line_id",
		},
		{
			"fieldname": "vunapos_temporary_kitchen_routing",
			"label": "Temporary Kitchen Routing",
			"fieldtype": "Check",
			"read_only": 1,
			"insert_after": "vunapos_kitchen_station",
		},
		{
			"fieldname": "vunapos_modifiers",
			"label": "Modifier Selections",
			"fieldtype": "Long Text",
			"read_only": 1,
			"no_copy": 1,
			"insert_after": "vunapos_item_note",
		},
		{
			"fieldname": "vunapos_parent_line_id",
			"label": "Add-on Parent Line",
			"fieldtype": "Data",
			"read_only": 1,
			"no_copy": 1,
			"insert_after": "vunapos_modifiers",
		},
		{
			"fieldname": "vunapos_line_id",
			"label": "Line ID",
			"fieldtype": "Data",
			"insert_after": "item_name",
			"read_only": 1,
			"allow_on_submit": 1,
			"no_copy": 1,
		},
		{
			"fieldname": "vunapos_item_note",
			"label": "Item Note",
			"fieldtype": "Small Text",
			"insert_after": "vunapos_line_id",
			"allow_on_submit": 1,
		},
		{
			"fieldname": "vunapos_added_by",
			"label": "Added By",
			"fieldtype": "Link",
			"options": "User",
			"insert_after": "vunapos_item_note",
			"read_only": 1,
			"allow_on_submit": 1,
			"no_copy": 1,
		},
		{
			"fieldname": "vunapos_added_at",
			"label": "Added At",
			"fieldtype": "Datetime",
			"insert_after": "vunapos_added_by",
			"read_only": 1,
			"allow_on_submit": 1,
			"no_copy": 1,
		},
	]


def _restaurant_invoice_fields():
	"""Restaurant context stamped on the invoice that bills a restaurant order.

	The order itself is linked through the invoice lines (`sales_order`/`so_detail`).
	"""
	return [
		{
			"fieldname": "vunapos_cashier_sales_person",
			"label": "Cashier Sales Person",
			"fieldtype": "Link",
			"options": "Sales Person",
			"insert_after": "vunapos_session_cashier",
			"read_only": 1,
			"no_copy": 1,
			"depends_on": "eval:doc.vunapos_restaurant_session",
		},
		{
			"fieldname": "vunapos_restaurant",
			"label": "Restaurant",
			"fieldtype": "Link",
			"options": "Restaurant",
			"insert_after": "vunapos_restaurant_section",
			"read_only": 1,
			"no_copy": 1,
			"search_index": 1,
		},
		{
			"fieldname": "vunapos_branch",
			"label": "Branch",
			"fieldtype": "Link",
			"options": "Branch",
			"insert_after": "vunapos_restaurant",
			"read_only": 1,
			"no_copy": 1,
			"search_index": 1,
		},
		{
			"fieldname": "vunapos_restaurant_session",
			"label": "Restaurant Session",
			"fieldtype": "Link",
			"options": "Restaurant Session",
			"insert_after": "vunapos_restaurant_section",
			"read_only": 1,
			"no_copy": 1,
		},
		{
			"fieldname": "vunapos_restaurant_section",
			"label": "Restaurant",
			"fieldtype": "Section Break",
			"insert_after": "vunapos_closing_entry",
			"collapsible": 1,
		},
		{
			"fieldname": "vunapos_service_type",
			"label": "Restaurant Service Type",
			"fieldtype": "Link",
			"options": "Restaurant Service Type",
			"insert_after": "vunapos_restaurant_section",
			"read_only": 1,
			"allow_on_submit": 1,
			"no_copy": 1,
		},
		{
			"fieldname": "vunapos_restaurant_table",
			"label": "Restaurant Table",
			"fieldtype": "Link",
			"options": "Restaurant Table",
			"insert_after": "vunapos_service_type",
			"read_only": 1,
			"allow_on_submit": 1,
			"no_copy": 1,
		},
	]


DEFAULT_SERVICE_TYPES = (
	{"service_type_name": "Dine In", "requires_table": 1, "display_order": 1},
	{"service_type_name": "Takeaway", "requires_table": 0, "display_order": 2},
	{"service_type_name": "Delivery", "requires_table": 0, "display_order": 3},
)


def ensure_default_service_types():
	if not frappe.db.table_exists("Restaurant Service Type") or frappe.db.count("Restaurant Service Type"):
		return
	for values in DEFAULT_SERVICE_TYPES:
		frappe.get_doc({"doctype": "Restaurant Service Type", "enabled": 1, **values}).insert(
			ignore_permissions=True
		)


def ensure_sales_invoice_stock_reservation_option():
	legacy_setter = frappe.db.get_value(
		"Property Setter",
		{
			"name": "Stock Reservation Entry-main-options",
			"doc_type": "Stock Reservation Entry",
			"field_name": ["is", "not set"],
			"property": "options",
			"module": "VunaPOS",
		},
		"name",
	)
	if legacy_setter:
		frappe.delete_doc("Property Setter", legacy_setter, ignore_permissions=True)
		frappe.clear_cache(doctype="Stock Reservation Entry")

	field = frappe.get_meta("Stock Reservation Entry").get_field("voucher_type")
	options = [option.strip() for option in (field.options or "").splitlines() if option.strip()]
	if "Sales Invoice" in options:
		return

	options.append("Sales Invoice")
	frappe.make_property_setter(
		{
			"doctype": "Stock Reservation Entry",
			"doctype_or_field": "DocField",
			"fieldname": "voucher_type",
			"property": "options",
			"property_type": "Text",
			"value": "\n" + "\n".join(options),
		},
		ignore_validate=True,
		is_system_generated=False,
		module="VunaPOS",
	)
	frappe.clear_cache(doctype="Stock Reservation Entry")


def before_tests():
	frappe.clear_cache()
	# complete setup if missing
	from frappe.desk.page.setup_wizard.setup_wizard import setup_complete

	year = now_datetime().year
	if not frappe.get_list("Company"):
		setup_complete(
			{
				"currency": "KES",
				"full_name": "Test User",
				"company_name": "Vuna Technologies Limited",
				"timezone": "Africa/Nairobi",
				"company_abbr": "NL",
				"industry": "Software",
				"country": "Kenya",
				"fy_start_date": f"{year}-01-01",
				"fy_end_date": f"{year}-12-31",
				"language": "english",
				"company_tagline": "Testing",
				"email": "test@vuna.co.ke",
				"password": "test",
				"chart_of_accounts": "Standard",
			}
		)

	enable_all_roles_and_domains()
	ensure_vunapos_custom_fields()
	# Manually commit to save setup progress in case of timeout
	frappe.db.commit()  # nosemgrep
