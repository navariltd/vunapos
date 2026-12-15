import { useCallback, useContext, useEffect } from "react";
import { FrappeContext } from "frappe-react-sdk";
import { SoundActivationButton } from "./SoundActivationButton";
import { useUiFeedbackStore } from "../../pos/stores/uiFeedbackStore";
import { useKitchenSound } from "../hooks/useKitchenSound";
import {
  subscribeWaiterReady,
  type KitchenReadyEvent,
} from "../kitchenRealtime";
import { useOrderDraftStore } from "../stores/orderDraftStore";
import type { SoundPreferences } from "../soundPreferences";

export function WaiterReadyAlerts({
  user,
  soundSettings,
  showActivation = true,
}: {
  user: string;
  soundSettings?: SoundPreferences;
  showActivation?: boolean;
}) {
  const socket = useContext(FrappeContext)?.socket;
  const sound = useKitchenSound("ready", soundSettings);
  const chime = sound.onCreated;
  const onReady = useCallback(
    (event: KitchenReadyEvent) => {
      const destination = event.table_labels
        ? `Table ${event.table_labels}`
        : event.sales_order;
      useUiFeedbackStore.getState().showToast({
        type: "info",
        message: `Food ready to collect · ${destination} · ${event.station_label} · ${event.ticket}`,
      });
      useOrderDraftStore.getState().markOrdersChanged();
      chime(event.event_id);
    },
    [chime]
  );
  useEffect(() => {
    if (!socket) return;
    return subscribeWaiterReady(socket, user, onReady);
  }, [socket, user, onReady]);

  return showActivation ? <SoundActivationButton sound={sound} /> : null;
}
