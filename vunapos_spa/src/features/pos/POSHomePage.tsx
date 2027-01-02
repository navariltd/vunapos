import { profileNavigation } from "../../components/layout/profileNavigation";
import { requiresManualSelection } from "../../lib/catalogueSearch";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { FrappeContext, useFrappePostCall } from "frappe-react-sdk";
import { useRetailStockRows } from "./hooks/useRetailStockRows";
import { Loader2, RefreshCw, ShoppingCart, X } from "lucide-react";

import type {
	CustomerAddressDTO,
  HeldInvoiceDTO,
  ItemDTO,
  PaymentInput,
} from "./types";
import {
  getInvoiceTotal,
  getPaymentModes,
  normalizeDefaultCustomer,
} from "./utils";
import {
	getCustomerFromPath,
	getInvoiceDoctypeFromPath,
	getInvoiceFromPath,
  navigateToPosPage,
  useNavigationStore,
} from "../../lib/stores/navigationStore";
import { autoPrintCheckoutReceipt, printCheckoutReceiptInBrowser } from "../../services/checkoutPrinting";
import {
  resolveBarcode,
  getItemDetails,
  getStockBalances, subscribeStockBalances,
  getCustomerAddresses,
  searchCheckoutLinkOptions,
  getProductBundle,
  getTemplateVariants,
  vunaMethods,
  VunaApiError,
} from "../../services/vunaApi";
import { CartPanel } from "./components/CartPanel";
import { CartHeader } from "./components/CartHeader";
import { Button } from "../../components/ui/Button";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog";
import { CustomersPage } from "../customers/CustomersPage";
import { CustomerDetailsPage } from "../customers/CustomerDetailsPage";
import { PaymentsPage } from "../payments/PaymentsPage";
import { CheckoutDialog } from "./components/CheckoutDialog";
import { kraPin } from "./kraPin";
import { CloseShiftPage } from "./components/CloseShiftPage";
import { InvoicesPage } from "./components/InvoicesPage";
import { InvoiceDetailsPage } from "./components/InvoiceDetailsPage";
import { SellingWorkspace } from "./components/SellingWorkspace";
import { dismissCatalogueSearchAfterAdd } from "./catalogueSearchKeyboard";
import type { CatalogueView } from "./components/ItemSearch";
import { UserProfilePage } from "./components/UserProfilePage";
import { BarcodeScannerDialog } from "./components/BarcodeScannerDialog";
import {
  VariantPickerDialog,
  type TemplateVariant,
} from "./components/VariantPickerDialog";
import {
  ProductBundleDialog,
  type ProductBundleDetails,
} from "./components/ProductBundleDialog";
import { ManagerPinDialog } from "./components/ManagerPinDialog";
import { SalespersonPinLock } from "./components/SalespersonPinLock";
import { useBootstrapData } from "./hooks/useBootstrapData";
import { useCartActions } from "./hooks/useCartActions";
import { useConnectivity } from "./hooks/useConnectivity";
import { VerifiedPosSessionContext } from "./VerifiedPosSessionContext";
import { useHeldInvoicesView } from "./hooks/useHeldInvoicesView";
import { useItemSearch } from "./hooks/useItemSearch";
import { useGatewayPayments } from "./hooks/useGatewayPayments";
import { retailConfigurationRefresh, useConfigurationRealtime } from "./hooks/useConfigurationRealtime";
import { useCheckoutQueueRealtime } from "./hooks/useCheckoutQueueRealtime";
import { useCustomerLoyalty } from "./hooks/useCustomerLoyalty";
import { getActiveCustomer, getCartLineId, refreshSoldItemStock, useCartStore } from "./stores/cartStore";
import { useUiFeedbackStore } from "./stores/uiFeedbackStore";
import { hydrate, refreshPaymentModes } from "../../lib/cacheEngine";
import type { OrderType } from "../../components/layout/Header";

type POSHomePageProps = {
  bootstrap?: ReturnType<typeof useBootstrapData>;
  orderType?: OrderType;
  salesperson?: { name: string; displayName: string; token: string } | null;
  salespersonLocked?: boolean;
	onSalespersonVerified?: (salesperson: { name: string; displayName: string; token: string; expiresIn: number }) => void;
  onLockSalesperson?: () => void;
};

function getCheckoutErrorMessage(error: unknown) {
  if (error instanceof VunaApiError) {
    if (error.code === "PAYMENT_TOTAL_MISMATCH") {
      return "Payment amount must match the invoice total.";
    }
    if (error.code === "INVOICE_ALREADY_SUBMITTED") {
      return "This invoice has already been submitted.";
    }
    if (error.code === "EMPTY_INVOICE") {
      return "Add at least one item before checkout.";
    }
    if (error.code === "SERVICE_ITEMS_DISABLED") {
      return "Service items are disabled for this POS Profile.";
    }
    if (error.code === "INVALID_DELIVERY_CHARGE_ITEM") {
      return "The configured Delivery Charge Item must have Maintain Stock disabled.";
    }
    if (error.code === "DUPLICATE_DELIVERY_CHARGE") {
      return "Only one Delivery Charge line is allowed on an invoice.";
    }
  }
  return error instanceof Error ? error.message : "Checkout failed";
}

function FeatureDisabled({
  title,
  message,
}: {
  title: string;
  message: string;
}) {
  return (
    <section className="flex min-h-0 flex-1 items-center justify-center border-t border-outline-variant bg-surface p-6">
      <div className="max-w-md rounded-lg border border-outline-variant bg-surface-container-low p-6 text-center">
        <h2 className="text-lg font-semibold text-on-surface">{title}</h2>
        <p className="mt-2 text-sm text-on-surface-variant">{message}</p>
        <Button className="mt-4" onClick={() => navigateToPosPage("Home")}>
          Back to POS
        </Button>
      </div>
    </section>
  );
}

