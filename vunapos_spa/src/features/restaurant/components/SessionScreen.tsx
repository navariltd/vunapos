import { requiresManualSelection, searchCatalogue } from "../../../lib/catalogueSearch";
import { checkRound } from "../stockSnapshot";
import { soldByLabel, soldByText } from "../soldBy";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useFrappePostCall } from "frappe-react-sdk";
import { CartPanel } from "../../pos/components/CartPanel";
import { SellingWorkspace } from "../../pos/components/SellingWorkspace";
import type { CatalogueView } from "../../pos/components/ItemSearch";
import { BarcodeScannerDialog } from "../../pos/components/BarcodeScannerDialog";
import {
  VariantPickerDialog,
  type TemplateVariant,
} from "../../pos/components/VariantPickerDialog";
import { Button } from "../../../components/ui/Button";
import { ConfirmDialog } from "../../../components/ui/ConfirmDialog";
import { EmptyState } from "../../../components/ui/EmptyState";
import {
  navigateToOrder,
  navigateToRestaurantSession,
} from "../../../lib/stores/navigationStore";
import {
  getItemBatches,
  validateRestaurantCart,
  getRestaurantSession,
  updateRestaurantSession,
  cancelEmptyRestaurantSession,
  VunaApiError,
  getTemplateVariants,
  vunaMethods,
} from "../../../services/vunaApi";
import { useBootstrapData } from "../../pos/hooks/useBootstrapData";
import { formatCurrency, isCatalogueItemOutOfStock, normalizeDefaultCustomer } from "../../pos/utils";
import { kraPin } from "../../pos/kraPin";
import type { ItemDTO, CustomerDTO, InvoiceDTO } from "../../pos/types";
import { useUiFeedbackStore } from "../../pos/stores/uiFeedbackStore";
import { useFloorPlan } from "../hooks/useFloorPlan";
import { useMenu, useTableStatus } from "../hooks/useOrderData";
import { usePolledData } from "../hooks/usePolledData";
import { useUnsavedChangesGuard } from "../hooks/useUnsavedChangesGuard";
import { newId } from "../ids";
import { tableSelectionRequired } from "../tableContext";
import {
  addMenuItem,
  changeSellingUnit,
  addUnsentUom,
  effectiveHeader,
  newOrderDraft,
  planSave,
  removeUnsent,
  setContext,
  setHeader,
  type OrderDraft,
  type UnsentLine,
} from "../orderDraft";
import { committedSessionTotal, newSessionRound } from "../sessionDraft";
import { useRestaurantPricing } from "../hooks/useRestaurantPricing";
import { useMenuAutoAdd } from "../hooks/useMenuAutoAdd";
import { useOrderDraftStore } from "../stores/orderDraftStore";
import { Sheet } from "../../../components/ui/Sheet";
import { TablePlanPicker } from "./TablePlanPicker";
import { selectVisitTable } from "../tableTransfer";
import { ModifierPicker } from "./ModifierPicker";
import { KitchenRoutingPicker } from "./KitchenRoutingPicker";
import { KitchenTicketSheet } from "./KitchenTicketSheet";
import { CancelOrderItems } from "./CancelOrderItems";
import { KioskOrderBanner } from "./KioskOrderBanner";
import { QrOrderBanner } from "./QrOrderBanner";
import { SessionBill } from "./SessionBill";
import { SessionPlacedOrders } from "./SessionPlacedOrders";
import { parseKitchenRoutingIssue } from "../kitchenRouting";
import { ValidatedDraftQueue } from "../validatedDraftQueue";
import { kitchenStatusClass } from "../kitchenStatus";
import { placePending } from "../placement";
import { useRestaurantPin } from "../pinContext";
import { restaurantCustomerControls } from "../customerControls";
import type { KitchenRoutingIssue } from "../types";
import type {
  ModifierGroupDTO,
  SelectedModifier,
  RestaurantSessionDTO,
} from "../types";

