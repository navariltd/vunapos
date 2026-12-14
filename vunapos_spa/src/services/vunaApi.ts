import type {
	BatchAllocationResultDTO,
	BootstrapData,
	C2BGatewayPaymentDTO,
	CustomerContactPhoneDTO,
	CustomerAddressDTO,
	CustomerCreateOptionsDTO,
	CustomerDTO,
	CustomerMatchesDTO,
	CustomerDirectoryDTO,
	CustomerDetailsDTO,
	CustomerLoyaltyDTO,
	GatewayPaymentLinkDTO,
	HeldInvoiceDTO,
	ItemBatchesDTO,
	InvoiceDTO,
	ItemDTO,
	PaymentInput,
	POSClosingPreviewDTO,
	PrintPayload,
} from "../features/pos/types";
import type {
	FloorPlanDTO,
	MenuDTO,
	OrderLineInput,
	OrderPreviewDTO,
	RestaurantOrderDTO,
	RestaurantSessionDTO,
	RestaurantSessionSummaryDTO,
	RestaurantOrderSummaryDTO,
	SaveFloorPlanPayload,
	SaveFloorPlanResultDTO,
	TableStatusDTO,
} from "../features/restaurant/types";

type VunaError = {
	code?: string;
	message: string;
	field?: string;
};

type VunaEnvelope<T> = {
	ok: boolean;
	data: T;
	warnings?: unknown[];
	errors?: VunaError[];
	meta?: Record<string, unknown>;
};

export type FrappeCall<T = unknown> = (params: Record<string, unknown>) => Promise<T>;

export class VunaApiError extends Error {
	// An application error envelope, rather than an uncertain transport failure.
	serverRejected = false;
	code?: string;
	field?: string;
	// The envelope's meta, e.g. which floor or table label failed validation.
	meta?: Record<string, unknown>;

	constructor(message: string, code?: string, field?: string, meta?: Record<string, unknown>) {
		super(message);
		this.name = "VunaApiError";
		this.code = code;
		this.field = field;
		this.meta = meta;
	}
}

