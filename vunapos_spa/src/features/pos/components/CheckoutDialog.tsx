import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  Award,
  Check,
  CheckCircle2,
  CreditCard,
  Loader2,
  Pause,
  Search,
  Smartphone,
  Trash2,
  X,
} from "lucide-react";

import { Button } from "../../../components/ui/Button";
import { CheckoutSection } from "./CheckoutSection";
import { checkoutShortcut } from "../checkoutShortcuts";
import { useGatewayPaymentRealtime } from "../hooks/useGatewayPaymentRealtime";
import { missingBankReference } from "../paymentReferences";
import { recoveredAmounts } from "../gatewayRecovery";
import {
  allocateAllToMode,
	allocatePaymentRemainderToNextMode,
  buildPaymentInputs,
  canCompletePaymentAllocation,
  calculatePaymentAllocation,
  createInitialPaymentAmounts,
  currencyScale,
  minorUnitsToInput,
  normalizeCurrencyPrecision,
  parsePaymentAmount,
  totalToMinorUnits,
} from "../paymentAllocation";
import { useCartStore } from "../stores/cartStore";
import { useUiFeedbackStore } from "../stores/uiFeedbackStore";
import type {
  CustomerDTO,
  CustomerAddressDTO,
  CustomerContactPhoneDTO,
	CustomerLoyaltyDTO,
	CheckoutFieldDefinition,
  C2BGatewayPaymentDTO,
  GatewayPaymentLinkDTO,
  InvoiceDTO,
  ModeOfPaymentDTO,
  PaymentInput,
} from "../types";
import { formatCurrency, getInvoiceTotal } from "../utils";

import { WalkInPinPrompt } from "./WalkInPinPrompt";
import { kraPin } from "../kraPin";

type CheckoutDialogProps = {
  validating?: boolean;
  walkInPin?: { value: string | null; choose: (pin: string) => void };
  presentation?: { invoice: InvoiceDTO | null; isSubmitting: boolean };
  hideCartActions?: boolean;
  initialGatewayLinks?: GatewayPaymentLinkDTO[];
  allowCreditSales?: boolean;
  allowPartialPayment?: boolean;
  disallowChange?: boolean;
  requireBankPaymentReference?: boolean;
	autoAllocatePaymentBalance?: boolean;
  allowSalesOrderPayments?: boolean;
  allowDeliveryCharges?: boolean;
  allowDeliveryChargeChange?: boolean;
  deliveryChargeItem?: string | null;
  currency?: string;
  currencyPrecision?: number;
  customer?: CustomerDTO | null;
  customerAddresses?: CustomerAddressDTO[];
  customerAddressesLoading?: boolean;
  shippingAddressName?: string;
  onShippingAddressChange?: (addressName: string) => void;
  customerLoyalty?: CustomerLoyaltyDTO | null;
  checkoutFields?: CheckoutFieldDefinition[];
  workflow?: { enabled: boolean; workflows: Record<string, { name: string; state_field: string; transitions: Array<{ action: string; next_state: string }> }> };
  onSearchCheckoutLinkOptions?: (params: { doctype: string; fieldname: string; query?: string; pos_profile?: string }) => Promise<Array<{ value: string; label: string }>>;
  defaultSaleType?: "Cash Sale" | "Credit Sale";
  error?: string | null;
  isOpen: boolean;
  modesOfPayment: ModeOfPaymentDTO[];
  onClear: () => void;
  onApplyDeliveryCharge?: (amount?: number) => Promise<void>;
  onClose: () => void;
  onConfirm: (
    payments: PaymentInput[],
    idempotencyKey: string,
    isCreditSale: boolean,
    dueDate?: string,
    loyaltyPoints?: number,
    taxId?: string,
	shippingAddressName?: string,
	checkoutFields?: Record<string, string | number | boolean | null>,
  ) => void | Promise<void>;
  onHold: () => void;
  onAttachC2bGatewayPayment?: (params: {
    mode_of_payment: string;
    transaction_reference: string;
    amount: number;
    idempotency_key: string;
  }) => Promise<GatewayPaymentLinkDTO>;
  onSearchC2bGatewayPayments?: (params: {
    mode_of_payment: string;
    query: string;
    limit?: number;
  }) => Promise<C2BGatewayPaymentDTO[]>;
  onCheckGatewayPayment?: (
    gatewayPaymentLink: string,
  ) => Promise<GatewayPaymentLinkDTO>;
  onResolveCustomerPhone?: (params: {
    pos_profile?: string;
    customer: string;
  }) => Promise<CustomerContactPhoneDTO>;
  onCancelGatewayPayment?: (
    gatewayPaymentLink: string,
  ) => Promise<GatewayPaymentLinkDTO>;
  onInitiateGatewayPayment?: (params: {
    mode_of_payment: string;
    amount: number;
		phone_number: string;
		idempotency_key: string;
		account_reference?: string;
  }) => Promise<GatewayPaymentLinkDTO>;
  onPreviewLoyalty: (loyaltyPoints: number) => Promise<InvoiceDTO | null>;
  orderType?: "Sales Invoice" | "Sales Order";
  posProfile?: string;
};

