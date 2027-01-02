import type { CachedRestaurantSettings } from "../../lib/types";

export type ModeOfPaymentDTO = {
	mode_of_payment: string;
	default?: number | boolean;
	account?: string;
	type?: "Cash" | "Bank" | "General" | "Phone" | string;
	payment_gateway?: string | null;
	requires_reference?: boolean;
};

export type CheckoutFieldValues = Record<string, string | number | boolean | null>;

export type CheckoutFieldDefinition = {
	doctype: "Sales Invoice" | "POS Invoice" | "Sales Order";
	fieldname: string;
	label: string;
	fieldtype: string;
	options?: string | null;
	required?: boolean;
	placeholder?: string | null;
	help_text?: string | null;
	order?: number;
};

export type C2BGatewayPaymentDTO = {
	name: string;
	transaction_id: string;
	transaction_date?: string | null;
	amount: number;
	currency?: string | null;
	party_phone?: string | null;
	party_name?: string | null;
	bill_reference?: string | null;
	payment_gateway?: string | null;
	status?: string | null;
	customer?: string | null;
};

export type POSProfileOptionDTO = {
	name: string;
	is_default?: boolean;
	company?: string;
	warehouse?: string;
	currency?: string;
	modes_of_payment?: ModeOfPaymentDTO[];
};

export type CustomerDTO = {
	customer: string;
	customer_name: string;
	mobile_no?: string | null;
	email_id?: string | null;
	customer_group?: string | null;
	default_price_list?: string | null;
	is_walkin?: boolean | number;
	tax_id?: string | null;
};

export type CustomerCreateOptionsDTO = {
	customer_types: string[];
	default_customer_type: string;
	countries: Array<{ country: string; code: string; isd: string }>;
	default_country?: string | null;
	customer_group?: string | null;
	territory?: string | null;
};

export type CustomerMatchesDTO = {
	mobile_no?: string | null;
	mobile_error?: string | null;
	mobile_matches: CustomerDTO[];
	// The number is also on customers outside this till's Customer Groups.
	mobile_elsewhere?: boolean;
	similar: CustomerDTO[];
};

export type CustomerContactPhoneDTO = {
	customer: string;
	mobile_no?: string | null;
	source?: "Customer" | "Contact" | null;
};

export type AddressFormDTO = {
	fields: Array<{type: string; name: string; label: string; required?: boolean; options?: string; readonly?: boolean}>;
	values: Record<string, string>;
};
export type CustomerAddressDTO = {
	form?: AddressFormDTO;
	modified?: string;
	can_edit?: boolean;
	name: string;
	customer: string;
	address_title?: string | null;
	address_type?: string | null;
	address_line1?: string | null;
	address_line2?: string | null;
	city?: string | null;
	state?: string | null;
	country?: string | null;
	pincode?: string | null;
	phone?: string | null;
	email_id?: string | null;
	is_primary_address?: boolean | number;
	is_shipping_address?: boolean | number;
	is_default?: boolean;
	formatted_address?: string;
};

export type CustomerLoyaltyDTO = {
	customer: string;
	enrolled: boolean;
	program?: string | null;
	tier?: string | null;
	points: number;
	conversion_factor: number;
	redemption_value: number;
	currency?: string;
};

export type CustomerDirectoryRowDTO = CustomerDTO & {
	customer_type?: string | null;
	customer_group?: string | null;
	territory?: string | null;
	currency?: string | null;
	outstanding_balance?: number | null;
	invoice_count?: number | null;
	last_purchase_date?: string | null;
	loyalty_points?: number | null;
	modified?: string;
};

export type CustomerDirectoryDTO = {
	customers: CustomerDirectoryRowDTO[];
	total_count: number;
	start: number;
	limit: number;
	as_of: string;
	financials_visible: boolean;
	loyalty_visible: boolean;
	customer_groups: string[];
	territories: string[];
};

export type CustomerDetailsDTO = {
	new_address_form?: AddressFormDTO;
	addresses?: CustomerAddressDTO[];
	can_add_address?: boolean;
	default_country?: string;
	address_types?: string[];
	customer: CustomerDirectoryRowDTO & { tax_id?: string | null };
	balance: number;
	loyalty: null | { program?: string | null; points: number; tier?: string | null; conversion_factor?: number };
	invoices: Array<{
		name: string; doctype: string; posting_date: string; due_date?: string | null; currency?: string;
		grand_total: number; paid_amount: number; outstanding_amount: number;
		status: "Paid" | "Partly Paid" | "Unpaid" | "Overdue" | "Credit Note";
		is_return: boolean; return_against?: string | null;
	}>;
	payments: Array<{
		name: string; posting_date: string; mode_of_payment?: string | null; paid_amount: number;
		received_amount: number; unallocated_amount: number; reference_no?: string | null; remarks?: string | null;
	}>;
	contact?: Record<string, string | null> | null;
	as_of: string;
};