export const vunaMethods = {
	getBootstrapData: "vunapos.api.profile.get_bootstrap_data",
	getPosSessionStatus: "vunapos.api.profile.get_pos_session_status",
	getPosProfilesForUser: "vunapos.api.profile.get_pos_profiles_for_user",
	applyWorkflowAction: "vunapos.api.profile.apply_workflow_action",
	getWorkflowActions: "vunapos.api.profile.get_workflow_actions",
	searchCheckoutLinkOptions: "vunapos.api.profile.search_checkout_link_options",
	searchItems: "vunapos.api.item.search_items",
	resolveBarcode: "vunapos.api.item.resolve_barcode",
	getItemDetails: "vunapos.api.item.get_item_details",
	getStockBalances: "vunapos.api.item.get_stock_balances",
	subscribeStockBalances: "vunapos.api.item.subscribe_stock_balances",
	getCheckoutItems: "vunapos.api.item.get_checkout_items",
	getProductBundle: "vunapos.api.item.get_product_bundle",
	getTemplateVariants: "vunapos.api.item.get_template_variants",
	getItemBatches: "vunapos.api.batch.get_item_batches",
	allocateBatches: "vunapos.api.batch.allocate_batches",
	searchCustomers: "vunapos.api.customer.search_customers",
	getCustomerDirectory: "vunapos.api.customer.get_customer_directory",
	getCustomerDetails: "vunapos.api.customer.get_customer_details",
	getCustomerContactPhone: "vunapos.api.customer.get_customer_contact_phone",
	getCustomerLoyalty: "vunapos.api.customer.get_customer_loyalty",
	receiveCustomerPayment: "vunapos.api.payment.receive_customer_payment",
	getReconciliationCandidates: "vunapos.api.payment.get_reconciliation_candidates",
	getPaymentHistory: "vunapos.api.payment.get_payment_history",
	renderPaymentReceipt: "vunapos.api.payment.render_payment_receipt",
	allocateCustomerPayments: "vunapos.api.payment.allocate_customer_payments",
	reconcileCustomerPayment: "vunapos.api.payment.reconcile_customer_payment",
	initiateStkGatewayPayment: "vunapos.api.gateway.initiate_stk_gateway_payment",
	handoverSessionPayment: "vunapos.api.restaurant.handover_session_payment",
	getGatewayPaymentStatus: "vunapos.api.gateway.get_gateway_payment_status",
	cancelGatewayPaymentLink: "vunapos.api.gateway.cancel_gateway_payment_link",
	attachC2bGatewayPayment: "vunapos.api.gateway.attach_c2b_gateway_payment",
	searchC2bGatewayPayments: "vunapos.api.gateway.search_c2b_gateway_payments",
	createCustomer: "vunapos.api.customer.create_customer",
	getCustomerCreateOptions: "vunapos.api.customer.get_customer_create_options",
	findCustomerMatches: "vunapos.api.customer.find_customer_matches",
	getCustomerAddresses: "vunapos.api.customer.get_customer_addresses",
	saveCustomerAddress: "vunapos.api.customer.save_customer_address",
	createInvoice: "vunapos.api.sales.create_invoice",
	previewInvoice: "vunapos.api.sales.preview_invoice",
	getInvoice: "vunapos.api.sales.get_invoice",
	getInvoiceHistory: "vunapos.api.sales.get_invoice_history",
	getCheckoutQueue: "vunapos.api.sales.get_checkout_queue",
	retryQueuedInvoice: "vunapos.api.sales.retry_queued_invoice",
	getInvoiceDetails: "vunapos.api.sales.get_invoice_details",
	getReturnPreview: "vunapos.api.sales.get_return_preview",
	createInvoiceReturn: "vunapos.api.sales.create_invoice_return",
	addItem: "vunapos.api.sales.add_item",
	updateItem: "vunapos.api.sales.update_item",
	removeItem: "vunapos.api.sales.remove_item",
	submitInvoice: "vunapos.api.sales.submit_invoice",
	checkoutInvoice: "vunapos.api.sales.checkout_invoice",
	createAndSubmitInvoice: "vunapos.api.sales.create_and_submit_invoice",
	createAndSubmitSalesOrder: "vunapos.api.sales.create_and_submit_sales_order",
	createInvoiceFromCart: "vunapos.api.sales.create_invoice_from_cart",
	holdInvoice: "vunapos.api.sales.hold_invoice",
	listHeldInvoices: "vunapos.api.sales.list_held_invoices",
	restoreInvoice: "vunapos.api.sales.restore_invoice",
	clearInvoice: "vunapos.api.sales.clear_invoice",
	updateInvoiceFromCart: "vunapos.api.sales.update_invoice_from_cart",
	renderInvoice: "vunapos.api.print.render_invoice",
	renderKitchenTicket: "vunapos.api.print.render_kitchen_ticket",
	getCsrfToken: "vunapos.api.auth.get_csrf_token",
	getClosingPreview: "vunapos.api.pos_closing.get_preview",
	closePosSession: "vunapos.api.pos_closing.close_session",
	verifySalespersonPin: "vunapos.api.pin.verify_salesperson",
	refreshSalespersonPin: "vunapos.api.pin.refresh_salesperson",
	verifyManagerPin: "vunapos.api.pin.verify_manager",
	getFloorPlan: "vunapos.api.restaurant.get_floor_plan",
	openRestaurantSession: "vunapos.api.restaurant.open_session",
	getRestaurantSession: "vunapos.api.restaurant.get_session",
	getKitchenTicket: "vunapos.api.restaurant.get_kitchen_ticket",
	getKitchenBoard: "vunapos.api.restaurant.get_kitchen_board",
	kitchenAction: "vunapos.api.restaurant.kitchen_action",
	cancelKitchenOrder: "vunapos.api.restaurant.cancel_kitchen_order",
  previewItemCancellation: "vunapos.api.restaurant.preview_item_cancellation",
  cancelOrderItems: "vunapos.api.restaurant.cancel_order_items",
  previewRestaurantWaste: "vunapos.api.restaurant.preview_restaurant_waste",
  recordRestaurantWaste: "vunapos.api.restaurant.record_restaurant_waste",
  previewRemake: "vunapos.api.restaurant.preview_remake",
  previewRejection: "vunapos.api.restaurant.preview_rejection",
  previewPreparationStop: "vunapos.api.restaurant.preview_preparation_stop",
  stopPreparation: "vunapos.api.restaurant.stop_preparation",
  rejectPreparedItems: "vunapos.api.restaurant.reject_prepared_items",
  requestRemake: "vunapos.api.restaurant.request_remake",
	validateRestaurantCart: "vunapos.api.restaurant.validate_cart",
	previewRestaurantCart: "vunapos.api.restaurant.preview_cart",
	listRestaurantSessions: "vunapos.api.restaurant.list_sessions",
	updateRestaurantSession: "vunapos.api.restaurant.update_session",
	cancelEmptyRestaurantSession: "vunapos.api.restaurant.cancel_empty_session",
	createSessionRound: "vunapos.api.restaurant.create_session_round",
	recoverSessionRound: "vunapos.api.restaurant.recover_session_round",
	previewSessionBill: "vunapos.api.restaurant.preview_session_bill",
	renderSessionBill: "vunapos.api.restaurant.render_session_bill",
	checkoutSession: "vunapos.api.restaurant.checkout_session",
	recordWalkout: "vunapos.api.restaurant.record_walkout",
	saveFloorPlan: "vunapos.api.restaurant.save_floor_plan",
	getMenu: "vunapos.api.restaurant.get_menu",
	getMenuStockBalances: "vunapos.api.restaurant.get_menu_stock_balances",
	getKioskSetup: "vunapos.api.kiosk.get_kiosk_setup",
	placeKioskOrder: "vunapos.api.kiosk.place_kiosk_order",
	confirmKioskPayment: "vunapos.api.kiosk.confirm_kiosk_payment",
	cancelKioskOrder: "vunapos.api.kiosk.cancel_kiosk_order",
	acceptQrOrder: "vunapos.api.table_order.accept_qr_order",
	rejectQrOrder: "vunapos.api.table_order.reject_qr_order",
	getQrTables: "vunapos.api.table_order.get_qr_tables",
	printTableQrCards: "vunapos.api.table_order.print_table_qr_cards",
	regenerateTableQr: "vunapos.api.table_order.regenerate_table_qr",
	clearTable: "vunapos.api.restaurant.clear_table",
	getTableStatus: "vunapos.api.restaurant.get_table_status",
	listRestaurantOrders: "vunapos.api.restaurant.list_orders",
	getRestaurantOrder: "vunapos.api.restaurant.get_order",
	previewRestaurantOrder: "vunapos.api.restaurant.preview_order",
	createRestaurantOrder: "vunapos.api.restaurant.create_order",
	updateRestaurantOrder: "vunapos.api.restaurant.update_order",
	addRestaurantOrderItems: "vunapos.api.restaurant.add_order_items",
	updateRestaurantOrderItem: "vunapos.api.restaurant.update_order_item",
} as const;

