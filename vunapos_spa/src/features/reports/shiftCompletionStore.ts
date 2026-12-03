import { create } from "zustand";
import type { POSSessionDTO } from "../pos/types";
import type { ShiftCloseSlipDTO } from "./types";

export type ShiftCompletionRecord = {
  user: string;
  posProfile: string;
  closingEntry: string;
  status: string;
  shiftSummary: ShiftCloseSlipDTO | null;
  shiftSummaryStatus?: "unavailable" | string;
  session?: POSSessionDTO;
  cacheWarning?: string | null;
};

type ShiftCompletionStore = {
  completion: ShiftCompletionRecord | null;
  setCompletion: (record: ShiftCompletionRecord) => void;
  clearCompletion: () => void;
};

// Strictly in-memory only; never persisted to storage. Cleared on dismissal or user/profile change.
export const useShiftCompletionStore = create<ShiftCompletionStore>((set) => ({
  completion: null,
  setCompletion: (record) => set({ completion: record }),
  clearCompletion: () => set({ completion: null }),
}));
