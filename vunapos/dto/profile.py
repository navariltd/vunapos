import frappe
from erpnext.accounts.utils import get_currency_precision
from frappe.utils import cint

from vunapos.dto.customer import customer_to_dict
from vunapos.services.checkout_field_service import get_global_checkout_fields, shipping_address_requirements
from vunapos.services.checkout_queue_service import get_queue_limits
from vunapos.services.customer_group_service import profile_customer_groups
from vunapos.services.item_group_service import retail_item_groups
from vunapos.services.payment_settings import require_bank_payment_reference
from vunapos.services.phone_search import profile_isd
from vunapos.services.pin_settings import get_salesperson_pin_session_minutes
from vunapos.services.price_list_service import get_permitted_price_lists
from vunapos.services.restaurant_service import (
	get_profile_restaurant,
	kiosk_idle_seconds,
	kiosk_payment_timing,
)
from vunapos.services.restaurant_sound_settings import get_sound_settings
from vunapos.services.service_type_service import get_profile_service_types
from vunapos.services.transport_return_service import profile_capabilities as return_request_capabilities
from vunapos.services.workflow_service import get_pos_workflow_metadata


def _restaurant_settings(profile):
	restaurant = get_profile_restaurant(profile)
	return {
		"restaurant": restaurant.name if restaurant else None,
		"restaurant_name": restaurant.restaurant_name if restaurant else None,
		"branch": profile.get("vunapos_branch") if restaurant else None,
		"service_types": get_profile_service_types(profile),
		"allow_multiple_orders_per_table": bool(
			cint(restaurant and restaurant.allow_multiple_orders_per_table)
		),
		"require_manager_pin_order_cancel": bool(
			cint(profile.get("vunapos_require_manager_pin_order_cancel"))
		),
		"complete_preparation_on_billing": bool(cint(profile.get("vunapos_complete_preparation_on_billing"))),
		"checkout_payment_entries": bool(cint(profile.get("vunapos_checkout_payment_entries"))),
		"kiosk_mode": bool(cint(profile.get("vunapos_kiosk_mode"))),
		"kiosk_payment_timing": kiosk_payment_timing(profile),
		"kiosk_idle_seconds": kiosk_idle_seconds(profile),
		"sound_settings": get_sound_settings(profile),
	}


def navigation_access(invoice_mode, pos_mode):
	"""Coarse UI capabilities only. Each API still checks the actual document."""
	kitchen = False
	if pos_mode == "Restaurant":
		station = frappe.has_permission("Kitchen Station", "read")
		ticket = frappe.has_permission("Kitchen Order Ticket", "read")
		kitchen = bool(station and ticket)
	customer = frappe.has_permission("Customer", "read")
	invoice = frappe.has_permission(invoice_mode, "read")
	order = frappe.has_permission("Sales Order", "read")
	payment = frappe.has_permission("Payment Entry", "read")
	create = frappe.has_permission("Payment Entry", "create")
	submit = frappe.has_permission("Payment Entry", "submit")
	account = frappe.has_permission("Account", "read")
	write = frappe.has_permission("Payment Entry", "write")
	return {
		"kitchen": kitchen,
		"customers": bool(customer),
		"sales": bool(invoice or order),
		"receive": bool(customer and create and submit),
		"history": bool(payment),
		"reconcile": bool(customer and invoice and payment and write and account),
	}