export function unwrapVunaResponse<T>(response: unknown): T {
	if (typeof response === "string") {
		const body = response.trim();
		if (body.startsWith("<")) {
			throw new VunaApiError(
				"The server returned HTML instead of a JSON API response. Your session may have expired.",
				"INVALID_SERVER_RESPONSE",
			);
		}
	}
	const payload = getResponsePayload<T>(response);

	if (payload && typeof payload === "object" && "ok" in payload) {
		const envelope = payload as VunaEnvelope<T>;
		if (envelope.ok) {
			return envelope.data;
		}
		const error = envelope.errors?.[0];
		const rejected = new VunaApiError(
			error?.message || error?.code || "VunaPOS request failed",
			error?.code,
			error?.field,
			envelope.meta,
		);
		rejected.serverRejected = true;
		throw rejected;
	}

	return payload as T;
}

function getResponsePayload<T>(response: unknown): T | VunaEnvelope<T> {
	if (response && typeof response === "object" && "message" in response) {
		return (response as { message: T | VunaEnvelope<T> }).message;
	}
	return response as T | VunaEnvelope<T>;
}

async function callAndUnwrap<T>(call: FrappeCall, params: Record<string, unknown>) {
	return unwrapVunaResponse<T>(await call(params));
}

export function getBootstrapData(call: FrappeCall, posProfile?: string) {
	return callAndUnwrap<BootstrapData>(call, { pos_profile: posProfile });
}

export function searchCheckoutLinkOptions(
	call: FrappeCall,
	params: { doctype: string; fieldname: string; query?: string; pos_profile?: string },
) {
	return callAndUnwrap<Array<{ value: string; label: string }>>(
		call,
		params,
	);
}

export function getClosingPreview(call: FrappeCall, posProfile: string) {
	return callAndUnwrap<POSClosingPreviewDTO>(call, { pos_profile: posProfile });
}

export function getWorkflowActions(
	call: FrappeCall,
	params: { doctype: string; docname: string; pos_profile?: string },
) {
	return callAndUnwrap<Array<{ action: string; next_state: string }>>(call, params);
}

export function closePosSession(
	call: FrappeCall,
	params: { pos_profile: string; opening_entry?: string; closing_balances: { mode_of_payment: string; closing_amount: number }[] },
) {
	return callAndUnwrap<POSClosingPreviewDTO>(call, params);
}

export function verifySalespersonPin(
	call: FrappeCall,
	params: { pos_profile: string; salesperson: string; pin: string },
) {
	return callAndUnwrap<{ token: string; salesperson: string; display_name: string; expires_in: number }>(
		call,
		params,
	);
}

export function refreshSalespersonPin(call: FrappeCall, params: { pos_profile: string; token: string }) {
	return callAndUnwrap<{ token: string; salesperson: string; display_name: string; expires_in: number }>(
		call,
		params,
	);
}

export function verifyManagerPin(
	call: FrappeCall,
	params: { pos_profile: string; pin: string; action?: string },
) {
	return callAndUnwrap<{ token: string; manager: string; display_name: string; expires_in: number }>(call, params);
}

export function searchItems(
	call: FrappeCall,
	params: { query?: string; pos_profile?: string; customer?: string; price_list?: string; limit?: number },
) {
	return callAndUnwrap<ItemDTO[]>(call, params);
}