function createIdempotencyKey() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `checkout-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function todayInputValue() {
  const today = new Date();
  const year = today.getFullYear();
  const month = String(today.getMonth() + 1).padStart(2, "0");
  const day = String(today.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function isSuccessfulGatewayLink(link?: GatewayPaymentLinkDTO) {
  return link?.status === "Paid" || link?.status === "Authorized";
}

function isPendingGatewayLink(link?: GatewayPaymentLinkDTO) {
  return link?.status === "Draft" || link?.status === "Pending";
}

export function CheckoutDialog(props: CheckoutDialogProps) {
  if (props.isOpen && props.validating) return <PendingCheckout onBack={props.onClose} />;
  const gate = props.customer?.is_walkin ? props.walkInPin : undefined;
  if (props.isOpen && gate && gate.value === null)
    return <WalkInPinPrompt onChoose={gate.choose} onBack={props.onClose} />;
  return <PaymentDialog {...props} />;
}

function PendingCheckout({ onBack }: { onBack: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog ref={ref} aria-label="Checkout" onCancel={event => { event.preventDefault(); onBack(); }}
      className="m-auto w-[min(24rem,95vw)] rounded-lg border border-outline-variant bg-surface p-5 text-on-surface backdrop:bg-black/30">
      <h2 className="text-lg font-semibold">Checkout</h2>
      <p role="status" className="my-4 flex items-center gap-2 text-sm text-on-surface-variant">
        <Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" /> Confirming totals…
      </p>
      <Button variant="secondary" onClick={onBack}>Back to cart</Button>
    </dialog>
  );
}

function PaymentDialog({
  walkInPin,
  presentation,
  hideCartActions,
  initialGatewayLinks,
  allowCreditSales,
  allowPartialPayment,
  disallowChange,
  requireBankPaymentReference,
	autoAllocatePaymentBalance,
  allowSalesOrderPayments,
  allowDeliveryCharges,
  allowDeliveryChargeChange,
  deliveryChargeItem,
  currency,
  currencyPrecision,
  customer,
  customerAddresses,
  customerAddressesLoading,
  shippingAddressName: selectedShippingAddressName,
  onShippingAddressChange,
  customerLoyalty,
  checkoutFields,
  workflow,
  onSearchCheckoutLinkOptions,
  defaultSaleType,
  error,
  isOpen,
  modesOfPayment,
  onClear,
  onApplyDeliveryCharge,
  onClose,
  onConfirm,
  onHold,
  onAttachC2bGatewayPayment,
  onSearchC2bGatewayPayments,
  onCheckGatewayPayment,
  onResolveCustomerPhone,
  onCancelGatewayPayment,
  onInitiateGatewayPayment,
  onPreviewLoyalty,
  orderType = "Sales Invoice",
  posProfile,
}: CheckoutDialogProps) {
  if (!isOpen) {
    return null;
  }

  return (
    <CheckoutDialogContent
      walkInPin={walkInPin}
      presentation={presentation}
      hideCartActions={hideCartActions}
      initialGatewayLinks={initialGatewayLinks}
      key={`${allowCreditSales ? "credit-enabled" : "credit-disabled"}-${orderType}-${allowSalesOrderPayments ? "deposits" : "no-deposits"}`}
      allowCreditSales={allowCreditSales}
      allowPartialPayment={allowPartialPayment}
      disallowChange={disallowChange}
      requireBankPaymentReference={requireBankPaymentReference}
	  autoAllocatePaymentBalance={autoAllocatePaymentBalance}
      allowSalesOrderPayments={allowSalesOrderPayments}
      allowDeliveryCharges={allowDeliveryCharges}
      allowDeliveryChargeChange={allowDeliveryChargeChange}
      deliveryChargeItem={deliveryChargeItem}
      currency={currency}
      currencyPrecision={currencyPrecision}
      customer={customer}
      customerAddresses={customerAddresses}
      customerAddressesLoading={customerAddressesLoading}
      shippingAddressName={selectedShippingAddressName}
      onShippingAddressChange={onShippingAddressChange}
      customerLoyalty={customerLoyalty}
      checkoutFields={checkoutFields}
      workflow={workflow}
      onSearchCheckoutLinkOptions={onSearchCheckoutLinkOptions}
      defaultSaleType={defaultSaleType}
      error={error}
      modesOfPayment={modesOfPayment}
      onClear={onClear}
      onApplyDeliveryCharge={onApplyDeliveryCharge}
      onClose={onClose}
      onConfirm={onConfirm}
      onHold={onHold}
      onAttachC2bGatewayPayment={onAttachC2bGatewayPayment}
      onSearchC2bGatewayPayments={onSearchC2bGatewayPayments}
      onCheckGatewayPayment={onCheckGatewayPayment}
      onResolveCustomerPhone={onResolveCustomerPhone}
      onCancelGatewayPayment={onCancelGatewayPayment}
      onInitiateGatewayPayment={onInitiateGatewayPayment}
      onPreviewLoyalty={onPreviewLoyalty}
      orderType={orderType}
      posProfile={posProfile}
    />
  );
}

function CheckoutDialogContent({
  walkInPin,
  presentation,
  hideCartActions,
  initialGatewayLinks,
  allowCreditSales,
  allowPartialPayment,
  disallowChange,
  requireBankPaymentReference = false,
	autoAllocatePaymentBalance,
  allowSalesOrderPayments,
  allowDeliveryCharges,
  allowDeliveryChargeChange,
  deliveryChargeItem,
  currency,
  currencyPrecision,
  customer,
  customerAddresses,
  customerAddressesLoading,
  shippingAddressName: selectedShippingAddressName,
  onShippingAddressChange,
  customerLoyalty,
  defaultSaleType,
  error,
  modesOfPayment,
  onClear,
  onApplyDeliveryCharge,
  onClose: onRequestClose,
  onConfirm,
  onHold,
  onAttachC2bGatewayPayment,
  onSearchC2bGatewayPayments,
  onCheckGatewayPayment,
  onResolveCustomerPhone,
  onCancelGatewayPayment,
  onInitiateGatewayPayment,
  onPreviewLoyalty,
  orderType = "Sales Invoice",
	posProfile,
	checkoutFields,
	onSearchCheckoutLinkOptions,
	workflow,
}: Omit<CheckoutDialogProps, "isOpen">) {
  const storedInvoice = useCartStore((s) => s.invoice);
  const storedSubmitting = useCartStore((s) => s.isMutating);
  const invoice = presentation ? presentation.invoice : storedInvoice;
  const [confirming, setConfirming] = useState(false);
  const confirmInFlight = useRef(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement;
    dialogRef.current?.focus();
    return () => { if (previous instanceof HTMLElement && previous.isConnected) previous.focus(); };
  }, []);
  const isSubmitting = confirming || (presentation ? presentation.isSubmitting : storedSubmitting);
  const showToast = useUiFeedbackStore((s) => s.showToast);
  const isSalesOrder = orderType === "Sales Order";
  const transactionDoctype = isSalesOrder ? "Sales Order" : invoice?.doctype || orderType;
  const requireReference = requireBankPaymentReference || isSalesOrder;
  const referenceId = useId();
  const referenceInputs = useRef<Record<string, HTMLInputElement | null>>({});
  const [referenceNumbers, setReferenceNumbers] = useState<Record<string, string>>(() =>
    Object.fromEntries((invoice?.payments || []).map((payment) => [payment.mode_of_payment, payment.reference_no || ""]))
  );
  const [referenceAttempted, setReferenceAttempted] = useState(false);
  const showSalesOrderPayments = isSalesOrder && Boolean(allowSalesOrderPayments);
  const activeWorkflow = workflow?.enabled ? workflow.workflows[transactionDoctype] : undefined;

  const total = getInvoiceTotal(invoice);
  const precision = normalizeCurrencyPrecision(currencyPrecision ?? 2);
  const availableModes = useMemo(
    () =>
      Array.from(
        new Map(
          modesOfPayment.map((mode) => [mode.mode_of_payment, mode]),
        ).values(),
      ),
    [modesOfPayment],
  );
  const scale = currencyScale(precision);
  const showReferenceColumn = requireReference && availableModes.some(
    (mode) => mode.requires_reference && !mode.payment_gateway,
  );
  const paymentColumns = showReferenceColumn
    ? "md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(10rem,1fr)]"
    : "md:grid-cols-[minmax(0,1fr)_minmax(11rem,15rem)]";
  const totalMinor = totalToMinorUnits(total, precision);
  const loyaltyFactor = Number(customerLoyalty?.conversion_factor || 0);
  const availableLoyaltyPoints = Math.max(
    Math.floor(Number(customerLoyalty?.points || 0)),
    0,
  );
  const maximumLoyaltyPoints =
    loyaltyFactor > 0
      ? Math.min(availableLoyaltyPoints, Math.floor(total / loyaltyFactor))
      : 0;
  const [loyaltyInput, setLoyaltyInput] = useState("");
  const [appliedLoyaltyPoints, setAppliedLoyaltyPoints] = useState(
    Math.min(
      Math.floor(Number(invoice?.loyalty_points || 0)),
      maximumLoyaltyPoints,
    ),
  );
  const [appliedLoyaltyAmount, setAppliedLoyaltyAmount] = useState(
    Number(invoice?.loyalty_amount || 0),
  );
  const [loyaltyError, setLoyaltyError] = useState("");
  const [isApplyingLoyalty, setIsApplyingLoyalty] = useState(false);
  const loyaltyAmountMinor = totalToMinorUnits(appliedLoyaltyAmount, precision);
  const payableMinor = Math.max(totalMinor - loyaltyAmountMinor, 0);
  const [amounts, setAmounts] = useState(() =>
    initialGatewayLinks?.length
      ? recoveredAmounts(availableModes, initialGatewayLinks, payableMinor, precision)
      :
    (allowCreditSales && defaultSaleType === "Credit Sale") ||
    (isSalesOrder && Boolean(allowSalesOrderPayments))
      ? Object.fromEntries(
          availableModes.map((mode) => [mode.mode_of_payment, ""]),
        )
      : createInitialPaymentAmounts(availableModes, payableMinor, precision),
  );
  const [focusedPaymentMode, setFocusedPaymentMode] = useState<string | null>(
    null,
  );
  const [isCreditSale, setIsCreditSale] = useState(
    Boolean(
      allowCreditSales &&
      (invoice?.is_credit_sale || defaultSaleType === "Credit Sale"),
    ),
  );
  const today = useMemo(() => todayInputValue(), []);
  const [dueDate, setDueDate] = useState(invoice?.due_date || today);
	const [localShippingAddressName, setLocalShippingAddressName] = useState<string>("");
  const [additionalFields, setAdditionalFields] = useState<Record<string, string>>({});
  const [linkOptions, setLinkOptions] = useState<Record<string, Array<{ value: string; label: string }>>>({});
  const [activeLinkField, setActiveLinkField] = useState<string | null>(null);
  const [linkSearchLoading, setLinkSearchLoading] = useState<string | null>(null);
  const searchLinkField = useCallback((field: CheckoutFieldDefinition, query = "") => {
    if (!onSearchCheckoutLinkOptions) return;
    setLinkSearchLoading(field.fieldname);
	  void onSearchCheckoutLinkOptions({ doctype: field.doctype, fieldname: field.fieldname, query, pos_profile: posProfile })
      .then((options) => setLinkOptions((current) => ({ ...current, [field.fieldname]: options })))
      .catch(() => setLinkOptions((current) => ({ ...current, [field.fieldname]: [] })))
      .finally(() => setLinkSearchLoading((current) => current === field.fieldname ? null : current));
  }, [onSearchCheckoutLinkOptions, posProfile]);
	const configuredFields = useMemo(
		() => (checkoutFields || []).filter((field) => field.doctype === transactionDoctype),
		[checkoutFields, transactionDoctype],
	);
	const requiredFieldMissing = configuredFields.find(
		(field) => field.required && !String(additionalFields[field.fieldname] || "").trim(),
	);

  useEffect(() => {
    const defaultAddress = customerAddresses?.find((address) => address.is_default);
		const nextAddress = selectedShippingAddressName || defaultAddress?.name || customerAddresses?.[0]?.name || "";
		setLocalShippingAddressName(nextAddress);
		if (nextAddress && nextAddress !== selectedShippingAddressName) onShippingAddressChange?.(nextAddress);
	}, [customer?.customer, customerAddresses, onShippingAddressChange, selectedShippingAddressName]);
  const shippingAddressName = selectedShippingAddressName ?? localShippingAddressName;
  const selectedShippingAddress = customerAddresses?.find(
    (address) => address.name === shippingAddressName,
  );
  const deliveryEnabled = Boolean(deliveryChargeItem);
  const [deliveryAmount, setDeliveryAmount] = useState("");
  const [deliveryApplying, setDeliveryApplying] = useState(false);
  const deliveryAppliedAmountRef = useRef<number | null>(null);
  useEffect(() => {
    if (
      allowDeliveryChargeChange === false ||
      !onApplyDeliveryCharge
    ) {
      return;
    }
    const rawAmount = deliveryAmount.trim();
    const amount = rawAmount ? Number(rawAmount) : 0;
    if (rawAmount && (!Number.isFinite(amount) || amount < 0)) return;
    if (deliveryAppliedAmountRef.current === amount) return;

    // Apply after the cashier pauses briefly, rather than waiting for the
    // input to lose focus. This keeps the invoice total and payment allocation
    // in sync while preserving a responsive numeric input.
    const timer = window.setTimeout(() => {
      deliveryAppliedAmountRef.current = amount;
      setDeliveryApplying(true);
      void onApplyDeliveryCharge(amount)
        .catch(() => {
          deliveryAppliedAmountRef.current = null;
        })
        .finally(() => setDeliveryApplying(false));
    }, 350);
    return () => window.clearTimeout(timer);
  }, [
    allowDeliveryChargeChange,
    deliveryAmount,
    onApplyDeliveryCharge,
  ]);
  const [legacyTaxId, setLegacyTaxId] = useState("");
  const pinMode = Boolean(customer?.is_walkin && walkInPin);
  const checkoutTaxId = pinMode ? walkInPin!.value || "" : legacyTaxId;
  const setCheckoutTaxId = pinMode ? walkInPin!.choose : setLegacyTaxId;
  const invalidPin = pinMode && Boolean(checkoutTaxId && !kraPin(checkoutTaxId));
  const [gatewayLinks, setGatewayLinks] = useState<
    Record<string, GatewayPaymentLinkDTO | undefined>
  >(() => Object.fromEntries((initialGatewayLinks || []).map((link) => [link.mode_of_payment, link])));
  const [gatewayPhones, setGatewayPhones] = useState<Record<string, string>>(
    () =>
      customer?.mobile_no
        ? Object.fromEntries(
            availableModes
              .filter((mode) => mode.payment_gateway)
              .map((mode) => [mode.mode_of_payment, customer.mobile_no || ""]),
          )
        : {},
  );
  const [gatewayErrors, setGatewayErrors] = useState<
    Record<string, string | undefined>
  >({});
  const [gatewayBusy, setGatewayBusy] = useState<
    Record<string, string | undefined>
  >({});
  const [activeGatewayMode, setActiveGatewayMode] =
    useState<ModeOfPaymentDTO | null>(null);
  const [c2bQuery, setC2bQuery] = useState("");
  const [c2bResults, setC2bResults] = useState<C2BGatewayPaymentDTO[]>([]);
  const [c2bLoading, setC2bLoading] = useState(false);
  const idempotencyKey = useRef(createIdempotencyKey());
  const searchC2bGatewayPaymentsRef = useRef(onSearchC2bGatewayPayments);
  const checkGatewayPaymentRef = useRef(onCheckGatewayPayment);
  const notifiedGatewayLinksRef = useRef(new Set<string>());
  const autoCheckoutLink = useRef<string | null>(null);
  const resolvedPhoneCustomerRef = useRef<string | undefined>(undefined);
  const isWalkinCustomer = Boolean(customer?.is_walkin);
  useEffect(() => {
    const customerName = customer?.customer;
    if (
      !customerName ||
      customer.mobile_no ||
      !onResolveCustomerPhone ||
      resolvedPhoneCustomerRef.current === customerName
    ) {
      return;
    }
    resolvedPhoneCustomerRef.current = customerName;
    let cancelled = false;
    void onResolveCustomerPhone({
      pos_profile: posProfile,
      customer: customerName,
    })
      .then((resolved) => {
        const phone = resolved.mobile_no?.trim();
        if (cancelled || !phone) return;
        setGatewayPhones((current) => ({
          ...current,
          ...Object.fromEntries(
            availableModes
              .filter(
                (mode) =>
                  mode.payment_gateway && !current[mode.mode_of_payment],
              )
              .map((mode) => [mode.mode_of_payment, phone]),
          ),
        }));
      })
      .catch((phoneError) => {
        console.error("Unable to resolve the customer contact phone", phoneError);
      });
    return () => {
      cancelled = true;
    };
  }, [
    availableModes,
    customer?.customer,
    customer?.mobile_no,
    onResolveCustomerPhone,
    posProfile,
  ]);
  const allocation = calculatePaymentAllocation(
    availableModes,
    amounts,
    payableMinor,
    precision,
  );
  const previousPayableMinor = useRef(payableMinor);
  useEffect(() => {
    const previous = previousPayableMinor.current;
    previousPayableMinor.current = payableMinor;
    if (previous === payableMinor || isCreditSale || !availableModes.length) {
      return;
    }

    // A delivery charge changes the amount due after the cashier has already
    // allocated payment. Keep a fully-paid cash sale fully paid by applying
    // the same delta to the default payment mode. Do not overwrite deliberate
    // partial/split allocations.
    setAmounts((current) => {
      const previousAllocation = calculatePaymentAllocation(
        availableModes,
        current,
        previous,
        precision,
      );
      if (previousAllocation.remainingMinor !== 0) return current;
      const mode =
        availableModes.find((candidate) => candidate.default) ||
        availableModes[0];
      const currentMinor =
        parsePaymentAmount(current[mode.mode_of_payment] || "", precision) ?? 0;
      return {
        ...current,
        [mode.mode_of_payment]: minorUnitsToInput(
          Math.max(currentMinor + payableMinor - previous, 0),
          precision,
        ),
      };
    });
  }, [availableModes, isCreditSale, payableMinor, precision]);
  const hasUnverifiedGatewayPayment = availableModes.some((mode) => {
    if (!mode.payment_gateway) return false;
    const amountMinor = parsePaymentAmount(
      amounts[mode.mode_of_payment] || "",
      precision,
    );
    const existing = gatewayLinks[mode.mode_of_payment];
    if (existing?.handover_required || (existing?.settlement_profile && existing.settlement_profile !== posProfile)) return true;
    if (existing && (isPendingGatewayLink(existing) || isSuccessfulGatewayLink(existing))) {
      return !isSuccessfulGatewayLink(existing) || amountMinor !== totalToMinorUnits(existing.amount, precision);
    }
    if (!amountMinor || amountMinor <= 0) return false;
    return !isSuccessfulGatewayLink(gatewayLinks[mode.mode_of_payment]);
  });
  const exitBlocked = isSubmitting || Object.values(gatewayBusy).some(Boolean) ||
    Object.values(gatewayLinks).some(link => isPendingGatewayLink(link) || (isSuccessfulGatewayLink(link) && !link?.consumed));
  const onClose = () => {
    if (exitBlocked) return;
    onRequestClose();
  };
  const hasNonCashOverpayment = allocation.nonCashMinor > payableMinor;
  const excessCollection = disallowChange && allocation.remainingMinor < 0;
  const isLoyaltySelectionValid = appliedLoyaltyPoints <= maximumLoyaltyPoints;
  const isPayable = !invalidPin && (
    (isSalesOrder && (!showSalesOrderPayments || (!allocation.hasInvalidAmount && !hasNonCashOverpayment))) ||
    (!excessCollection && !hasUnverifiedGatewayPayment &&
      !isApplyingLoyalty &&
      isLoyaltySelectionValid &&
      (!isCreditSale || (dueDate >= today && allocation.allocatedMinor === 0 && !exitBlocked)) &&
      (payableMinor === 0
        ? !allocation.hasInvalidAmount && allocation.allocatedMinor === 0
        : availableModes.length > 0 &&
          (isCreditSale
            ? !allocation.hasInvalidAmount
            : canCompletePaymentAllocation(
                allocation,
                payableMinor,
                Boolean(allowPartialPayment),
              )))));
  const loyaltyInputPoints = /^\d+$/.test(loyaltyInput)
    ? Number(loyaltyInput)
    : null;
  const loyaltyInputError =
    loyaltyInput &&
    (loyaltyInputPoints === null ||
      loyaltyInputPoints <= 0 ||
      loyaltyInputPoints > maximumLoyaltyPoints);
  const applyLoyaltyPoints = async (points: number) => {
    const normalizedPoints = Math.max(
      Math.min(Math.floor(points), maximumLoyaltyPoints),
      0,
    );
    setIsApplyingLoyalty(true);
    setLoyaltyError("");
    try {
      const preview = await onPreviewLoyalty(normalizedPoints);
      const validatedPoints = Math.floor(Number(preview?.loyalty_points || 0));
      const validatedAmount = Number(preview?.loyalty_amount || 0);
      const validatedTotalMinor = totalToMinorUnits(
        preview ? getInvoiceTotal(preview) : total,
        precision,
      );
      const nextPayableMinor = Math.max(
        validatedTotalMinor - totalToMinorUnits(validatedAmount, precision),
        0,
      );
      setAppliedLoyaltyPoints(validatedPoints);
      setAppliedLoyaltyAmount(validatedAmount);
      setLoyaltyInput(validatedPoints ? String(validatedPoints) : "");
      setAmounts(
        isCreditSale
          ? Object.fromEntries(
              availableModes.map((mode) => [mode.mode_of_payment, ""]),
            )
          : createInitialPaymentAmounts(
              availableModes,
              nextPayableMinor,
              precision,
            ),
      );
    } catch (applyError) {
      setLoyaltyError(
        applyError instanceof Error
          ? applyError.message
          : "Unable to validate loyalty redemption",
      );
    } finally {
      setIsApplyingLoyalty(false);
    }
  };
  const isOverpaid = allocation.remainingMinor < 0;
  const balanceLabel = isOverpaid
    ? (excessCollection ? "Excess" : "Change")
    : isCreditSale || (allocation.remainingMinor > 0 && allowPartialPayment)
      ? "Outstanding"
      : "Remaining";
  const balanceMinor = Math.abs(allocation.remainingMinor);
  const paymentStatus = allocation.hasInvalidAmount
    ? "Invalid allocation"
    : hasUnverifiedGatewayPayment
      ? "Gateway verification required"
    : allocation.remainingMinor < 0
      ? (excessCollection ? "Overallocated" : "Change due")
      : allocation.remainingMinor === 0
        ? "Fully allocated"
        : isCreditSale && allocation.allocatedMinor > 0
          ? "Deposit + credit"
          : isCreditSale
            ? "Credit sale"
            : allowPartialPayment && allocation.allocatedMinor > 0
              ? "Partial payment"
              : "Payment incomplete";

  const setPaidGatewayLink = useCallback(
    (modeOfPayment: string, link: GatewayPaymentLinkDTO) => {
      setGatewayLinks((current) => ({ ...current, [modeOfPayment]: link }));
      setGatewayErrors((current) => ({
        ...current,
        [modeOfPayment]: undefined,
      }));
      if (!isSuccessfulGatewayLink(link)) return;

      setAmounts((current) => ({
        ...current,
        [modeOfPayment]: minorUnitsToInput(
          totalToMinorUnits(Number(link.amount || 0), precision),
          precision,
        ),
      }));
      setActiveGatewayMode((current) =>
        current?.mode_of_payment === modeOfPayment ? null : current,
      );
      if (!notifiedGatewayLinksRef.current.has(link.name)) {
        notifiedGatewayLinksRef.current.add(link.name);
        showToast({
          type: "info",
          message: `${modeOfPayment} payment verified successfully.`,
        });
      }
    },
    [precision, showToast],
  );
  const gatewayAmountMinor = (modeOfPayment: string) =>
    parsePaymentAmount(amounts[modeOfPayment] || "", precision) || 0;
  const gatewayLimit = (name: string) => Math.max(0, payableMinor -
    availableModes.reduce((sum, mode) => sum + (mode.mode_of_payment === name ? 0 :
      gatewayAmountMinor(mode.mode_of_payment)), 0));
  const openGatewayDialog = (mode: ModeOfPaymentDTO) => {
    if (isCreditSale) return;
    if (!mode.payment_gateway) return;
    const currentLink = gatewayLinks[mode.mode_of_payment];
    const name = mode.mode_of_payment;
    if (currentLink && (isPendingGatewayLink(currentLink) || isSuccessfulGatewayLink(currentLink))) {
      setAmounts(current => ({ ...current, [name]: minorUnitsToInput(totalToMinorUnits(currentLink.amount, precision), precision) }));
    } else if (!gatewayAmountMinor(name)) {
      const initial = createInitialPaymentAmounts(availableModes, payableMinor, precision);
      const untouchedDefault = availableModes.every(m => (amounts[m.mode_of_payment] || "") === (initial[m.mode_of_payment] || ""));
      setAmounts(untouchedDefault ? allocateAllToMode(availableModes, name, payableMinor, precision)
        : { ...amounts, [name]: minorUnitsToInput(gatewayLimit(name), precision) });
    }
    const customerPhone = customer?.mobile_no?.trim();
    if (customerPhone) {
      setGatewayPhones((current) => ({
        ...current,
        [mode.mode_of_payment]:
          current[mode.mode_of_payment] || customerPhone,
      }));
    }
    setC2bQuery("");
    setC2bResults([]);
    setActiveGatewayMode(mode);
  };
  const runGatewayAction = async (
    modeOfPayment: string,
    action: "stk" | "status" | "c2b" | "cancel",
    fn: () => Promise<GatewayPaymentLinkDTO>,
  ) => {
    setGatewayBusy((current) => ({ ...current, [modeOfPayment]: action }));
    setGatewayErrors((current) => ({ ...current, [modeOfPayment]: undefined }));
    try {
      const link = await fn();
      if ((action === "stk" || action === "c2b") && payableMinor > 0 &&
        gatewayAmountMinor(modeOfPayment) === payableMinor &&
        totalToMinorUnits(link.amount, precision) === payableMinor &&
        !initialGatewayLinks?.some(previous => previous.name === link.name)) {
        autoCheckoutLink.current = link.name;
      }
      setPaidGatewayLink(modeOfPayment, link);
    } catch (gatewayError) {
      setGatewayErrors((current) => ({
        ...current,
        [modeOfPayment]:
          gatewayError instanceof Error
            ? gatewayError.message
            : "Gateway payment failed",
      }));
    } finally {
      setGatewayBusy((current) => ({ ...current, [modeOfPayment]: undefined }));
    }
  };
  const cancelGatewayLink = (modeOfPayment: string) => {
    const link = gatewayLinks[modeOfPayment];
    if (!link || !onCancelGatewayPayment) return;
    void runGatewayAction(modeOfPayment, "cancel", async () => {
      const cancelled = await onCancelGatewayPayment(link.name);
      setAmounts((current) => ({ ...current, [modeOfPayment]: "" }));
      return cancelled;
    });
  };
  useGatewayPaymentRealtime((event) => {
    const matchingMode = availableModes.find((mode) => {
      const currentLink = gatewayLinks[mode.mode_of_payment];
      return (
        currentLink?.name === event.name ||
        (currentLink && event.source_name && currentLink.source_doctype === event.source_doctype &&
          currentLink?.source_name === event.source_name)
      );
    });
    if (!matchingMode) return;
    if (event.pos_profile && posProfile && event.pos_profile !== posProfile && event.settlement_profile !== posProfile)
      return;
    setPaidGatewayLink(matchingMode.mode_of_payment, event);
  });
  const activeGatewayLink = activeGatewayMode
    ? gatewayLinks[activeGatewayMode.mode_of_payment]
    : undefined;
  const activeGatewayLinkName = activeGatewayLink?.name;
  const activeGatewayLinkStatus = activeGatewayLink?.status;
  useEffect(() => {
    checkGatewayPaymentRef.current = onCheckGatewayPayment;
  }, [onCheckGatewayPayment]);
  useEffect(() => {
    const modeOfPayment = activeGatewayMode?.mode_of_payment;
    const linkName = activeGatewayLinkName;
    if (
      !modeOfPayment ||
      !linkName ||
      (activeGatewayLinkStatus !== "Draft" &&
        activeGatewayLinkStatus !== "Pending") ||
      !checkGatewayPaymentRef.current
    ) {
      return;
    }

    let cancelled = false;
    let timeoutId: number | undefined;
    const poll = async () => {
      try {
        const link = await checkGatewayPaymentRef.current?.(linkName);
        if (!cancelled && link) setPaidGatewayLink(modeOfPayment, link);
      } catch (pollError) {
        // Realtime remains the primary confirmation path. A temporary polling
        // failure should not present a payment failure to the cashier.
        console.error("Unable to refresh gateway payment status", pollError);
      } finally {
        if (!cancelled) timeoutId = window.setTimeout(poll, 3000);
      }
    };

    timeoutId = window.setTimeout(poll, 2500);
    return () => {
      cancelled = true;
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
    };
  }, [
    activeGatewayLinkName,
    activeGatewayLinkStatus,
    activeGatewayMode?.mode_of_payment,
    setPaidGatewayLink,
  ]);
  useEffect(() => {
    searchC2bGatewayPaymentsRef.current = onSearchC2bGatewayPayments;
  }, [onSearchC2bGatewayPayments]);
  useEffect(() => {
    const searchC2bGatewayPayments = searchC2bGatewayPaymentsRef.current;
    if (
      !activeGatewayMode?.payment_gateway ||
      !searchC2bGatewayPayments ||
      c2bQuery.trim().length < 3
    ) {
      setC2bResults([]);
      setC2bLoading(false);
      return;
    }
    let cancelled = false;
    setC2bLoading(true);
    const timeout = window.setTimeout(() => {
      searchC2bGatewayPayments({
        mode_of_payment: activeGatewayMode.mode_of_payment,
        query: c2bQuery.trim(),
        limit: 20,
      })
        .then((rows) => {
          if (!cancelled) setC2bResults(rows);
        })
        .catch((searchError) => {
          if (!cancelled) {
            setC2bResults([]);
            setGatewayErrors((current) => ({
              ...current,
              [activeGatewayMode.mode_of_payment]:
                searchError instanceof Error
                  ? searchError.message
                  : "Unable to search C2B payments",
            }));
          }
        })
        .finally(() => {
          if (!cancelled) setC2bLoading(false);
        });
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
    };
  }, [activeGatewayMode, c2bQuery]);

  const confirmCheckout = async () => {
    autoCheckoutLink.current = null;
    if (
      confirmInFlight.current || isSubmitting || deliveryApplying || !isPayable
    ) return;
    if (requiredFieldMissing) {
      showToast({ type: "error", message: `${requiredFieldMissing.label} is required before checkout.` });
      requestAnimationFrame(() => {
        const field = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>("[aria-label]") || [])
          .find(element => element.getAttribute("aria-label") === requiredFieldMissing.label);
        field?.focus();
      });
      return;
    }
    const missingReference = isSalesOrder && !showSalesOrderPayments ? undefined
      : missingBankReference(availableModes, amounts, referenceNumbers, precision, requireReference);
    if (missingReference) {
      setReferenceAttempted(true);
      referenceInputs.current[missingReference.mode_of_payment]?.focus();
      showToast({ type: "error", message: `Enter a reference number for ${missingReference.mode_of_payment}.` });
      return;
    }
    confirmInFlight.current = true;
    setConfirming(true);
    try {
      if (
        deliveryEnabled &&
        onApplyDeliveryCharge &&
        Number.isFinite(Number(deliveryAmount)) &&
        Number(deliveryAmount) > 0
      ) {
        const amount = Number(deliveryAmount);
        setDeliveryApplying(true);
        try {
          await onApplyDeliveryCharge(
            Number.isFinite(amount) && amount > 0 ? amount : undefined,
          );
        } finally {
          setDeliveryApplying(false);
        }
      }
      await onConfirm(
        isCreditSale || (isSalesOrder && !showSalesOrderPayments)
          ? []
          : buildPaymentInputs(availableModes, amounts, precision, referenceNumbers).map(
              (payment) => {
                const gatewayLink =
                  gatewayLinks[payment.mode_of_payment];
                return gatewayLink &&
                  isSuccessfulGatewayLink(gatewayLink)
                  ? {
                      ...payment,
                      gateway_payment_link: gatewayLink.name,
                    }
                  : payment;
              },
            ),
        idempotencyKey.current,
        isSalesOrder ? false : isCreditSale,
        isSalesOrder || isCreditSale ? dueDate : undefined,
        isSalesOrder ? undefined : appliedLoyaltyPoints || undefined,
        isWalkinCustomer
          ? checkoutTaxId.trim() || (pinMode ? "" : undefined)
          : undefined,
        shippingAddressName || undefined,
        additionalFields,
      );
    } catch (cause) {
      showToast({
        type: "error",
        message: cause instanceof Error
          ? cause.message
          : "Checkout could not be completed. Review the sale before retrying.",
      });
    } finally {
      confirmInFlight.current = false;
      setConfirming(false);
    }
  };

  // Only a fresh, explicitly requested full payment can trigger submission.
  // Consume the trigger even if validation prevents submission; retry is manual.
  useEffect(() => {
    if (!autoCheckoutLink.current) return;
    const link = Object.values(gatewayLinks).find(row => row?.name === autoCheckoutLink.current);
    if (!link || isPendingGatewayLink(link)) return;
    autoCheckoutLink.current = null;
    if (link.status === "Paid" && !link.consumed && !link.handover_required &&
      !isSalesOrder && !isCreditSale && !activeWorkflow && !deliveryApplying &&
      (!deliveryAmount || deliveryAppliedAmountRef.current === Number(deliveryAmount)) &&
      totalToMinorUnits(link.amount, precision) === payableMinor && payableMinor > 0 &&
      allocation.remainingMinor === 0 && isPayable) void confirmCheckout();
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-surface lg:bg-black/30 lg:p-4">
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="Checkout" tabIndex={-1}
        onKeyDown={!isSubmitting && !activeGatewayMode ? checkoutShortcut : undefined}
        inert={Boolean(activeGatewayMode)} className="flex h-dvh w-full max-w-7xl flex-col overflow-hidden bg-surface outline-none lg:h-[calc(100dvh-2rem)] lg:max-h-[52rem] lg:rounded-lg lg:border lg:border-outline-variant lg:shadow-lg">
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-outline-variant px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] lg:px-6 lg:py-4">
          <button type="button" onClick={onClose} disabled={exitBlocked} aria-label="Back to cart"
            className="flex size-11 shrink-0 items-center justify-center rounded-md hover:bg-surface-container disabled:opacity-50 lg:hidden">
            <ArrowLeft className="size-5" />
          </button>
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-semibold text-on-surface">Checkout</h2>
            <p className="text-sm text-on-surface-variant">
              {isSalesOrder ? "Sales Order" : "Invoice"}{" "}
              {invoice?.is_local ? "#Draft" : invoice?.name || "#Draft"}
            </p>
          </div>
          <button
            type="button"
            className="hidden rounded-md p-2 hover:bg-surface-container lg:block"
            onClick={onClose}
            data-checkout-close aria-label="Close checkout" title="Close checkout (Esc)"
            disabled={exitBlocked}
          >
            <X className="size-5" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto lg:overflow-hidden">
          <div className="grid min-h-full content-start lg:h-full lg:min-h-0 lg:content-stretch lg:grid-cols-[minmax(0,1.4fr)_minmax(18rem,0.6fr)] lg:divide-x lg:divide-outline-variant">
            <section className="flex min-h-0 flex-col p-4 lg:overflow-y-auto lg:p-6">
              {allowCreditSales && !isSalesOrder ? (
                <div className="order-3 my-1 flex min-h-11 flex-wrap items-center gap-2 py-1">
                  <div className="flex items-center gap-2 text-sm font-medium text-on-surface">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={isCreditSale}
                      aria-label="Enable credit sale"
                      disabled={isSubmitting || (!isCreditSale && exitBlocked)}
                      onClick={() => {
                        if (isSubmitting || (!isCreditSale && exitBlocked)) return;
                        const credit = !isCreditSale;
                        setIsCreditSale(credit);
                        setAmounts(
                          credit
                            ? Object.fromEntries(
                                availableModes.map((mode) => [
                                  mode.mode_of_payment,
                                  "",
                                ]),
                              )
                            : createInitialPaymentAmounts(
                                availableModes,
                                payableMinor,
                                precision,
                              ),
                        );
                      }}
                      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${isCreditSale ? "bg-primary" : "bg-outline"}`}
                    >
                      <span
                        className={`inline-block size-5 rounded-full bg-white shadow transition-transform ${isCreditSale ? "translate-x-5" : "translate-x-0.5"}`}
                      />
                    </button>
                    Credit sale
                  </div>
                  {isCreditSale ? (
                    <label className="flex min-w-48 flex-1 items-center gap-2 text-sm font-medium text-on-surface">
                      Due date
                      <input
                        type="date"
                        min={today}
                        required
                        value={dueDate}
                        onChange={(event) => setDueDate(event.target.value)}
                        className={`h-touch min-w-0 flex-1 rounded-md border bg-surface px-3 text-sm ${isCreditSale ? "border-error" : "border-outline-variant"}`}
                      />
                    </label>
                  ) : null}
                </div>
              ) : null}
              {isSalesOrder ? (
                <div className="order-3 my-3 rounded-md bg-surface-container-low px-3 py-2">
                  <label className="flex min-w-48 items-center gap-2 text-sm font-medium text-on-surface">
                    Delivery date
                    <input
                      type="date"
                      min={today}
                      required
                      aria-label="Sales Order delivery date"
                      value={dueDate}
                      onChange={(event) => setDueDate(event.target.value)}
                      className="h-touch min-w-0 flex-1 rounded-md border border-outline-variant bg-surface px-3 text-sm"
                    />
                  </label>
                </div>
              ) : null}
              {(isWalkinCustomer || (allowDeliveryCharges && deliveryChargeItem) || configuredFields.length > 0) && (
              <CheckoutSection title="Additional invoice details" forceOpen={Boolean(requiredFieldMissing || invalidPin || error)}
                className="order-4 mb-4 border-b border-outline-variant lg:border-0">
              {isWalkinCustomer || (allowDeliveryCharges && deliveryChargeItem) ? (
                <div className="order-4 mb-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {isWalkinCustomer ? (
                    <div className="relative">
                      <span className="pointer-events-none absolute -top-2 left-2 z-10 bg-surface px-1 text-[10px] font-medium text-on-surface-variant">
                        Customer Tax ID
                      </span>
                      <input
                        type="text"
                        value={checkoutTaxId}
                        aria-label={pinMode ? "KRA PIN" : "Customer Tax ID"}
                        aria-invalid={invalidPin}
                        onChange={(event) => setCheckoutTaxId(pinMode ? event.target.value.trim().toUpperCase() : event.target.value)}
                        maxLength={140}
                        placeholder={
                          customer?.tax_id || "PIN / Tax ID for this receipt"
                        }
                        className="h-touch w-full rounded-md border border-outline-variant bg-surface px-3 text-sm"
                      />
                      <span className="mt-1 block text-xs font-normal text-on-surface-variant">
                        {invalidPin ? "Use a letter, nine digits and a final letter." : "Printed on this invoice only."}
                      </span>
                    </div>
                  ) : null}
                  {allowDeliveryCharges && deliveryChargeItem ? (
                    <div className="relative">
                      <span className="pointer-events-none absolute -top-2 left-2 z-10 bg-surface px-1 text-[10px] font-medium text-on-surface-variant">
                        Delivery charge
                      </span>
                      <input
                        className="h-touch w-full rounded-md border border-outline-variant bg-surface px-3 text-right text-sm"
                        type="number"
                        min="0"
                        step="0.01"
                        placeholder="Optional"
                        value={deliveryAmount}
                        disabled={allowDeliveryChargeChange === false}
                        onChange={(event) => setDeliveryAmount(event.target.value)}
                      />
                    </div>
                  ) : null}
                </div>
              ) : null}
              {configuredFields.length ? (
                <div className="order-4 mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {configuredFields.map((field) => (
                    <label key={`${field.doctype}-${field.fieldname}`} className="relative block">
                      <span className="pointer-events-none absolute -top-2 left-2 z-10 bg-surface px-1 text-[10px] font-medium text-on-surface-variant">
                        {field.label}{field.required ? " *" : ""}
                      </span>
                      {field.fieldtype === "Select" ? (
                        <select
                          aria-label={field.label}
                          value={additionalFields[field.fieldname] || ""}
                          onChange={(event) => setAdditionalFields((current) => ({ ...current, [field.fieldname]: event.target.value }))}
                          className="h-touch w-full rounded-md border border-outline-variant bg-surface px-3 text-sm"
                        >
                          <option value="">Select {field.label}</option>
                          {(field.options || "").split(/\r?\n/).map((option) => option.trim()).filter(Boolean).map((option) => <option key={option} value={option}>{option}</option>)}
                        </select>
                      ) : field.fieldtype === "Link" ? (
                        <div className="relative">
                          <input
                            aria-label={field.label}
                            value={additionalFields[field.fieldname] || ""}
                            onFocus={() => {
                              setActiveLinkField(field.fieldname);
                              if (!linkOptions[field.fieldname]) searchLinkField(field);
                            }}
                            onBlur={() => window.setTimeout(() => setActiveLinkField((current) => current === field.fieldname ? null : current), 150)}
                            onChange={(event) => {
                              const value = event.target.value;
                              setAdditionalFields((current) => ({ ...current, [field.fieldname]: value }));
                              searchLinkField(field, value.trim());
                            }}
                            placeholder={field.placeholder || `Search ${field.label}`}
                            className="h-touch w-full rounded-md border border-outline-variant bg-surface px-3 text-sm"
                          />
                          {activeLinkField === field.fieldname ? (
                            <div className="absolute left-0 right-0 top-full z-30 mt-1 max-h-48 overflow-y-auto rounded-md border border-outline-variant bg-surface-container shadow-lg">
                              {linkSearchLoading === field.fieldname ? (
                                <div className="px-3 py-2 text-xs text-on-surface-variant">Searching…</div>
                              ) : (linkOptions[field.fieldname] || []).length ? (
                                (linkOptions[field.fieldname] || []).map((option) => (
                                  <button
                                    key={option.value}
                                    type="button"
                                    className="block w-full px-3 py-2 text-left text-sm hover:bg-surface-container-high"
                                    onMouseDown={(event) => event.preventDefault()}
                                    onClick={() => {
                                      setAdditionalFields((current) => ({ ...current, [field.fieldname]: option.value }));
                                      setActiveLinkField(null);
                                    }}
                                  >
                                    {option.label}
                                  </button>
                                ))
                              ) : (
                                <div className="px-3 py-2 text-xs text-on-surface-variant">No matching records</div>
                              )}
                            </div>
                          ) : null}
                        </div>
                      ) : (
                        <input
                          aria-label={field.label}
                          type={field.fieldtype === "Date" ? "date" : field.fieldtype === "Check" ? "checkbox" : "text"}
                          value={field.fieldtype === "Check" ? undefined : additionalFields[field.fieldname] || ""}
                          checked={field.fieldtype === "Check" ? additionalFields[field.fieldname] === "1" : undefined}
                          onChange={(event) => setAdditionalFields((current) => ({ ...current, [field.fieldname]: field.fieldtype === "Check" ? (event.target.checked ? "1" : "0") : event.target.value }))}
                          placeholder={field.placeholder || undefined}
                          className={field.fieldtype === "Check" ? "size-5" : "h-touch w-full rounded-md border border-outline-variant bg-surface px-3 text-sm"}
                        />
                      )}
                      {field.help_text ? <span className="mt-1 block text-xs text-on-surface-variant">{field.help_text}</span> : null}
                    </label>
                  ))}
                </div>
              ) : null}
              </CheckoutSection>)}
              {activeWorkflow ? (
                <div className="order-4 mb-4 rounded-md bg-primary/10 px-3 py-2 text-sm text-on-surface">
                  Workflow: <strong>{activeWorkflow.name}</strong>
                  {activeWorkflow?.transitions?.length ? " · Actions available after checkout" : ""}
                </div>
              ) : null}
              {customerAddressesLoading || customerAddresses?.length ? (
                <div className="order-4 mb-4 rounded-md bg-surface-container-low px-3 py-2">
                  <label className="block text-sm font-medium text-on-surface">
                    Shipping address
                    <select
                      aria-label="Shipping address"
                      value={shippingAddressName}
                      disabled={customerAddressesLoading}
                      onChange={(event) => {
                        setLocalShippingAddressName(event.target.value);
                        onShippingAddressChange?.(event.target.value);
                      }}
                      className="mt-1 h-touch w-full rounded-md border border-outline-variant bg-surface px-3 text-sm"
                    >
                      {customerAddresses?.map((address) => (
                        <option key={address.name} value={address.name}>
                          {address.address_title || address.name}
                          {address.city ? ` · ${address.city}` : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                  {selectedShippingAddress?.formatted_address ? (
                    <p className="mt-1 text-xs text-on-surface-variant">
                      {selectedShippingAddress.formatted_address}
                    </p>
                  ) : null}
                </div>
              ) : null}
              {customerLoyalty?.enrolled && !isSalesOrder ? (
                <div className="order-3 mb-4 rounded-md border border-tertiary/40 bg-tertiary-container/30 p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Award className="mt-0.5 size-4 shrink-0 text-tertiary" />
                    <span className="text-xs text-on-surface-variant">
                      {availableLoyaltyPoints.toLocaleString()} pts · {formatCurrency(customerLoyalty.redemption_value, currency, precision)}
                    </span>
                    <div className="relative min-w-32 flex-1">
                      <span className="pointer-events-none absolute -top-2 left-2 bg-tertiary-container px-1 text-[10px] font-medium text-on-surface-variant">
                        Loyalty points
                      </span>
                      <input
                        aria-label="Loyalty points to redeem"
                        className="h-9 w-full rounded-md border border-outline-variant bg-surface px-3 text-sm"
                        inputMode="numeric"
                        placeholder="Enter points"
                        value={loyaltyInput}
                        onChange={(event) =>
                          setLoyaltyInput(event.target.value)
                        }
                      />
                    </div>
                        <Button
                          variant="ghost"
                          className="h-9 px-2 text-xs"
                          disabled={!maximumLoyaltyPoints || isApplyingLoyalty}
                          onClick={() =>
                            void applyLoyaltyPoints(maximumLoyaltyPoints)
                          }
                        >
                          Maximum
                        </Button>
                        <Button
                          className="h-9 px-3 text-xs"
                          disabled={
                            Boolean(loyaltyInputError) ||
                            !loyaltyInputPoints ||
                            isApplyingLoyalty
                          }
                          onClick={() =>
                            void applyLoyaltyPoints(loyaltyInputPoints || 0)
                          }
                        >
                          {isApplyingLoyalty ? "Checking..." : "Apply"}
                        </Button>
                  </div>
                      {loyaltyInputError ? (
                        <p className="mt-2 text-xs text-error">
                          Enter between 1 and{" "}
                          {maximumLoyaltyPoints.toLocaleString()} points.
                        </p>
                      ) : null}
                      {loyaltyError ? (
                        <p className="mt-2 text-xs text-error">
                          {loyaltyError}
                        </p>
                      ) : null}
                      {!isLoyaltySelectionValid ? (
                        <p className="mt-2 text-xs text-error">
                          The available balance changed. Apply a valid number of
                          points again.
                        </p>
                      ) : null}
                      {appliedLoyaltyPoints ? (
                        <div className="mt-3 flex items-center justify-between text-xs">
                          <span className="text-on-surface-variant">
                            Applied: {appliedLoyaltyPoints.toLocaleString()}{" "}
                            points ·{" "}
                            {formatCurrency(
                              loyaltyAmountMinor / scale,
                              currency,
                              precision,
                            )}
                          </span>
                          <button
                            type="button"
                            className="font-medium text-error"
                            onClick={() => void applyLoyaltyPoints(0)}
                          >
                            Remove
                          </button>
                        </div>
                      ) : null}
                </div>
              ) : null}
              <div className="order-1">
                {isSalesOrder && !showSalesOrderPayments ? (
                  <div className="mt-6 rounded-md border border-outline-variant bg-surface-container-low p-4 text-sm text-on-surface-variant">
                    This checkout will create a submitted Sales Order. No payment
                    will be collected in this step.
                  </div>
                ) : (
                  <>
                  <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-primary">
                    Payment methods
                  </h3>
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2 lg:hidden">
                    <p className="text-sm text-on-surface-variant">Total payable</p>
                    <p className="text-xl font-semibold tabular-nums text-on-surface [overflow-wrap:anywhere]">{formatCurrency(payableMinor / scale, currency, precision)}</p>
                  </div>
                  <div className="mb-2 grid grid-cols-2 gap-2 lg:grid-cols-3 [&>div]:min-w-0 [&>div]:p-1 lg:[&>div]:p-2 max-lg:[&>div]:bg-transparent max-lg:[&_p]:text-xs">
                    <PaymentSummary
                      label="Allocated"
                      value={formatCurrency(
                        allocation.allocatedMinor / scale,
                        currency,
                        precision,
                      )}
                    />
                    <PaymentSummary
                      label={balanceLabel}
                      value={formatCurrency(
                        balanceMinor / scale,
                        currency,
                        precision,
                      )}
                      invalid={
                        allocation.hasInvalidAmount ||
                        hasNonCashOverpayment ||
                        (allocation.remainingMinor > 0 &&
                          !allowPartialPayment &&
                          !isCreditSale)
                      }
                    />
                    <div className={`col-span-full lg:col-span-1 ${paymentStatus === "Fully allocated" ? "hidden lg:block" : ""}`}>
                      {paymentStatus !== "Fully allocated" && <p role="status" className={`text-sm lg:hidden ${hasUnverifiedGatewayPayment ? "text-warning" : "text-on-surface-variant"}`}>{paymentStatus}</p>}
                      <div className="hidden lg:block"><PaymentSummary
                        label="Status" value={paymentStatus}
                        invalid={!isPayable && !hasUnverifiedGatewayPayment} compact
                      /></div>
                    </div>
                  </div>
                  <fieldset disabled={isCreditSale} className={`my-3 min-w-0 shrink-0 border-0 p-0 lg:h-72 lg:max-h-72 lg:overflow-y-auto lg:rounded-md lg:bg-surface-container-low/70 lg:px-2 ${isCreditSale ? "opacity-50" : ""}`}>
                    <div aria-hidden="true" className={`sticky top-0 z-10 hidden gap-2 bg-surface-container-low px-1 py-2 text-xs font-medium text-on-surface-variant md:grid ${paymentColumns}`}>
                      <span>Amount</span>
                      {showReferenceColumn ? <span>Reference No</span> : null}
                      <span>Payment mode</span>
                    </div>
                    {availableModes.map((mode, index) => {
                      const shortcut = index < 7 ? `F${index + 1}` : undefined;
                      const isGatewayControlled = Boolean(mode.payment_gateway);
                      const amount = amounts[mode.mode_of_payment] ?? "";
                      const gatewayLink = gatewayLinks[mode.mode_of_payment];
                      const gatewayError = gatewayErrors[mode.mode_of_payment];
                      const gatewayPaid = isSuccessfulGatewayLink(gatewayLink);
                      const isAllocated = (parsePaymentAmount(amount, precision) ?? 0) > 0;
                      return (
                        <div
                          key={mode.mode_of_payment}
                          className={`grid grid-cols-[minmax(0,7fr)_minmax(0,3fr)] items-start gap-2 border-b border-outline-variant/40 py-2 last:border-b-0 sm:py-3 ${paymentColumns}`}
                        >
                          <div className="order-1 relative">
                            <span className="pointer-events-none absolute -top-2 left-2 max-w-[90%] truncate bg-surface px-1 text-xs text-on-surface-variant">{mode.mode_of_payment}</span>
                            <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-xs text-on-surface-variant">
                              {currency}
                            </span>
                            <input
                              aria-label={`${mode.mode_of_payment} amount`}
                              disabled={isCreditSale}
                              data-checkout-payment={!isGatewayControlled ? shortcut : undefined}
                              aria-keyshortcuts={!isGatewayControlled ? shortcut : undefined}
                              className={`h-touch w-full rounded-md border border-outline-variant bg-surface pl-12 pr-3 text-right text-sm md:text-left ${isGatewayControlled ? "cursor-pointer" : ""}`}
                              inputMode="decimal"
                              placeholder={minorUnitsToInput(0, precision)}
                              readOnly={isGatewayControlled}
                              value={
                                focusedPaymentMode === mode.mode_of_payment
                                  ? amount
                                  : amount
                                    ? Number.isFinite(Number(amount))
                                      ? new Intl.NumberFormat(undefined, {
                                          useGrouping: true,
                                          minimumFractionDigits: 0,
                                          maximumFractionDigits: precision,
                                        }).format(Number(amount))
                                      : amount
                                    : ""
                              }
                              onFocus={() => {
                                if (!isGatewayControlled) {
                                  setFocusedPaymentMode(mode.mode_of_payment);
                                }
                              }}
                              onBlur={() => setFocusedPaymentMode(null)}
                              onClick={() => {
                                if (isGatewayControlled) openGatewayDialog(mode);
                              }}
                              onChange={(event) => {
                                if (isGatewayControlled) return;
                                setAmounts((current) => {
                                  const next = {
                                    ...current,
                                    [mode.mode_of_payment]: event.target.value,
                                  };
                                  return autoAllocatePaymentBalance
                                    ? allocatePaymentRemainderToNextMode(
                                        availableModes,
                                        next,
                                        mode.mode_of_payment,
                                        payableMinor,
                                        precision,
                                      )
                                    : next;
                                });
                              }}
                            />
                          </div>
                          {requireReference && !isGatewayControlled && mode.requires_reference &&
                          (parsePaymentAmount(amount, precision) || 0) > 0 ? (
                            <div className="order-4 col-span-2 min-w-0 md:order-2 md:col-span-1">
                              <label htmlFor={`${referenceId}-${encodeURIComponent(mode.mode_of_payment)}`} className="mb-1 block text-xs font-medium text-on-surface-variant md:sr-only">
                                Reference No {requireReference ? "*" : "(optional)"}
                              </label>
                              <input
                                id={`${referenceId}-${encodeURIComponent(mode.mode_of_payment)}`}
                                ref={(element) => { referenceInputs.current[mode.mode_of_payment] = element; }}
                                aria-label={`${mode.mode_of_payment} reference number`}
                                aria-invalid={referenceAttempted && requireReference && !referenceNumbers[mode.mode_of_payment]?.trim()}
                                aria-describedby={referenceAttempted && requireReference && !referenceNumbers[mode.mode_of_payment]?.trim() ? `${referenceId}-${encodeURIComponent(mode.mode_of_payment)}-error` : undefined}
                                required={requireReference}
                                placeholder={requireReference ? "Required" : "Optional"}
                                disabled={isSubmitting}
                                value={referenceNumbers[mode.mode_of_payment] || ""}
                                onChange={(event) => setReferenceNumbers((current) => ({ ...current, [mode.mode_of_payment]: event.target.value }))}
                                className="h-touch w-full rounded-md border border-outline-variant bg-surface px-3 text-sm outline-none focus:border-primary"
                              />
                              {referenceAttempted && requireReference && !referenceNumbers[mode.mode_of_payment]?.trim() ? <p id={`${referenceId}-${encodeURIComponent(mode.mode_of_payment)}-error`} className="mt-1 text-xs text-error">Enter the transaction reference.</p> : null}
                            </div>
                          ) : showReferenceColumn ? <div aria-hidden="true" className="order-2 hidden md:block" /> : null}
                          <button
                            type="button"
                            aria-pressed={isAllocated}
                            disabled={isCreditSale}
                            aria-label={isGatewayControlled ? `Verify ${mode.mode_of_payment}` : `Allocate all to ${mode.mode_of_payment}`}
                            data-checkout-payment={isGatewayControlled ? shortcut : undefined}
                            aria-keyshortcuts={isGatewayControlled ? shortcut : undefined}
                            className={`order-3 inline-flex min-h-touch w-full min-w-0 items-center justify-center gap-1 rounded-md border px-2 py-2 text-xs font-semibold transition-colors md:gap-2 md:px-3 md:text-sm ${isAllocated ? "border-primary bg-primary/10 text-primary" : "border-outline-variant bg-surface text-on-surface hover:bg-surface-container"}`}
                            onClick={() => {
                              if (isCreditSale) return;
                              if (isGatewayControlled) {
                                openGatewayDialog(mode);
                                return;
                              }
                              const locked = Object.values(gatewayLinks).filter(
                                (link): link is GatewayPaymentLinkDTO =>
                                  Boolean(link && (isPendingGatewayLink(link) || isSuccessfulGatewayLink(link))),
                              );
                              const remainder = Math.max(0, payableMinor - locked.reduce(
                                (sum, link) => sum + totalToMinorUnits(link.amount, precision), 0));
                              setAmounts({
                                ...allocateAllToMode(availableModes, mode.mode_of_payment, remainder, precision),
                                ...Object.fromEntries(locked.map(link => [link.mode_of_payment,
                                  minorUnitsToInput(totalToMinorUnits(link.amount, precision), precision)])),
                              });
                            }}
                          >
                            <Check aria-hidden="true" className="size-5 shrink-0" />
                          </button>
                          {isGatewayControlled && (gatewayPaid || gatewayLink || gatewayError) ? (
                            <div className={`order-4 flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 text-xs text-on-surface-variant [overflow-wrap:anywhere] ${showReferenceColumn ? "md:col-span-3" : "md:col-span-2"}`}>
                              {gatewayPaid || gatewayLink ? <span className={gatewayPaid ? "font-medium text-secondary" : undefined}>
                                {gatewayPaid
                                  ? "Verified gateway payment"
                                  : `Gateway: ${gatewayLink?.status}`}
                              </span> : null}
                              {gatewayLink?.transaction_reference ? <span>Ref: {gatewayLink.transaction_reference}</span> : null}
                              {gatewayError ? (
                                <span className="text-error">
                                  {gatewayError}
                                </span>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </fieldset>
                  {hasUnverifiedGatewayPayment ? (
                    <div className="mt-2 flex gap-2 rounded-md border border-tertiary/40 bg-tertiary-container/30 p-2 text-xs text-on-tertiary-container">
                      <Smartphone className="size-4 shrink-0" /> Verify the
                      selected gateway payment to continue. Checkout will
                      unlock automatically after confirmation.
                    </div>
                  ) : null}
                  </>
                )}
              </div>
              {(!isSalesOrder || showSalesOrderPayments) && allocation.hasInvalidAmount ? (
                <div className="order-2 flex gap-2 rounded-md border border-error bg-error-container p-3 text-sm text-on-error-container">
                  <AlertCircle className="size-4 shrink-0" /> Enter valid
                  amounts with no more than {precision} decimal places.
                </div>
              ) : null}
              {excessCollection ? (
                <div role="alert" className="order-2 flex gap-2 rounded-md border border-error bg-error-container p-3 text-sm text-on-error-container">
                  <AlertCircle className="size-4 shrink-0" /> Enter the amount kept after giving change. Payments cannot exceed the bill total.
                </div>
              ) : (!isSalesOrder || showSalesOrderPayments) && hasNonCashOverpayment ? (
                <div className="order-2 flex gap-2 rounded-md border border-error bg-error-container p-3 text-sm text-on-error-container">
                  <AlertCircle className="size-4 shrink-0" /> Electronic
                  payments cannot exceed the amount due.
                </div>
              ) : null}
              {error ? (
                <div className="order-2 flex gap-2 rounded-md border border-error bg-error-container p-3 text-sm text-on-error-container">
                  <AlertCircle className="size-4 shrink-0" /> {error}
                </div>
              ) : null}
            </section>
            <InvoiceSummary
              invoice={invoice}
              hiddenItemCode={deliveryChargeItem}
              currency={currency}
              precision={precision}
              allocatedMinor={isSalesOrder && !showSalesOrderPayments ? 0 : allocation.allocatedMinor}
              excessCollection={excessCollection}
              remainingMinor={
                isSalesOrder && !showSalesOrderPayments ? payableMinor : allocation.remainingMinor
              }
              loyaltyAmountMinor={isSalesOrder ? 0 : loyaltyAmountMinor}
            />
          </div>
        </div>
        {isSubmitting ? (
          <p role="status" className="flex shrink-0 items-center gap-2 px-4 py-2 text-sm text-on-surface-variant">
            <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden="true" />
            Finalising checkout… Please wait.
          </p>
        ) : null}
        <div className={`grid shrink-0 grid-cols-2 items-center gap-2 border-t border-outline-variant px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:px-3 lg:py-3 xl:flex xl:px-6${hideCartActions ? " xl:justify-end" : ""}`}>
          <div className="hidden lg:block"><Button
            variant="ghost"
            className="min-w-0 gap-2 px-2 text-xs xl:px-3 xl:text-sm"
            onClick={onClose}
            aria-keyshortcuts="Escape" title="Back (Esc)"
            disabled={exitBlocked}
          >
            Back <kbd aria-hidden="true" className="text-xs opacity-75">Esc</kbd>
          </Button></div>
          {!hideCartActions ? <Button
            variant="dangerOutline"
            className="order-2 min-w-0 gap-1 px-2 text-sm lg:order-none xl:gap-2 xl:px-3"
            onClick={onClear}
            data-checkout-clear aria-keyshortcuts="Shift+Delete" title="Clear cart (Shift+Delete)"
            disabled={exitBlocked}
          >
            <Trash2 className="size-4" /> Clear
            <kbd aria-hidden="true" className="hidden whitespace-nowrap text-xs opacity-75 [@media(pointer:fine)]:inline">Shift+Del</kbd>
          </Button> : null}
          {!hideCartActions ? <Button
            variant="outline"
            className="order-1 min-w-0 gap-1 px-2 text-sm lg:order-none xl:ml-auto xl:min-w-28 xl:gap-2 xl:px-3"
            onClick={onHold}
            data-checkout-hold aria-keyshortcuts="Shift+F8" title="Hold sale (Shift+F8)"
            disabled={exitBlocked}
          >
            <Pause className="size-4" /> Hold
            <kbd aria-hidden="true" className="hidden whitespace-nowrap text-xs opacity-75 [@media(pointer:fine)]:inline">Shift+F8</kbd>
          </Button> : null}
          <Button
            disabled={!isPayable || isSubmitting || deliveryApplying}
            className="order-3 col-span-2 w-full lg:order-none lg:col-span-1 lg:w-auto"
            onClick={confirmCheckout}
            data-checkout-complete aria-keyshortcuts="F8" title="F8 to focus, Enter to confirm"
          >
            <span className="sm:hidden">
              {isSubmitting ? "Processing…" : isSalesOrder ? "Create Sales Order" : "Complete sale"}
            </span>
            <span className="hidden sm:inline">
              {isSubmitting
                ? "Processing…"
                : isSalesOrder
                  ? "Create Sales Order"
                  : isCreditSale
                    ? "Complete credit sale"
                    : "Complete sale"}
              <kbd className="ml-2 hidden text-xs opacity-75 xl:inline">F8 → Enter</kbd>
            </span>
          </Button>
        </div>
      </div>
      {activeGatewayMode ? (
        <GatewayPaymentDialog
          inputAmount={amounts[activeGatewayMode.mode_of_payment] || ""}
          maxMinor={gatewayLimit(activeGatewayMode.mode_of_payment)}
          onAmountChange={value => setAmounts(current => ({ ...current, [activeGatewayMode.mode_of_payment]: value }))}
          autoEligible={!isSalesOrder && !isCreditSale && !activeWorkflow}
          payableMinor={payableMinor}
          amountMinor={gatewayAmountMinor(activeGatewayMode.mode_of_payment)}
          busy={gatewayBusy[activeGatewayMode.mode_of_payment]}
          c2bLoading={c2bLoading}
          c2bQuery={c2bQuery}
          c2bResults={c2bResults}
          currency={currency}
          error={gatewayErrors[activeGatewayMode.mode_of_payment]}
          gatewayLink={gatewayLinks[activeGatewayMode.mode_of_payment]}
          mode={activeGatewayMode}
          phone={gatewayPhones[activeGatewayMode.mode_of_payment] || ""}
          precision={precision}
          onAttachC2b={(payment) =>
            void runGatewayAction(
              activeGatewayMode.mode_of_payment,
              "c2b",
              () =>
                onAttachC2bGatewayPayment?.({
                  mode_of_payment: activeGatewayMode.mode_of_payment,
                  transaction_reference: payment.transaction_id,
                  amount:
                    gatewayAmountMinor(activeGatewayMode.mode_of_payment) /
                    scale,
                  idempotency_key: `${idempotencyKey.current}:${activeGatewayMode.mode_of_payment}:c2b:${payment.transaction_id}`,
                }) as Promise<GatewayPaymentLinkDTO>,
            )
          }
          onCancel={() => cancelGatewayLink(activeGatewayMode.mode_of_payment)}
          onCheckStatus={() => {
            const gatewayLink = gatewayLinks[activeGatewayMode.mode_of_payment];
            if (!gatewayLink) return;
            void runGatewayAction(
              activeGatewayMode.mode_of_payment,
              "status",
              () =>
                onCheckGatewayPayment?.(
                  gatewayLink.name,
                ) as Promise<GatewayPaymentLinkDTO>,
            );
          }}
          onClose={() => setActiveGatewayMode(null)}
          onInitiateStk={() =>
            void runGatewayAction(
              activeGatewayMode.mode_of_payment,
              "stk",
              () =>
                onInitiateGatewayPayment?.({
                  mode_of_payment: activeGatewayMode.mode_of_payment,
                  amount:
                    gatewayAmountMinor(activeGatewayMode.mode_of_payment) /
                    scale,
                  phone_number:
                    gatewayPhones[activeGatewayMode.mode_of_payment] || "",
                  idempotency_key: `${idempotencyKey.current}:${activeGatewayMode.mode_of_payment}:stk${activeGatewayLink && ["Failed", "Cancelled", "Expired"].includes(activeGatewayLink.status) ? ":" + activeGatewayLink.name : ""}`,
	                  account_reference: invoice?.name,
                }) as Promise<GatewayPaymentLinkDTO>,
            )
          }
          onPhoneChange={(value) =>
            setGatewayPhones((current) => ({
              ...current,
              [activeGatewayMode.mode_of_payment]: value,
            }))
          }
          onSearchChange={setC2bQuery}
        />
      ) : null}
    </div>
  );
}

function InvoiceSummary({
  invoice,
  hiddenItemCode,
  currency,
  precision,
  allocatedMinor,
  remainingMinor,
  loyaltyAmountMinor,
  excessCollection,
}: {
  invoice: ReturnType<typeof useCartStore.getState>["invoice"];
  hiddenItemCode?: string | null;
  currency?: string;
  precision: number;
  allocatedMinor: number;
  remainingMinor: number;
  loyaltyAmountMinor: number;
  excessCollection?: boolean;
}) {
  const scale = currencyScale(precision);
  const taxes = invoice?.taxes || [];
  return (
    <CheckoutSection title="Invoice summary"
      contentClassName="lg:!flex lg:flex-col"
      subtitle={`${invoice?.customer_name || invoice?.customer || "Walk-in customer"} · ${invoice?.items?.length || 0} items`}
      className="order-last mx-4 border-b border-outline-variant lg:m-0 lg:flex lg:min-h-0 lg:flex-col lg:border-0 lg:bg-surface-container-low lg:p-6">
      <h3 className="hidden font-semibold text-on-surface lg:block">Invoice summary</h3>
      <div className="mt-4">
        <p className="text-xs text-on-surface-variant">Customer</p>
        <p className="font-medium text-on-surface">
          {invoice?.customer_name || invoice?.customer || "Walk-in Customer"}
        </p>
      </div>
      <div className="mt-5 flex min-h-0 flex-1 flex-col">
        <p className="text-xs font-medium uppercase tracking-wide text-on-surface-variant">
          Items
        </p>
        <div className="mt-2 max-h-56 min-h-0 space-y-2 overflow-y-auto pr-1 lg:max-h-none lg:flex-1">
          {invoice?.items?.filter((item) => item.item_code !== hiddenItemCode).map((item) => (
            <div
              key={item.row_name}
              className="grid grid-cols-[minmax(0,1fr)_auto_auto] gap-3 text-sm"
            >
              <span className="min-w-0 text-on-surface">
                <span className="block truncate">{item.item_name}</span>
                {Number(item.distributed_discount_amount) > 0 ? (
                  <span className="block text-xs text-on-surface-variant">
                    Additional discount (excl.): {formatCurrency(item.distributed_discount_amount, currency, precision)}
                  </span>
                ) : null}
              </span>
              <span className="text-on-surface-variant">×{item.qty}</span>
              <span className="font-medium text-on-surface">
                {formatCurrency(item.amount, currency, precision)}
              </span>
            </div>
          ))}
        </div>
      </div>
      <div className="mt-5 space-y-2 border-t border-outline-variant pt-4 text-sm">
        <SummaryRow
          label="Subtotal"
          value={formatCurrency(invoice?.totals.net_total, currency, precision)}
        />
        {taxes.map((tax, index) => (
          <SummaryRow
            key={`${tax.account_head || tax.description}-${index}`}
            label={`${tax.description || tax.account_head || "Tax"}${tax.rate ? ` ${tax.rate}%` : ""}`}
            value={formatCurrency(tax.tax_amount, currency, precision)}
          />
        ))}
        <SummaryRow
          label="Grand total"
          value={formatCurrency(getInvoiceTotal(invoice), currency, precision)}
          strong
        />
        {loyaltyAmountMinor ? (
          <SummaryRow
            label="Loyalty redemption"
            value={`−${formatCurrency(loyaltyAmountMinor / scale, currency, precision)}`}
          />
        ) : null}
        {loyaltyAmountMinor ? (
          <SummaryRow
            label="Amount payable"
            value={formatCurrency(
              (totalToMinorUnits(getInvoiceTotal(invoice), precision) -
                loyaltyAmountMinor) /
                scale,
              currency,
              precision,
            )}
            strong
          />
        ) : null}
        <SummaryRow
          label="Paid"
          value={formatCurrency(allocatedMinor / scale, currency, precision)}
        />
        <SummaryRow
          label={excessCollection ? "Excess" : remainingMinor < 0 ? "Change" : "Balance"}
          value={formatCurrency(
            Math.abs(remainingMinor) / scale,
            currency,
            precision,
          )}
          strong
        />
      </div>
    </CheckoutSection>
  );
}

function GatewayPaymentDialog({
  inputAmount, maxMinor, onAmountChange, autoEligible, payableMinor,
  amountMinor,
  busy,
  c2bLoading,
  c2bQuery,
  c2bResults,
  currency,
  error,
  gatewayLink,
  mode,
  phone,
  precision,
  onAttachC2b,
  onCancel,
  onCheckStatus,
  onClose,
  onInitiateStk,
  onPhoneChange,
  onSearchChange,
}: {
  inputAmount: string;
  maxMinor: number;
  payableMinor: number;
  autoEligible: boolean;
  onAmountChange: (value: string) => void;
  amountMinor: number;
  busy?: string;
  c2bLoading: boolean;
  c2bQuery: string;
  c2bResults: C2BGatewayPaymentDTO[];
  currency?: string;
  error?: string;
  gatewayLink?: GatewayPaymentLinkDTO;
  mode: ModeOfPaymentDTO;
  phone: string;
  precision: number;
  onAttachC2b: (payment: C2BGatewayPaymentDTO) => void;
  onCancel: () => void;
  onCheckStatus: () => void;
  onClose: () => void;
  onInitiateStk: () => void;
  onPhoneChange: (value: string) => void;
  onSearchChange: (value: string) => void;
}) {
  const scale = currencyScale(precision);
  const paid = isSuccessfulGatewayLink(gatewayLink);
  const [activeTab, setActiveTab] = useState<"stk" | "c2b">(
    gatewayLink?.source_doctype === "KE C2B Payment Register" ? "c2b" : "stk",
  );
  const pendingGateway = isPendingGatewayLink(gatewayLink);
  const blocking = Boolean(busy) || pendingGateway;
  const validAmount = amountMinor > 0 && amountMinor <= maxMinor;
  const [showManualCheck, setShowManualCheck] = useState(false);
  const c2bSearchReady = c2bQuery.trim().length >= 3;
  const selectedC2bName =
    gatewayLink?.source_doctype === "KE C2B Payment Register"
      ? gatewayLink.source_name
      : undefined;

  useEffect(() => {
    if (!pendingGateway) return;
    const timeoutId = window.setTimeout(() => setShowManualCheck(true), 15000);
    return () => window.clearTimeout(timeoutId);
  }, [gatewayLink?.name, pendingGateway]);

  if (blocking) {
    const heading = busy === "cancel" ? "Cancelling payment request"
      : pendingGateway ? "Waiting for payment confirmation"
      : busy === "stk" ? "Sending payment prompt" : "Verifying payment";
    return (
      <div role="dialog" aria-modal="true" aria-label="Gateway payment status"
        className="fixed inset-0 z-[60] grid place-items-center overflow-y-auto bg-black/75 p-4 backdrop-blur-sm">
        <section className="w-full max-w-md rounded-xl border border-outline-variant bg-surface p-6 text-center shadow-2xl">
          <div role="status" aria-live="polite">
            <Loader2 aria-hidden="true" className="mx-auto mb-4 size-10 motion-safe:animate-spin text-primary" />
            <h3 className="text-xl font-semibold text-on-surface">{heading}</h3>
            <p className="my-3 text-2xl font-semibold tabular-nums">{formatCurrency(pendingGateway && gatewayLink ? gatewayLink.amount : amountMinor / scale, currency, precision)}</p>
            <p className="text-sm text-on-surface-variant">{mode.mode_of_payment}</p>
          </div>
          {error && <p role="alert" className="mt-3 text-sm text-error">{error}</p>}
          {pendingGateway && (
            <div className="mt-6 flex flex-wrap justify-center gap-2">
              {showManualCheck && <Button variant="secondary" disabled={Boolean(busy)} onClick={onCheckStatus}>Check status</Button>}
              <Button variant="ghost" disabled={Boolean(busy)} onClick={onCancel}>Cancel request</Button>
            </div>
          )}
        </section>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-3">
      <div className="flex h-[calc(100dvh-1.5rem)] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-outline-variant bg-surface shadow-2xl sm:h-[48rem] sm:max-h-[calc(100dvh-2rem)]">
        <div className="flex items-start justify-between gap-4 border-b border-outline-variant px-5 py-4">
          <div>
            <h3 className="text-lg font-semibold text-on-surface">
              {mode.mode_of_payment} gateway payment
            </h3>
            <p className="text-sm text-on-surface-variant">
              Verify payment through{" "}
              {mode.payment_gateway}.
            </p>
          </div>
          <button
            type="button"
            className="rounded-md p-2 text-on-surface-variant hover:bg-surface-container disabled:cursor-not-allowed disabled:opacity-40"
            disabled={blocking}
            title={
              blocking
                ? "This payment is still pending"
                : "Close gateway payment"
            }
            onClick={onClose}
          >
            <X className="size-5" />
          </button>
        </div>
        <div className="grid grid-cols-2 border-b border-outline-variant px-5 pt-4">
          <button
            type="button"
            className={`flex h-12 items-center justify-center gap-2 rounded-t-lg border border-b-0 text-sm font-medium transition-colors ${
              activeTab === "stk"
                ? "border-primary bg-primary-container/20 text-primary"
                : "border-transparent text-on-surface-variant hover:bg-surface-container"
            }`}
            onClick={() => setActiveTab("stk")}
          >
            <Smartphone className="size-4" />
            STK Push
          </button>
          <button
            type="button"
            className={`flex h-12 items-center justify-center gap-2 rounded-t-lg border border-b-0 text-sm font-medium transition-colors ${
              activeTab === "c2b"
                ? "border-primary bg-primary-container/20 text-primary"
                : "border-transparent text-on-surface-variant hover:bg-surface-container"
            }`}
            onClick={() => setActiveTab("c2b")}
          >
            <CreditCard className="size-4" />
            C2B Payment
          </button>
        </div>
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-5">
          <label className="mb-3 block text-sm font-medium">
            Amount {currency ? `(${currency})` : ""}
            <input
              aria-label={`${mode.mode_of_payment} gateway amount`}
              className="mt-1 h-touch w-full rounded-md border border-outline-variant bg-surface px-3"
              inputMode="decimal" value={inputAmount} readOnly={blocking || paid}
              onChange={event => onAmountChange(event.target.value)}
            />
          </label>
          {!validAmount && !paid && !pendingGateway ? (
            <p className="mb-2 text-sm text-error">Enter an amount above zero and no more than {formatCurrency(maxMinor / scale, currency, precision)}.</p>
          ) : autoEligible && validAmount && amountMinor === payableMinor && !paid ? (
            <p className="mb-2 text-sm text-on-surface-variant">Paying in full will complete the sale once payment is confirmed and checkout details are complete.</p>
          ) : null}
          {activeTab === "stk" ? (
            <section className="flex min-h-0 flex-1 rounded-lg border border-outline-variant bg-surface-container-low p-4">
              <div className="flex min-h-0 w-full gap-4">
                <div className="flex size-11 shrink-0 items-center justify-center rounded-full bg-primary-container/30 text-primary">
                  <Smartphone className="size-5" />
                </div>
                <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                  <h4 className="font-medium text-on-surface">
                    Send prompt to customer
                  </h4>
                  <p className="mt-1 text-sm text-on-surface-variant">
                    Enter the customer's phone number to send an STK push
                    request.
                  </p>
                  <input
                    aria-label={`${mode.mode_of_payment} phone number`}
                    className="mt-4 h-touch w-full rounded-md border border-outline-variant bg-surface px-3 text-sm"
                    inputMode="tel"
                    placeholder="Phone number"
                    value={phone}
                    onChange={(event) => onPhoneChange(event.target.value)}
                  />
                  <Button
                    className="mt-3 w-full gap-2"
                    disabled={!validAmount || paid || blocking}
                    onClick={onInitiateStk}
                  >
                    {paid ? (
                      <CheckCircle2 className="size-4" />
                    ) : busy === "stk" ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <Smartphone className="size-4" />
                    )}
                    {paid
                      ? "Payment verified"
                      : gatewayLink
                        ? "Retry STK"
                        : "Send STK"}
                  </Button>
                  <p className="mt-3 text-xs text-on-surface-variant">
                    An STK prompt will be sent to the customer's phone.
                  </p>
                </div>
              </div>
            </section>
          ) : (
            <section className="flex min-h-0 flex-1 rounded-lg border border-outline-variant bg-surface-container-low p-4">
              <div className="flex min-h-0 w-full gap-4">
                <div className="flex size-11 shrink-0 items-center justify-center rounded-full bg-primary-container/30 text-primary">
                  <CreditCard className="size-5" />
                </div>
                <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                  <h4 className="font-medium text-on-surface">
                    Find customer payment
                  </h4>
                  <p className="mt-1 text-sm text-on-surface-variant">
                    Search by customer name, transaction ID, or phone number to
                    find C2B payments.
                  </p>
                  <div className="relative mt-4">
                    <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-on-surface-variant" />
                    <input
                      aria-label={`${mode.mode_of_payment} C2B search`}
                      className="h-touch w-full rounded-md border border-outline-variant bg-surface pl-9 pr-3 text-sm"
                      placeholder="Search C2B payments"
                      value={c2bQuery}
                      onChange={(event) => onSearchChange(event.target.value)}
                    />
                  </div>
                  <div className="mt-3 min-h-0 flex-1 overflow-y-auto rounded-lg border border-outline-variant bg-surface">
                    {!c2bSearchReady ? (
                      <p className="p-3 text-sm text-on-surface-variant">
                        Enter at least 3 characters to search.
                      </p>
                    ) : c2bLoading ? (
                      <p className="p-3 text-sm text-on-surface-variant">
                        Searching...
                      </p>
                    ) : c2bResults.length ? (
                      <div className="divide-y divide-outline-variant">
                        {c2bResults.map((payment) => {
                          const matchesAmount =
                            totalToMinorUnits(
                              Number(payment.amount || 0),
                              precision,
                            ) === amountMinor;
                          const selected = selectedC2bName === payment.name;
                          return (
                            <button
                              type="button"
                              key={payment.name}
                              className={`grid w-full grid-cols-[auto_1fr] gap-3 px-3 py-3 text-left transition-colors hover:bg-surface-container disabled:cursor-not-allowed disabled:opacity-60 md:grid-cols-[auto_1.2fr_1fr_1fr] ${
                                selected ? "bg-primary-container/20" : ""
                              }`}
                              disabled={!validAmount || !matchesAmount || paid || blocking}
                              onClick={() => onAttachC2b(payment)}
                            >
                              <span
                                className={`mt-1 flex size-4 items-center justify-center rounded-full border ${
                                  selected
                                    ? "border-primary bg-primary text-on-primary"
                                    : "border-outline"
                                }`}
                              >
                                {selected ? <Check className="size-3" /> : null}
                              </span>
                              <span className="min-w-0">
                                <span className="block truncate text-sm font-medium text-on-surface">
                                  {payment.party_name ||
                                    payment.customer ||
                                    "Unknown payer"}
                                </span>
                                <span className="block truncate text-xs text-on-surface-variant">
                                  {payment.party_phone || "No phone"}
                                </span>
                              </span>
                              <span className="min-w-0 text-sm text-on-surface md:pt-1">
                                {payment.transaction_id}
                              </span>
                              <span className="text-sm font-medium text-on-surface md:pt-1">
                                {formatCurrency(
                                  payment.amount,
                                  payment.currency || currency,
                                  precision,
                                )}
                              </span>
                              {!matchesAmount ? (
                                <span className="col-span-full pl-7 text-xs text-error">
                                  Amount does not match this allocation.
                                </span>
                              ) : null}
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="p-3 text-sm text-on-surface-variant">
                        No matching C2B payments found.
                      </p>
                    )}
                  </div>
                </div>
              </div>
            </section>
          )}
          <div className="mt-4 grid shrink-0 gap-3 rounded-lg border border-outline-variant bg-primary-container/10 p-4 text-sm sm:grid-cols-2">
            <div>
              <p className="text-xs text-on-surface-variant">Channel</p>
              <p className="mt-1 font-medium text-on-surface">
                {mode.mode_of_payment}
              </p>
            </div>
            <div>
              <p className="text-xs text-on-surface-variant">Gateway</p>
              <p className="mt-1 font-medium text-on-surface">
                {mode.payment_gateway}
              </p>
            </div>
          </div>
          {error ? <p className="mt-3 text-sm text-error">{error}</p> : null}
        </div>
        <div className="flex flex-wrap justify-end gap-3 border-t border-outline-variant px-5 py-4">
          <Button
            variant="ghost"
            disabled={!gatewayLink || paid || Boolean(busy)}
            onClick={onCancel}
          >
            {busy === "cancel" ? "Cancelling..." : "Cancel"}
          </Button>
        </div>
      </div>
    </div>
  );
}

function SummaryRow({
  label,
  value,
  strong = false,
}: {
  label: string;
  value: string;
  strong?: boolean;
}) {
  return (
    <div
      className={`flex justify-between gap-4 ${strong ? "font-semibold text-on-surface" : "text-on-surface-variant"}`}
    >
      <span>{label}</span>
      <span className="min-w-0 text-right tabular-nums text-on-surface [overflow-wrap:anywhere]">{value}</span>
    </div>
  );
}

function PaymentSummary({
  label,
  value,
  invalid = false,
  compact = false,
}: {
  label: string;
  value: string;
  invalid?: boolean;
  compact?: boolean;
}) {
  return (
    <div
      className={`rounded-md p-3 ${invalid ? "bg-error-container" : "bg-surface-container-low"}`}
    >
      <p
        className={`text-xs ${invalid ? "text-on-error-container" : "text-on-surface-variant"}`}
      >
        {label}
      </p>
      <p
        className={`mt-1 font-semibold tabular-nums [overflow-wrap:anywhere] ${compact ? "text-sm" : ""} ${invalid ? "text-on-error-container" : "text-on-surface"}`}
      >
        {value}
      </p>
    </div>
  );
}