/** Restaurant workflow controller around the SAME selling workspace and cart used by retail. */
export function SessionScreen({
  sessionName,
  posProfile,
  allowCustomerCreation = false,
}: {
  sessionName?: string | null;
  posProfile?: string;
  allowCustomerCreation?: boolean;
}) {
  const bootstrap = useBootstrapData();
  const pin = useRestaurantPin();
  const draft = useOrderDraftStore((s) => s.draft);
  const pendingPlacement = useOrderDraftStore((s) => s.pendingPlacement);
  const storageError = useOrderDraftStore((s) => s.storageError);
  // Opening a visit and sending a round are separate requests. Keep a newly
  // opened visit authoritative even when routing/round submission needs a retry.
  const [openedSession, setOpenedSession] =
    useState<RestaurantSessionDTO | null>(null);
  const effectiveSessionName =
    sessionName ||
    openedSession?.name ||
    (draft?.unsent.length || pendingPlacement
      ? draft?.restaurant_session
      : undefined);
  const getCall = useFrappePostCall(vunaMethods.getRestaurantSession);
  const batchesCall = useFrappePostCall(vunaMethods.getItemBatches);
  const openCall = useFrappePostCall(vunaMethods.openRestaurantSession);
  const roundCall = useFrappePostCall(vunaMethods.createSessionRound);
  const recoverCall = useFrappePostCall(vunaMethods.recoverSessionRound);
  const updateCall = useFrappePostCall(vunaMethods.updateRestaurantSession);
  const cancelCall = useFrappePostCall(
    vunaMethods.cancelEmptyRestaurantSession
  );
  const variantsCall = useFrappePostCall(vunaMethods.getTemplateVariants);
  const stockCall = useFrappePostCall(vunaMethods.validateRestaurantCart);
  const fetcher = useCallback(
    () => getRestaurantSession(getCall.call, effectiveSessionName || ""),
    [getCall.call, effectiveSessionName]
  );
  const result = usePolledData(
    effectiveSessionName ? `session:${effectiveSessionName}` : null,
    fetcher
  );
  const session = result.data || openedSession;
  const updateVisit = async (
    params: Parameters<typeof updateRestaurantSession>[1]
  ) => {
    try {
      return await updateRestaurantSession(updateCall.call, {
        ...params,
        expected_modified: session?.modified,
      });
    } catch (caught) {
      if (caught instanceof VunaApiError && caught.code === "SESSION_CHANGED")
        void result.refresh();
      throw caught;
    }
  };
  const setDraft = useOrderDraftStore((s) => s.setDraft);
  const updateDraft = useOrderDraftStore((s) => s.updateDraft);
  const markChanged = useOrderDraftStore((s) => s.markOrdersChanged);
  const serviceTypes = bootstrap.data?.restaurant?.service_types;
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [view, setView] = useState<CatalogueView>(() =>
    window.localStorage.getItem("vunapos.catalogue-view") === "list"
      ? "list"
      : "grid"
  );
  const [tablePicker, setTablePicker] = useState(false);
  const [selectedTables, setSelectedTables] = useState<string[]>([]);
  const [tableAction, setTableAction] = useState<"join" | "transfer">("join");
  const [roundsOpen, setRoundsOpen] = useState(false);
  const [addingToSession, setAddingToSession] = useState<string | null>(() =>
    sessionName && draft?.restaurant_session === sessionName && draft.unsent.length && window.history?.state?.resumeRound
      ? sessionName : null
  );
  const viewingOrder = Boolean(
    sessionName && addingToSession !== sessionName && !pendingPlacement
  );
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const [clearConfirm, setClearConfirm] = useState(false);
  const [guestEdit, setGuestEdit] = useState<string | null>(null);
  const [template, setTemplate] = useState<ItemDTO | null>(null);
  const variantRequest = useRef(0);
  const [variants, setVariants] = useState<TemplateVariant[]>([]);
  const [error, setErrorState] = useState<string | null>(null);
  const showToast = useUiFeedbackStore((state) => state.showToast);
  const setError = useCallback(
    (message: string | null) => {
      setErrorState(message);
      if (message) showToast({ type: "error", message });
    },
    [showToast]
  );
  const [busy, setBusy] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [lastAddedLine, setLastAddedLine] = useState<string>();
  const inFlight = useRef(false);
  const cartQueue = useRef(new ValidatedDraftQueue<OrderDraft>());
  const cartEditEpoch = useRef(0);
  const [checkingCart, setCheckingCart] = useState(false);
  const [pendingCart, setPendingCart] = useState<{
    source: OrderDraft | null;
    candidate: OrderDraft;
  } | null>(null);
  const pendingCartEdit = useRef<((current: OrderDraft) => OrderDraft) | null>(
    null
  );
  const activeDraft = pendingPlacement
    ? draft
    : sessionName
    ? draft?.restaurant_session === sessionName
      ? draft
      : null
    : draft &&
      !draft.order &&
      draft.pos_profile === posProfile &&
      (!draft.restaurant_session ||
        draft.unsent.length > 0 ||
        openedSession?.name === draft.restaurant_session)
    ? draft
    : null;
  const header = activeDraft ? effectiveHeader(activeDraft) : null;
  const type = serviceTypes?.find(
    (row) => row.name === (session?.service_type || activeDraft?.service_type)
  );
  const needsTable = tableSelectionRequired(
    type?.requires_table,
    activeDraft?.table
  );
  const priceList = session?.selling_price_list || activeDraft?.price_list;
  const menu = useMenu(
    posProfile,
    type?.name,
    activeDraft?.table,
    session?.customer || header?.customer,
    priceList,
    !needsTable && !viewingOrder
  );
  const floor = useFloorPlan(posProfile);
  const status = useTableStatus(posProfile);
  const currency = session?.currency || bootstrap.data?.currency;
  const guard = useUnsavedChangesGuard(
    Boolean(activeDraft?.unsent.length) || busy || checkingCart,
    !busy && !checkingCart && !storageError && !pendingPlacement
  );

  useEffect(() => {
    // A direct link/reload bypasses the in-app discard guard. Resume saved
    // work instead of silently replacing it with another visit's empty cart.
    if (!activeDraft && draft?.unsent.length && !pendingPlacement) {
      if (draft.restaurant_session)
        navigateToRestaurantSession(draft.restaurant_session, {
          replace: true,
        });
      else navigateToOrder(draft.order?.name, { replace: true });
      return;
    }
    if (sessionName) {
      if (session && !activeDraft && !pendingPlacement)
        setDraft(newSessionRound(session, newId()));
    } else if (!activeDraft && posProfile && serviceTypes?.length) {
      const service =
        serviceTypes.find((row) => row.is_default) || serviceTypes[0];
      const customer = normalizeDefaultCustomer(bootstrap.data);
      setDraft(
        newOrderDraft({
          pos_profile: posProfile,
          service_type: service.name,
          customer: customer?.customer,
          customer_name: customer?.customer_name,
          idempotency_key: newId(),
        })
      );
    }
  }, [
    sessionName,
    session,
    activeDraft,
    posProfile,
    serviceTypes,
    bootstrap.data,
    setDraft,
    pendingPlacement,
    draft,
  ]);

  const [knownItems, setKnownItems] = useState<ItemDTO[]>([]);
  const [routingIssue, setRoutingIssue] = useState<KitchenRoutingIssue | null>(
    null
  );
  const [ticketName, setTicketName] = useState<string | null>(null);
  const [customizing, setCustomizing] = useState<{
    item: ItemDTO;
    groups: ModifierGroupDTO[];
    lineId?: string;
  } | null>(null);
  const catalogue = useMemo(
    () => [...(menu.menu?.items || []), ...knownItems],
    [menu.menu, knownItems]
  );
  const visibleDraft =
    activeDraft && pendingCart?.source === activeDraft
      ? pendingCart.candidate
      : activeDraft;
  const pricing = useRestaurantPricing(
    visibleDraft,
    catalogue,
    menu.menu,
    bootstrap.data,
    priceList,
    setError,
    visibleDraft !== activeDraft || needsTable || viewingOrder
  );
  const invoice = pricing.invoice;
  const checkedPrices = useRef(new WeakMap<OrderDraft, InvoiceDTO>());
  const stockChanged = !!activeDraft && !Object.keys(activeDraft.kitchen_routing ?? {}).length &&
    checkRound(menu.menu?.stock_snapshot, activeDraft.unsent) === "short";
  useEffect(() => {
    const message = "Stock changed. Reduce the quantity in this round before placing the order.";
    if (stockChanged) setError(message);
    else setErrorState(current => current === message ? null : current);
  }, [stockChanged, setError]);
  const visibleItems = useMemo(() => {
    return searchCatalogue((menu.menu?.items || []).filter(
      (item) => !category || item.menu_category === category
    ), query);
  }, [menu.menu, category, query]);

  // Validate the entire candidate round, not just the clicked item's recipe:
  // different items/UOMs can consume the same last ingredient.
  const editSellingLine = (id: string, patch: Pick<Partial<UnsentLine>,
    "pricing_override" | "batch_allocations" | "serial_allocations" | "trackingNeedsReview">) =>
    checkedEdit(current => ({
      ...current,
      unsent: current.unsent.map(row => row.line_id === id ? { ...row, ...patch } : row),
    }));
  const checkedEdit = (edit: (current: OrderDraft) => OrderDraft) => {
    setError(null);
    const epoch = cartEditEpoch.current;
    let pendingCandidate: OrderDraft | null = null;
    return cartQueue.current
      .enqueue({
        read: () => useOrderDraftStore.getState().draft,
        commit: (next) => {
          setDraft(next);
          const preview = checkedPrices.current.get(next);
          if (preview) pricing.accept(next, preview);
        },
        edit,
        blocked: () =>
          inFlight.current ||
          Boolean(useOrderDraftStore.getState().pendingPlacement) ||
          epoch !== cartEditEpoch.current ||
          useOrderDraftStore.getState().draft?.service_type !==
            activeDraft?.service_type ||
          useOrderDraftStore.getState().draft?.table !== activeDraft?.table ||
          useOrderDraftStore.getState().draft?.idempotency_key !==
            activeDraft?.idempotency_key,
        changed: (count) => setCheckingCart(count > 0),
        validate: async (next) => {
          const step = planSave(next)[0];
          if (step?.kind === "create" && step.params.items.length && menu.menu &&
              menu.menu.pos_profile === next.pos_profile && menu.menu.service_type === next.service_type &&
              (menu.menu.table ?? null) === (next.table ?? null) && activeDraft?.price_list === next.price_list &&
              !Object.keys(next.kitchen_routing ?? {}).length) {
            const verdict = checkRound(menu.menu.stock_snapshot, step.params.items);
            if (verdict === "short") throw new Error("Not enough stock for this quantity. Your cart has not changed.");
            if (verdict === "fits") return;
          }
          pendingCandidate = next;
          setPendingCart({
            source: useOrderDraftStore.getState().draft,
            candidate: next,
          });
          if (step?.kind === "create" && step.params.items.length) {
            const checked = await validateRestaurantCart(stockCall.call, {
              pos_profile: next.pos_profile,
              service_type: next.service_type,
              table: next.table,
              customer: effectiveHeader(next).customer,
              items: step.params.items,
              kitchen_routing: next.kitchen_routing,
              price_list: session?.selling_price_list || next.price_list,
            });
            checkedPrices.current.set(next, checked.invoice);
          }
        },
      })
      .catch((caught: unknown) => {
        if (
          caught instanceof VunaApiError &&
          ["KITCHEN_ROUTING_REQUIRED", "INVALID_KITCHEN_STATION"].includes(
            caught.code || ""
          )
        ) {
          pendingCartEdit.current = edit;
          setRoutingIssue(parseKitchenRoutingIssue(caught.meta));
        }
        setError(
          caught instanceof Error
            ? caught.message
            : "Unable to check ingredient stock."
        );
        throw caught;
      })
      .finally(() =>
        setPendingCart((current) =>
          current?.candidate === pendingCandidate ? null : current
        )
      );
  };

  const addItem = async (item: ItemDTO, modifiers?: SelectedModifier[]) => {
    if (busy || pendingPlacement || (session && session.status !== "Open"))
      return;
    if (item.ordering_paused) {
      setError(
        item.availability_reason || "This item is temporarily unavailable."
      );
      return;
    }
    if (needsTable && !pendingPlacement) {
      setTablePicker(true);
      return;
    }
    setError(null);
    if (item.has_variants) {
      const request = ++variantRequest.current;
      setTemplate(item);
      setVariants([]);
      try {
        const response = await getTemplateVariants(variantsCall.call, {
          template_item_code: item.item_code,
          pos_profile: posProfile,
          customer: session?.customer || header?.customer || undefined,
          price_list: priceList || type?.price_list || undefined,
        });
        if (request === variantRequest.current)
          setVariants(
            response.variants.filter(
              (row) =>
                !menu.menu?.available_item_codes ||
                menu.menu.available_item_codes.includes(row.item_code)
            )
          );
      } catch (caught) {
        if (request === variantRequest.current)
          setError(
            caught instanceof Error
              ? caught.message
              : "Could not load variants."
          );
      }
      return;
    }
    const groups =
      menu.menu?.modifier_groups?.[item.item_code] ||
      menu.menu?.modifier_groups?.[item.variant_of || ""] ||
      [];
    if (modifiers === undefined && groups.length) {
      setCustomizing({ item, groups });
      return;
    }
    setKnownItems((current) => [
      ...current.filter((row) => row.item_code !== item.item_code),
      item,
    ]);
    setPending(item.item_code);
    try {
      let added: string | undefined;
      await checkedEdit((current) => {
        const next = addMenuItem(
          current,
          {
            item_code: item.item_code,
            item_name: item.item_name,
            uom: item.uom,
            modifiers,
          },
          newId
        );
        added = next.unsent.find(row => row.item_code === item.item_code &&
          row.qty > (current.unsent.find(old => old.line_id === row.line_id)?.qty ?? 0))?.line_id;
        if (
          bootstrap.data?.new_item_position !== "Bottom" &&
          next.unsent.length > current.unsent.length
        )
          return {
            ...next,
            unsent: [
              next.unsent[next.unsent.length - 1],
              ...next.unsent.slice(0, -1),
            ],
          };
        return next;
      });
      if (added) setLastAddedLine(added);
    } catch {
      /* checkedEdit displays the server's actionable error. */
    }
    window.setTimeout(
      () => setPending((value) => (value === item.item_code ? null : value)),
      100
    );
  };

  const readOnly =
    busy || checkingCart || Boolean(pendingPlacement) ||
    Boolean(session && (session.status !== "Open" || session.kiosk_status === "Awaiting Payment" || session.qr_status === "Pending"));
  const singleMatch = visibleItems.length === 1 ? visibleItems[0] : null;
  const canSearchToAdd =
    bootstrap.data?.automatically_add_filtered_item_to_cart &&
    query.trim() && activeDraft && invoice && (!sessionName || session) &&
    !needsTable && !viewingOrder && !readOnly && !pending &&
    !menu.isLoading && !menu.error && !cameraOpen && !template && !customizing &&
    !tablePicker && !routingIssue && !clearConfirm;
  const autoAddCode = canSearchToAdd && singleMatch && !singleMatch.ordering_paused &&
    !requiresManualSelection(singleMatch, query) &&
    !isCatalogueItemOutOfStock(singleMatch) ? singleMatch.item_code : null;
  useMenuAutoAdd(query, autoAddCode, () => {
    if (!singleMatch || !autoAddCode) return;
    setQuery("");
    void addItem(singleMatch);
  });

  const scan = async (value: string) => {
    if (needsTable) {
      setTablePicker(true);
      return;
    }
    const item = menu.menu?.items.find(
      (row) => row.item_code === value || row.barcode === value
    );
    const defaultCustomer = normalizeDefaultCustomer(bootstrap.data);
    const walkin = session ? session.customer_is_walkin : activeDraft?.customer_is_walkin ??
      (header?.customer === defaultCustomer?.customer && defaultCustomer?.is_walkin);
    const token = bootstrap.data?.ask_walkin_kra_pin && walkin && kraPin(value);
    if (token && !readOnly && (!item || window.confirm("Use this scan as the receipt KRA PIN? Cancel to add the item."))) {
      const previous = session?.receipt_kra_pin || activeDraft?.receipt_kra_pin;
      if (previous && previous !== token && !window.confirm("Replace the KRA PIN on this visit?")) return;
      try {
        if (session && previous !== token) {
          await updateVisit({ session: session.name, receipt_kra_pin: token });
          await result.refresh();
        } else if (!session) updateDraft(current => ({ ...current, receipt_kra_pin: token }));
        setQuery("");
        showToast({ type: "info", message: `Receipt KRA PIN ending in ${token.slice(-3)} captured.` });
      } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save receipt PIN."); }
      return;
    }
    if (item) {
      setQuery("");
      if (!readOnly) void addItem(item);
    } else setQuery(value);
  };

  const send = async (kitchenRouting?: Record<string, string>) => {
    if (
      !activeDraft ||
      inFlight.current ||
      cartQueue.current.pending ||
      !posProfile
    )
      return;
    pendingCartEdit.current = null;
    if (needsTable && !pendingPlacement) {
      setTablePicker(true);
      return;
    }
    const unconfirmed = activeDraft.unsent.find(row => row.trackingNeedsReview);
    if (unconfirmed && !pendingPlacement) {
      setError(`Select the batch or serial numbers again for ${unconfirmed.item_name} after changing its quantity or unit.`);
      return;
    }
    const step = planSave(activeDraft)[0];
    if (!step || step.kind !== "create") return;
    inFlight.current = true;
    setRecovering(Boolean(pendingPlacement));
    setBusy(true);
    setError(null);
    // A failed recovery read does not prove the original placement failed.
    let commandStarted = false;
    const requestScope = useOrderDraftStore.getState().scope;
    try {
      const store = useOrderDraftStore.getState();
      const credentials = pin.credentials();
      const intent = store.beginPlacement({
        key: activeDraft.idempotency_key,
        pos_profile: posProfile,
        session: session?.name || activeDraft.restaurant_session || null,
        opening: {
          pos_profile: posProfile,
          idempotency_key: `session:${activeDraft.idempotency_key}`,
          price_list: activeDraft.price_list,
          service_type: activeDraft.service_type,
          tables: activeDraft.table ? [activeDraft.table] : [],
          customer: header?.customer || null,
          guest_count: header?.pax || 0,
          receipt_kra_pin: activeDraft.receipt_kra_pin,
        },
        items: step.params.items,
        order_note: step.params.order_note,
        kitchen_routing: kitchenRouting || activeDraft.kitchen_routing,
        salesperson: credentials.salesperson,
      });
      const visit = await placePending(
        intent,
        {
          open: (params) => {
            commandStarted = true;
            return openCall.call(params);
          },
          round: (params) => {
            commandStarted = true;
            return roundCall.call(params);
          },
          recover: recoverCall.call,
          get: (name) =>
            session?.name === name && !pendingPlacement
              ? Promise.resolve(session)
              : getRestaurantSession(getCall.call, name),
        },
        (opened) => {
          if (useOrderDraftStore.getState().scope !== requestScope)
            throw new Error(
              "Return to the original POS Profile to recover this order."
            );
          store.rememberSession(opened.name);
          if (!sessionName) setOpenedSession(opened);
        },
        Boolean(pendingPlacement),
        credentials
      );
      if (useOrderDraftStore.getState().scope !== requestScope) return;
      store.finishPlacement(newSessionRound(visit, newId()));
      pin.completed();
      setAddingToSession(null);
      markChanged();
      if (sessionName !== visit.name)
        navigateToRestaurantSession(visit.name, { replace: true });
      else await result.refresh();
    } catch (caught) {
      if (useOrderDraftStore.getState().scope !== requestScope) return;
      pin.failed(caught);
      if (
        commandStarted &&
        caught instanceof VunaApiError &&
        caught.serverRejected &&
        !["IDEMPOTENCY_CONFLICT", "REQUEST_REVIEW_REQUIRED"].includes(
          caught.code || ""
        )
      ) {
        useOrderDraftStore.getState().rejectPlacement();
      }
      if (
        caught instanceof VunaApiError &&
        ["KITCHEN_ROUTING_REQUIRED", "INVALID_KITCHEN_STATION"].includes(
          caught.code || ""
        )
      )
        setRoutingIssue(parseKitchenRoutingIssue(caught.meta));
      if (
        caught instanceof VunaApiError &&
        [
          "INVALID_MODIFIERS",
          "MENU_ITEM_NOT_AVAILABLE",
          "ADDON_PRICE_REQUIRED",
        ].includes(caught.code || "")
      )
        menu.reload();
      setError(
        caught instanceof Error
          ? caught.message
          : "Unable to place this order. You can retry safely."
      );
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  const pickTable = async (table: { name: string; table_label: string }) => {
    if (!status.data || !activeDraft) return;
    const occupied = status.data.find((row) => row.table === table.name);
    if (occupied?.session && occupied.session.name !== sessionName) {
      if (session) {
        setError(
          "That table belongs to another session. Choose a free table to join."
        );
        return;
      }
      if (activeDraft.unsent.length) {
        setError(
          "Clear or place your current order before opening another table's session."
        );
        return;
      }
      setTablePicker(false);
      navigateToRestaurantSession(occupied.session.name);
      return;
    }
    if (occupied?.orders.length) {
      setError(
        "This table has a legacy order. Open it from Orders before starting another session."
      );
      return;
    }
    if (session) {
      setSelectedTables((previous) =>
        selectVisitTable(previous, table.name, tableAction)
      );
    } else {
      try {
        await checkedEdit((current) =>
          setContext(current, {
            service_type: current.service_type,
            table: table.name,
            table_label: table.table_label,
          })
        );
      } catch {
        return;
      }
      setTablePicker(false);
      setCartOpen(false);
    }
  };

  const selectCustomer = async (customer: CustomerDTO | null) => {
    const selected = customer || normalizeDefaultCustomer(bootstrap.data);
    if (session) {
      if (!selected || inFlight.current) return;
      inFlight.current = true;
      setBusy(true);
      try {
        await updateVisit({
          session: session.name,
          customer: selected.customer,
        });
        updateDraft((current) =>
          setHeader(current, {
            customer: selected.customer,
            customer_name: selected.customer_name,
          })
        );
        markChanged();
        await result.refresh();
      } catch (caught) {
        setError(
          caught instanceof Error
            ? caught.message
            : "Unable to change customer."
        );
      } finally {
        inFlight.current = false;
        setBusy(false);
      }
    } else
      updateDraft((current) =>
        setHeader({ ...current, receipt_kra_pin: undefined, customer_is_walkin: Boolean(selected?.is_walkin) }, {
          customer: selected?.customer || null,
          customer_name: selected?.customer_name || null,
        })
      );
  };

  if (pendingPlacement && (!busy || recovering))
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center">
        <h2 className="text-lg font-semibold">
          Confirm this order's placement
        </h2>
        <p className="max-w-md text-sm text-on-surface-variant">
          Your order is saved on this device, but its placement has not been
          confirmed. Check the saved result before changing or placing another
          order.
        </p>
        <Button disabled={busy} onClick={() => void send()}>
          {busy ? "Checking order…" : "Check and recover order"}
        </Button>
        {error || storageError ? (
          <p role="alert" className="max-w-md text-sm text-error">
            {storageError || error}
          </p>
        ) : null}
      </div>
    );
  if (bootstrap.data && !serviceTypes?.length)
    return (
      <EmptyState
        title="No service types configured"
        description="Add a service type to this Restaurant before taking orders."
      />
    );
  if (!activeDraft || !invoice || (sessionName && !session))
    return (
      <EmptyState
        title={result.error ? "Session unavailable" : "Loading POS"}
        description={result.error || "Preparing the selling screen."}
        action={
          result.error ? (
            <Button onClick={() => void result.refresh()}>Retry</Button>
          ) : undefined
        }
      />
    );
  const billAction =
    session &&
    posProfile &&
    session.qr_status !== "Pending" &&
    !(
      session.kiosk_status === "Awaiting Payment" &&
      bootstrap.data?.can_take_payment
    ) ? (
      <SessionBill
        session={session}
        posProfile={posProfile}
        unsent={Boolean(activeDraft.unsent.length)}
        onChanged={() => void result.refresh()}
      />
    ) : null;
  const context = (
    <div className="mb-3 space-y-2">
      {storageError ? (
        <p role="alert" className="text-sm text-error">
          {storageError}
        </p>
      ) : null}
      {session?.kiosk_status && !viewingOrder ? (
        <KioskOrderBanner
          session={session}
          posProfile={posProfile}
          onChanged={() => void result.refresh()}
        />
      ) : null}
      {session?.order_source === "QR" && session.qr_status && !viewingOrder ? (
        <QrOrderBanner
          session={session}
          posProfile={posProfile}
          onChanged={() => void result.refresh()}
        />
      ) : null}
      <div className="flex flex-wrap gap-2" aria-label="Service type">
        {serviceTypes?.map((service) => (
          <button
            key={service.name}
            type="button"
            aria-pressed={type?.name === service.name}
            disabled={busy || Boolean(session && service.name !== type?.name)}
            className={`h-10 cursor-pointer rounded-md border px-3 text-sm font-medium disabled:opacity-50 ${
              type?.name === service.name
                ? "border-primary bg-primary text-on-primary"
                : "border-outline-variant bg-surface-container-low"
            }`}
            onClick={() => {
              updateDraft((current) =>
                setContext(current, {
                  service_type: service.name,
                  table: service.requires_table ? current.table : null,
                  table_label: service.requires_table
                    ? current.table_label
                    : null,
                })
              );
              setCategory("");
              if (service.requires_table) {
                setTableAction("join");
                setSelectedTables(
                  session?.tables
                    .filter((row) => !row.released_at)
                    .map((row) => row.table) || []
                );
                setTablePicker(true);
              } else setCartOpen(false);
            }}
          >
            {service.service_type_name}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {session && !viewingOrder ? (
          <Button variant="ghost" onClick={() => setAddingToSession(null)}>
            Back to order
          </Button>
        ) : null}
        {type?.requires_table ? (
          <Button
            variant="ghost"
            disabled={readOnly}
            onClick={() => {
              setTableAction("join");
              setSelectedTables(
                session?.tables
                  .filter((row) => !row.released_at)
                  .map((row) => row.table) || []
              );
              setTablePicker(true);
            }}
          >
            {session
              ? session.tables
                  .filter((row) => !row.released_at)
                  .map((row) => `Table ${row.table_label}`)
                  .join(" + ")
              : activeDraft.table_label
              ? `Table ${activeDraft.table_label}`
              : "Select table"}
          </Button>
        ) : null}
        {type?.requires_table && session ? (
          <>
            <Button
              variant="ghost"
              disabled={readOnly || busy}
              onClick={() => {
                setTableAction("transfer");
                setSelectedTables([]);
                setTablePicker(true);
              }}
            >
              Transfer table
            </Button>
            <Button
              variant="ghost"
              disabled={readOnly || busy}
              onClick={() => {
                setTableAction("join");
                setSelectedTables(
                  session.tables
                    .filter((row) => !row.released_at)
                    .map((row) => row.table)
                );
                setTablePicker(true);
              }}
            >
              Join tables
            </Button>
          </>
        ) : null}
        <label>
          Guests{" "}
          <input
            aria-label="Guests"
            className="ml-1 w-16 rounded-md border border-outline-variant bg-surface px-2 py-1"
            type="number"
            min={0}
            disabled={readOnly}
            value={guestEdit ?? session?.guest_count ?? header?.pax ?? 0}
            onChange={(event) => {
              if (!session)
                updateDraft((current) =>
                  setHeader(current, {
                    pax: Math.max(
                      0,
                      Math.floor(Number(event.target.value) || 0)
                    ),
                  })
                );
              else setGuestEdit(event.target.value);
            }}
            onBlur={() => {
              if (session && guestEdit !== null) {
                const value = Math.max(0, Math.floor(Number(guestEdit) || 0));
                void updateVisit({
                  session: session.name,
                  guest_count: value,
                })
                  .then(async () => {
                    markChanged();
                    await result.refresh();
                    setGuestEdit(null);
                  })
                  .catch((caught: unknown) =>
                    setError(
                      caught instanceof Error
                        ? caught.message
                        : "Unable to update guests."
                    )
                  );
              }
            }}
          />
        </label>
        {session ? (
          <Button variant="ghost" onClick={() => setRoundsOpen(true)}>
            View orders ({session.rounds.length})
          </Button>
        ) : null}
        {/* A cashier confirms a kiosk order awaiting payment from its banner. A QR order
            is billed only once accepted. */}
        {!viewingOrder ? billAction : null}
        {session?.preparation_status &&
        session.preparation_status !== "No preparation" ? (
          <span
            title="Preparation across stations you can access"
            className={`rounded-full px-2 py-1 text-xs font-semibold ${kitchenStatusClass(
              session.preparation_status
            )}`}
          >
            Kitchen: {session.preparation_status}
          </span>
        ) : null}
      </div>
      {menu.error ? (
        <p
          role="alert"
          className="rounded bg-error-container p-2 text-xs text-on-error-container"
        >
          {menu.error}
        </p>
      ) : null}
    </div>
  );
  const customerControls = restaurantCustomerControls({
    allowCreation: allowCustomerCreation,
    roundCount: session?.rounds.length || 0,
    readOnly,
  });
  const renderCart = (className: string) => (
    <CartPanel
      lastAddedLine={lastAddedLine}
      className={className}
      presentation={{
        invoice,
        customer: header?.customer
          ? {
              customer: header.customer,
              customer_name: header.customer_name || header.customer,
            }
          : null,
        isMutating: readOnly,
      }}
      beforeCustomer={context}
      renderItemFooter={(id) => {
        const line = activeDraft.unsent.find((row) => row.line_id === id);
        const item = [...(menu.menu?.items || []), ...knownItems].find(
          (row) => row.item_code === line?.item_code
        );
        const groups =
          item &&
          (menu.menu?.modifier_groups?.[item.item_code] ||
            menu.menu?.modifier_groups?.[item.variant_of || ""]);
        if (line?.trackingNeedsReview) return <p className="px-3 py-2 text-xs text-error">Select the batch or serial numbers again for the new quantity.</p>;
        if (!line || !item || (!groups?.length && !line.modifiers?.length))
          return null;
        return (
          <button
            type="button"
            disabled={readOnly}
            className="w-full cursor-pointer rounded-md px-3 py-2 text-left text-xs text-primary hover:bg-surface-container-low"
            onClick={() =>
              setCustomizing({ item, groups: groups || [], lineId: id })
            }
          >
            {line.modifiers?.length
              ? line.modifiers.map((choice) => choice.label).join(" · ")
              : "Customize options"}{" "}
            · Edit
          </button>
        );
      }}
      customerDisabled={customerControls.disabled}
      primaryActionLabel={busy ? "Placing order…" : "Place Order"}
      hideHold
      totalsNote="Current order totals. Prices and taxes are recalculated when the order is placed."
      currency={currency}
      posProfile={posProfile}
      isOnline={navigator.onLine}
      allowCustomerCreation={customerControls.allowCreate}
      warehouse={bootstrap.data?.warehouse}
      allowRateChange={bootstrap.data?.allow_rate_change}
      allowDiscountChange={bootstrap.data?.allow_discount_change}
      allowPriceListSwitching={!session && !activeDraft.restaurant_session && bootstrap.data?.allow_price_list_switching}
      allowedPriceLists={bootstrap.data?.allowed_price_lists}
      defaultPriceList={type?.price_list || bootstrap.data?.price_list}
      selectedPriceList={priceList || undefined}
      onSelectCustomer={(customer) => void selectCustomer(customer)}
      onClearCustomer={() => void selectCustomer(null)}
      onCheckout={() => void send()}
      onClearCart={() => setClearConfirm(true)}
      onHold={() => {}}
      onSelectPriceList={(price_list) => {
        void checkedEdit(current => ({
          ...current, price_list,
          unsent: current.unsent.map(row => ({ ...row, pricing_override: undefined })),
        })).catch(() => undefined);
      }}
      onSelectShippingAddress={() => {}}
      onRemoveItem={(id) => {
        cartEditEpoch.current++;
        updateDraft((current) => removeUnsent(current, id));
      }}
      onUpdateQty={async (id, qty) => {
        await checkedEdit((current) => ({
          ...current,
          unsent: current.unsent.map((row) =>
            row.line_id === id ? changeSellingUnit(row, { qty }) : row
          ),
        }));
      }}
      onUpdateNote={async (id, note) => {
        updateDraft((current) => ({
          ...current,
          unsent: current.unsent.map((row) =>
            row.line_id === id ? { ...row, note } : row
          ),
        }));
      }}
      onUpdateUom={async (id, uom) => {
        await checkedEdit((current) => ({
          ...current,
          unsent: current.unsent.map((row) =>
            row.line_id === id ? changeSellingUnit(row, { uom }) : row
          ),
        }));
      }}
      onAddItemUom={(id, uom) => checkedEdit(current =>
        addUnsentUom(current, id, uom, newId, bootstrap.data?.new_item_position !== "Bottom")
      )}
      onUpdatePricing={(id, pricing_override) => editSellingLine(id, { pricing_override })}
      onUpdateBatchAllocations={(id, batch_allocations) => editSellingLine(id, { batch_allocations, trackingNeedsReview: false })}
      onUpdateSerialAllocations={(id, serial_allocations) => editSellingLine(id, { serial_allocations, trackingNeedsReview: false })}
      onLoadBatches={(item_code) => getItemBatches(batchesCall.call, { item_code, pos_profile: posProfile, warehouse: bootstrap.data?.warehouse })}
    />
  );
  return (
    <div className="relative flex h-full min-h-0 flex-col overflow-hidden bg-surface">
      {routingIssue ? (
        <KitchenRoutingPicker
          issue={routingIssue}
          initial={activeDraft.kitchen_routing}
          onClose={() => {
            pendingCartEdit.current = null;
            setRoutingIssue(null);
          }}
          onRetry={() => {
            setRoutingIssue(null);
            const edit = pendingCartEdit.current;
            pendingCartEdit.current = null;
            if (edit) void checkedEdit(edit).catch(() => undefined);
            else void send();
          }}
          onConfirm={(selected) => {
            const next = { ...activeDraft.kitchen_routing, ...selected };
            setRoutingIssue(null);
            const edit = pendingCartEdit.current;
            pendingCartEdit.current = null;
            if (edit)
              void checkedEdit((current) =>
                edit({ ...current, kitchen_routing: next })
              ).catch(() => undefined);
            else {
              updateDraft((current) => ({ ...current, kitchen_routing: next }));
              void send(next);
            }
          }}
        />
      ) : null}
      {ticketName ? (
        <KitchenTicketSheet
          name={ticketName}
          onClose={() => {
            setTicketName(null);
            if (!viewingOrder) setRoundsOpen(true);
          }}
        />
      ) : null}
      {customizing ? (
        <ModifierPicker
          key={customizing.lineId || customizing.item.item_code}
          itemName={customizing.item.item_name}
          groups={customizing.groups}
          currency={currency}
          initial={
            activeDraft.unsent.find((row) => row.line_id === customizing.lineId)
              ?.modifiers
          }
          onClose={() => setCustomizing(null)}
          onConfirm={(choices) => {
            if (customizing.lineId)
              void checkedEdit((current) => ({
                ...current,
                unsent: current.unsent.map((line) =>
                  line.line_id === customizing.lineId
                    ? { ...line, modifiers: choices }
                    : line
                ),
              })).catch(() => undefined);
            else void addItem(customizing.item, choices);
            setCustomizing(null);
          }}
        />
      ) : null}
      {viewingOrder && session ? (
        <section
          aria-label="Current order"
          className="min-h-0 flex-1 overflow-y-auto p-4 pb-24 lg:pb-4"
        >
          <div className="mx-auto max-w-5xl space-y-4">
            <header className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold">
                  {session.tables
                    .filter((row) => !row.released_at)
                    .map((row) => `Table ${row.table_label}`)
                    .join(" + ") || session.service_type}
                </h2>
                <p className="text-sm text-on-surface-variant">
                  {session.name} · {session.customer_name || session.customer}
                </p>
                <p className="text-sm text-on-surface-variant">
                  {soldByText(session)}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {billAction}
                {!readOnly ? (
                  <Button onClick={() => setAddingToSession(session.name)}>
                    {activeDraft.unsent.length
                      ? `Continue adding items (${activeDraft.unsent.length})`
                      : "Add items"}
                  </Button>
                ) : null}
              </div>
            </header>
            {session.kiosk_status ? (
              <KioskOrderBanner
                session={session}
                posProfile={posProfile}
                onChanged={() => void result.refresh()}
              />
            ) : null}
            {session.order_source === "QR" && session.qr_status ? (
              <QrOrderBanner
                session={session}
                posProfile={posProfile}
                onChanged={() => void result.refresh()}
              />
            ) : null}
            {error ? (
              <p role="alert" className="text-sm text-error">
                {error}
              </p>
            ) : null}
            {activeDraft.unsent.length ? (
              <p className="rounded-md bg-tertiary-container p-3 text-sm">
                You have unplaced items. Continue adding items to place or clear
                them before reviewing the full bill.
              </p>
            ) : null}
            <SessionPlacedOrders
              session={session}
              currency={currency}
              onChanged={() => void result.refresh()}
              onTicket={setTicketName}
            />
            <p className="flex justify-between border-t border-outline-variant pt-3 font-semibold">
              <span>Placed total</span>
              <span>
                {formatCurrency(committedSessionTotal(session), currency)}
              </span>
            </p>
            <details className="border-t border-outline-variant pt-3">
              <summary className="cursor-pointer text-sm font-medium">
                Order options
              </summary>
              <div className="mt-3">{context}</div>
            </details>
          </div>
        </section>
      ) : (
        <SellingWorkspace
          shortcutsEnabled={!readOnly && !cartOpen && !cameraOpen && !customizing && !template && !tablePicker && !roundsOpen && !clearConfirm && !routingIssue && !ticketName}
          items={needsTable ? [] : visibleItems}
          isLoading={menu.isLoading}
          currency={currency}
          hideImages={bootstrap.data?.hide_images}
          pendingItemCode={pending}
          query={query}
          onQueryChange={setQuery}
          view={view}
          onViewChange={(value) => {
            setView(value);
            window.localStorage.setItem("vunapos.catalogue-view", value);
          }}
          onAddItem={(item) => {
            if (!readOnly) {
              if (autoAddCode) setQuery("");
              void addItem(item);
            }
          }}
          onScan={scan}
          onOpenCamera={() => {
            if (needsTable) setTablePicker(true);
            else setCameraOpen(true);
          }}
          categories={
            <>
              <div className="mt-3 xl:hidden">{context}</div>
              {needsTable ? (
                <div className="my-4 rounded-lg border border-outline-variant bg-surface-container-low p-4 text-sm">
                  <p className="mb-3">
                    Select a table to view its menu and add dine-in items.
                  </p>
                  <Button onClick={() => setTablePicker(true)}>
                    Select table
                  </Button>
                </div>
              ) : null}
<<<<<<< HEAD
              <div
                className="mt-3 flex gap-2 overflow-x-auto"
                aria-label="Menu categories"
              >
                {[
                  { item_group: "", label: "All" },
                  ...(menu.menu?.categories || []),
                ].map((row) => (
                  <button
                    key={row.item_group}
                    type="button"
                    aria-pressed={category === row.item_group}
                    className={`shrink-0 cursor-pointer rounded-full border px-3 py-1 text-sm ${
                      category === row.item_group
                        ? "bg-primary text-on-primary"
                        : "border-outline-variant"
                    }`}
                    onClick={() => setCategory(row.item_group)}
                  >
                    {row.label}
                  </button>
                ))}
              </div>
=======
              {type?.requires_table && <div className="flex flex-wrap items-center justify-between gap-2 border-b border-outline-variant py-2 text-sm">
                <span className="text-on-surface-variant">{session?.customer_name || header?.customer_name || "Customer"}{soldByLabel(session) ? ` · ${soldByLabel(session)}` : ""}</span>
                {guestControls}
              </div>}
>>>>>>> 61caedb (feat(restaurant): show the salesperson instead of the device user)
            </>
          }
          mobileCart={renderCart("min-h-0 flex-1")}
          mobileCartOpen={cartOpen}
          onMobileCartOpenChange={setCartOpen}
          cartQuantity={(visibleDraft || activeDraft).unsent.reduce(
            (sum, row) => sum + row.qty,
            0
          )}
        >
          {renderCart("hidden xl:flex")}
        </SellingWorkspace>
      )}
      {tablePicker ? (
        <TablePlanPicker
          plan={floor.plan}
          statuses={status.data}
          multiple={Boolean(session)}
          transferFrom={
            session && tableAction === "transfer"
              ? session.tables
                  .filter((row) => !row.released_at)
                  .map((row) => row.table)
              : undefined
          }
          selectedTables={
            session
              ? selectedTables
              : activeDraft.table
              ? [activeDraft.table]
              : []
          }
          busy={busy}
          loading={floor.isLoading || status.isLoading}
          error={error || floor.error || status.error}
          onRetry={() => {
            floor.reload();
            void status.refresh();
          }}
          onSelect={(table) => void pickTable(table)}
          onClose={() => setTablePicker(false)}
          footer={
            session ? (
              <Button
                disabled={busy || !selectedTables.length}
                onClick={async () => {
                  if (inFlight.current) return;
                  inFlight.current = true;
                  setBusy(true);
                  try {
                    await updateVisit({
                      session: session.name,
                      tables: selectedTables,
                    });
                    const first = floor.plan?.floors
                      .flatMap((row) => row.tables)
                      .find((row) => row.name === selectedTables[0]);
                    updateDraft((current) =>
                      setContext(current, {
                        service_type: current.service_type,
                        table: first?.name || null,
                        table_label: first?.table_label || null,
                      })
                    );
                    markChanged();
                    await result.refresh();
                    setTablePicker(false);
                    setCartOpen(false);
                  } catch (caught) {
                    setError(
                      caught instanceof Error
                        ? caught.message
                        : "Unable to update tables."
                    );
                  } finally {
                    inFlight.current = false;
                    setBusy(false);
                  }
                }}
              >
                {tableAction === "transfer"
                  ? "Confirm transfer"
                  : "Update tables"}
              </Button>
            ) : undefined
          }
        />
      ) : null}
      <Sheet
        isOpen={roundsOpen}
        title="Placed orders"
        onClose={() => setRoundsOpen(false)}
      >
        <p className="mb-3 text-sm font-semibold">
          Committed total:{" "}
          {formatCurrency(
            session ? committedSessionTotal(session) : 0,
            currency
          )}
        </p>
        <p className="mb-3 text-xs text-on-surface-variant">
          {[session?.name, soldByText(session)].filter(Boolean).join(" · ")}
        </p>
        {session?.available_waiters?.length ? (
          <label className="mb-3 block text-sm">
            Assign waiter{" "}
            <select
              className="rounded border border-outline-variant bg-surface p-2"
              value={session.waiter}
              disabled={busy}
              onChange={(event) => {
                setBusy(true);
                void updateVisit({
                  session: session.name,
                  waiter: event.target.value,
                })
                  .then(() => {
                    markChanged();
                    return result.refresh();
                  })
                  .catch((caught: unknown) =>
                    setError(
                      caught instanceof Error
                        ? caught.message
                        : "Unable to assign waiter."
                    )
                  )
                  .finally(() => setBusy(false));
              }}
            >
              <option value={session.waiter}>
                {session.waiter_name || session.waiter}
              </option>
              {session.available_waiters
                .filter((user) => user.name !== session.waiter)
                .map((user) => (
                  <option key={user.name} value={user.name}>
                    {user.full_name || user.name}
                  </option>
                ))}
            </select>
          </label>
        ) : null}
        {session &&
        !session.rounds.some((order) => order.status !== "Cancelled") &&
        !activeDraft.unsent.length ? (
          <Button
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await cancelEmptyRestaurantSession(
                  cancelCall.call,
                  session.name
                );
                setOpenedSession(null);
                setDraft(null);
                markChanged();
                guard.discardAndLeave("Home");
              } catch (caught) {
                setError(
                  caught instanceof Error
                    ? caught.message
                    : "Unable to release empty session."
                );
              } finally {
                setBusy(false);
              }
            }}
          >
            Close session and release tables
          </Button>
        ) : null}
        {session?.rounds.map((round, index) => (
          <details
            key={round.name}
            className="mb-2 rounded-md border border-outline-variant p-3"
          >
            <summary className="cursor-pointer text-sm font-medium">
              Order {index + 1} · {round.name} ·{" "}
              {formatCurrency(round.grand_total || 0, currency)}
            </summary>
            <ul className="mt-2 space-y-2 text-sm">
              {round.items.map((line) => (
                <li key={line.line_id}>
                  {line.qty} {line.uom} × {line.item_name}
                  {line.modifiers?.length ? (
                    <p className="text-xs text-on-surface-variant">
                      {line.modifiers.map((choice) => choice.label).join(" · ")}
                    </p>
                  ) : null}
                  {line.note ? (
                    <p className="text-xs text-on-surface-variant">
                      {line.note}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
            <div className="mt-3 flex flex-wrap gap-2">
              <CancelOrderItems
                order={round.name}
                allowed={
                  Boolean(round.can_cancel_items) && session.status === "Open"
                }
                onChanged={() => void result.refresh()}
              />
              {(session.kitchen_tickets || [])
                .filter((ticket) => ticket.sales_order === round.name)
                .map((ticket) => (
                  <Button
                    key={ticket.name}
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setRoundsOpen(false);
                      setTicketName(ticket.name);
                    }}
                  >
                    {ticket.station_label} · {ticket.name} · {ticket.status}
                  </Button>
                ))}
            </div>
            {round.cancellations?.length ? (
              <details className="mt-3 text-sm">
                <summary className="cursor-pointer text-on-surface-variant">
                  Cancellation history
                </summary>
                <ul className="mt-2 space-y-2">
                  {round.cancellations.map((event, eventIndex) => (
                    <li key={eventIndex}>
                      <p>
                        {event.items
                          .map(
                            (item) =>
                              `${item.qty} ${item.uom} × ${item.item_name}`
                          )
                          .join(" · ")}{" "}
                        cancelled
                      </p>
                      <p className="text-xs text-on-surface-variant">
                        {event.reason} · {event.actor} · {event.occurred_at}
                      </p>
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </details>
        ))}
      </Sheet>
      <BarcodeScannerDialog
        open={cameraOpen}
        onClose={() => setCameraOpen(false)}
        onDetected={(value) => {
          setCameraOpen(false);
          scan(value);
        }}
      />
      <VariantPickerDialog
        isOpen={Boolean(template)}
        template={template}
        variants={variants}
        currency={currency}
        isLoading={variantsCall.loading}
        error={error}
        onClose={() => {
          variantRequest.current++;
          setTemplate(null);
        }}
        onSelect={(item) => {
          variantRequest.current++;
          setTemplate(null);
          void addItem(item);
        }}
      />
      <ConfirmDialog
        isOpen={guard.pendingPage !== null}
        title="Discard unplaced items?"
        description="Placed orders remain saved. Only unplaced cart items will be discarded."
        confirmLabel="Discard"
        confirmDisabled={busy || Boolean(pendingPlacement)}
        loading={busy}
        onConfirm={() => {
          const target = guard.pendingPage;
          if (target) {
            setOpenedSession(null);
            setDraft(null);
            guard.discardAndLeave(target);
          }
        }}
        onCancel={guard.stay}
      />
      <ConfirmDialog
        isOpen={clearConfirm}
        title="Clear cart?"
        focusCancel
        description="Only unplaced items will be removed. Placed orders remain saved."
        confirmLabel="Clear cart"
        danger
        confirmDisabled={busy}
        onConfirm={() => {
          cartEditEpoch.current++;
          updateDraft((current) => ({ ...current, unsent: [] }));
          setClearConfirm(false);
        }}
        onCancel={() => setClearConfirm(false)}
      />
    </div>
  );
}