export function resolveBarcode(
	call: FrappeCall,
	params: { barcode: string; pos_profile?: string; customer?: string; price_list?: string },
) {
	return callAndUnwrap<ItemDTO>(call, params);
}

export function getItemDetails(
	call: FrappeCall,
	params: { item_code: string; pos_profile?: string; customer?: string; price_list?: string },
) {
	return callAndUnwrap<ItemDTO>(call, params);
}

export function getStockBalances(call: FrappeCall, posProfile: string, codes: string[]) {
	return callAndUnwrap<Record<string, number | null>>(call, { pos_profile: posProfile, item_codes: codes });
}

export function subscribeStockBalances(call: FrappeCall, posProfile: string, codes: string[]) {
	return callAndUnwrap<{ mapping_revision: string | null; balances: Record<string, number | null> }>(call, { pos_profile: posProfile, item_codes: codes });
}

export function getCheckoutItems(call: FrappeCall, params: {
	pos_profile?: string; item_codes: string[]; customer?: string; price_list?: string;
}) {
	return callAndUnwrap<ItemDTO[]>(call, params);
}

export function getProductBundle(
	call: FrappeCall,
	params: { item_code: string; pos_profile?: string; customer?: string; price_list?: string },
) {
	return callAndUnwrap<{
		item_code: string;
		price_list?: string;
		warehouse?: string;
		available_qty?: number | null;
		items: NonNullable<ItemDTO["bundle_items"]>;
	}>(call, params);
}

export function getTemplateVariants(
	call: FrappeCall,
	params: { template_item_code: string; pos_profile?: string; customer?: string; price_list?: string },
) {
	return callAndUnwrap<{
		template: Pick<ItemDTO, "item_code" | "item_name" | "description" | "variant_based_on">;
		variants: Array<ItemDTO & { attributes: Array<{ attribute: string; value: string }> }>;
	}>(call, params);
}

export function getItemBatches(
	call: FrappeCall,
	params: { item_code: string; warehouse?: string; pos_profile?: string },
) {
	return callAndUnwrap<ItemBatchesDTO>(call, params);
}

export function allocateBatches(
	call: FrappeCall,
	params: {
		item_code: string;
		qty: number;
		warehouse?: string;
		pos_profile?: string;
		strategy?: "FEFO" | string;
	},
) {
	return callAndUnwrap<BatchAllocationResultDTO>(call, params);
}

export function searchCustomers(call: FrappeCall, params: { query?: string; limit?: number; pos_profile?: string }) {
	return callAndUnwrap<CustomerDTO[]>(call, params);
}

export function getCustomerDirectory(call: FrappeCall, params: {
	pos_profile?: string;
	query?: string;
	customer_group?: string;
	customer_type?: string;
	territory?: string;
	start?: number;
	limit?: number;
}) {
	return callAndUnwrap<CustomerDirectoryDTO>(call, params);
}

export function getCustomerDetails(call: FrappeCall, params: { pos_profile?: string; customer: string }) {
	return callAndUnwrap<CustomerDetailsDTO>(call, params);
}

export function getCustomerContactPhone(
	call: FrappeCall,
	params: { pos_profile?: string; customer: string },
) {
	return callAndUnwrap<CustomerContactPhoneDTO>(call, params);
}

export function getCustomerAddresses(
	call: FrappeCall,
	params: { pos_profile?: string; customer: string; limit?: number },
) {
	return callAndUnwrap<CustomerAddressDTO[]>(call, params);
}

export function getCustomerLoyalty(call: FrappeCall, params: { pos_profile?: string; customer: string }) {
	return callAndUnwrap<CustomerLoyaltyDTO>(call, params);
}

export function createCustomer(
	call: FrappeCall,
	params: {
		customer_name: string;
		mobile_no?: string;
		email_id?: string;
		pos_profile?: string;
		customer_type?: string;
		mobile_country?: string;
	},
) {
	return callAndUnwrap<CustomerDTO>(call, params);
}

export function getCustomerCreateOptions(call: FrappeCall, params: { pos_profile?: string }) {
	return callAndUnwrap<CustomerCreateOptionsDTO>(call, params);
}

export function findCustomerMatches(
	call: FrappeCall,
	params: { pos_profile?: string; customer_name?: string; mobile_no?: string; mobile_country?: string },
) {
	return callAndUnwrap<CustomerMatchesDTO>(call, params);
}

export function initiateStkGatewayPayment(
	call: FrappeCall,
	params: {
		pos_profile?: string;
		mode_of_payment: string;
		amount: number;
		phone_number: string;
		customer?: string;
		currency?: string;
		idempotency_key?: string;
		account_reference?: string;
		restaurant_session?: string;
		bill_fingerprint?: string;
		loyalty_points?: number;
	},
) {
	return callAndUnwrap<GatewayPaymentLinkDTO>(call, params);
}