export type POSSessionDTO = {
	cashier_full_name?: string | null;
	has_opening_entry: boolean;
	opening_entry: string | null;
	opened_at?: string | null;
	verified_at?: string | null;
	cashier?: string;
	pos_profile?: string;
	ready: boolean;
	status?: "OPEN" | "OPENING_REQUIRED" | "CLOSING" | "CLOSING_FAILED";
	closing_entry?: string | null;
};

export type POSClosingPaymentDTO = {
	mode_of_payment: string;
	opening_amount: number;
	expected_amount: number;
	closing_amount: number;
	difference: number;
};

export type POSClosingPreviewDTO = {
	can_close?: boolean;
	checkout_blockers?: { name: string; doctype: string; status: string; error?: string; checkout?: string | null }[];
	checkout_blockers_more?: boolean;
	checkout_blockers_restricted?: boolean;
	cashier_full_name?: string | null;
	cash_drop_controls?: { mode: string; safe: string; bank: string; requires_pin: boolean; can_bank: boolean } | null;
	cash_drops?: {name: string; amount: number; mode_of_payment: string; status: string}[];
	name?: string;
	status?: string;
	opening_entry: string;
	pos_profile: string;
	cashier: string;
	period_start_date: string;
	period_end_date: string;
	invoice_count: number;
	invoices: {
		name: string;
		doctype: string;
		posting_date: string;
		posting_time?: string;
		customer?: string;
		grand_total: number;
		is_return: boolean;
	}[];
	net_total: number;
	total_taxes_and_charges: number;
	grand_total: number;
	total_quantity: number;
	payment_activity?: {
		sales_collected: number;
		outstanding_invoice_payments: number;
		customer_advances: number;
		reconciled_existing_credits: number;
		cash_received: number;
		credit_sales: number;
		credit_outstanding: number;
	};
	payments: POSClosingPaymentDTO[];
	session?: POSSessionDTO;
};


export type BootstrapData = {
	can_manage_restaurant?: boolean;
	user?: unknown;
	current_user?: string;
	pos_profile?: string;
	company?: string;
	warehouse?: string;
	price_list?: string;
	allow_price_list_switching?: boolean;
	allowed_price_lists?: Array<{ name: string; currency?: string }>;
	currency?: string;
	currency_precision?: number;
	disable_rounded_total?: boolean;
	smallest_currency_fraction_value?: number | null;
	rounding_method?: string;
	allow_partial_payment?: boolean;
	require_bank_payment_reference?: boolean;
	allow_credit_sales?: boolean;
  lock_sale_type?: boolean;
	auto_allocate_payment_balance?: boolean;
	new_item_position?: "Top" | "Bottom";
	ask_walkin_kra_pin?: boolean;
	default_sale_type?: "Cash Sale" | "Credit Sale";
	allow_rate_change?: boolean;
	allow_discount_change?: boolean;
	hide_images?: boolean;
	hide_unavailable_items?: boolean;
	automatically_add_filtered_item_to_cart?: boolean;
	ignore_pricing_rule?: boolean;
	item_prices_include_tax?: boolean;
	default_order_type?: "Sales Invoice" | "Sales Order";
	pos_mode?: "Retail" | "Restaurant";
	allow_service_items?: boolean;
	allow_delivery_charges?: boolean;
	allow_delivery_charge_change?: boolean;
	delivery_charge_item?: string | null;
	allow_order_type_change?: boolean;
	navigation_access?: { kitchen?: boolean; sales: boolean; customers: boolean; receive: boolean; history: boolean; reconcile: boolean };
	allow_customer_management?: boolean;
	allow_customer_creation?: boolean;
	allow_customer_payments?: boolean;
	allow_sales_order_payments?: boolean;
	allow_payment_reconciliation?: boolean;
	allow_payment_history?: boolean;
	allow_returns?: boolean;
	return_requests?: { installed?: boolean; customer: boolean; depot: boolean };
	default_customer?: CustomerDTO | string | null;
	modes_of_payment?: ModeOfPaymentDTO[];
	mode_of_payments?: ModeOfPaymentDTO[];
	show_shipping_address?: boolean;
	shipping_address_required?: Record<string, boolean>;
	checkout_fields?: CheckoutFieldDefinition[];
	workflow?: { enabled: boolean; workflows: Record<string, { name: string; state_field: string; transitions: Array<{ action: string; next_state: string }> }> };
	print_format?: string | null;
	retail_receipt_printer?: string;
	invoice_mode?: "Sales Invoice" | "POS Invoice" | string;
	background_submission?: {
		enabled: boolean;
		configured?: boolean;
		stock_reservation_enabled?: boolean;
		max_attempts: number;
		processing_timeout_minutes: number;
	};
	enable_salesperson_pin?: boolean;
	require_manager_pin_item_removal?: boolean;
	require_pin_before_every_sale?: boolean;
	pin_max_attempts?: number;
	pin_lockout_minutes?: number;
	salesperson_pin_session_minutes?: number;
	pin_users?: Array<{ sales_person: string; display_name?: string; role: "Salesperson" | "Manager" }>;
	session?: POSSessionDTO;
	// Restaurant mode: true only with the VunaPOS Cashier role.
	can_take_payment?: boolean;
	restaurant_roles?: string[];
	is_kiosk_user?: boolean;
	// Null on Retail profiles.
	restaurant?: CachedRestaurantSettings | null;
};

