import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useFrappePostCall } from "frappe-react-sdk";
import { SalespersonPinLock } from "../../pos/components/SalespersonPinLock";
import { PinStartupGate } from "../../pos/components/PinStartupGate";
import { ManagerPinDialog } from "../../pos/components/ManagerPinDialog";
import { PosOpeningGate } from "../../../app/PosOpeningGate";
import type { BootstrapData } from "../../pos/types";
import { useUiFeedbackStore } from "../../pos/stores/uiFeedbackStore";
import {
  refreshSalespersonPin,
  unwrapVunaResponse,
  VunaApiError,
  vunaMethods,
} from "../../../services/vunaApi";
import { useOrderDraftStore } from "../stores/orderDraftStore";
import { useNavigationStore } from "../../../lib/stores/navigationStore";
import {
  RestaurantPinContext,
  type PinIdentity,
  type RestaurantPinControl,
} from "../pinContext";

// Mounted with a user/profile key. Credentials remain in memory, never in draft storage.
export function RestaurantPinProvider({
  bootstrap,
  children,
  kitchenOnly,
  requireShift = false,
  renderReadOnlyView,
  readOnlyGateActions,
  forceReadOnly = false,
}: {
  bootstrap: BootstrapData;
  children: ReactNode;
  kitchenOnly: boolean;
  requireShift?: boolean;
  renderReadOnlyView?: (context: {
    onOpenShiftGate: () => void;
    onRetrySession: () => void;
  }) => ReactNode;
  readOnlyGateActions?: ReactNode;
  forceReadOnly?: boolean;
}) {
  const enabled = Boolean(bootstrap.enable_salesperson_pin && !kitchenOnly);
  const page = useNavigationStore((state) => state.activePage);
  const [prompt, setPrompt] = useState(false);
  const [identity, setIdentity] = useState<PinIdentity | null>(null);
  const current = useRef(identity);
  const assignIdentity = useCallback((value: PinIdentity | null) => {
    current.current = value;
    setIdentity(value);
  }, []);
  const active = useRef(0);
  const refreshing = useRef(false);
  const refresh = useFrappePostCall(vunaMethods.refreshSalespersonPin);
  const approval = useFrappePostCall(
    "vunapos.api.restaurant.approve_cart_removal"
  );
  const [pendingRemoval, setPendingRemoval] = useState<(() => void) | null>(
    null
  );
  const pending = useRef(false);
  const removalVersion = useRef(0);
  const approvalRequest = useRef<number | null>(null);
  const invalidateRemoval = useCallback(() => {
    removalVersion.current++;
    pending.current = false;
  }, []);
  const notify = (error: unknown) =>
    useUiFeedbackStore.getState().showToast({
      type: "error",
      message:
        error instanceof Error
          ? error.message
          : "PIN approval failed. Your cart was not changed.",
    });
  useEffect(() => {
    const touch = () => {
      active.current = Date.now();
    };
    window.addEventListener("click", touch);
    window.addEventListener("keydown", touch);
    let disposed = false;
    const timer = window.setInterval(() => {
      const value = current.current;
      if (!enabled || !value) return;
      if (Date.now() >= value.expiresAt) {
        assignIdentity(null);
        return;
      }
      if (
        refreshing.current ||
        Date.now() - active.current > 5 * 60_000 ||
        value.expiresAt - Date.now() > 2 * 60_000
      )
        return;
      refreshing.current = true;
      void refreshSalespersonPin(refresh.call, {
        pos_profile: bootstrap.pos_profile!,
        token: value.token,
      })
        .then((result) => {
          if (!disposed && current.current === value)
            assignIdentity({
              name: result.salesperson,
              displayName: result.display_name,
              token: result.token,
              expiresAt: Date.now() + result.expires_in * 1000,
            });
        })
        .catch((error) => {
          if (
            !disposed &&
            current.current === value &&
            error instanceof VunaApiError &&
            ["PIN_TOKEN_INVALID", "PIN_TOKEN_REQUIRED"].includes(
              error.code || ""
            )
          )
            assignIdentity(null);
        })
        .finally(() => {
          refreshing.current = false;
        });
    }, 1000);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      window.removeEventListener("click", touch);
      window.removeEventListener("keydown", touch);
    };
  }, [bootstrap.pos_profile, enabled, refresh.call, assignIdentity]);
  useEffect(() => {
    const store = useOrderDraftStore.getState();
    if (!bootstrap.require_manager_pin_item_removal || kitchenOnly) {
      store.setRemovalGuard(null);
      return;
    }
    store.setRemovalGuard((apply) => {
      if (pending.current) return;
      pending.current = true;
      removalVersion.current++;
      setPendingRemoval(() => apply);
    });
    return () => {
      invalidateRemoval();
      useOrderDraftStore.getState().setRemovalGuard(null);
    };
  }, [
    bootstrap.require_manager_pin_item_removal,
    kitchenOnly,
    invalidateRemoval,
  ]);
  const control: RestaurantPinControl = {
    identity,
    credentials: () => {
      if (!enabled) return {};
      const value = current.current;
      if (!value || value.expiresAt <= Date.now()) {
        assignIdentity(null);
        setPrompt(true);
        throw new Error(
          "Verify your salesperson PIN before placing an order or billing."
        );
      }
      return { salesperson: value.name, salesperson_token: value.token };
    },
    completed: () => {
      if (bootstrap.require_pin_before_every_sale) assignIdentity(null);
    },
    failed: (error) => {
      if (
        error instanceof VunaApiError &&
        [
          "PIN_TOKEN_REQUIRED",
          "PIN_TOKEN_INVALID",
          "SALESPERSON_REQUIRED",
          "INVALID_SALESPERSON",
        ].includes(error.code || "")
      ) {
        assignIdentity(null);
        setPrompt(true);
      }
    },
    lock: () => {
      assignIdentity(null);
      setPrompt(true);
    },
  };
  const workspace = (
    <PinStartupGate
      locked={
        enabled && !identity && (prompt || page === "Home" || page === "Order")
      }
    >
      {children}
    </PinStartupGate>
  );
  return (
    <RestaurantPinContext.Provider value={control}>
      {requireShift ? (
        <PosOpeningGate
          renderReadOnlyView={renderReadOnlyView}
          readOnlyGateActions={readOnlyGateActions}
          forceReadOnly={forceReadOnly}
        >
          {workspace}
        </PosOpeningGate>
      ) : (
        workspace
      )}
      <SalespersonPinLock
        enabled={
          enabled &&
          !identity &&
          (prompt || page === "Home" || page === "Order")
        }
        posProfile={bootstrap.pos_profile}
        pinUsers={bootstrap.pin_users}
        onVerified={(name, displayName, token, expiresIn) => {
          setPrompt(false);
          assignIdentity({
            name,
            displayName,
            token,
            expiresAt: Date.now() + expiresIn * 1000,
          });
        }}
      />
      <ManagerPinDialog
        key={pendingRemoval ? "open" : "closed"}
        isOpen={Boolean(pendingRemoval)}
        posProfile={bootstrap.pos_profile}
        onCancel={() => {
          invalidateRemoval();
          setPendingRemoval(null);
        }}
        onApproved={(token) => {
          const apply = pendingRemoval;
          const version = removalVersion.current;
          if (approvalRequest.current === version) return;
          approvalRequest.current = version;
          void approval
            .call({
              pos_profile: bootstrap.pos_profile,
              manager_pin_token: token,
            })
            .then((response) => {
              unwrapVunaResponse(response);
              if (removalVersion.current === version && pending.current)
                apply?.();
            })
            .catch((error) => {
              if (removalVersion.current === version) notify(error);
            })
            .finally(() => {
              if (removalVersion.current === version) {
                pending.current = false;
                setPendingRemoval(null);
              }
              if (approvalRequest.current === version)
                approvalRequest.current = null;
            });
        }}
      />
    </RestaurantPinContext.Provider>
  );
}