export function getGatewayPaymentStatus(call: FrappeCall, gatewayPaymentLink: string) {
	return callAndUnwrap<GatewayPaymentLinkDTO>(call, { gateway_payment_link: gatewayPaymentLink });
}

export function cancelGatewayPaymentLink(call: FrappeCall, gatewayPaymentLink: string) {
	return callAndUnwrap<GatewayPaymentLinkDTO>(call, { gateway_payment_link: gatewayPaymentLink });
}

export function attachC2bGatewayPayment(
	call: FrappeCall,
	params: {
		pos_profile?: string;
		mode_of_payment: string;
		transaction_reference: string;
		amount: number;
		customer?: string;
		currency?: string;
		idempotency_key?: string;
		restaurant_session?: string;
		bill_fingerprint?: string;
		loyalty_points?: number;
	},
) {
	return callAndUnwrap<GatewayPaymentLinkDTO>(call, params);
}

export function searchC2bGatewayPayments(
	call: FrappeCall,
	params: {
		pos_profile?: string;
		mode_of_payment: string;
		query: string;
		customer?: string;
		currency?: string;
		limit?: number;
	},
) {
	return callAndUnwrap<C2BGatewayPaymentDTO[]>(call, params);
}

export function createInvoice(call: FrappeCall, params: { pos_profile?: string; customer?: string }) {
	return callAndUnwrap<InvoiceDTO>(call, params);
}

export function previewInvoice(
	call: FrappeCall,
	params: {
		pos_profile?: string;
		customer?: string;
		items: { item_code: string; qty: number; item_tax_template?: string; batch_allocations?: Array<{ batch_no: string; qty: number }>; pricing_override?: { type: string; value: number } }[];
		invoice_doctype?: string;
		price_list?: string;
		loyalty_points?: number;
	},
) {
	return callAndUnwrap<InvoiceDTO>(call, {
		...params,
		items: JSON.stringify(params.items),
	});
}

export function getInvoice(call: FrappeCall, params: { invoice_doctype: string; invoice_name: string }) {
	return callAndUnwrap<InvoiceDTO>(call, params);
}

export function addItem(
	call: FrappeCall,
	params: { invoice_doctype: string; invoice_name: string; item_code: string; qty?: number },
) {
	return callAndUnwrap<InvoiceDTO>(call, params);
}

export function updateItem(
	call: FrappeCall,
	params: { invoice_doctype: string; invoice_name: string; row_name: string; qty: number },
) {
	return callAndUnwrap<InvoiceDTO>(call, params);
}

export function removeItem(
	call: FrappeCall,
	params: { invoice_doctype: string; invoice_name: string; row_name: string; manager_pin_token?: string },
) {
	return callAndUnwrap<InvoiceDTO>(call, params);
}

export function submitInvoice(
	call: FrappeCall,
	params: {
		invoice_doctype: string;
		invoice_name: string;
		payments?: PaymentInput[];
		is_credit_sale?: boolean;
		due_date?: string;
		loyalty_points?: number;
		tax_id?: string;
		shipping_address_name?: string;
		salesperson?: string;
		salesperson_token?: string;
		checkout_fields?: Record<string, string | number | boolean | null>;
	},
) {
	return callAndUnwrap<InvoiceDTO>(call, {
		...params,
		payments: JSON.stringify(params.payments || []),
		checkout_fields: params.checkout_fields ? JSON.stringify(params.checkout_fields) : undefined,
	});
}

export function checkoutInvoice(
	call: FrappeCall,
	params: {
		invoice_doctype: string;
		invoice_name: string;
		payments?: PaymentInput[];
		idempotency_key?: string;
		is_credit_sale?: boolean;
		due_date?: string;
		loyalty_points?: number;
		tax_id?: string;
		shipping_address_name?: string;
		salesperson?: string;
		salesperson_token?: string;
		checkout_fields?: Record<string, string | number | boolean | null>;
	},
) {
	return callAndUnwrap<InvoiceDTO>(call, {
		...params,
		payments: JSON.stringify(params.payments || []),
		checkout_fields: params.checkout_fields ? JSON.stringify(params.checkout_fields) : undefined,
	});
}

type CartItemInput = {
	item_code: string;
	qty: number;
	uom?: string;
	conversion_factor?: number;
	batch_allocations?: Array<{ batch_no: string; qty: number }>;
	serial_allocations?: Array<{ serial_no: string; batch_no?: string | null }>;
	item_note?: string | null;
	pricing_override?: { type: string; value: number };
};

export function applyWorkflowAction(call: FrappeCall, params: { doctype: string; docname: string; action: string; pos_profile?: string }) {
	return callAndUnwrap<{ doctype: string; name: string; docstatus: number; workflow_state?: string }>(call, params);
}