export type ItemDTO = {
	/** Presentation identity when a document contains multiple rows of one item. */
	catalogue_key?: string;
	/** Document quantities are not a warehouse balance lookup. */
	stock_info_disabled?: boolean;
	recipe_available?: boolean;
	is_qsr?: boolean;
	ordering_paused?: boolean;
	availability_reason?: string | null;
	item_code: string;
	item_name: string;
	modified?: string;
	item_group?: string;
	description?: string;
	image?: string | null;
	stock_uom?: string;
	sales_uom?: string | null;
	uoms?: Array<{ uom: string; conversion_factor: number; rate?: number | null }>;
	uom?: string;
	conversion_factor?: number;
	rate?: number;
	price_list_rate?: number;
	pricing_rule?: {
		rate: number;
		discount_percentage: number;
		pricing_rules: string[];
		preview_qty: number;
		kind?: "price" | "product";
		free_items?: Array<{ item_code: string; item_name?: string; qty: number; uom?: string }>;
	};
	actual_qty?: number;
	is_stock_item?: boolean | number;
	allow_negative_stock?: boolean | number;
	has_batch_no?: boolean | number;
	has_serial_no?: boolean | number;
	is_product_bundle?: boolean;
	bundle_items?: Array<{
		item_code: string;
		item_name?: string;
		qty: number;
		uom?: string | null;
		available_qty?: number | null;
		is_stock_item?: boolean;
		has_batch_no?: boolean;
		has_serial_no?: boolean;
	}>;
	has_variants?: boolean | number;
	variant_price_range?: { min: number; max: number } | null;
	variant_count?: number;
	variant_based_on?: string | null;
	variant_of?: string | null;
	barcode?: string | null;
	barcodes?: string[];
	scan_tracking?: {
		type: "serial" | "batch";
		serial_no?: string | null;
		batch_no?: string | null;
		available_qty?: number | null;
	};
	item_tax_template?: string | null;
	item_tax?: {
		template: string;
		tax_rate: number;
		inclusive_tax_rate: number;
		exclusive_tax_rate: number;
		inclusive: boolean;
		net_rate: number;
		tax_amount: number;
		gross_rate: number;
		accounts: Array<{ account_head: string; rate: number; included_in_print_rate: boolean }>;
	};
};

export type BatchAllocationDTO = {
	batch_no: string;
	qty: number;
	expiry_date?: string | null;
	available_qty?: number | null;
};

export type SerialAllocationDTO = { serial_no: string; batch_no?: string | null };

export type PricingOverrideDTO = {
	type: "rate" | "discount_percentage" | "discount_amount";
	value: number;
};

export type ItemBatchDTO = {
	batch_no: string;
	expiry_date?: string | null;
	available_qty?: number | null;
};

export type ItemBatchesDTO = {
	item_code: string;
	warehouse?: string;
	requires_batch?: boolean;
	requires_serial?: boolean;
	batches: ItemBatchDTO[];
	serials?: SerialAllocationDTO[];
	verified_at?: string;
};

export type BatchAllocationResultDTO = {
	item_code: string;
	warehouse?: string;
	requested_qty: number;
	allocated_qty: number;
	strategy?: string;
	requires_batch?: boolean;
	requires_serial?: boolean;
	allocations: BatchAllocationDTO[];
};