export function POSHomePage({
  bootstrap: providedBootstrap,
  orderType = "Sales Invoice",
  salesperson,
  salespersonLocked = false,
  onSalespersonVerified,
  onLockSalesperson,
}: POSHomePageProps) {
  const [catalogueView, setCatalogueView] = useState<CatalogueView>(() => {
    if (typeof window === "undefined") return "grid";
    return window.localStorage.getItem("vunapos.catalogue-view") === "list" ? "list" : "grid";
  });
  const [itemSearchQuery, setItemSearchQuery] = useState("");
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  const openingCheckout = useRef<AbortController | null>(null);
  const [validatingCheckout, setValidatingCheckout] = useState(false);
  useEffect(() => () => openingCheckout.current?.abort(), []);
  const closeCheckout = () => {
    openingCheckout.current?.abort();
    openingCheckout.current = null;
    setIsCheckoutOpen(false);
    setValidatingCheckout(false);
  };
  const [lastAddedLine, setLastAddedLine] = useState<string>();
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [isBarcodeScannerOpen, setIsBarcodeScannerOpen] = useState(false);
  const [variantPickerItem, setVariantPickerItem] = useState<ItemDTO | null>(null);
  const [variantOptions, setVariantOptions] = useState<TemplateVariant[]>([]);
  const [variantError, setVariantError] = useState<string | null>(null);
  const [bundleItem, setBundleItem] = useState<ItemDTO | null>(null);
  const [bundleDetails, setBundleDetails] = useState<ProductBundleDetails | null>(null);
  const [bundleError, setBundleError] = useState<string | null>(null);
  const [pendingItemCode, setPendingItemCode] = useState<string | null>(null);
  const [pullDistance, setPullDistance] = useState(0);
  const [isPullRefreshing, setIsPullRefreshing] = useState(false);
  const pullStartY = useRef<number | null>(null);
  const [clearCartConfirmation, setClearCartConfirmation] = useState<{
    closeCheckout: boolean;
  } | null>(null);
  const [managerPinTarget, setManagerPinTarget] = useState<string | null>(null);
  const [clearNeedsPin, setClearNeedsPin] = useState(false);
  const [customerAddresses, setCustomerAddresses] = useState<CustomerAddressDTO[]>([]);
  const [customerAddressesLoading, setCustomerAddressesLoading] = useState(false);
  const [customerAddressesCustomer, setCustomerAddressesCustomer] = useState<string | null>(null);
  const [shippingAddressName, setShippingAddressName] = useState<string>("");
  const lastAutoAddedSearch = useRef("");
  const activePage = useNavigationStore((s) => s.activePage);
  const currentPath = useNavigationStore((s) => s.currentPath);
  const setActivePage = useNavigationStore((s) => s.setActivePage);
  const pageError = useUiFeedbackStore((s) => s.pageError);
  const setPageError = useUiFeedbackStore((s) => s.setPageError);
  const toast = useUiFeedbackStore((s) => s.toast);
  const toastClosing = useUiFeedbackStore((s) => s.toastClosing);
  const showToast = useUiFeedbackStore((s) => s.showToast);
  const clearToast = useUiFeedbackStore((s) => s.clearToast);

  const ownBootstrap = useBootstrapData();
  const bootstrap = providedBootstrap || ownBootstrap;
  const defaultCustomer = useMemo(
    () => normalizeDefaultCustomer(bootstrap.data),
    [bootstrap.data],
  );
  const navAccess = profileNavigation(bootstrap.data, true);
  const paymentModes = useMemo(
    () => getPaymentModes(bootstrap.data),
    [bootstrap.data],
  );
  const allowCustomerManagement =
    navAccess.allowCustomerManagement;
  const allowCustomerCreation =
    bootstrap.data?.allow_customer_creation !== false;
  const allowCustomerPayments =
    navAccess.allowCustomerPayments;

  const selectedPriceList = useCartStore((s) => s.selectedPriceList);
  const cartInvoice = useCartStore((s) => s.invoice);
  // Drafts edited from history retain their original doctype. Prefer it over
  // the workspace selector so Sales Orders never enter the invoice checkout path.
  const effectiveOrderType: OrderType =
    cartInvoice?.source_invoice_doctype === "Sales Order" ? "Sales Order" : orderType;
  const activeCustomer = useCartStore(getActiveCustomer);
  const search = useItemSearch(
    itemSearchQuery,
    selectedPriceList,
    effectiveOrderType === "Sales Order",
    activeCustomer?.customer,
  );
  const socket = useContext(FrappeContext)?.socket;
  const {call: registerRows} = useFrappePostCall(vunaMethods.subscribeStockBalances);
  const {call: readRows} = useFrappePostCall(vunaMethods.getStockBalances);
  const stockProfile = bootstrap.data?.pos_profile;
  const bindStock = useCallback<Parameters<typeof useRetailStockRows>[2]>(fn => socket ? fn(socket) : () => {}, [socket]);
  const readStock = useCallback((codes:string[],register:boolean) => register
    ? subscribeStockBalances(registerRows,stockProfile!,codes)
    : getStockBalances(readRows,stockProfile!,codes).then(balances=>({mapping_revision:null,balances})),
    [stockProfile,registerRows,readRows]);
  const liveRows = useRetailStockRows(search.items, activePage === "Home" ? stockProfile ?? "" : "", bindStock, readStock);
  const items = {...search, items: useMemo(() => effectiveOrderType !== "Sales Order" && bootstrap.data?.hide_unavailable_items
    ? liveRows.filter(row => !((row.is_stock_item ?? true) && !row.allow_negative_stock && row.actual_qty != null && Number(row.actual_qty) <= 0)).slice(0, 60)
    : liveRows, [liveRows, effectiveOrderType, bootstrap.data?.hide_unavailable_items])};
  const cartQuantity =
    cartInvoice?.items.reduce(
      (total, item) => total + Number(item.qty || 0),
      0,
    ) || 0;
  const heldInvoicesView = useHeldInvoicesView();
  const cartIsHeldLoading = useCartStore((s) => s.isHeldLoading);
  const cartError = useCartStore((s) => s.error);
  const setCartPosProfile = useCartStore((s) => s.setPosProfile);
  const setCartNewItemPosition = useCartStore((s) => s.setNewItemPosition);
  const setCartDefaultCustomer = useCartStore((s) => s.setDefaultCustomer);
  const setSelectedCustomer = useCartStore((s) => s.setSelectedCustomer);
  const setTransactionOrderType = useCartStore((s) => s.setTransactionOrderType);

  useEffect(() => {
    setTransactionOrderType(effectiveOrderType);
  }, [effectiveOrderType, setTransactionOrderType]);

  useEffect(() => {
    window.localStorage.setItem("vunapos.catalogue-view", catalogueView);
  }, [catalogueView]);

  useEffect(() => {
    setCartNewItemPosition(bootstrap.data?.new_item_position);
  }, [bootstrap.data?.new_item_position, setCartNewItemPosition]);
  const cartActions = useCartActions();


  const handleTouchStart = useCallback((event: React.TouchEvent<HTMLDivElement>) => {
    if (event.touches.length !== 1 || isPullRefreshing) return;
    const target = event.target as HTMLElement;
    if (target.closest("input,button,select,textarea")) return;
    let element: HTMLElement | null = target;
    while (element && element !== event.currentTarget) {
      if (element.scrollHeight > element.clientHeight && element.scrollTop > 0) return;
      element = element.parentElement;
    }
    pullStartY.current = event.touches[0].clientY;
  }, [isPullRefreshing]);

  const handleTouchMove = useCallback((event: React.TouchEvent<HTMLDivElement>) => {
    if (pullStartY.current === null || event.touches.length !== 1) return;
    const distance = event.touches[0].clientY - pullStartY.current;
    setPullDistance(distance > 0 ? Math.min(distance, 88) : 0);
  }, []);

  const handleTouchEnd = useCallback(() => {
    const shouldRefresh = pullDistance >= 56 && !isPullRefreshing;
    pullStartY.current = null;
    setPullDistance(0);
    if (!shouldRefresh) return;
    setIsPullRefreshing(true);
    window.setTimeout(() => window.location.reload(), 120);
  }, [isPullRefreshing, pullDistance]);

  useEffect(() => () => {
    pullStartY.current = null;
  }, []);
  const templateVariantsCall = useFrappePostCall(vunaMethods.getTemplateVariants);
  const productBundleCall = useFrappePostCall(vunaMethods.getProductBundle);
  const itemDetailsCall = useFrappePostCall(vunaMethods.getItemDetails);
  const lookupScan = useFrappePostCall(vunaMethods.resolveBarcode);
  const customerAddressesCall = useFrappePostCall(vunaMethods.getCustomerAddresses);
  const checkoutLinkOptionsCall = useFrappePostCall(vunaMethods.searchCheckoutLinkOptions);
  const activeCustomerName = activeCustomer?.customer;
  const [pinChoice, setPinChoice] = useState<string | null>(null);
  const pinEnabled = Boolean(bootstrap.data?.ask_walkin_kra_pin && activeCustomer?.is_walkin);
  // The walk-in Customer is commonly shared by consecutive sales.
  useEffect(() => useCartStore.subscribe((now, before) => {
    if (now.posProfile !== before.posProfile ||
        (before.invoice?.items.length && !now.invoice?.items.length)) setPinChoice(null);
  }), []);
  const [addressContext, setAddressContext] = useState<{
    customer: string | undefined;
    posProfile: string | undefined;
    draft?: string;
  }>({ customer: undefined, posProfile: undefined });
  const addressDraft = cartInvoice && !cartInvoice.is_local ? cartInvoice.name : undefined;

  // Reset before children render so a new customer/profile never sees stale
  // addresses or a shipping selection from the previous request.
  if (
    addressContext.customer !== activeCustomerName ||
    addressContext.posProfile !== bootstrap.data?.pos_profile ||
    addressContext.draft !== addressDraft
  ) {
    setAddressContext({ customer: activeCustomerName, posProfile: bootstrap.data?.pos_profile, draft: addressDraft });
    setCustomerAddresses([]);
    setCustomerAddressesCustomer(null);
    setShippingAddressName(cartInvoice?.customer === activeCustomerName ? cartInvoice?.shipping_address_name || "" : "");
    setCustomerAddressesLoading(Boolean(activeCustomerName));
  }

  useEffect(() => {
    if (!activeCustomerName) return;
    let cancelled = false;
    void getCustomerAddresses(customerAddressesCall.call, {
      pos_profile: bootstrap.data?.pos_profile,
      customer: activeCustomerName,
      limit: 100,
    })
      .then((addresses) => {
        if (!cancelled) {
          setCustomerAddresses(addresses);
          setCustomerAddressesCustomer(activeCustomerName);
          const draft = useCartStore.getState().invoice;
          const draftAddress = draft?.customer === activeCustomerName ? draft.shipping_address_name : undefined;
          setShippingAddressName((current) =>
            addresses.some((address) => address.name === current)
              ? current
              : draftAddress || addresses.find((address) => address.is_default)?.name || "",
          );
        }
      })
      .catch(() => {
        if (!cancelled) {
          setCustomerAddresses([]);
          setCustomerAddressesCustomer(activeCustomerName);
        }
      })
      .finally(() => {
        if (!cancelled) setCustomerAddressesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeCustomerName, addressDraft, bootstrap.data?.pos_profile, customerAddressesCall.call]);

  const handleRemoveItem = useCallback(
    (rowName: string) => {
      if (bootstrap.data?.require_manager_pin_item_removal) {
        setManagerPinTarget(rowName);
        return;
      }
      void cartActions.removeCartItem(rowName).catch((reason: unknown) => {
        showToast({
          type: "error",
          message: reason instanceof Error ? reason.message : "Unable to remove item.",
        });
      });
    },
    [bootstrap.data?.require_manager_pin_item_removal, cartActions, showToast],
  );
  const gatewayPayments = useGatewayPayments();
  const { isReachable } = useConnectivity();
  const verifiedSession = useContext(VerifiedPosSessionContext);
  useEffect(() => {
    const store = useCartStore.getState();
    store.setCheckoutPreviewContext(isReachable && verifiedSession?.ready ? verifiedSession : undefined);
    return () => store.setCheckoutPreviewContext(undefined);
  }, [bootstrap.data, isReachable, verifiedSession]);
  const customerLoyalty = useCustomerLoyalty(
    activeCustomer?.customer,
    bootstrap.data?.pos_profile,
    isReachable && navigator.onLine !== false,
  );
  const handleSelectCustomer = async (
    customer: Parameters<typeof setSelectedCustomer>[0],
    reportError = true,
  ) => {
    setPinChoice(null);
    setSelectedCustomer(customer);
    setShippingAddressName("");
    if (!isReachable || navigator.onLine === false) return;
    try {
      await cartActions.refreshCustomerPricing(customer);
    } catch (pricingError) {
      if (reportError) {
        showToast({
          type: "error",
          message:
            pricingError instanceof Error
              ? `Customer selected, but prices could not be refreshed: ${pricingError.message}`
              : "Customer selected, but prices could not be refreshed.",
        });
      }
    }
  };
  const handleSelectPriceList = async (priceList?: string) => {
    if (!isReachable || navigator.onLine === false) {
      showToast({
        type: "error",
        message: "Connect to the server before changing the price list.",
      });
      return;
    }
    try {
      await cartActions.refreshPriceListPricing(priceList);
    } catch (pricingError) {
      showToast({
        type: "error",
        message:
          pricingError instanceof Error
            ? pricingError.message
            : "Price list could not be changed.",
      });
    }
  };

  const error = pageError || bootstrap.error || items.error;

  useConfigurationRealtime(async (events) => {
		useCartStore.getState().invalidateCheckoutPreview();
    if (!isReachable || navigator.onLine === false) return;
    try {
      const scope = retailConfigurationRefresh(events);
      if (scope === "none") return;
      if (bootstrap.data?.pos_profile && scope === "payments") {
        await refreshPaymentModes(bootstrap.data.pos_profile);
        return;
      }
      await hydrate(bootstrap.data?.pos_profile);
      const cartState = useCartStore.getState();
      if (cartState.selectedPriceList) {
        try {
          await cartActions.refreshPriceListPricing(
            cartState.selectedPriceList,
          );
        } catch {
          // The profile change may have revoked the selected list. Fall back to
          // the active customer's default list before using the profile default.
          const customer = getActiveCustomer(cartState);
          if (customer) await cartActions.refreshCustomerPricing(customer);
          else await cartActions.refreshPriceListPricing(undefined);
        }
      } else {
        const customer = getActiveCustomer(cartState);
        if (customer) await cartActions.refreshCustomerPricing(customer);
        else if (cartState.invoice?.items.length)
          await cartActions.refreshCartConfiguration();
      }
    } catch (refreshError) {
      showToast({
        type: "error",
        message:
          refreshError instanceof Error
            ? `Configuration changed, but VunaPOS could not refresh: ${refreshError.message}`
            : "Configuration changed, but VunaPOS could not refresh.",
      });
    }
  });

  const queueBalances = useFrappePostCall(vunaMethods.getStockBalances);
  const queueBatch = useRef<{codes: Set<string>; recover: boolean; timer?: ReturnType<typeof setTimeout>}>({ codes: new Set(), recover: false });
  useEffect(() => () => {
    clearTimeout(queueBatch.current.timer);
    queueBatch.current = { codes: new Set(), recover: false };
  }, [bootstrap.data?.pos_profile]);
  useCheckoutQueueRealtime((event) => {
    if (event.pos_profile !== bootstrap.data?.pos_profile) return;
    if (event.status !== "Processing" && event.pos_profile) {
      const batch = queueBatch.current;
      for (const code of event.item_codes ?? []) batch.codes.add(code);
      if (!event.item_codes?.length) batch.recover = true; // Older workers don't supply item codes.
      if (!batch.timer) batch.timer = setTimeout(() => {
        queueBatch.current = { codes: new Set(), recover: false };
        if (batch.recover) {
          void hydrate(event.pos_profile).catch(err => console.error("Queue stock recovery failed", err));
        } else {
          refreshSoldItemStock([...batch.codes], event.pos_profile, { getStockBalances: queueBalances.call });
        }
      }, 100);
    }
    if (event.status === "Submitted") {
      customerLoyalty.refresh();
      showToast({
        type: "info",
        message: `Invoice ${event.invoice_name} submitted successfully.`,
      });
      return;
    }
    if (event.status === "Failed" || event.status === "Requires Review") {
      const suffix = event.error
        ? `: ${event.error}`
        : ". Open the Checkout Queue for details.";
      showToast({
        type: "error",
        message: `Invoice ${event.invoice_name} ${event.status === "Requires Review" ? "requires review" : "failed to submit"}${suffix}`,
      });
      return;
    }
    if (event.status === "Cancelled") {
      showToast({
        type: "info",
        message: `Queued invoice ${event.invoice_name} was cancelled.`,
      });
    }
  });

  useEffect(() => {
    if (cartError) showToast({ type: "error", message: cartError });
  }, [cartError, showToast]);

  useEffect(() => {
    setCartPosProfile(bootstrap.data?.pos_profile);
  }, [bootstrap.data?.pos_profile, setCartPosProfile]);

  useEffect(() => {
    setCartDefaultCustomer(defaultCustomer);
  }, [defaultCustomer, setCartDefaultCustomer]);

  useEffect(() => {
    // Skip the fetch when offline: frappe-react-sdk throws a raw TypeError on a pure
    // network failure (reads error.response.data unconditionally). isReachable can
    // lag a disconnect by a beat, so also check navigator.onLine as a last-instant guard.
    if (
      !bootstrap.data?.pos_profile ||
      !isReachable ||
      navigator.onLine === false
    ) {
      return;
    }

    cartActions.listHeld().catch((err) => {
      showToast({
        type: "error",
        message:
          err instanceof Error ? err.message : "Failed to load draft invoices",
      });
    });
    // cartActions is a fresh object each render (see useCartActions) - keying on its
    // stable inputs instead avoids re-firing every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bootstrap.data?.pos_profile, isReachable, showToast]);

  const openVariantPicker = useCallback(
    async (item: ItemDTO) => {
      setVariantPickerItem(item);
      setVariantOptions([]);
      setVariantError(null);
      try {
        const result = await getTemplateVariants(templateVariantsCall.call, {
          template_item_code: item.item_code,
          pos_profile: bootstrap.data?.pos_profile,
          customer: activeCustomer?.customer,
          price_list:
            selectedPriceList || cartInvoice?.selling_price_list || bootstrap.data?.price_list,
        });
        setVariantOptions(result.variants || []);
      } catch (error) {
        setVariantError(
          error instanceof Error ? error.message : "Unable to load item variants.",
        );
      }
    },
    [
      activeCustomer,
      bootstrap.data,
      cartInvoice,
      selectedPriceList,
      templateVariantsCall.call,
    ],
  );

  const addConcreteItem = useCallback(
    async (item: ItemDTO) => {
      const dismissSearch = dismissCatalogueSearchAfterAdd();
      setPageError(null);
      clearToast();
      setPendingItemCode(item.item_code);
      try {
        const before = new Map(useCartStore.getState().invoice?.items.map(row => [getCartLineId(row), row.qty]));
        const uomNotice = await cartActions.addCartItem(item);
        const added = useCartStore.getState().invoice?.items.find(row =>
          row.item_code === item.item_code && row.qty > (before.get(getCartLineId(row)) ?? 0));
        if (added) {
          setLastAddedLine(getCartLineId(added));
          dismissSearch();
        }
        if (uomNotice) {
          showToast({ type: "info", message: uomNotice });
        }
      } catch (err) {
        showToast({
          type: "error",
          message: err instanceof Error ? err.message : "Failed to add item",
        });
      } finally {
        // The cart update is optimistic and can complete before the browser has
        // painted a loading state. Keep the clicked row visibly active briefly
        // so the cashier receives reliable feedback even on fast connections.
        await new Promise((resolve) => window.setTimeout(resolve, 100));
        setPendingItemCode(null);
      }
    },
    [cartActions, clearToast, setPageError, showToast],
  );

  const openProductBundle = useCallback(
    async (item: ItemDTO) => {
      setBundleItem(item);
      setBundleDetails(null);
      setBundleError(null);
      try {
        const result = await getProductBundle(productBundleCall.call, {
          item_code: item.item_code,
          pos_profile: bootstrap.data?.pos_profile,
          customer: activeCustomer?.customer,
          price_list:
            selectedPriceList || cartInvoice?.selling_price_list || bootstrap.data?.price_list,
        });
        setBundleDetails(result);
      } catch (error) {
        setBundleError(
          error instanceof Error ? error.message : "Unable to load bundle components.",
        );
      }
    },
    [
      activeCustomer,
      bootstrap.data,
      cartInvoice,
      productBundleCall.call,
      selectedPriceList,
    ],
  );

  const handleAddItem = useCallback(
    async (item: ItemDTO) => {
      if (item.has_variants) {
        await openVariantPicker(item);
        return;
      }
      if (item.is_product_bundle) {
        await openProductBundle(item);
        return;
      }
      await addConcreteItem(item);
    },
    [addConcreteItem, openProductBundle, openVariantPicker],
  );

  const applyDeliveryCharge = useCallback(
    async (amount?: number) => {
      const itemCode = bootstrap.data?.delivery_charge_item;
      if (!itemCode) return;
      let row = useCartStore.getState().invoice?.items.find((item) => item.item_code === itemCode);
      if (amount === undefined || amount <= 0) {
        if (row) await cartActions.removeCartItem(row.row_name);
        return;
      }
      if (!row) {
        const item = await getItemDetails(itemDetailsCall.call, {
          item_code: itemCode,
          pos_profile: bootstrap.data?.pos_profile,
          customer: activeCustomer?.customer,
          price_list: selectedPriceList || cartInvoice?.selling_price_list || bootstrap.data?.price_list,
        });
        await cartActions.addCartItem(item);
        row = useCartStore.getState().invoice?.items.find((item) => item.item_code === itemCode);
      }
      const rate = amount && Number.isFinite(amount) && amount > 0 ? amount : Number(row?.rate || 0);
      if (row && rate > 0 && Number(row.rate) !== rate) {
        await cartActions.updateCartItemPricing(row.row_name, { type: "rate", value: rate });
      }
    },
    [
      activeCustomer?.customer,
      bootstrap.data,
      cartActions,
      cartInvoice?.selling_price_list,
      itemDetailsCall.call,
      selectedPriceList,
    ],
  );

  const handleSelectVariant = useCallback(
    (variant: TemplateVariant) => {
      setVariantPickerItem(null);
      setVariantOptions([]);
      void addConcreteItem(variant);
    },
    [addConcreteItem],
  );


  useEffect(() => {
    const query = itemSearchQuery.trim();
    if (
      !bootstrap.data?.automatically_add_filtered_item_to_cart ||
      !query ||
      items.isLoading ||
      items.items.length !== 1 ||
      pendingItemCode
    ) {
      return;
    }
    const item = items.items[0];
    if (requiresManualSelection(item, query)) return;
    const autoAddKey = `${query.toLowerCase()}::${item.item_code}`;
    if (lastAutoAddedSearch.current === autoAddKey) return;
    lastAutoAddedSearch.current = autoAddKey;
    void handleAddItem(item).then(() => setItemSearchQuery(""));
  }, [
    bootstrap.data?.automatically_add_filtered_item_to_cart,
    itemSearchQuery,
    items.isLoading,
    items.items,
    handleAddItem,
    pendingItemCode,
  ]);

  const handleScanBarcode = async (barcode: string) => {
    const value = barcode.trim();
    if (!value) return;
    setPageError(null);
    clearToast();
    if (!isReachable || navigator.onLine === false) {
      showToast({
        type: "error",
        message: "Barcode scanning requires a connection.",
      });
      return;
    }
    try {
      const token = pinEnabled && kraPin(value);
      if (token) {
        const scanContext = useCartStore.getState();
        const exactCode = items.items.find(item => item.item_code === value);
        let matchesItem = Boolean(exactCode);
        try {
          if (!exactCode) await resolveBarcode(lookupScan.call, { barcode: value, pos_profile: bootstrap.data?.pos_profile,
            customer: activeCustomerName, price_list: useCartStore.getState().selectedPriceList });
          matchesItem = true;
        } catch (err) {
          if (!(err instanceof VunaApiError && err.code === "BarcodeNotFound")) throw err;
        }
        const current = useCartStore.getState();
        if (current.invoice !== scanContext.invoice || current.posProfile !== scanContext.posProfile ||
            getActiveCustomer(current)?.customer !== activeCustomerName) return;
        if (!matchesItem || window.confirm("This scan also matches an item. Use it as the receipt KRA PIN? Cancel to scan the item.")) {
          if (pinChoice && pinChoice !== token && !window.confirm("Replace the KRA PIN on this sale?")) return;
          setPinChoice(token);
          setItemSearchQuery("");
          showToast({ type: "info", message: `Receipt KRA PIN ending in ${token.slice(-3)} captured.` });
          return;
        }
        if (exactCode) { await handleAddItem(exactCode); setItemSearchQuery(""); return; }
      }
      const before = new Map(useCartStore.getState().invoice?.items.map(row => [getCartLineId(row), row.qty]));
      const item = await cartActions.scanBarcode(value);
      setItemSearchQuery("");
      const cartRow = useCartStore
        .getState()
        .invoice?.items.find(
          (row) =>
            row.item_code === item.item_code &&
            row.qty > (before.get(getCartLineId(row)) ?? 0),
        );
      if (cartRow) setLastAddedLine(getCartLineId(cartRow));
      showToast({
        type: "info",
        message: `${item.item_name || item.item_code} added to cart${cartRow ? ` · Qty ${cartRow.qty}` : ""}.`,
      });
    } catch (err) {
      showToast({
        type: "error",
        message:
          err instanceof Error ? err.message : "Barcode could not be resolved.",
      });
    }
  };

  const handleOpenCheckout = async () => {
    if (openingCheckout.current) return;
    setPageError(null);
    if (!isReachable || navigator.onLine === false) {
      showToast({
        type: "error",
        message: "VunaPOS is online-only. Reconnect before checkout.",
      });
      return;
    }
    if (!activeCustomer?.customer) {
      showToast({
        type: "error",
        message:
          "Select a customer, or set a default customer on this POS Profile, before checkout",
      });
      return;
    }
    const request = new AbortController();
    openingCheckout.current = request;
    if (customerAddressesLoading || (bootstrap.data?.shipping_address_required?.[effectiveOrderType] && !shippingAddressName)) {
      openingCheckout.current = null;
      showToast({ type: "error", message: customerAddressesLoading
        ? "Loading customer addresses. Please try again shortly."
        : "This customer needs an address before you can continue. Add a primary address to the customer, or ask your manager to add one." });
      return;
    }
    setValidatingCheckout(true);
    setIsCheckoutOpen(true);
    try {
      const validated = await cartActions.validateCart(effectiveOrderType, request.signal);
      if (request.signal.aborted) return;
      if (!validated) {
        setIsCheckoutOpen(false);
        showToast({
          type: "error",
          message: "Add at least one item before checkout.",
        });
        return;
      }
      setIsCartOpen(false);
    } catch (error) {
      if (request.signal.aborted) return;
      setIsCheckoutOpen(false);
      showToast({
        type: "error",
        message:
          error instanceof Error
            ? error.message
            : "Unable to validate this cart with the server.",
      });
    } finally {
      if (!request.signal.aborted && openingCheckout.current === request) {
        openingCheckout.current = null;
        setValidatingCheckout(false);
      }
    }
  };

  const handleOpenDraft = async (invoiceDoctype: string, invoiceName: string, checkout = false) => {
    try {
      const draft = await cartActions.editDraftInvoice(invoiceDoctype, invoiceName);
      setPinChoice(kraPin(draft.tax_id));
      setShippingAddressName(draft.shipping_address_name || "");
      if (draft.customer) {
        setSelectedCustomer({
          customer: draft.customer,
          customer_name: draft.customer_name || draft.customer,
          is_walkin: draft.customer_is_walkin,
          tax_id: draft.tax_id,
        });
      }
      navigateToPosPage("Home");
      if (checkout) setIsCheckoutOpen(true);
      else setIsCartOpen(true);
    } catch (err) {
      showToast({
        type: "error",
        message: err instanceof Error ? err.message : "Unable to open draft invoice",
      });
    }
  };

  const handleClearCart = (closeCheckout = false) => {
    if (cartInvoice?.items?.length) {
      setClearCartConfirmation({ closeCheckout });
      return false;
    }
    setPinChoice(null);
    void cartActions.clearCart();
    return true;
  };

  const confirmClearCart = async (managerPinToken?: string) => {
    const closeCheckout = Boolean(clearCartConfirmation?.closeCheckout);
    setClearCartConfirmation(null);
    setClearNeedsPin(false);
    try {
      await cartActions.clearCart(managerPinToken);
      setPinChoice(null);
      if (closeCheckout) setIsCheckoutOpen(false);
    } catch (err) {
      showToast({ type: "error", message: err instanceof Error ? err.message : "Unable to clear cart." });
    }
  };

  const handleHoldCart = async () => {
    setPageError(null);
    clearToast();
    if (!isReachable || navigator.onLine === false) {
      showToast({
        type: "error",
        message:
          "Holding invoices needs a connection - try again once you're back online.",
      });
      return;
    }
    if (pinEnabled && pinChoice && !kraPin(pinChoice)) {
      showToast({ type: "error", message: "Correct or clear the receipt KRA PIN before holding." });
      return false;
    }
    try {
      const heldInvoice = await cartActions.holdCart(
        effectiveOrderType === "Sales Order" ? "Sales Order" : "Sales Invoice",
        pinEnabled ? pinChoice ?? undefined : undefined,
      );
      if (heldInvoice) {
        showToast({ type: "held", invoice: heldInvoice });
        void handleSelectCustomer(undefined, false);
        setIsCartOpen(false);
        return true;
      }
    } catch (err) {
      showToast({
        type: "error",
        message: err instanceof Error ? err.message : "Failed to hold invoice",
      });
    }
    return false;
  };

  const handleRefreshHeld = async () => {
    setPageError(null);
    if (!isReachable || navigator.onLine === false) {
      showToast({
        type: "error",
        message:
          "Draft invoices need a connection - try again once you're back online.",
      });
      return;
    }
    try {
      await cartActions.listHeld();
    } catch (err) {
      showToast({
        type: "error",
        message:
          err instanceof Error ? err.message : "Failed to load draft invoices",
      });
    }
  };

  useEffect(() => {
    if (activePage === "Invoices") {
      handleRefreshHeld();
    }
    // handleRefreshHeld is recreated every render (not memoized) - keying on
    // activePage alone is correct, it's the only thing this should react to.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePage]);

  const handleRestoreHeld = async (heldInvoice: HeldInvoiceDTO, checkout = false) => {
    setPageError(null);
    clearToast();
    try {
      const restoredInvoice = await cartActions.restoreHeldInvoice(heldInvoice);
      void handleSelectCustomer(
        restoredInvoice.customer
          ? {
              customer: restoredInvoice.customer,
              is_walkin: restoredInvoice.customer_is_walkin,
              customer_name:
                restoredInvoice.customer_name || restoredInvoice.customer,
            }
          : null,
        false,
      );
      setPinChoice(kraPin(restoredInvoice.tax_id));
      setShippingAddressName(restoredInvoice.shipping_address_name || "");
      setActivePage("Home");
      if (checkout) {
        setCustomerAddresses([]);
        setCustomerAddressesCustomer(null);
        setCustomerAddressesLoading(true);
        setIsCheckoutOpen(true);
      } else {
        setIsCartOpen(true);
      }
    } catch (err) {
      showToast({
        type: "error",
        message:
          err instanceof Error ? err.message : "Failed to restore draft invoice",
      });
    }
  };

  const handleCheckout = async (
    payments: PaymentInput[],
    idempotencyKey: string,
    isCreditSale: boolean,
    dueDate?: string,
    loyaltyPoints?: number,
    taxId?: string,
    shippingAddressName?: string,
    checkoutFields?: Record<string, string | number | boolean | null>,
  ) => {
    setPageError(null);
    if (!isReachable || navigator.onLine === false) {
      showToast({
        type: "error",
        message:
          "VunaPOS is online-only. Reconnect before completing this sale.",
      });
      return;
    }
    try {
      const result = await cartActions.submitCart(
        payments,
        bootstrap.data?.print_format,
        idempotencyKey,
        true,
        isCreditSale,
        dueDate,
        loyaltyPoints,
        taxId,
        shippingAddressName,
        checkoutFields,
        effectiveOrderType,
        salesperson?.name,
        salesperson?.token,
      );
      setIsCheckoutOpen(false);
      if (bootstrap.data?.require_pin_before_every_sale) {
        onLockSalesperson?.();
      }
      if (selectedPriceList || activeCustomerName !== defaultCustomer?.customer) {
        // Restore default pricing only if this sale actually changed the context.
        void handleSelectCustomer(undefined, false);
      } else {
        setPinChoice(null);
        setSelectedCustomer(undefined);
        setShippingAddressName("");
      }
      if (result?.invoice) {
        const queued =
          result.invoice.queue_status === "Queued" ||
          result.invoice.queue_status === "Processing";
        customerLoyalty.refresh();
        if (!queued && bootstrap.data?.workflow?.enabled &&
            bootstrap.data.workflow.workflows[result.invoice.doctype]) {
          showToast({
            type: "info",
            message: `${result.invoice.doctype === "Sales Order" ? "Order" : "Invoice"} created successfully.`,
          });
        } else {
          showToast({
            type: queued ? "queued" : "submitted",
            invoice: result.invoice,
          });
        }
      } else {
        clearToast();
      }
      const receiptPrinter = bootstrap.data?.retail_receipt_printer;
      if (result && receiptPrinter && bootstrap.data?.pos_profile) {
        void autoPrintCheckoutReceipt(result, bootstrap.data.pos_profile, receiptPrinter, bootstrap.data.print_format)
          .catch((error: unknown) => {
            setPageError(`Auto-print could not confirm delivery for ${result.invoice.name}. ${error instanceof Error ? error.message : ""} Check the printer and use Print receipt in Sales History once submitted.`);
          });
      } else if (result) {
        void printCheckoutReceiptInBrowser(result, bootstrap.data?.print_format)
          .catch(() => setPageError(`Receipt for ${result.invoice.name} could not be printed. Reprint it from Sales History.`));
      }
    } catch (err) {
      customerLoyalty.refresh();
      if (
        err instanceof VunaApiError &&
        ["PIN_TOKEN_INVALID", "PIN_TOKEN_REQUIRED", "SALESPERSON_REQUIRED"].includes(
          err.code || "",
        )
      ) {
        setIsCheckoutOpen(false);
        onLockSalesperson?.();
        showToast({
          type: "info",
          message: "Your salesperson PIN session expired. Verify your PIN to continue.",
        });
        return;
      }
      showToast({ type: "error", message: getCheckoutErrorMessage(err) });
    }
  };

  if (bootstrap.isLoading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center gap-2 text-sm font-medium text-on-surface-variant">
        <Loader2 className="size-4 animate-spin" aria-hidden="true" />
        <span>Loading...</span>
      </div>
    );
  }

  return (
    <div
      className="relative flex h-full min-h-0 flex-col overflow-hidden bg-surface"
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
    >
      {pullDistance > 0 || isPullRefreshing ? (
        <div
          className="pointer-events-none absolute left-0 right-0 top-0 z-40 flex justify-center text-xs font-medium text-on-surface-variant"
          style={{ transform: `translateY(${isPullRefreshing ? 12 : pullDistance / 2}px)` }}
          aria-label={isPullRefreshing ? "Refreshing" : "Pull to refresh"}
          aria-live="polite"
        >
          <span className="inline-flex size-10 items-center justify-center rounded-full bg-surface shadow-md">
            {isPullRefreshing ? (
              <Loader2 className="size-6 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="size-6" aria-hidden="true" />
            )}
          </span>
        </div>
      ) : null}
      {error ? (
        <div className="mx-4 mb-3 mt-4 shrink-0 rounded-md border border-error bg-error-container px-4 py-3 text-sm text-on-error-container">
          {error}
        </div>
      ) : null}

      {activePage === "Invoices" ? (
        getInvoiceFromPath(currentPath) ? (
          <InvoiceDetailsPage
            invoice={getInvoiceFromPath(currentPath) || ""}
            invoiceDoctype={getInvoiceDoctypeFromPath(currentPath)}
            posProfile={bootstrap.data?.pos_profile}
            allowReturns={bootstrap.data?.allow_returns !== false}
            isOnline={isReachable && navigator.onLine !== false}
            onStartSale={(customer) => {
              void handleSelectCustomer(customer);
              navigateToPosPage("Home");
            }}
            onEdit={() => void handleOpenDraft(
              getInvoiceDoctypeFromPath(currentPath) || "Sales Invoice",
              getInvoiceFromPath(currentPath) || "",
            )}
            onCheckout={() => void handleOpenDraft(
              getInvoiceDoctypeFromPath(currentPath) || "Sales Invoice",
              getInvoiceFromPath(currentPath) || "",
              true,
            )}
          />
        ) : (
          <InvoicesPage
            posProfile={bootstrap.data?.pos_profile}
            currency={bootstrap.data?.currency}
            paymentModes={paymentModes}
            heldInvoices={heldInvoicesView}
            heldLoading={cartIsHeldLoading}
            onBack={() => setActivePage("Home")}
            onRestoreHeld={handleRestoreHeld}
            onCheckoutHeld={(invoice) => handleRestoreHeld(invoice, true)}
          />
        )
      ) : activePage === "Payments" ? (
        allowCustomerPayments ? (
          <PaymentsPage
            allowHistory={navAccess.history}
            allowReceive={navAccess.receive}
            allowReconciliation={navAccess.reconcile}
            posProfile={bootstrap.data?.pos_profile}
            currency={bootstrap.data?.currency}
            paymentModes={paymentModes}
            isOnline={isReachable && navigator.onLine !== false}
          />
        ) : (
          <FeatureDisabled
            title="Payments disabled"
            message="Customer payments are disabled for this POS Profile."
          />
        )
      ) : activePage === "Customers" ? (
        allowCustomerManagement ? (
          getCustomerFromPath(currentPath) ? (
            <CustomerDetailsPage
              allowReceivePayment={navAccess.receive}
              customer={getCustomerFromPath(currentPath) || ""}
              posProfile={bootstrap.data?.pos_profile}
              onStartSale={(customer) => {
                void handleSelectCustomer(customer);
                navigateToPosPage("Home");
              }}
            />
          ) : (
            <CustomersPage
              posProfile={bootstrap.data?.pos_profile}
              defaultCurrency={bootstrap.data?.currency}
              allowCustomerCreation={allowCustomerCreation}
            />
          )
        ) : (
          <FeatureDisabled
            title="Customer management disabled"
            message="Customer management is disabled for this POS Profile."
          />
        )
      ) : activePage === "Close Shift" ? (
        bootstrap.data?.pos_profile ? (
          <CloseShiftPage
            status={bootstrap.data.session?.status}
            currency={bootstrap.data.currency}
            posProfile={bootstrap.data.pos_profile}
            onBack={() => navigateToPosPage("Home")}
          />
        ) : (
          <section className="flex h-full items-center justify-center p-6">
            <p className="text-sm text-on-surface-variant">
              Loading the POS Profile for shift closing...
            </p>
          </section>
        )
      ) : activePage === "Profile" ? (
        <UserProfilePage bootstrap={bootstrap.data} />
      ) : (
        <SellingWorkspace className="retail-theme" scannerEnabled={activePage === "Home" && !isCheckoutOpen && !isBarcodeScannerOpen && !salespersonLocked} query={itemSearchQuery} onQueryChange={setItemSearchQuery}
          shortcutsEnabled={activePage === "Home" && !isCartOpen && !isCheckoutOpen && !isBarcodeScannerOpen && !salespersonLocked}
          revealCart={() => setIsCartOpen(true)}
          checkoutShortcut
          onScan={handleScanBarcode} onOpenCamera={() => setIsBarcodeScannerOpen(true)}
          view={catalogueView} onViewChange={setCatalogueView} isLoading={items.isLoading}
          items={items.items} currency={bootstrap.data?.currency} hideImages={bootstrap.data?.hide_images}
          ignoreStock={effectiveOrderType === "Sales Order"} pendingItemCode={pendingItemCode} onAddItem={handleAddItem}>
          <CartPanel
            lastAddedLine={lastAddedLine}
            allowCustomerCreation={allowCustomerCreation}
            allowPriceListSwitching={bootstrap.data?.allow_price_list_switching}
            allowedPriceLists={bootstrap.data?.allowed_price_lists}
            className="hidden xl:flex"
            allowDiscountChange={bootstrap.data?.allow_discount_change}
            allowRateChange={bootstrap.data?.allow_rate_change}
            currency={bootstrap.data?.currency}
            customerLoyalty={customerLoyalty.data}
            customerLoyaltyError={customerLoyalty.error}
            isCustomerLoyaltyLoading={customerLoyalty.isLoading}
            defaultPriceList={
              activeCustomer?.default_price_list ||
              (!selectedPriceList
                ? cartInvoice?.selling_price_list
                : undefined) ||
              bootstrap.data?.price_list
            }
            warehouse={bootstrap.data?.warehouse}
            isOnline={isReachable && navigator.onLine !== false}
            onCheckout={handleOpenCheckout}
            onClearCustomer={() => void handleSelectCustomer(null)}
            onClearCart={() => handleClearCart(false)}
            onHold={handleHoldCart}
            onLoadBatches={cartActions.loadItemBatches}
            onRemoveItem={handleRemoveItem}
            onSelectCustomer={(customer) => void handleSelectCustomer(customer)}
            customerAddresses={
              customerAddressesCustomer === activeCustomer?.customer
                ? customerAddresses
                : []
            }
            customerAddressesLoading={customerAddressesLoading}
            showShippingAddress={bootstrap.data?.show_shipping_address}
            shippingAddressName={shippingAddressName}
            onSelectShippingAddress={setShippingAddressName}
            onSelectPriceList={(priceList) =>
              void handleSelectPriceList(priceList)
            }
            posProfile={bootstrap.data?.pos_profile}
            selectedPriceList={selectedPriceList}
            onUpdateQty={cartActions.updateCartItemQty}
            onUpdatePricing={cartActions.updateCartItemPricing}
            onUpdateNote={cartActions.updateCartItemNote}
            onUpdateBatchAllocations={
              cartActions.updateCartItemBatchAllocations
            }
            onUpdateUom={cartActions.updateCartItemUom}
            onDuplicateItem={cartActions.duplicateCartItem}
            onUpdateSerialAllocations={
              cartActions.updateCartItemSerialAllocations
            }
          />
        </SellingWorkspace>
      )}

      {activePage === "Home" ? (
        <button
          type="button"
          className="retail-theme fixed bottom-20 right-4 z-30 flex h-14 w-14 items-center justify-center rounded-full bg-primary text-on-primary shadow-md xl:hidden"
          onClick={() => setIsCartOpen(true)}
          aria-label="Open cart"
        >
          <ShoppingCart className="size-6" />
          {cartQuantity > 0 ? (
            <span className="absolute -right-1 -top-1 flex min-h-6 min-w-6 items-center justify-center rounded-full bg-error px-1 text-xs font-semibold text-on-error">
              {cartQuantity}
            </span>
          ) : null}
        </button>
      ) : null}

      {isCartOpen ? (
        <div role="dialog" aria-modal="true" aria-label="Cart" className="retail-theme fixed inset-0 z-50 xl:hidden">
          <button
            type="button"
            className="absolute inset-0 bg-black/30"
            onClick={() => setIsCartOpen(false)}
            aria-label="Close cart"
          />
          <div className="absolute bottom-[env(safe-area-inset-bottom)] right-0 top-[env(safe-area-inset-top)] flex w-[min(88vw,32rem)] flex-col rounded-l-xl border border-outline-variant bg-surface">
            <CartHeader lines={cartInvoice?.items?.length || 0} onClose={() => setIsCartOpen(false)} />
            <CartPanel
              showHeader={false}
              lastAddedLine={lastAddedLine}
              allowCustomerCreation={allowCustomerCreation}
              allowPriceListSwitching={
                bootstrap.data?.allow_price_list_switching
              }
              allowedPriceLists={bootstrap.data?.allowed_price_lists}
              className="flex-1 border-0"
              allowDiscountChange={bootstrap.data?.allow_discount_change}
              allowRateChange={bootstrap.data?.allow_rate_change}
              currency={bootstrap.data?.currency}
              customerLoyalty={customerLoyalty.data}
              customerLoyaltyError={customerLoyalty.error}
              isCustomerLoyaltyLoading={customerLoyalty.isLoading}
              defaultPriceList={
                activeCustomer?.default_price_list ||
                (!selectedPriceList
                  ? cartInvoice?.selling_price_list
                  : undefined) ||
                bootstrap.data?.price_list
              }
              warehouse={bootstrap.data?.warehouse}
              isOnline={isReachable && navigator.onLine !== false}
              onCheckout={handleOpenCheckout}
              onClearCustomer={() => void handleSelectCustomer(null)}
              onClearCart={() => handleClearCart(false)}
              onHold={handleHoldCart}
              onLoadBatches={cartActions.loadItemBatches}
              onRemoveItem={handleRemoveItem}
              onSelectCustomer={(customer) =>
                void handleSelectCustomer(customer)
              }
              customerAddresses={
                customerAddressesCustomer === activeCustomer?.customer
                  ? customerAddresses
                  : []
              }
              customerAddressesLoading={customerAddressesLoading}
              showShippingAddress={bootstrap.data?.show_shipping_address}
              shippingAddressName={shippingAddressName}
              onSelectShippingAddress={setShippingAddressName}
              onSelectPriceList={(priceList) =>
                void handleSelectPriceList(priceList)
              }
              posProfile={bootstrap.data?.pos_profile}
              selectedPriceList={selectedPriceList}
              onUpdateQty={cartActions.updateCartItemQty}
              onUpdatePricing={cartActions.updateCartItemPricing}
              onUpdateNote={cartActions.updateCartItemNote}
              onUpdateBatchAllocations={
                cartActions.updateCartItemBatchAllocations
              }
              onUpdateUom={cartActions.updateCartItemUom}
              onDuplicateItem={cartActions.duplicateCartItem}
              onUpdateSerialAllocations={
                cartActions.updateCartItemSerialAllocations
              }
            />
          </div>
        </div>
      ) : null}

          <CheckoutDialog
        allowSalesOrderPayments={bootstrap.data?.allow_sales_order_payments}
        allowCreditSales={bootstrap.data?.allow_credit_sales}
        lockSaleType={bootstrap.data?.lock_sale_type}
        allowPartialPayment={bootstrap.data?.allow_partial_payment}
        requireBankPaymentReference={bootstrap.data?.require_bank_payment_reference}
		    autoAllocatePaymentBalance={bootstrap.data?.auto_allocate_payment_balance}
        allowDeliveryCharges={bootstrap.data?.allow_delivery_charges}
        allowDeliveryChargeChange={bootstrap.data?.allow_delivery_charge_change}
        deliveryChargeItem={bootstrap.data?.delivery_charge_item}
        currency={bootstrap.data?.currency}
        currencyPrecision={bootstrap.data?.currency_precision}
        customer={activeCustomer}
        walkInPin={pinEnabled ? { value: pinChoice, choose: setPinChoice } : undefined}
        customerAddresses={
          customerAddressesCustomer === activeCustomer?.customer
            ? customerAddresses
            : []
        }
        customerAddressesLoading={customerAddressesLoading}
        showShippingAddress={bootstrap.data?.show_shipping_address}
        shippingAddressRequired={bootstrap.data?.shipping_address_required}
        shippingAddressName={shippingAddressName}
        onShippingAddressChange={setShippingAddressName}
        defaultSaleType={bootstrap.data?.default_sale_type}
        error={pageError}
        isOpen={isCheckoutOpen}
        validating={validatingCheckout}
        modesOfPayment={paymentModes}
        customerLoyalty={customerLoyalty.data}
          checkoutFields={bootstrap.data?.checkout_fields}
          workflow={bootstrap.data?.workflow}
          onSearchCheckoutLinkOptions={(params) => searchCheckoutLinkOptions(checkoutLinkOptionsCall.call, params)}
        onClear={() => {
          if (handleClearCart(true)) setIsCheckoutOpen(false);
        }}
        onApplyDeliveryCharge={applyDeliveryCharge}
        onClose={closeCheckout}
        onConfirm={handleCheckout}
        onHold={() => {
          void handleHoldCart().then((held) => {
            if (held) setIsCheckoutOpen(false);
          });
        }}
        onAttachC2bGatewayPayment={(params) =>
          gatewayPayments.attachC2bPayment({
            ...params,
            pos_profile: bootstrap.data?.pos_profile,
            customer: activeCustomer?.customer,
            currency: bootstrap.data?.currency,
          })
        }
        onSearchC2bGatewayPayments={(params) =>
          gatewayPayments.searchC2bPayments({
            ...params,
            pos_profile: bootstrap.data?.pos_profile,
            customer: activeCustomer?.customer,
            currency: bootstrap.data?.currency,
          })
        }
        onCheckGatewayPayment={gatewayPayments.getGatewayPaymentStatus}
        onResolveCustomerPhone={gatewayPayments.getCustomerContactPhone}
        onCancelGatewayPayment={gatewayPayments.cancelGatewayPaymentLink}
        onInitiateGatewayPayment={(params) =>
          cartActions.prepareGatewayPayment(effectiveOrderType).then((prepared) =>
            gatewayPayments.initiateStkPayment({
              ...params,
              pos_profile: bootstrap.data?.pos_profile,
              customer: activeCustomer?.customer,
              currency: bootstrap.data?.currency,
              account_reference:
                prepared?.source_invoice_name || prepared?.name || params.account_reference,
            }),
          )
        }
        onPreviewLoyalty={(points) =>
          cartActions.previewLoyaltyRedemption(points)
        }
        onRefreshPricing={(points) => cartActions.previewLoyaltyRedemption(points)}
            orderType={effectiveOrderType}
        posProfile={bootstrap.data?.pos_profile}
      />

      <ManagerPinDialog
        isOpen={Boolean(managerPinTarget) || clearNeedsPin}
        posProfile={bootstrap.data?.pos_profile}
        onCancel={() => {
          setManagerPinTarget(null);
          if (clearNeedsPin) {
            setClearNeedsPin(false);
            setClearCartConfirmation(null);
          }
        }}
        onApproved={(managerPinToken) => {
          if (clearNeedsPin) {
            void confirmClearCart(managerPinToken);
            return;
          }
          const rowName = managerPinTarget;
          setManagerPinTarget(null);
          if (rowName) {
            void cartActions.removeCartItem(rowName, managerPinToken).catch((reason: unknown) => {
              showToast({
                type: "error",
                message: reason instanceof Error ? reason.message : "Unable to remove item.",
              });
            });
          }
        }}
      />

      <SalespersonPinLock
        enabled={Boolean(bootstrap.data?.enable_salesperson_pin && salespersonLocked)}
        posProfile={bootstrap.data?.pos_profile}
        pinUsers={bootstrap.data?.pin_users}
			onVerified={(name, displayName, token, expiresIn) => {
				onSalespersonVerified?.({ name, displayName, token, expiresIn });
          showToast({ type: "info", message: `${displayName} is ready to sell.` });
        }}
      />

      {toast?.type === "queued" ? (
        <div
          role="status"
          className={`fixed inset-x-0 top-4 z-[60] mx-auto w-[calc(100%-2rem)] max-w-sm rounded-md border border-secondary bg-secondary-container px-4 py-3 text-sm text-on-secondary-container shadow-md ${toastClosing ? "animate-toast-rise-out" : "animate-toast-drop-in"}`}
        >
          Invoice {toast.invoice.name} queued successfully.
        </div>
      ) : toast?.type === "submitted" && toast.invoice.docstatus === 1 ? (
        <div
          role="status"
          className={`fixed inset-x-0 top-4 z-[60] mx-auto w-[calc(100%-2rem)] max-w-sm rounded-md border border-secondary bg-secondary-container px-4 py-3 text-sm text-on-secondary-container shadow-md ${toastClosing ? "animate-toast-rise-out" : "animate-toast-drop-in"}`}
        >
          {toast.invoice.doctype === "Sales Order" ? "Sales Order" : "Invoice"}{" "}
          {toast.invoice.name} submitted for{" "}
          {getInvoiceTotal(toast.invoice).toFixed(2)}
          {toast.invoice.is_credit_sale
            ? ` as a credit sale${toast.invoice.due_date ? ` due ${toast.invoice.due_date}` : ""}.`
            : "."}
        </div>
      ) : null}

      {toast?.type === "held" && toast.invoice.docstatus === 0 ? (
        <div
          role="status"
          className={`fixed inset-x-0 top-4 z-[60] mx-auto w-[calc(100%-2rem)] max-w-sm rounded-md border border-outline-variant bg-surface-container-low px-4 py-3 text-sm text-on-surface shadow-md ${toastClosing ? "animate-toast-rise-out" : "animate-toast-drop-in"}`}
        >
          Invoice {toast.invoice.name} held as draft.
        </div>
      ) : null}

      {toast?.type === "info" ? (
        <div
          role="status"
          className={`fixed inset-x-0 top-4 z-[60] mx-auto w-[calc(100%-2rem)] max-w-sm rounded-md border border-primary bg-primary-container px-4 py-3 text-sm text-on-primary-container shadow-md ${toastClosing ? "animate-toast-rise-out" : "animate-toast-drop-in"}`}
        >
          {toast.message}
        </div>
      ) : null}

      {toast?.type === "error" ? (
        <div
          role="alert"
          className={`fixed inset-x-0 top-4 z-[60] mx-auto flex w-[calc(100%-2rem)] max-w-sm items-start gap-3 rounded-md border border-error bg-error-container px-4 py-3 text-sm text-on-error-container shadow-md ${toastClosing ? "animate-toast-rise-out" : "animate-toast-drop-in"}`}
        >
          <span className="min-w-0 flex-1">{toast.message}</span>
          <button
            type="button"
            className="shrink-0 rounded p-0.5 hover:bg-error/10"
            onClick={clearToast}
            aria-label="Dismiss error"
          >
            <X className="size-4" />
          </button>
        </div>
      ) : null}

      <ConfirmDialog
        isOpen={Boolean(clearCartConfirmation) && !clearNeedsPin}
        focusCancel
        title="Clear the current cart?"
        description="Every item, quantity, payment allocation, batch or serial selection, discount, and note in this cart will be removed."
        confirmLabel="Clear Cart"
        danger
        onCancel={() => setClearCartConfirmation(null)}
        onConfirm={() => bootstrap.data?.require_manager_pin_item_removal
          ? setClearNeedsPin(true) : void confirmClearCart()}
      >
        <div className="flex justify-between gap-3 text-sm">
          <span className="text-on-surface-variant">Items in cart</span>
          <strong>{cartInvoice?.items?.length || 0}</strong>
        </div>
      </ConfirmDialog>
      <VariantPickerDialog
        key={variantPickerItem?.item_code || "variant-picker"}
        currency={bootstrap.data?.currency}
        error={variantError}
        isLoading={templateVariantsCall.loading}
        ignoreStock={effectiveOrderType === "Sales Order"}
        isOpen={Boolean(variantPickerItem)}
        template={variantPickerItem}
        variants={variantOptions}
        onClose={() => {
          setVariantPickerItem(null);
          setVariantOptions([]);
          setVariantError(null);
        }}
        onSelect={handleSelectVariant}
      />
      <ProductBundleDialog
        key={bundleItem?.item_code || "product-bundle"}
        bundle={bundleItem}
        currency={bootstrap.data?.currency}
        details={bundleDetails}
        error={bundleError}
        isLoading={productBundleCall.loading}
        ignoreStock={effectiveOrderType === "Sales Order"}
        isOpen={Boolean(bundleItem)}
        onClose={() => {
          setBundleItem(null);
          setBundleDetails(null);
          setBundleError(null);
        }}
        onConfirm={() => {
          if (!bundleItem) return;
          setBundleItem(null);
          setBundleDetails(null);
          setBundleError(null);
          void addConcreteItem(bundleItem);
        }}
      />
      <BarcodeScannerDialog
        open={isBarcodeScannerOpen}
        onClose={() => setIsBarcodeScannerOpen(false)}
        onDetected={handleScanBarcode}
      />
    </div>
  );
}