export function createAndSubmitInvoice(
	call: FrappeCall,
	params: {
		pos_profile?: string;
		customer?: string;
		price_list?: string;
		loyalty_points?: number;
		invoice_doctype?: string;
		items: CartItemInput[];
		payments?: PaymentInput[];
		idempotency_key?: string;
		is_credit_sale?: boolean;
		due_date?: string;
		tax_id?: string;
		shipping_address_name?: string;
		salesperson?: string;
		salesperson_token?: string;
		checkout_fields?: Record<string, string | number | boolean | null>;
	},
) {
	return callAndUnwrap<InvoiceDTO>(call, {
		...params,
		items: JSON.stringify(params.items),
		payments: JSON.stringify(params.payments || []),
		checkout_fields: params.checkout_fields ? JSON.stringify(params.checkout_fields) : undefined,
	});
}

export function createAndSubmitSalesOrder(
	call: FrappeCall,
	params: {
		pos_profile?: string;
		customer?: string;
		price_list?: string;
		items: CartItemInput[];
		idempotency_key?: string;
		delivery_date?: string;
		tax_id?: string;
		shipping_address_name?: string;
		salesperson?: string;
		salesperson_token?: string;
		payments?: PaymentInput[];
		checkout_fields?: Record<string, string | number | boolean | null>;
	},
) {
	return callAndUnwrap<InvoiceDTO>(call, {
		...params,
		items: JSON.stringify(params.items),
		payments: JSON.stringify(params.payments || []),
		checkout_fields: params.checkout_fields ? JSON.stringify(params.checkout_fields) : undefined,
	});
}

export function createInvoiceFromCart(
	call: FrappeCall,
	params: {
		pos_profile?: string;
		customer?: string;
		price_list?: string;
		loyalty_points?: number;
		invoice_doctype?: string;
		items: CartItemInput[];
	},
) {
	return callAndUnwrap<InvoiceDTO>(call, {
		...params,
		items: JSON.stringify(params.items),
	});
}

export function holdInvoice(
	call: FrappeCall,
	params: { invoice_doctype: string; invoice_name: string; tax_id?: string },
) {
	return callAndUnwrap<InvoiceDTO>(call, params);
}

export function listHeldInvoices(
	call: FrappeCall,
	params: { pos_profile?: string; limit?: number },
) {
	return callAndUnwrap<HeldInvoiceDTO[]>(call, params);
}

export function restoreInvoice(
	call: FrappeCall,
	params: { invoice_doctype: string; invoice_name: string },
) {
	return callAndUnwrap<InvoiceDTO>(call, params);
}

export function clearInvoice(
	call: FrappeCall,
	params: { invoice_doctype: string; invoice_name: string; manager_pin_token?: string },
) {
	return callAndUnwrap<InvoiceDTO>(call, params);
}

export function updateInvoiceFromCart(
	call: FrappeCall,
	params: {
		invoice_doctype: string;
		invoice_name: string;
		customer?: string;
		price_list?: string;
		loyalty_points?: number;
		items: { item_code: string; qty: number; batch_allocations?: Array<{ batch_no: string; qty: number }>; pricing_override?: { type: string; value: number } }[];
	},
) {
	return callAndUnwrap<InvoiceDTO>(call, {
		...params,
		items: JSON.stringify(params.items),
	});
}

export function renderInvoice(
	call: FrappeCall,
	params: { invoice_doctype: string; invoice_name: string; print_format?: string },
) {
	return callAndUnwrap<PrintPayload>(call, params);
}

export function getFloorPlan(call: FrappeCall, posProfile: string) {
	return callAndUnwrap<FloorPlanDTO>(call, { pos_profile: posProfile });
}

export function saveFloorPlan(
	call: FrappeCall,
	params: { pos_profile: string; payload: SaveFloorPlanPayload },
) {
	return callAndUnwrap<SaveFloorPlanResultDTO>(call, {
		...params,
		payload: JSON.stringify(params.payload),
	});
}

// ---- restaurant orders (vunapos.api.restaurant). Lists are JSON-encoded. ----

export function getMenu(
	call: FrappeCall,
	params: { pos_profile: string; service_type: string; table?: string | null; customer?: string | null; price_list?: string | null },
) {
	return callAndUnwrap<MenuDTO>(call, { ...params, table: params.table || undefined });
}

export function getTableStatus(call: FrappeCall, posProfile: string) {
	return callAndUnwrap<TableStatusDTO[]>(call, { pos_profile: posProfile });
}

export function getMenuStockBalances(call: FrappeCall, profile: string, revision: string, ids: string[]) {
	return callAndUnwrap<{ mapping_revision: string; expires: number; balances: Record<string, number> }>(
		call, { pos_profile: profile, mapping_revision: revision, pool_ids: ids }
	);
}

export function openRestaurantSession(call: FrappeCall, params: {
	pos_profile: string; idempotency_key: string; tables: string[]; service_type: string;
	customer: string | null; guest_count: number; price_list?: string; receipt_kra_pin?: string;
}) {
	return callAndUnwrap<RestaurantSessionDTO>(call, { ...params, tables: JSON.stringify(params.tables) });
}