export type InvoiceItemDTO = {
	distributed_discount_amount?: number;
	restaurant_parent_line_id?: string | null;
	is_qsr?: boolean;
	row_name: string;
	/** Immutable browser-side identity. ERPNext row names may be absent or duplicated in previews. */
	cart_line_id?: string;
	item_code: string;
	item_name: string;
	description?: string;
	qty: number;
	uom?: string;
	stock_uom?: string;
	conversion_factor?: number;
	uoms?: Array<{ uom: string; conversion_factor: number; rate?: number | null }>;
	rate: number;
	price_list_rate?: number;
	discount_percentage?: number;
	discount_amount?: number;
	amount: number;
	is_free_item?: boolean;
	actual_qty?: number;
	is_stock_item?: boolean | number;
	allow_negative_stock?: boolean | number;
	has_batch_no?: boolean | number;
	has_serial_no?: boolean | number;
	is_product_bundle?: boolean | number;
	bundle_items?: Array<{
		item_code: string;
		item_name?: string;
		qty: number;
		uom?: string | null;
	}>;
	warehouse?: string;
	batch_no?: string | null;
	serial_and_batch_bundle?: string | null;
	batch_allocations?: BatchAllocationDTO[];
	serial_allocations?: SerialAllocationDTO[];
	item_tax_template?: string | null;
	item_tax?: ItemDTO["item_tax"];
	barcode?: string | null;
	item_note?: string | null;
	pricing_rules?: string | null;
	catalogue_pricing_rule?: ItemDTO["pricing_rule"];
	pricing_override_audit?: string | null;
	pricing_override_by?: string | null;
	pricing_base?: { rate: number; price_list_rate?: number; discount_percentage?: number; discount_amount?: number };
	pricing_override?: PricingOverrideDTO;
};

export type TaxDTO = {
	description?: string;
	account_head?: string;
	charge_type?: string;
	rate?: number;
	tax_amount?: number;
	total?: number;
	included_in_print_rate?: boolean | number;
};

export type InvoiceDTO = {
	checkout_field_values?: Record<string, string | number | boolean | null>;
	customer_is_walkin?: boolean;
	doctype: "Sales Invoice" | "POS Invoice" | string;
	name: string;
	docstatus: 0 | 1 | 2;
	workflow_state?: string | null;
	queue_status?: "Queued" | "Processing" | "Submitted" | "Failed" | "Requires Review" | "Cancelled";
	queue_attempts?: number;
	queue_error?: string | null;
	queue_job_id?: string | null;
	is_local?: boolean;
	is_held?: boolean;
	is_credit_sale?: boolean;
	source_invoice_doctype?: string;
	source_invoice_name?: string;
	customer?: string;
	customer_name?: string;
	tax_id?: string | null;
	shipping_address_name?: string | null;
	restaurant?: string | null;
	branch?: string | null;
	selling_price_list?: string;
	price_list_currency?: string;
	redeem_loyalty_points?: boolean;
	loyalty_program?: string | null;
	loyalty_points?: number;
	loyalty_amount?: number;
	posting_date?: string;
	due_date?: string;
	modified?: string;
	items: InvoiceItemDTO[];
	taxes?: TaxDTO[];
	payments?: PaymentInput[];
	totals: {
		net_total?: number;
		total_taxes_and_charges?: number;
		grand_total?: number;
		rounded_total?: number;
		paid_amount?: number;
		outstanding_amount?: number;
		change_amount?: number;
	};
};

export type HeldInvoiceDTO = {
	doctype: "Sales Invoice" | "POS Invoice" | string;
	name: string;
	customer?: string;
	customer_name?: string;
	posting_date?: string;
	modified?: string;
	grand_total?: number;
	rounded_total?: number;
	total?: number;
	currency?: string;
};

export type PaymentInput = {
	transaction_reference?: string;
	transaction_date?: string;
	ke_payment_request?: string;
	mode_of_payment: string;
	amount: number;
	gateway_payment_link?: string;
	reference_no?: string;
	reference_date?: string;
};

export type GatewayPaymentLinkDTO = {
	settlement_profile?: string | null;
	restaurant_session?: string | null;
	dispatch_state?: string | null;
	remarks?: string | null;
	handover_required?: boolean;
	can_handover?: boolean;
	name: string;
	source_doctype: string;
	source_name: string;
	payment_gateway: string;
	mode_of_payment: string;
	status: "Draft" | "Pending" | "Authorized" | "Paid" | "Failed" | "Cancelled" | "Expired" | string;
	transaction_reference?: string | null;
	pos_profile: string;
	opening_entry: string;
	cashier: string;
	customer?: string | null;
	amount: number;
	currency: string;
	consumed: 0 | 1 | number;
	source_status?: string | null;
	source_reference?: string | null;
};

export type PrintPayload = {
	invoice_doctype: string;
	invoice_name: string;
	print_format?: string | null;
	html: string;
};