def profile_to_dict(profile, invoice_mode):
	def enabled(fieldname):
		value = profile.get(fieldname)
		return True if value is None else bool(cint(value))

	def default_customer():
		if not profile.customer:
			return None
		customer = frappe.get_cached_doc("Customer", profile.customer)
		return customer_to_dict(customer)

	def payment_mode(row):
		account = frappe.db.get_value(
			"Mode of Payment Account",
			{"parent": row.mode_of_payment, "company": profile.company},
			"default_account",
		)
		return {
			"mode_of_payment": row.mode_of_payment,
			"default": row.get("default"),
			"type": frappe.get_cached_value("Mode of Payment", row.mode_of_payment, "type"),
			"account": account,
			"payment_gateway": row.get("payment_gateway"),
			"requires_reference": bool(
				account and frappe.get_cached_value("Account", account, "account_type") == "Bank"
			),
		}

	allow_credit_sales = bool(profile.get("vunapos_allow_credit_sales"))
	default_sale_type = profile.get("vunapos_default_sale_type") or "Cash Sale"
	if not allow_credit_sales or default_sale_type != "Credit Sale":
		default_sale_type = "Cash Sale"
	queue = get_queue_limits(profile)
	pin_users = [
		{
			"sales_person": row.sales_person,
			"display_name": row.get("display_name") or row.sales_person,
			"role": row.get("role") or "Salesperson",
		}
		for row in profile.get("vunapos_pin_users", [])
		if row.get("enabled")
	]
	default_order_type = profile.get("vunapos_default_order_type") or "Sales Invoice"
	if default_order_type not in ("Sales Invoice", "Sales Order"):
		default_order_type = "Sales Invoice"
	pos_mode = profile.get("vunapos_pos_mode") or "Retail"
	if pos_mode not in ("Retail", "Restaurant"):
		pos_mode = "Retail"

	return {
		"name": profile.name,
		"company": profile.company,
		"warehouse": profile.warehouse,
		"price_list": profile.selling_price_list,
		"allow_price_list_switching": bool(profile.get("vunapos_allow_price_list_switching")),
		"allowed_price_lists": get_permitted_price_lists(profile),
		"currency": profile.currency,
		"currency_precision": get_currency_precision(),
		"disable_rounded_total": bool(profile.get("disable_rounded_total")),
		"smallest_currency_fraction_value": frappe.get_cached_value(
			"Currency", profile.currency, "smallest_currency_fraction_value"
		),
		"rounding_method": frappe.get_system_settings("rounding_method") or "Banker's Rounding (legacy)",
		"allow_partial_payment": bool(profile.get("allow_partial_payment")),
		"require_bank_payment_reference": require_bank_payment_reference()
		or bool(invoice_mode == "Sales Invoice" and profile.get("vunapos_checkout_payment_entries")),
		"allow_credit_sales": allow_credit_sales,
		"lock_sale_type": bool(allow_credit_sales and profile.get("vunapos_lock_sale_type")),
		"auto_allocate_payment_balance": bool(profile.get("vunapos_auto_allocate_payment_balance")),
		"new_item_position": profile.get("vunapos_new_item_position") or "Top",
		"ask_walkin_kra_pin": bool(profile.get("vunapos_ask_walkin_kra_pin")),
		"default_sale_type": default_sale_type,
		"allow_rate_change": bool(profile.get("allow_rate_change")),
		"allow_discount_change": bool(profile.get("allow_discount_change")),
		"hide_images": bool(profile.get("hide_images")),
		"hide_unavailable_items": bool(profile.get("hide_unavailable_items")),
		"automatically_add_filtered_item_to_cart": bool(profile.get("auto_add_item_to_cart")),
		"ignore_pricing_rule": bool(profile.get("ignore_pricing_rule")),
		"item_prices_include_tax": bool(profile.get("vunapos_item_prices_include_tax")),
		"default_order_type": default_order_type,
		"pos_mode": pos_mode,
		"navigation_access": navigation_access(invoice_mode, pos_mode),
		"allow_service_items": bool(profile.get("vunapos_allow_service_items")),
		"allow_delivery_charges": bool(profile.get("vunapos_allow_delivery_charges")),
		"allow_delivery_charge_change": bool(profile.get("vunapos_allow_delivery_charge_change")),
		"delivery_charge_item": profile.get("vunapos_delivery_charge_item"),
		"allow_order_type_change": enabled("vunapos_allow_order_type_change"),
		"allow_customer_management": enabled("vunapos_allow_customer_management"),
		"allow_customer_creation": enabled("vunapos_allow_customer_creation"),
		# None shows every customer; otherwise the till's search keeps to these groups.
		"customer_groups": profile_customer_groups(profile),
		"item_groups": retail_item_groups(profile),
		# Lets customer search read 0790 001 011 and +254 790 001 011 as the same number.
		"phone_isd": profile_isd(profile),
		"enable_home_customer_selection": bool(profile.get("vunapos_enable_home_customer_selection")),
		"allow_customer_payments": enabled("vunapos_allow_customer_payments"),
		"allow_sales_order_payments": enabled("vunapos_allow_customer_payments")
		and enabled("vunapos_allow_sales_order_payments"),
		"allow_payment_reconciliation": enabled("vunapos_allow_customer_payments")
		and enabled("vunapos_allow_payment_reconciliation"),
		"allow_payment_history": enabled("vunapos_allow_customer_payments")
		and enabled("vunapos_allow_payment_history"),
		"allow_returns": enabled("vunapos_allow_returns"),
		"return_requests": return_request_capabilities(profile),
		"enable_salesperson_pin": bool(profile.get("vunapos_enable_salesperson_pin")),
		"require_manager_pin_item_removal": bool(profile.get("vunapos_require_manager_pin_item_removal")),
		"pin_max_attempts": max(cint(profile.get("vunapos_pin_max_attempts")) or 5, 1),
		"pin_lockout_minutes": max(cint(profile.get("vunapos_pin_lockout_minutes")) or 5, 1),
		"salesperson_pin_session_minutes": get_salesperson_pin_session_minutes(),
		"require_pin_before_every_sale": bool(profile.get("vunapos_require_pin_before_every_sale")),
		"pin_users": pin_users,
		"default_customer": default_customer(),
		"taxes_and_charges": profile.get("taxes_and_charges"),
		"modes_of_payment": [
			payment_mode(row)
			for row in sorted(
				profile.get("payments", []),
				key=lambda row: (
					not bool(cint(row.get("default"))),
					str(row.get("mode_of_payment") or "").casefold(),
				),
			)
		],
		"print_format": profile.get("print_format"),
		"retail_receipt_printer": (profile.get("vunapos_retail_receipt_printer") or "").strip(),
		"invoice_mode": invoice_mode,
		"background_submission": queue,
		"checkout_fields": get_global_checkout_fields(profile),
		"show_shipping_address": profile.get("vunapos_show_shipping_address") is None
		or bool(cint(profile.get("vunapos_show_shipping_address"))),
		"shipping_address_required": shipping_address_requirements(profile),
		"workflow": get_pos_workflow_metadata(profile),
		"restaurant": _restaurant_settings(profile) if pos_mode == "Restaurant" else None,
	}