export function getRestaurantSession(call: FrappeCall, session: string) {
	return callAndUnwrap<RestaurantSessionDTO>(call, { session });
}

export function cancelEmptyRestaurantSession(call: FrappeCall, session: string) {
	return callAndUnwrap<RestaurantSessionDTO>(call, { session });
}

export function previewSessionBill(call: FrappeCall, params: { session: string; pos_profile: string; loyalty_points?: number }) {
  return callAndUnwrap<import("../features/restaurant/types").SessionBillDTO>(call, params);
}

export function renderSessionBill(call: FrappeCall, params: { session: string; pos_profile: string; fingerprint: string }) {
  return callAndUnwrap<{ html: string; session: string; fingerprint: string }>(call, params);
}

export function checkoutSession(call: FrappeCall, params: {
  session: string; pos_profile: string; fingerprint: string; payments: PaymentInput[];
  is_credit_sale?: boolean; due_date?: string; loyalty_points?: number; tax_id?: string;
  shipping_address_name?: string; checkout_fields?: Record<string, string | number | boolean | null>;
  salesperson?: string; salesperson_token?: string;
}) {
  return callAndUnwrap<import("../features/restaurant/types").SessionSettlementDTO>(call, params);
}

export function listRestaurantSessions(call: FrappeCall, pos_profile: string) {
	return callAndUnwrap<RestaurantSessionSummaryDTO[]>(call, { pos_profile });
}

export function updateRestaurantSession(call: FrappeCall, params: {
	session: string; tables?: string[]; guest_count?: number; customer?: string; waiter?: string; expected_modified?: string; receipt_kra_pin?: string;
}) {
	return callAndUnwrap<RestaurantSessionDTO>(call, {
		...params, ...(params.tables ? { tables: JSON.stringify(params.tables) } : {}),
	});
}

export function createSessionRound(call: FrappeCall, params: {
	salesperson?: string; salesperson_token?: string;
	session: string; items: OrderLineInput[]; idempotency_key: string; order_note?: string | null; pos_profile?: string; kitchen_routing?: Record<string, string>;
}) {
	return callAndUnwrap<RestaurantOrderDTO>(call, { ...params, items: JSON.stringify(params.items), ...(params.kitchen_routing ? { kitchen_routing: JSON.stringify(params.kitchen_routing) } : {}) });
}

export function recoverSessionRound(call: FrappeCall, params: {
  salesperson?: string;
  pos_profile: string; idempotency_key: string; session?: string;
  items: OrderLineInput[]; order_note?: string | null; kitchen_routing?: Record<string, string>;
}) {
  return callAndUnwrap<{ session: RestaurantSessionDTO | null; order: RestaurantOrderDTO | null }>(call, {
    ...params, items: JSON.stringify(params.items),
    ...(params.kitchen_routing ? { kitchen_routing: JSON.stringify(params.kitchen_routing) } : {}),
  });
}

export function validateRestaurantCart(call: FrappeCall, params: {
	pos_profile: string; service_type: string; items: OrderLineInput[]; table?: string | null; customer?: string | null; kitchen_routing?: Record<string, string>; price_list?: string | null;
}) {
	return callAndUnwrap<{ valid: boolean; qsr_items: string[]; invoice: InvoiceDTO }>(call, { ...params, items: JSON.stringify(params.items), ...(params.kitchen_routing ? { kitchen_routing: JSON.stringify(params.kitchen_routing) } : {}) });
}

// ---- kiosk orders (vunapos.api.kiosk) ----

export function getKioskSetup(call: FrappeCall, pos_profile: string) {
	return callAndUnwrap<import("../features/restaurant/types").KioskSetupDTO>(call, { pos_profile });
}

export function placeKioskOrder(call: FrappeCall, params: {
	pos_profile: string; service_type: string; items: OrderLineInput[]; idempotency_key: string;
	table?: string | null; order_note?: string | null;
}) {
	return callAndUnwrap<import("../features/restaurant/types").KioskOrderDTO>(call, { ...params, items: JSON.stringify(params.items) });
}

// Takes the counter payment: submits the kiosk's draft order (sending it to the kitchen)
// and bills the visit, all or nothing. The fields match checkoutSession.
export function confirmKioskPayment(call: FrappeCall, params: Parameters<typeof checkoutSession>[1]) {
	return callAndUnwrap<import("../features/restaurant/types").SessionSettlementDTO>(call, params);
}

export function clearTable(call: FrappeCall, session: string) {
	return callAndUnwrap<RestaurantSessionDTO>(call, { session });
}

export function cancelKioskOrder(call: FrappeCall, params: { session: string; reason: string; pos_profile: string; manager_pin_token?: string }) {
	return callAndUnwrap<RestaurantSessionDTO>(call, params);
}

// ---- QR table orders (vunapos.api.table_order): staff accept or reject, managers print codes ----

// Accepting submits the guest's draft, which sends it to the kitchen; the accepting
// staff member becomes the visit's waiter. Rejecting deletes it and frees the table.
export function acceptQrOrder(call: FrappeCall, params: { session: string; pos_profile: string }) {
	return callAndUnwrap<RestaurantSessionDTO>(call, params);
}

export function rejectQrOrder(call: FrappeCall, params: { session: string; reason: string; pos_profile: string }) {
	return callAndUnwrap<RestaurantSessionDTO>(call, params);
}

export function getQrTables(call: FrappeCall, pos_profile: string) {
	return callAndUnwrap<import("../features/restaurant/types").QrTablesDTO>(call, { pos_profile });
}

// The cards' HTML, one A6 card per page. A table without a code gets one now.
export function printTableQrCards(call: FrappeCall, params: { pos_profile: string; tables: string[] }) {
	return callAndUnwrap<{ html: string }>(call, { ...params, tables: JSON.stringify(params.tables) });
}

export function regenerateTableQr(call: FrappeCall, params: { pos_profile: string; table: string }) {
	return callAndUnwrap<{ table: string; has_code: boolean }>(call, params);
}

export function getKitchenBoard(call: FrappeCall, params: { pos_profile: string; station?: string; history?: number; start?: number; queue?: "prepare" | "pickup" }) {
	return callAndUnwrap<import("../features/restaurant/types").KitchenBoardDTO>(call, params).then(board => ({
		...board, tickets: board.tickets.map(ticket => ({...ticket, server_now: board.server_now, received_at: Date.now()}))
	}));
}

export function kitchenAction(call: FrappeCall, params: { ticket: string; action: import("../features/restaurant/types").KitchenAction; request_key: string; expected_status: string; expected_modified?: string; quantities?: Record<string, number>; reason?: string }) {
	return callAndUnwrap<import("../features/restaurant/types").KitchenTicketDTO>(call, params);
}

export function cancelKitchenOrder(call: FrappeCall, params: { ticket: string; request_key: string; expected_status: string; reason: string; manager_pin_token?: string }) {
	return callAndUnwrap<import("../features/restaurant/types").KitchenTicketDTO>(call, params);
}

export function previewItemCancellation(call: FrappeCall, order: string) {
  return callAndUnwrap<import("../features/restaurant/cancellationCommand").CancellationQuote>(call, { order });
}

export function cancelOrderItems(call: FrappeCall, params: import("../features/restaurant/cancellationCommand").CancellationCommand & { manager_pin_token?: string }) {
  return callAndUnwrap<RestaurantOrderDTO>(call, params);
}

export function previewRestaurantCart(call: FrappeCall, params: {
	pos_profile: string; service_type: string; items: OrderLineInput[]; table?: string | null; customer?: string | null; price_list?: string | null;
}) {
	return callAndUnwrap<InvoiceDTO>(call, { ...params, items: JSON.stringify(params.items) });
}

export function listRestaurantOrders(
	call: FrappeCall,
	params: { pos_profile: string; status?: string; service_type?: string; table?: string },
) {
	return callAndUnwrap<RestaurantOrderSummaryDTO[]>(call, params);
}

export function getRestaurantOrder(call: FrappeCall, order: string) {
	return callAndUnwrap<RestaurantOrderDTO>(call, { order });
}

export function previewRestaurantOrder(call: FrappeCall, order: string) {
	return callAndUnwrap<OrderPreviewDTO>(call, { order });
}

export function createRestaurantOrder(
	call: FrappeCall,
	params: {
		pos_profile: string;
		service_type: string;
		table?: string | null;
		customer?: string | null;
		pax?: number;
		order_note?: string | null;
		items: OrderLineInput[];
		idempotency_key: string;
	},
) {
	return callAndUnwrap<RestaurantOrderDTO>(call, {
		...params,
		table: params.table || undefined,
		customer: params.customer || undefined,
		order_note: params.order_note || undefined,
		items: JSON.stringify(params.items),
	});
}

// Omit a field to leave it unchanged; send "" to clear it.
export function updateRestaurantOrder(
	call: FrappeCall,
	params: { order: string; customer?: string; pax?: number; order_note?: string },
) {
	return callAndUnwrap<RestaurantOrderDTO>(call, params);
}

export function addRestaurantOrderItems(call: FrappeCall, params: { order: string; items: OrderLineInput[] }) {
	return callAndUnwrap<RestaurantOrderDTO>(call, { ...params, items: JSON.stringify(params.items) });
}

export function updateRestaurantOrderItem(
	call: FrappeCall,
	params: { order: string; line_id: string; qty?: number; note?: string },
) {
	return callAndUnwrap<RestaurantOrderDTO>(call, params);
}
